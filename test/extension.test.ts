import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { LINK_VERSION, TAKEOVER_DELAY_MS, TAKEOVER_TRIES } from "../src/shared/link.ts";
import { runtimeBinary, supported } from "../src/plugin/runtime.ts";

const MAIN = "sess_143ad587-8312-4016-8662-bde3ddbf4f16";

/**
 * The extension keeps its state at module level, so every case imports its own instance: the query
 * string makes Node load the module anew.
 */
type ExtensionModule = typeof import("../src/plugin/extension.ts");
type Bring = NonNullable<Parameters<ExtensionModule["activate"]>[1]>["bring"];
const extension = (name: string) =>
  import(new URL(`../src/plugin/extension.ts?case=${name}`, import.meta.url).href) as Promise<ExtensionModule>;

// The pet is started on one kind of machine; elsewhere the extension says so and does nothing.
const here = { skip: supported() ? false : "needs macOS on Apple silicon, the machine the pet runs on" };

/**
 * The app the plugin carries (app/main.cjs, run by Electron as a CommonJS file): records each stdin
 * line in a file, then either waits for stdin to close or exits by itself with the given code after
 * a few milliseconds.
 */
const APP = (out: string, code: number, delayMs: number) => `
const { appendFileSync } = require("node:fs");
const note = (line) => appendFileSync(${JSON.stringify(out)}, line + "\\n");
note("start " + process.pid + " " + Date.now());
note("run " + process.argv.slice(1).join(" "));
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => { for (const line of chunk.split("\\n")) if (line) note("line " + line); });
process.stdin.on("end", () => { note("eof"); process.exit(${code}); });
process.stdin.on("error", () => {});
if (${delayMs} > 0) setTimeout(() => process.exit(${code}), ${delayMs});
`;

interface Session { sessionId: string; isDraft: boolean; focused: boolean }
interface Metrics {
  sessionId: string;
  workspace: { workspacePath: string };
  requestId: string;
  model: { providerId: string; modelId: string };
  phase: "streaming" | "final";
  outputTokensPerSecond: number;
  outputTokens?: number;
  timeToFirstTokenMs?: number;
}

/**
 * A machine for the extension to start the pet on: a home of the pet's own, and a plugin folder
 * holding the app. An Electron is put in the home too, unless asked otherwise: this Node, under
 * the name the real one has there.
 */
function sandbox(exits = { code: 0, delayMs: 0 }, { electron = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "zc-pet-ext-"));
  const home = join(dir, "home");
  const plugin = join(dir, "plugin");
  const out = join(dir, "out.log");
  mkdirSync(join(plugin, "app"), { recursive: true });
  writeFileSync(join(plugin, "app", "main.cjs"), APP(out, exits.code, exits.delayMs));
  const giveElectron = () => {
    const binary = runtimeBinary(home);
    mkdirSync(dirname(binary), { recursive: true });
    symlinkSync(process.execPath, binary);
  };
  if (electron) giveElectron();
  const previous = process.env.ZCODE_PET_HOME;
  process.env.ZCODE_PET_HOME = home;
  return {
    out,
    home,
    app: join(plugin, "app", "main.cjs"),
    giveElectron,
    /** The plugin folder, as ZCode would give it to the extension. */
    options: { app: plugin, retryMs: 20 },
    restore() {
      if (previous === undefined) delete process.env.ZCODE_PET_HOME;
      else process.env.ZCODE_PET_HOME = previous;
    },
  };
}

/** The part of ZCode's extension context the extension uses, with its listeners handed back. */
function fakeContext() {
  const logs: string[] = [];
  const disposed: string[] = [];
  let onSessions: ((event: { sessions: Session[] }) => void) | undefined;
  let onGenerate: ((event: Metrics) => void) | undefined;
  return {
    ctx: {
      log: {
        info(message: unknown) { logs.push(`info ${String(message)}`); },
        warn(message: unknown) { logs.push(`warn ${String(message)}`); },
        error() {},
      },
      workbench: {
        onDidChange(listener: (event: { sessions: Session[] }) => void, _onError?: (error: unknown) => void) {
          onSessions = listener;
          return { dispose: () => disposed.push("workbench") };
        },
      },
      models: {
        onDidGenerate(listener: (event: Metrics) => void, _onError?: (error: unknown) => void) {
          onGenerate = listener;
          return { dispose: () => disposed.push("models") };
        },
      },
    },
    logs,
    disposed,
    sessions: (sessions: Session[]) => onSessions?.({ sessions }),
    generate: (event: Metrics) => onGenerate?.(event),
  };
}

const readOut = (file: string) => (existsSync(file) ? readFileSync(file, "utf8") : "");
const lines = (text: string) => text.split("\n").filter(Boolean);
const starts = (text: string) => lines(text).filter((line) => line.startsWith("start "));
const messages = (text: string) => lines(text).filter((line) => line.startsWith("line ")).map((line) => JSON.parse(line.slice(5)) as { type: string; [key: string]: unknown });

async function waitFor(read: () => string, done: (text: string) => boolean, timeoutMs = 5000): Promise<string> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const text = read();
    if (done(text)) return text;
    await delay(20);
  }
  throw new Error(`timed out; got:\n${read()}`);
}

test("the extension starts the app the plugin carries on the machine's Electron, relays focus and generation metrics, and closes stdin on deactivate", here, async () => {
  const ext = await extension("relay");
  const box = sandbox();
  const fake = fakeContext();
  try {
    ext.activate(fake.ctx, box.options);
    let text = await waitFor(() => readOut(box.out), (current) => messages(current).some((message) => message.type === "hello"));
    assert.equal(lines(text).find((line) => line.startsWith("run ")), `run ${box.app} --link`, "the app beside the extension, linked to it");
    assert.deepEqual(messages(text).find((message) => message.type === "hello"), { type: "hello", v: LINK_VERSION });
    assert.ok(!fake.logs.some((line) => /fetching/.test(line)), "an Electron the machine has is not fetched again");

    fake.sessions([{ sessionId: MAIN, isDraft: false, focused: true }]);
    await waitFor(() => readOut(box.out), (current) => messages(current).some((message) => message.type === "focus"));
    assert.deepEqual(messages(readOut(box.out)).find((message) => message.type === "focus"), { type: "focus", sessionId: MAIN });

    fake.generate({
      sessionId: MAIN,
      workspace: { workspacePath: "/Users/dev/zcode-pet" },
      requestId: "req_1",
      model: { providerId: "provider", modelId: "model-x" },
      phase: "final",
      outputTokensPerSecond: 88.5,
      outputTokens: 400,
      timeToFirstTokenMs: 900,
    });
    text = await waitFor(() => readOut(box.out), (current) => messages(current).some((message) => message.type === "generate"));
    assert.deepEqual(messages(text).find((message) => message.type === "generate"), {
      type: "generate", sessionId: MAIN, phase: "final", outputTokensPerSecond: 88.5,
      requestId: "req_1", outputTokens: 400, timeToFirstTokenMs: 900,
    }, "the app gets figures and ids only: not the workspace path, not the model");

    ext.deactivate();
    await waitFor(() => readOut(box.out), (current) => current.includes("eof"));
    assert.deepEqual(fake.disposed.sort(), ["models", "workbench"], "both subscriptions end with ZCode's extension");
  } finally {
    ext.deactivate();
    box.restore();
  }
});

test("with no Electron on the machine yet, it is fetched first, and the app started on it once it is there", here, async () => {
  const ext = await extension("fetch");
  const box = sandbox(undefined, { electron: false });
  const fake = fakeContext();
  const asked: Array<{ home: string; signal: AbortSignal | undefined }> = [];
  // The real fetching says it has the Electron only once it has unpacked the real thing: so does this, by hand.
  let hadIt: ((electron: string | null) => void) | undefined;
  const bring: Bring = async (home, deps) => {
    asked.push({ home, signal: deps?.signal });
    return new Promise<string | null>((resolve) => { hadIt = resolve; });
  };
  try {
    ext.activate(fake.ctx, { ...box.options, bring });
    fake.sessions([{ sessionId: MAIN, isDraft: false, focused: true }]);
    await waitFor(() => String(asked.length), (count) => count === "1");
    await delay(150);
    assert.equal(readOut(box.out), "", "nothing is started before there is an Electron to start it on");
    assert.equal(asked[0]?.home, box.home, "looked for in the pet's home");
    assert.ok(asked[0]?.signal, "and given the signal by which being stopped reaches it");

    box.giveElectron();
    hadIt!(runtimeBinary(box.home));
    const text = await waitFor(() => readOut(box.out), (current) => messages(current).some((message) => message.type === "focus"));
    assert.deepEqual(messages(text).map((message) => message.type), ["hello", "focus"], "and told what was focused while it was being had");
    assert.equal(asked.length, 1);
  } finally {
    ext.deactivate();
    box.restore();
  }
});

test("when the Electron cannot be had, nothing is started, and it is tried again a few times over", here, async () => {
  const ext = await extension("fetch-fails");
  const box = sandbox(undefined, { electron: false });
  const fake = fakeContext();
  let tries = 0;
  const bring: Bring = async () => { tries++; return null; };
  try {
    ext.activate(fake.ctx, { ...box.options, bring });
    await waitFor(() => String(tries), (count) => Number(count) >= 3);
    await delay(100);
    assert.equal(tries, 3, "then left until ZCode is started again");
    assert.equal(readOut(box.out), "", "nothing ran");
    assert.equal(fake.logs.filter((line) => /will try to have Electron again/.test(line)).length, 2);
  } finally {
    ext.deactivate();
    box.restore();
  }
});

test("stopped while fetching: the fetching is called off, and no app is started", here, async () => {
  const ext = await extension("fetch-stopped");
  const box = sandbox(undefined, { electron: false });
  const fake = fakeContext();
  let calledOff = false;
  // Answers only once it is told to stop, as a fetching that is under way does.
  const bring: Bring = (_home, deps) => new Promise<string | null>((resolve) => {
    deps?.signal?.addEventListener("abort", () => { calledOff = true; resolve(null); }, { once: true });
  });
  try {
    ext.activate(fake.ctx, { ...box.options, bring });
    await delay(50);
    assert.equal(calledOff, false, "at it until then");
    ext.deactivate();
    await waitFor(() => String(calledOff), (yes) => yes === "true");
    await delay(80);
    assert.equal(readOut(box.out), "");
  } finally {
    ext.deactivate();
    box.restore();
  }
});

test("stopped just as the Electron was had: the app is not started after all", here, async () => {
  const ext = await extension("fetch-stopped-late");
  const box = sandbox(undefined, { electron: false });
  const fake = fakeContext();
  const bring: Bring = (_home, deps) => new Promise<string | null>((resolve) => {
    deps?.signal?.addEventListener("abort", () => resolve(runtimeBinary(box.home)), { once: true });
  });
  try {
    ext.activate(fake.ctx, { ...box.options, bring });
    await delay(50);
    ext.deactivate();
    await delay(150);
    assert.equal(readOut(box.out), "");
  } finally {
    ext.deactivate();
    box.restore();
  }
});

test("on a machine the pet does not run on, it is said once, and nothing is fetched", here, async () => {
  const ext = await extension("elsewhere");
  const box = sandbox(undefined, { electron: false });
  const fake = fakeContext();
  let fetched = 0;
  const bring: Bring = async () => { fetched++; return null; };
  const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
  try {
    Object.defineProperty(process, "platform", { ...platform, value: "win32" });
    try {
      ext.activate(fake.ctx, { ...box.options, bring });
      await delay(80);
    } finally {
      Object.defineProperty(process, "platform", platform);
    }
    assert.equal(fetched, 0);
    assert.equal(readOut(box.out), "");
    assert.equal(fake.logs.length, 1);
    assert.match(fake.logs[0]!, /runs on macOS with Apple silicon.*win32/);
  } finally {
    ext.deactivate();
    box.restore();
  }
});

test("an app that exits by itself (exit 0) is not restarted", here, async () => {
  const ext = await extension("exit0");
  const box = sandbox({ code: 0, delayMs: 30 });
  const fake = fakeContext();
  try {
    ext.activate(fake.ctx, box.options);
    await waitFor(() => readOut(box.out), (text) => starts(text).length === 1);
    await delay(2300);
    assert.equal(starts(readOut(box.out)).length, 1, "neither a 1 s takeover nor a 2 s crash restart");
    assert.deepEqual(fake.logs, [], "a clean exit is nothing to warn about");
  } finally {
    ext.deactivate();
    box.restore();
  }
});

test("an app that lost the lock to a manual one is restarted about a second later, at most five times", here, async () => {
  const ext = await extension("takeover");
  const box = sandbox({ code: 75, delayMs: 20 });
  const fake = fakeContext();
  try {
    ext.activate(fake.ctx, box.options);
    await waitFor(() => readOut(box.out), (text) => starts(text).length >= TAKEOVER_TRIES + 1, 15_000);
    await waitFor(() => fake.logs.join("\n"), (text) => text.includes("another pet app keeps running"));
    const text = readOut(box.out);
    assert.equal(starts(text).length, TAKEOVER_TRIES + 1, "the first start plus five retries");
    const times = starts(text).map((line) => Number(line.split(" ")[2]));
    const gaps = times.slice(1).map((at, index) => at - times[index]!);
    assert.ok(gaps.every((gap) => gap >= 900), `each retry waits about a second: ${gaps.join(", ")}`);
    assert.ok(gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length < TAKEOVER_DELAY_MS + 900, `not the 2 s crash delay: ${gaps.join(", ")}`);
    await delay(500);
    assert.equal(starts(readOut(box.out)).length, TAKEOVER_TRIES + 1, "no sixth start");
  } finally {
    ext.deactivate();
    box.restore();
  }
});
