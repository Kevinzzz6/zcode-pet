// The plugin's extension, run by ZCode's extension host (plugin.json `extension`, activated
// `onAvailable`, so it starts and stops with ZCode). It starts the pet app, which the plugin carries
// beside it, as its child, and tells it over the child's stdin (shared/link.ts) which conversation
// is focused and ZCode's generation metrics. The app quits when that pipe closes, so it never
// outlives ZCode or this extension.
//
// The Electron that runs the app is not carried: the first time, it is fetched (runtime.ts), and
// the pet shows once that is done. Meanwhile, and after failures, the hooks alone still work.
//
// Everything here is best effort: a failure is logged to ZCode's extension log and the pet carries
// on with the log and the hooks alone. Nothing is ever thrown into the host.
import { spawn, type ChildProcess } from "node:child_process";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { encodeLink, LINK_VERSION, TAKEOVER_DELAY_MS, TAKEOVER_EXIT, TAKEOVER_TRIES, type LinkMessage } from "../shared/link.ts";
import { ensureRuntime, supported } from "./runtime.ts";

/** This plugin's own folder, wherever ZCode keeps it: the app is in it, as `app/`. */
const here = dirname(fileURLToPath(import.meta.url));

/** How often to try to have the Electron when it could not be had, and how long between. */
const FETCH_TRIES = 3;
const RETRY_MS = 60_000;

/** The part of ZCode's extension context used here (`@zcode-dev/plugin-api`, API 1.3). */
interface Disposable { dispose(): void }
interface WorkbenchSession { sessionId: string; isDraft: boolean; focused: boolean }
interface GenerationMetrics {
  sessionId: string;
  requestId: string;
  phase: "streaming" | "final";
  outputTokensPerSecond: number;
  outputTokens?: number;
  timeToFirstTokenMs?: number;
}
interface ExtensionContext {
  log: { info(...args: unknown[]): void; warn(...args: unknown[]): void; error(...args: unknown[]): void };
  workbench: { onDidChange(listener: (event: { sessions: WorkbenchSession[] }) => void, onError?: (error: unknown) => void): Disposable };
  models: { onDidGenerate(listener: (event: GenerationMetrics) => void, onError?: (error: unknown) => void): Disposable };
}

export type Bring = typeof ensureRuntime;

/** What the tests hand in instead of the plugin's own folder and the real fetching. */
export interface ExtensionOptions {
  /** The folder holding `app/main.cjs`: this plugin's own, unless said otherwise. */
  app?: string;
  /** Brings the Electron that runs the app: the real one (runtime.ts), unless said otherwise. */
  bring?: Bring;
  retryMs?: number;
}

/** The app is restarted after a crash this many times, never after it quit on its own (exit 0). */
const MAX_RESTARTS = 3;

let child: ChildProcess | null = null;
let stopping = false;
let restarts = 0;
let takeovers = 0;
let focus: string | null | undefined;
const subscriptions: Disposable[] = [];
/** The fetching under way, to call it off when ZCode stops the extension. */
let fetching: AbortController | null = null;

function petHome(): string {
  return process.env.ZCODE_PET_HOME || join(homedir(), ".zcode-pet");
}

function send(message: LinkMessage) {
  const stdin = child?.stdin;
  if (!stdin || stdin.destroyed || !stdin.writable) return;
  stdin.write(encodeLink(message));
}

/** The focused pane's conversation; with none focused, the only one shown; a draft is none. */
function focusedSession(sessions: WorkbenchSession[]): string | null {
  const shown = sessions.find((session) => session.focused) ?? (sessions.length === 1 ? sessions[0] : undefined);
  return shown && !shown.isDraft ? shown.sessionId : null;
}

/** Runs the app on an Electron the machine has, and starts it again should it crash. */
function run(ctx: ExtensionContext, electron: string, app: string) {
  const started = spawn(electron, [app, "--link"], { stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
  child = started;
  // A write after the app quit raises EPIPE here; the exit handler below deals with the app.
  started.stdin?.on("error", () => {});
  started.on("error", (error) => ctx.log.warn(`pet app failed to start: ${String(error)}`));
  started.on("exit", (code, signal) => {
    if (child === started) child = null;
    if (stopping || code === 0) return;
    const again = (ms: number) => setTimeout(() => { if (!stopping && !child) safely(ctx, "restart", () => run(ctx, electron, app)); }, ms);
    // A pet started by hand was running; it has been asked to yield.
    if (code === TAKEOVER_EXIT) {
      if (takeovers++ < TAKEOVER_TRIES) again(TAKEOVER_DELAY_MS);
      else ctx.log.warn("another pet app keeps running; not starting one");
      return;
    }
    ctx.log.warn(`pet app exited (${signal ?? code})`);
    if (restarts++ < MAX_RESTARTS) again(2000);
  });
  send({ type: "hello", v: LINK_VERSION });
  if (focus !== undefined) send({ type: "focus", sessionId: focus });
}

/**
 * Has the Electron the app runs on, and starts the app on it. Where there is none yet that means
 * fetching it, which takes a while the first time; until the app is up, what it would be told is
 * not (the focused conversation is kept for when it is). When the Electron could not be had, this
 * tries again a few times; past that the pet stays away until ZCode is started again.
 */
async function bring(ctx: ExtensionContext, options: ExtensionOptions): Promise<void> {
  if (!supported()) {
    ctx.log.info(`pet: the desktop pet runs on macOS with Apple silicon, and this is ${process.platform} ${process.arch}; not starting it.`);
    return;
  }
  const app = join(options.app ?? here, "app", "main.cjs");
  for (let tries = 1; !stopping && !child; tries++) {
    const stop = fetching = new AbortController();
    const electron = await (options.bring ?? ensureRuntime)(petHome(), { signal: stop.signal, log: (message) => ctx.log.info(`pet: ${message}`) });
    if (electron && !stopping && !child) {
      run(ctx, electron, app);
      return;
    }
    if (electron || stopping || tries >= FETCH_TRIES) return;
    ctx.log.info("pet: will try to have Electron again in a minute.");
    await delay(options.retryMs ?? RETRY_MS);
  }
}

function safely(ctx: ExtensionContext, what: string, action: () => void) {
  try {
    action();
  } catch (error) {
    ctx.log.warn(`${what}: ${String(error)}`);
  }
}

export function activate(ctx: ExtensionContext, options: ExtensionOptions = {}) {
  stopping = false;
  safely(ctx, "start", () => { void bring(ctx, options).catch((error: unknown) => ctx.log.warn(`start: ${String(error)}`)); });
  const onError = (what: string) => (error: unknown) => ctx.log.warn(`${what} subscription: ${String(error)}`);
  safely(ctx, "workbench", () => subscriptions.push(ctx.workbench.onDidChange(({ sessions }) => {
    const next = focusedSession(sessions);
    if (next === focus) return;
    focus = next;
    send({ type: "focus", sessionId: next });
  }, onError("workbench"))));
  safely(ctx, "models", () => subscriptions.push(ctx.models.onDidGenerate((metrics) => {
    // Only figures and ids: the event's workspace path and model are not passed on.
    const { sessionId, phase, outputTokensPerSecond, requestId, outputTokens, timeToFirstTokenMs } = metrics;
    send({ type: "generate", sessionId, phase, outputTokensPerSecond, requestId, outputTokens, timeToFirstTokenMs });
  }, onError("models"))));
}

/** ZCode allows a second for this; closing stdin makes the app quit on its own. */
export function deactivate() {
  stopping = true;
  fetching?.abort();
  for (const subscription of subscriptions.splice(0)) {
    try { subscription.dispose(); } catch { /* Going away anyway. */ }
  }
  const leaving = child;
  child = null;
  if (!leaving) return;
  try { leaving.stdin?.end(); } catch { /* Already closed. */ }
  setTimeout(() => { if (leaving.exitCode === null) leaving.kill(); }, 800).unref();
}
