// What the plugin's extension tells the app, one JSON object per line on the app's stdin. The
// extension runs inside ZCode's extension process and starts the app as its child; the app quits
// when the pipe closes, so it never outlives ZCode. Pure, no node imports: both sides use it.
import type { GenerationEvent } from "./pet-tps.ts";

export const LINK_VERSION = 1;

/**
 * The app's exit code when another instance held the pet: the extension starts it again after
 * TAKEOVER_DELAY_MS, at most TAKEOVER_TRIES times, by which time a standalone holder has yielded.
 */
export const TAKEOVER_EXIT = 75;
export const TAKEOVER_DELAY_MS = 1000;
export const TAKEOVER_TRIES = 5;

export type LinkMessage =
  /** First line: the extension speaks this version. */
  | { type: "hello"; v: number }
  /** The conversation focused in ZCode; null for none (a draft, the start page). */
  | { type: "focus"; sessionId: string | null }
  /** ZCode's generation metrics for a main-session request (`models.onDidGenerate`). */
  | ({ type: "generate" } & GenerationEvent);

/** The longest line read; anything longer is not one of these. */
export const LINK_LINE_MAX = 4096;

const text = (value: unknown): string | null => (typeof value === "string" && value.length > 0 && value.length <= 200 ? value : null);
const amount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

export function encodeLink(message: LinkMessage): string {
  return `${JSON.stringify(message)}\n`;
}

/** Null for anything this version does not know: a newer extension's extra kinds are skipped. */
export function parseLink(line: string): LinkMessage | null {
  if (line.length > LINK_LINE_MAX) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const message = raw as Record<string, unknown>;
  switch (message.type) {
    case "hello":
      return typeof message.v === "number" ? { type: "hello", v: message.v } : null;
    case "focus":
      return message.sessionId === null || text(message.sessionId) ? { type: "focus", sessionId: text(message.sessionId) } : null;
    case "generate": {
      const sessionId = text(message.sessionId);
      const rate = message.outputTokensPerSecond;
      if (!sessionId || (message.phase !== "streaming" && message.phase !== "final")) return null;
      if (!amount(rate)) return null;
      const event: LinkMessage = { type: "generate", sessionId, phase: message.phase, outputTokensPerSecond: rate };
      const requestId = text(message.requestId);
      if (requestId) event.requestId = requestId;
      if (amount(message.outputTokens)) event.outputTokens = message.outputTokens;
      if (amount(message.timeToFirstTokenMs)) event.timeToFirstTokenMs = message.timeToFirstTokenMs;
      return event;
    }
    default:
      return null;
  }
}

/** Splits a byte stream into lines; a line longer than LINK_LINE_MAX is dropped whole. */
export function createLineReader(onLine: (line: string) => void) {
  let pending = "";
  let overflow = false;
  return (chunk: string) => {
    pending += chunk;
    for (let index = pending.indexOf("\n"); index !== -1; index = pending.indexOf("\n")) {
      const line = pending.slice(0, index);
      pending = pending.slice(index + 1);
      if (!overflow && line) onLine(line);
      overflow = false;
    }
    if (pending.length > LINK_LINE_MAX) {
      pending = "";
      overflow = true;
    }
  };
}
