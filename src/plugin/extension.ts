// Optional ZCode integration. Never starts or stops the independent application.
import { connectPet } from "../shared/bridge.ts";
import { petHome } from "../app/home.ts";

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

let bridge: ReturnType<typeof connectPet> | undefined;
const subscriptions: Disposable[] = [];

/** The focused pane's conversation; with none focused, the only one shown; a draft is none. */
function focusedSession(sessions: WorkbenchSession[]): string | null {
  const shown = sessions.find((session) => session.focused) ?? (sessions.length === 1 ? sessions[0] : undefined);
  return shown && !shown.isDraft ? shown.sessionId : null;
}

function safely(ctx: ExtensionContext, what: string, action: () => void) {
  try {
    action();
  } catch (error) {
    ctx.log.warn(`${what}: ${String(error)}`);
  }
}

export function activate(ctx: ExtensionContext) {
  deactivate();
  const client = bridge = connectPet(petHome());
  const onError = (what: string) => (error: unknown) => ctx.log.warn(`${what} subscription: ${String(error)}`);
  safely(ctx, "workbench", () => subscriptions.push(ctx.workbench.onDidChange(({ sessions }) => {
    const next = focusedSession(sessions);
    client.send({ type: "focus", sessionId: next });
  }, onError("workbench"))));
  safely(ctx, "models", () => subscriptions.push(ctx.models.onDidGenerate((metrics) => {
    // Only figures and ids: the event's workspace path and model are not passed on.
    const { sessionId, phase, outputTokensPerSecond, requestId, outputTokens, timeToFirstTokenMs } = metrics;
    client.send({ type: "generate", sessionId, phase, outputTokensPerSecond, requestId, outputTokens, timeToFirstTokenMs });
  }, onError("models"))));
}

export function deactivate() {
  bridge?.close();
  bridge = undefined;
  for (const subscription of subscriptions.splice(0)) {
    try { subscription.dispose(); } catch { /* Host shutting down. */ }
  }
}
