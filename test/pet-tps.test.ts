import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { zcodeLogFile } from "../src/app/pet-log.ts";
import { createPetService, type PetPage } from "../src/app/pet-service.ts";
import { createUsageReader, zcodeUsageDb } from "../src/app/pet-usage.ts";
import { speedTier } from "../src/app/pet-quotes.ts";
import { formatTps } from "../src/app/pet-panel.ts";
import { resolvePet, type PetPayload } from "../src/shared/pet.ts";
import { PET_TIMING } from "../src/shared/pet-state.ts";
import { createTpsTracker, decodeTps, decodeView, measurePace, pace, parseTpsLine, sameTps, sameView, TPS_TIMING, type PetTps, type TpsComparison, type UsageRow, type UsageSource } from "../src/shared/pet-tps.ts";

const MAIN = "sess_143ad587-8312-4016-b752-befbcc65d8df";
const OTHER = "sess_9f0c2a51-7d6e-4f83-a1c2-5b8e0d4f6a77";
const T1 = "turn_44383578-c35b-4878-971b-92c4332bf2a3";
const T2 = "turn_bf0aa803-f680-4da1-87bb-d1a24b0ad87d";
const THIRD = "sess_3c5e7a91-2b4d-4f6a-8c0e-1d3f5a7b9c2e";

/** Shaped like ZCode 3.18.2's ~/.zcode/cli/log lines, trimmed to the fields that matter. */
function line(event: string, fields: Record<string, unknown> = {}, context: Record<string, unknown> = {}): string {
  return JSON.stringify({ timestamp: "2026-11-16T13:46:58.784Z", level: "info", event, module: "core.runtime", sessionId: MAIN, turnId: T1, ...fields, context: { turnNumber: 0, ...context } });
}
const started = (fields: Record<string, unknown> = {}) => line("turn.started", { status: "started", ...fields }, { inputLength: 24 });
const requestDone = (fields: Record<string, unknown> = {}, querySource = "main_turn") =>
  line("model.request.completed", { status: "completed", durationMs: 4071, ...fields }, { querySource, modelId: "GLM-5.3", totalTokens: "[Redacted]" });
const firstContent = (at: number, fields: Record<string, unknown> = {}, querySource = "main_turn") =>
  line("ttft.model.first_content", { module: "adapters.model", ...fields }, { querySource, at, outputKind: "tool", modelId: "GLM-5.3" });
const ended = (fields: Record<string, unknown> = {}) => line("turn.completed", { status: "completed", ...fields });

/** Node 20 (which CI runs) has no node:sqlite: the reader's own tests need it, the rest do not. */
const sqlite = (() => {
  try { return process.getBuiltinModule?.("node:sqlite") as typeof import("node:sqlite") | undefined; } catch { return undefined; }
})();
const needsSqlite = { skip: sqlite ? false : "node:sqlite is not available in this Node" };

const row = (startedAt: number, firstTokenAt: number | null, completedAt: number | null, outputTokens: number): UsageRow => ({ startedAt, firstTokenAt, completedAt, outputTokens });

/** A stand-in for app/pet-usage.ts: rows by session and turn, counting reads. */
function fakeUsage(rows: Record<string, UsageRow[]> = {}, recent: Record<string, UsageRow[]> = {}) {
  const reads: string[] = [];
  const source: UsageSource = {
    turn(sessionId, turnId) { reads.push(`turn ${sessionId} ${turnId}`); return rows[`${sessionId} ${turnId}`] ?? []; },
    recent(sessionId) { reads.push(`recent ${sessionId}`); return recent[sessionId] ?? []; },
  };
  return { source, rows, reads };
}

/** What one viewer shows; `viewing` as TpsViewer's (undefined: ZCode has not said). */
const view = (tracker: ReturnType<typeof createTpsTracker>, now: number, usage: UsageSource, viewing?: string | null) =>
  tracker.readings(now, usage, [{ id: "w", viewing }]).get("w")!;
/** The figure in its bubble. */
const one = (tracker: ReturnType<typeof createTpsTracker>, now: number, usage: UsageSource, viewing?: string | null) =>
  view(tracker, now, usage, viewing).reading;

function feed(tracker: ReturnType<typeof createTpsTracker>, text: string, now: number) {
  const event = parseTpsLine(text);
  assert.ok(event, text);
  tracker.ingest(event, now);
}

test("speed is output tokens over the time from first token to completion, summed over requests", () => {
  // 300 tokens in 2 s and 100 in 3 s: 400 / 5 s, not the 87.5 an average of the two speeds would give.
  assert.equal(pace([row(0, 1000, 3000, 300), row(4000, 5000, 8000, 100)]), 80);
  assert.equal(pace([row(0, 2000, 6000, 400)]), 100, "the wait for the first token does not count");
});

test("a request that only called tools borrows its first token from the log, or is left out", () => {
  const toolsOnly = row(10_000, null, 12_000, 200);
  assert.equal(pace([toolsOnly], { firstTokens: [9_000, 11_000] }), 200, "the first token logged within the request");
  assert.equal(pace([toolsOnly, row(0, 1000, 3000, 300)]), 150, "without one it is left out entirely");
  assert.equal(pace([toolsOnly], { firstTokens: [13_000] }), null);
});

test("unfinished, empty or instant requests tell no speed", () => {
  assert.equal(pace([]), null);
  assert.equal(pace([row(0, 1000, null, 500)]), null, "not finished");
  assert.equal(pace([row(0, 1000, 5000, 0)]), null, "nothing written");
  assert.equal(pace([row(0, 1000, 1000, 300)]), null, "no time passed");
  assert.deepEqual(measurePace([row(0, 1000, 1100, 300)]), { value: 300 * 1000 / 1100, buffered: true, wait: null }, "a burst too fast to time: from start");
  assert.equal(pace([row(0, 1000, 3000, 4)]), null, "too few tokens");
});

test("log lines become events; subagents, noise and broken lines are skipped", () => {
  assert.deepEqual(parseTpsLine(firstContent(1794836806768.524)), { event: "ttft.model.first_content", sessionId: MAIN, turnId: T1, querySource: "main_turn", at: 1794836806768.524 });
  assert.deepEqual(parseTpsLine(started()), { event: "turn.started", sessionId: MAIN, turnId: T1, querySource: undefined, at: undefined });
  assert.equal(parseTpsLine(requestDone({ sessionId: "sess_subagent_agent_26e68115" }, "subagent")), null);
  assert.equal(parseTpsLine(line("model.response.diagnostics", {}, { usageOutputTokens: "[Redacted]" })), null);
  assert.equal(parseTpsLine(line("tool.call.started")), null);
  assert.equal(parseTpsLine('{"event":"turn.started","sessionId":'), null);
  assert.equal(parseTpsLine(firstContent(Number.NaN))?.at, undefined);
});

test("a turn warms up on the session's recent pace, goes live as requests finish, and ends exact", () => {
  const usage = fakeUsage({}, { [MAIN]: [row(0, 1000, 3000, 120)] });
  const tracker = createTpsTracker();
  assert.equal(one(tracker, 0, usage.source), null, "nothing to show before a turn");
  feed(tracker, started(), 0);
  assert.deepEqual(one(tracker, 10, usage.source), { turn: 1, phase: "warmup", value: 60 });

  usage.rows[`${MAIN} ${T1}`] = [row(100, 1100, 3100, 300)];
  assert.equal(one(tracker, 20, usage.source)?.phase, "warmup", "rows are read when the log says a request finished, not on every poll");
  feed(tracker, requestDone(), 3200);
  assert.deepEqual(one(tracker, 3300, usage.source), { turn: 1, phase: "live", value: 150 });

  feed(tracker, firstContent(4000), 4000);
  usage.rows[`${MAIN} ${T1}`]!.push(row(3500, null, 6000, 100));
  feed(tracker, requestDone(), 6000);
  feed(tracker, ended(), 6100);
  assert.deepEqual(one(tracker, 6200, usage.source), { turn: 1, phase: "final", value: 100, wait: 750 }, "400 tokens over 2 s + 2 s; first tokens after 1 s and 0.5 s");
  assert.deepEqual(one(tracker, 6100 + TPS_TIMING.finalMs - 1, usage.source)?.phase, "final");
  assert.equal(one(tracker, 6100 + TPS_TIMING.finalMs, usage.source), null);
  assert.deepEqual(usage.reads, [`recent ${MAIN}`, `turn ${MAIN} ${T1}`, `turn ${MAIN} ${T1}`, `turn ${MAIN} ${T1}`]);
});

test("without any history the warmup has no value; a turn stopped before writing anything shows nothing", () => {
  const usage = fakeUsage();
  const tracker = createTpsTracker();
  feed(tracker, started(), 0);
  assert.deepEqual(one(tracker, 0, usage.source), { turn: 1, phase: "warmup", value: null });
  feed(tracker, line("turn.failed", { status: "cancelled" }), 500);
  assert.equal(one(tracker, 600, usage.source), null);
});

test("every conversation's figure is added up, whether or not ZCode has said which is focused", () => {
  const usage = fakeUsage({ [`${OTHER} ${T2}`]: [row(0, 1000, 2000, 90)] });
  const tracker = createTpsTracker();
  feed(tracker, started(), 0);
  assert.deepEqual(view(tracker, 0, usage.source), { reading: { turn: 1, phase: "warmup", value: null }, busy: 0, last: null });
  feed(tracker, started({ sessionId: OTHER, turnId: T2 }), 10);
  feed(tracker, requestDone({ sessionId: OTHER, turnId: T2 }), 2000);
  usage.reads.length = 0;
  assert.deepEqual(view(tracker, 2000, usage.source), { reading: { turn: 2, phase: "live", value: 90 }, busy: 0, last: null }, "MAIN has no figure yet: OTHER's, as it is");
  assert.deepEqual(usage.reads, [`recent ${OTHER}`, `turn ${OTHER} ${T2}`], "OTHER's turn is read for it, with no viewer to say whose figure it should be");
  usage.rows[`${MAIN} ${T1}`] = [row(0, 1000, 2000, 50)];
  feed(tracker, requestDone(), 2100);
  assert.deepEqual(one(tracker, 2100, usage.source), { turn: 3, phase: "live", value: 140, sessions: 2 }, "two writing: 50 and 90");
  feed(tracker, ended(), 2200);
  assert.deepEqual(one(tracker, 2300, usage.source), { turn: 3, phase: "live", value: 140, sessions: 2 }, "MAIN finished: its exact figure stays in while OTHER writes");
  feed(tracker, ended({ sessionId: OTHER, turnId: T2 }), 2400);
  assert.deepEqual(one(tracker, 2400, usage.source), { turn: 3, phase: "final", value: 140, sessions: 2 }, "none running: both exact, and no single conversation's wait to show");
  assert.deepEqual(view(tracker, 2200 + TPS_TIMING.finalMs, usage.source), { reading: { turn: 2, phase: "final", value: 90, wait: 1000 }, busy: 0, last: null }, "MAIN's figure is gone twelve seconds after it finished: OTHER's alone, as it is");
  assert.equal(view(tracker, 2400 + TPS_TIMING.finalMs, usage.source).reading, null);
});

test("a new set of conversations is a new reading, the same set an update of it", () => {
  const usage = fakeUsage({ [`${MAIN} ${T1}`]: [row(0, 1000, 2000, 50)] });
  const tracker = createTpsTracker();
  feed(tracker, started(), 0);
  feed(tracker, requestDone(), 100);
  assert.deepEqual(one(tracker, 100, usage.source), { turn: 1, phase: "live", value: 50 }, "one conversation: its turn's number");
  feed(tracker, started({ sessionId: OTHER, turnId: T2 }), 100);
  tracker.generate({ sessionId: OTHER, phase: "streaming", outputTokensPerSecond: 70 }, 100);
  assert.deepEqual(one(tracker, 100, usage.source), { turn: 3, phase: "live", value: 120, sessions: 2 }, "another joins: a new reading");
  tracker.generate({ sessionId: OTHER, phase: "streaming", outputTokensPerSecond: 80 }, 200);
  assert.deepEqual(one(tracker, 200, usage.source), { turn: 3, phase: "live", value: 130, sessions: 2 }, "the same two: an update of it");
  feed(tracker, ended(), 300);
  assert.equal(one(tracker, 300, usage.source)?.turn, 3, "one of them finishing changes the phase, not the reading");
  feed(tracker, started({ sessionId: THIRD }), 400);
  tracker.generate({ sessionId: THIRD, phase: "streaming", outputTokensPerSecond: 10 }, 400);
  assert.deepEqual(one(tracker, 400, usage.source), { turn: 5, phase: "live", value: 140, sessions: 3 }, "a third joins: a new reading again");
  tracker.generate({ sessionId: OTHER, phase: "streaming", outputTokensPerSecond: 80 }, 12_700);
  tracker.generate({ sessionId: THIRD, phase: "streaming", outputTokensPerSecond: 10 }, 12_700);
  assert.deepEqual(one(tracker, 12_700, usage.source), { turn: 6, phase: "live", value: 90, sessions: 2 }, "MAIN's figure is gone twelve seconds after it finished: a new reading");
  feed(tracker, line("turn.failed", { sessionId: THIRD, status: "cancelled" }), 12_800);
  assert.deepEqual(one(tracker, 12_800, usage.source), { turn: 2, phase: "live", value: 80 }, "one left: its reading as it is");
});

test("a conversation still warming up is left out of measured figures, and shows only while nothing is measured", () => {
  const usage = fakeUsage({}, { [MAIN]: [row(0, 1000, 2000, 50)], [OTHER]: [row(0, 1000, 2000, 70)] });
  const tracker = createTpsTracker();
  feed(tracker, started({ sessionId: OTHER, turnId: T2 }), 0);
  assert.deepEqual(one(tracker, 0, usage.source), { turn: 1, phase: "warmup", value: 70 }, "nothing measured anywhere: the warmup figure shows");
  feed(tracker, started(), 10);
  assert.deepEqual(one(tracker, 10, usage.source), { turn: 3, phase: "warmup", value: 120, sessions: 2 }, "both on their histories: added up");
  usage.rows[`${MAIN} ${T1}`] = [row(0, 1000, 2000, 100)];
  feed(tracker, requestDone(), 20);
  assert.deepEqual(one(tracker, 20, usage.source), { turn: 2, phase: "live", value: 100 }, "MAIN measured: OTHER's warmup figure would only inflate it");
  feed(tracker, ended(), 30);
  assert.equal(one(tracker, 30, usage.source)?.turn, 2, "MAIN's exact figure: still no place for a warmup one");
});

test("several conversations running with nothing to show for any are only counted; one warms up as before", () => {
  const usage = fakeUsage();
  const tracker = createTpsTracker();
  feed(tracker, started(), 0);
  assert.deepEqual(view(tracker, 0, usage.source), { reading: { turn: 1, phase: "warmup", value: null }, busy: 0, last: null }, "one conversation: warming up");
  feed(tracker, started({ sessionId: OTHER, turnId: T2 }), 10);
  assert.deepEqual(view(tracker, 10, usage.source, MAIN), { reading: null, busy: 2, last: null }, "two, neither with a figure: how many are running");
  usage.rows[`${OTHER} ${T2}`] = [row(0, 1000, 2000, 90)];
  feed(tracker, requestDone({ sessionId: OTHER, turnId: T2 }), 20);
  assert.deepEqual(view(tracker, 20, usage.source, MAIN), { reading: { turn: 2, phase: "live", value: 90 }, busy: 0, last: null }, "one of them measured: the figure is back");
});

test("a figure with a part timed from start says so; the wait for first tokens is one conversation's own", () => {
  const usage = fakeUsage({ [`${MAIN} ${T1}`]: [row(0, 1000, 2000, 50)], [`${OTHER} ${T2}`]: [row(10_000, 19_700, 20_000, 1800)] });
  const tracker = createTpsTracker();
  feed(tracker, started(), 0);
  feed(tracker, started({ sessionId: OTHER, turnId: T2 }), 0);
  feed(tracker, requestDone(), 100);
  feed(tracker, requestDone({ sessionId: OTHER, turnId: T2 }), 100);
  feed(tracker, ended(), 100);
  feed(tracker, ended({ sessionId: OTHER, turnId: T2 }), 100);
  assert.deepEqual(one(tracker, 100, usage.source), { turn: 3, phase: "final", value: 230, sessions: 2, buffered: true }, "含等待: OTHER's 180 was timed from the start of its request");
  const alone = createTpsTracker();
  feed(alone, started(), 0);
  feed(alone, requestDone(), 100);
  feed(alone, ended(), 100);
  assert.deepEqual(one(alone, 100, usage.source), { turn: 1, phase: "final", value: 50, wait: 1000 }, "one conversation: its wait for first tokens shows as before");
});

test("a new turn replaces its conversation's final figure at once; other conversations' endings pass quietly", () => {
  const usage = fakeUsage({ [`${MAIN} ${T1}`]: [row(0, 1000, 2000, 50)] });
  const tracker = createTpsTracker();
  feed(tracker, started(), 0);
  feed(tracker, started({ sessionId: OTHER, turnId: T2 }), 0);
  feed(tracker, ended({ sessionId: OTHER, turnId: T2 }), 100);
  feed(tracker, requestDone(), 2000);
  feed(tracker, ended(), 2000);
  assert.equal(one(tracker, 2000, usage.source)?.phase, "final");
  feed(tracker, started({ turnId: T2 }), 3000);
  assert.deepEqual(one(tracker, 3000, usage.source), { turn: 3, phase: "warmup", value: null });
  feed(tracker, ended({ turnId: T1 }), 3100);
  assert.equal(one(tracker, 3100, usage.source)?.turn, 3, "a late ending of the replaced turn changes nothing");
});

test("side requests start nothing; a turn already under way is followed from its next request, and stale turns are over", () => {
  const usage = fakeUsage();
  const tracker = createTpsTracker();
  feed(tracker, started(), 0);
  one(tracker, 0, usage.source);
  usage.reads.length = 0;
  feed(tracker, requestDone({}, "session_title"), 100);
  assert.deepEqual(one(tracker, 100, usage.source, MAIN), { turn: 1, phase: "warmup", value: null }, "a title request starts nothing");
  feed(tracker, requestDone({ sessionId: OTHER, turnId: T2 }), 100);
  assert.deepEqual(view(tracker, 200, usage.source, MAIN), { reading: null, busy: 2, last: null }, "two conversations, nothing measured in either: only counted");
  assert.deepEqual(usage.reads, [`recent ${OTHER}`, `turn ${OTHER} ${T2}`], "the other conversation's turn, though its start went unseen, is followed and read: it is added up");
  usage.rows[`${MAIN} ${T2}`] = [row(0, 1000, 2000, 30)];
  usage.rows[`${OTHER} ${T2}`] = [row(0, 1000, 2000, 90)];
  feed(tracker, requestDone({ turnId: T2 }), 300);
  assert.deepEqual(one(tracker, 300, usage.source, MAIN), { turn: 3, phase: "live", value: 30 }, "a new turn of MAIN whose start went unseen takes over");
  feed(tracker, requestDone({ sessionId: OTHER, turnId: T2 }), 300);
  assert.deepEqual(one(tracker, 300, usage.source, MAIN), { turn: 4, phase: "live", value: 120, sessions: 2 }, "and OTHER's figure on top: 90");
  assert.equal(one(tracker, 300 + TPS_TIMING.staleMs + 1, usage.source, MAIN), null, "turns silent for too long are over");
});

test("a turn already under way is picked up from its next request, earlier requests included", () => {
  const usage = fakeUsage({ [`${MAIN} ${T1}`]: [row(0, 1000, 3000, 300), row(4000, 5000, 7000, 100)] });
  const tracker = createTpsTracker();
  feed(tracker, firstContent(5000), 5000);
  assert.deepEqual(one(tracker, 5000, usage.source), { turn: 1, phase: "live", value: 100 }, "400 tokens over 4 s, from before joining too");
  feed(tracker, requestDone(), 7000);
  feed(tracker, ended(), 7100);
  assert.equal(one(tracker, 7100, usage.source)?.phase, "final");
  feed(tracker, requestDone({ turnId: T2 }, "session_title"), 7200);
  assert.equal(one(tracker, 7200, usage.source)?.turn, 1, "a side request starts nothing");
});

test("ZCode's streaming estimate shows live while fresh, then gives way to the measured pace or the warmup", () => {
  const usage = fakeUsage({}, { [MAIN]: [row(0, 1000, 3000, 120)] });
  const tracker = createTpsTracker();
  feed(tracker, started(), 0);
  assert.deepEqual(one(tracker, 10, usage.source), { turn: 1, phase: "warmup", value: 60 });
  tracker.generate({ sessionId: MAIN, phase: "streaming", outputTokensPerSecond: 48.2 }, 100);
  assert.deepEqual(one(tracker, 100, usage.source), { turn: 1, phase: "live", value: 48.2 }, "the estimate shows without waiting for a request to finish");
  assert.deepEqual(one(tracker, 100 + TPS_TIMING.streamingMs, usage.source), { turn: 1, phase: "live", value: 48.2 }, "fresh for two seconds");
  assert.deepEqual(one(tracker, 101 + TPS_TIMING.streamingMs, usage.source), { turn: 1, phase: "warmup", value: 60 }, "stale: back to the session's recent pace");

  usage.rows[`${MAIN} ${T1}`] = [row(100, 1100, 3100, 300)];
  feed(tracker, requestDone(), 3200);
  tracker.generate({ sessionId: MAIN, phase: "streaming", outputTokensPerSecond: 90 }, 3300);
  assert.deepEqual(one(tracker, 3300, usage.source), { turn: 1, phase: "live", value: 90 });
  assert.deepEqual(one(tracker, 3300 + TPS_TIMING.streamingMs + 1, usage.source), { turn: 1, phase: "live", value: 150 }, "stale: the pace of the requests finished so far");
});

test("only streaming estimates for a turn under way are taken", () => {
  const usage = fakeUsage();
  const tracker = createTpsTracker();
  tracker.generate({ sessionId: MAIN, phase: "streaming", outputTokensPerSecond: 120 }, 0);
  assert.equal(one(tracker, 0, usage.source), null, "no turn to show it for");
  feed(tracker, started(), 0);
  tracker.generate({ sessionId: MAIN, phase: "final", outputTokensPerSecond: 120 }, 10);
  assert.deepEqual(one(tracker, 10, usage.source), { turn: 1, phase: "warmup", value: null }, "final figures come from the rows, not here");
  for (const rate of [0, -3, Number.NaN, Number.POSITIVE_INFINITY]) tracker.generate({ sessionId: MAIN, phase: "streaming", outputTokensPerSecond: rate }, 20);
  assert.equal(one(tracker, 20, usage.source)?.phase, "warmup", "a rate that tells no speed is ignored");
  tracker.generate({ sessionId: MAIN, phase: "streaming", outputTokensPerSecond: 120 }, 30);
  assert.equal(one(tracker, 30, usage.source)?.value, 120);
  feed(tracker, ended(), 40);
  tracker.generate({ sessionId: MAIN, phase: "streaming", outputTokensPerSecond: 300 }, 50);
  assert.equal(one(tracker, 50, usage.source), null, "the turn is over: no reading, and the estimate cannot revive it");
});

test("a streaming estimate too fast to be writing is not shown", () => {
  const usage = fakeUsage();
  const tracker = createTpsTracker();
  feed(tracker, started(), 0);
  usage.rows[`${MAIN} ${T1}`] = [row(1000, 2000, 6000, 400)];
  feed(tracker, requestDone(), 6000);
  assert.deepEqual(one(tracker, 6000, usage.source), { turn: 1, phase: "live", value: 100 });
  tracker.generate({ sessionId: MAIN, phase: "streaming", outputTokensPerSecond: 900 }, 6100);
  assert.deepEqual(one(tracker, 6100, usage.source), { turn: 1, phase: "live", value: 100 }, "dropped: the finished requests' pace stands");
});

/** A `models.onDidGenerate` final, as the extension relays it (shared/link.ts). */
const official = (fields: Record<string, unknown> = {}) => ({ sessionId: MAIN, phase: "final" as const, outputTokensPerSecond: 100, requestId: "req_1", outputTokens: 400, timeToFirstTokenMs: 900, ...fields });

test("ZCode's final figures add up over the turn, with the mean wait for first tokens", () => {
  const usage = fakeUsage();
  const tracker = createTpsTracker();
  feed(tracker, started(), 0);
  tracker.generate(official({ outputTokensPerSecond: 150, outputTokens: 300, timeToFirstTokenMs: 1000 }), 10);
  tracker.generate(official({ outputTokensPerSecond: 50, requestId: "req_2", outputTokens: 100, timeToFirstTokenMs: 500 }), 20);
  assert.deepEqual(one(tracker, 20, usage.source), { turn: 1, phase: "live", value: 100 }, "400 tokens over 2 s + 2 s, not the mean of the two rates");
  feed(tracker, ended(), 30);
  assert.deepEqual(one(tracker, 30, usage.source), { turn: 1, phase: "final", value: 100, wait: 750 }, "the mean of the 1 s and 0.5 s waits");
});

test("a final too fast to be real sends the turn back to the database", () => {
  const usage = fakeUsage({ [`${MAIN} ${T1}`]: [row(0, 1000, 3000, 200)] });
  const tracker = createTpsTracker();
  feed(tracker, started(), 0);
  feed(tracker, requestDone(), 100);
  tracker.generate(official({ outputTokensPerSecond: 700, outputTokens: 700 }), 150);
  assert.deepEqual(one(tracker, 150, usage.source), { turn: 1, phase: "live", value: 100 }, "the rows decide: 200 tokens over 2 s");
  assert.ok(usage.reads.includes(`turn ${MAIN} ${T1}`), "the official figure was distrusted");
  feed(tracker, ended(), 200);
  assert.deepEqual(one(tracker, 200, usage.source), { turn: 1, phase: "final", value: 100, wait: 1000 });
});

test("a streaming estimate too fast to be real is ignored", () => {
  const usage = fakeUsage();
  const tracker = createTpsTracker();
  feed(tracker, started(), 0);
  tracker.generate({ sessionId: MAIN, phase: "streaming", outputTokensPerSecond: 601 }, 10);
  assert.deepEqual(one(tracker, 10, usage.source), { turn: 1, phase: "warmup", value: null });
  tracker.generate({ sessionId: MAIN, phase: "streaming", outputTokensPerSecond: 120 }, 20);
  assert.deepEqual(one(tracker, 20, usage.source), { turn: 1, phase: "live", value: 120 });
});

test("streaming estimates are scaled by how far ZCode's last estimate of a request missed its final", () => {
  const usage = fakeUsage();
  const tracker = createTpsTracker();
  const stream = (rate: number, requestId: string, at: number, sessionId = MAIN) => tracker.generate({ sessionId, phase: "streaming", outputTokensPerSecond: rate, requestId }, at);
  feed(tracker, started(), 0);
  stream(50, "req_1", 10);
  assert.deepEqual(one(tracker, 10, usage.source), { turn: 1, phase: "live", value: 50 }, "nothing learnt yet: shown as ZCode sent it");
  tracker.generate(official({ outputTokensPerSecond: 90 }), 20);
  stream(50, "req_2", 30);
  assert.deepEqual(one(tracker, 30, usage.source), { turn: 1, phase: "live", value: 90 }, "Chinese counted 1.8x low: scaled by 90 / 50");
  tracker.generate(official({ outputTokensPerSecond: 70, requestId: "req_2", outputTokens: 280 }), 40);
  stream(50, "req_3", 50);
  assert.equal(one(tracker, 50, usage.source)?.value, 80, "smoothed: halfway between 1.8 and 1.4");

  const other = "sess_other";
  feed(tracker, started({ sessionId: other, turnId: "turn_other" }), 60);
  stream(50, "req_9", 70, other);
  assert.deepEqual(one(tracker, 70, usage.source, other), { turn: 3, phase: "live", value: 160, sessions: 2 }, "a new session starts from the latest factor of any: 80 more, added to MAIN's 80");
});

test("a sample is bounded, only a trusted final teaches, and no estimate is scaled past the relay limit", () => {
  const usage = fakeUsage();
  const seen: TpsComparison[] = [];
  const tracker = createTpsTracker(undefined, { onCompare: (comparison) => seen.push(comparison) });
  const stream = (rate: number, requestId: string, at: number) => tracker.generate({ sessionId: MAIN, phase: "streaming", outputTokensPerSecond: rate, requestId }, at);
  feed(tracker, started(), 0);
  stream(80, "req_1", 10);
  assert.equal(one(tracker, 10, usage.source)?.value, 80, "nothing learnt yet: shown as ZCode sent it");
  tracker.generate(official({ outputTokensPerSecond: 120 }), 20);
  stream(500, "req_2", 30);
  assert.equal(one(tracker, 30, usage.source)?.value, 120, "500 x 1.5 would pass 600: dropped, the finished request's pace stands");
  stream(60, "req_3", 50);
  assert.equal(one(tracker, 50, usage.source)?.value, 90, "scaled by the 120 / 80 learnt");
  tracker.generate(official({ outputTokensPerSecond: 5000, requestId: "req_3", outputTokens: 900 }), 60);
  stream(60, "req_4", 70);
  assert.equal(one(tracker, 70, usage.source)?.value, 90, "a final too fast to trust teaches nothing");
  feed(tracker, ended(), 80);
  one(tracker, 80, usage.source);
  assert.equal(seen.at(-1)?.calibration, 1.5);

  const loud = createTpsTracker(undefined, { onCompare: (comparison) => seen.push(comparison) });
  feed(loud, started(), 0);
  loud.generate({ sessionId: MAIN, phase: "streaming", outputTokensPerSecond: 10, requestId: "req_1" }, 10);
  loud.generate(official({ outputTokensPerSecond: 590 }), 20);
  feed(loud, ended(), 25);
  one(loud, 25, usage.source);
  assert.equal(seen.at(-1)?.calibration, 10, "one sample is held to 10, so that one odd request cannot run away with it");
});

test("ZCode's estimate stands in for what has been measured only where it is of the same order", () => {
  const usage = fakeUsage();
  const tracker = createTpsTracker();
  const stream = (rate: number, requestId: string, at: number) => tracker.generate({ sessionId: MAIN, phase: "streaming", outputTokensPerSecond: rate, requestId }, at);
  feed(tracker, started(), 0);
  stream(80, "req_1", 10);
  assert.deepEqual(one(tracker, 10, usage.source), { turn: 1, phase: "live", value: 80 }, "nothing measured yet: shown as ZCode sent it");
  tracker.generate(official({ outputTokensPerSecond: 100 }), 20);
  stream(120, "req_2", 30);
  assert.equal(one(tracker, 32, usage.source)?.value, 150, "the finished request made 100: half again more is still its order, shown (120 x the 100 / 80 learnt)");
  stream(32, "req_3", 40);
  assert.equal(one(tracker, 42, usage.source)?.value, 100, "under half of it: a stall, or text that stood for little of the request; the measured pace stands");
  stream(300, "req_4", 50);
  assert.equal(one(tracker, 52, usage.source)?.value, 100, "and over twice it: a burst; the measured pace stands");
  stream(160, "req_5", 60);
  assert.equal(one(tracker, 62, usage.source)?.value, 200, "twice it exactly: still shown");

  // Before any request of the turn has finished, nothing holds it (this conversation's last figure was 100):
  // the conversation may have changed model for this turn.
  feed(tracker, ended(), 70);
  one(tracker, 70, usage.source);
  feed(tracker, started({ turnId: T2 }), 80);
  stream(300, "req_9", 85);
  assert.equal(one(tracker, 87, usage.source)?.value, 375, "a turn on a model three times as fast is not held against the last figure");
  tracker.generate(official({ outputTokensPerSecond: 350, requestId: "req_9" }), 90);
  stream(32, "req_10", 95);
  assert.equal(one(tracker, 97, usage.source)?.value, 350, "once one of the turn's own requests has finished, its pace is what holds it");
});

test("each finished turn shown with ZCode's figure is compared with the database's once", () => {
  const usage = fakeUsage({ [`${MAIN} ${T1}`]: [row(0, 1000, 5000, 400)] });
  const seen: TpsComparison[] = [];
  const tracker = createTpsTracker(undefined, { onCompare: (comparison) => seen.push(comparison) });
  feed(tracker, started(), 0);
  tracker.generate({ sessionId: MAIN, phase: "streaming", outputTokensPerSecond: 50, requestId: "req_1" }, 10);
  one(tracker, 15, usage.source);
  tracker.generate(official(), 20);
  one(tracker, 20, usage.source);
  assert.equal(seen.length, 0, "not while the turn runs");
  feed(tracker, ended(), 30);
  one(tracker, 30, usage.source);
  one(tracker, 40, usage.source);
  assert.deepEqual(seen, [{ sessionId: MAIN, turnId: T1, official: 100, database: 100, databaseBuffered: false, requests: 1, peak: 100, calibration: 2, live: { value: 100, from: "requests" } }], "the last estimate shown: the finished request's pace, after the streaming one");

  const broken = fakeUsage();
  broken.source.turn = () => { throw new Error("database is locked"); };
  const quiet: TpsComparison[] = [];
  const again = createTpsTracker(undefined, { onCompare: (comparison) => quiet.push(comparison) });
  feed(again, started(), 0);
  again.generate(official(), 10);
  feed(again, ended(), 20);
  assert.deepEqual(one(again, 20, broken.source), { turn: 1, phase: "final", value: 100, wait: 900 }, "an unreadable database never costs the reading");
  assert.equal(quiet[0]?.database, null);
  assert.equal(quiet[0]?.live, null, "never shown while it ran: no estimate to compare");

  const streamed: TpsComparison[] = [];
  const third = createTpsTracker(undefined, { onCompare: (comparison) => streamed.push(comparison) });
  feed(third, started(), 0);
  third.generate({ sessionId: MAIN, phase: "streaming", outputTokensPerSecond: 50, requestId: "req_1" }, 10);
  one(third, 10, usage.source);
  third.generate(official(), 20);
  feed(third, ended(), 20);
  one(third, 20, usage.source);
  assert.deepEqual(streamed[0]?.live, { value: 50, from: "streaming" }, "the turn ended while the streaming estimate was up");
});

test("a final that arrives after the log closed the turn still counts", () => {
  const usage = fakeUsage();
  const tracker = createTpsTracker();
  feed(tracker, started(), 0);
  feed(tracker, requestDone(), 100);
  feed(tracker, ended(), 200);
  tracker.generate(official({ outputTokensPerSecond: 100, outputTokens: 400, timeToFirstTokenMs: 800 }), 300);
  assert.deepEqual(one(tracker, 300, usage.source), { turn: 1, phase: "final", value: 100, wait: 800 });
});

test("with official figures the turn's rows are not read", () => {
  const usage = fakeUsage({ [`${MAIN} ${T1}`]: [row(0, 1000, 5000, 50)] });
  const tracker = createTpsTracker();
  feed(tracker, started(), 0);
  feed(tracker, requestDone(), 100);
  tracker.generate(official(), 150);
  assert.deepEqual(one(tracker, 150, usage.source), { turn: 1, phase: "live", value: 100 });
  feed(tracker, ended(), 200);
  assert.deepEqual(one(tracker, 200, usage.source), { turn: 1, phase: "final", value: 100, wait: 900 });
  assert.deepEqual(usage.reads.filter((read) => read.startsWith("turn ")), [], "the rows would say 10");
});

test("the next turn warms up on the official figure, without reading recent rows", () => {
  const usage = fakeUsage();
  const tracker = createTpsTracker();
  feed(tracker, started(), 0);
  tracker.generate(official(), 10);
  feed(tracker, ended(), 20);
  assert.equal(one(tracker, 20, usage.source)?.value, 100);
  usage.reads.length = 0;
  feed(tracker, started({ turnId: T2 }), 30);
  assert.deepEqual(one(tracker, 30, usage.source), { turn: 2, phase: "warmup", value: 100 }, "the exact figure of the previous turn");
  assert.ok(!usage.reads.some((read) => read.startsWith("recent ")), "recent rows are not read again");
});

test("once any metrics have come, an unreadable database no longer fails the reading", () => {
  const tracker = createTpsTracker();
  feed(tracker, started(), 0);
  tracker.generate(official(), 10);
  let attempts = 0;
  const broken: UsageSource = {
    turn: () => { attempts++; throw new Error("database is locked"); },
    recent: () => { attempts++; throw new Error("database is locked"); },
  };
  assert.deepEqual(one(tracker, 10, broken), { turn: 1, phase: "live", value: 100 }, "official figures need no rows");
  feed(tracker, started({ turnId: T2 }), 20);
  assert.deepEqual(one(tracker, 20, broken), { turn: 2, phase: "warmup", value: null }, "no prior and no rows: nothing, not an error");
  assert.ok(attempts >= 2, "the reads were tried, their failure swallowed");
});

test("a database that cannot be read is retried on the next poll", () => {
  let broken = true;
  const source: UsageSource = {
    turn: () => { if (broken) throw new Error("no such table: model_usage"); return [row(0, 1000, 2000, 40)]; },
    recent: () => { if (broken) throw new Error("no such table: model_usage"); return []; },
  };
  const tracker = createTpsTracker();
  feed(tracker, started(), 0);
  assert.throws(() => one(tracker, 0, source), /model_usage/);
  broken = false;
  assert.deepEqual(one(tracker, 10, source), { turn: 1, phase: "live", value: 40 });
});

test("readings compare to the tenth shown and decode only in their own shape", () => {
  assert.ok(sameTps({ turn: 1, phase: "live", value: 48.31 }, { turn: 1, phase: "live", value: 48.34 }));
  assert.ok(!sameTps({ turn: 1, phase: "live", value: 48.3 }, { turn: 1, phase: "final", value: 48.3 }));
  assert.ok(!sameTps({ turn: 1, phase: "live", value: 48.3 }, null));
  assert.ok(sameTps(null, null));
  assert.deepEqual(decodeTps({ turn: 2, phase: "warmup", value: null }), { turn: 2, phase: "warmup", value: null });
  const pair: PetTps = { turn: 3, phase: "live", value: 140, sessions: 2 };
  assert.deepEqual(decodeTps(pair), pair, "how many conversations are in it comes through");
  assert.ok(!sameTps(pair, { ...pair, sessions: 3 }), "and tells one reading from another");
  for (const sessions of [1, 0, 2.5, "2"]) assert.deepEqual(decodeTps({ ...pair, sessions }), { turn: 3, phase: "live", value: 140 }, "several conversations or none: an odd count is dropped");
  for (const bad of [null, "fast", { turn: "2", phase: "live", value: 1 }, { turn: 2, phase: "racing", value: 1 }, { turn: 2, phase: "live", value: -1 }, { turn: 2, phase: "live" }]) assert.equal(decodeTps(bad), null);
  const reading: PetTps = { turn: 1, phase: "live", value: 48 };
  assert.deepEqual(decodeView({ reading, busy: 0, last: null }), { reading, busy: 0, last: null });
  assert.deepEqual(decodeView({ reading: "x", busy: 2.5, last: { ...reading, phase: "final" } }), { reading: null, busy: 0, last: { ...reading, phase: "final" } }, "each part on its own");
  assert.equal(decodeView(null), null);
  assert.ok(sameView({ reading: null, busy: 2, last: null }, { reading: null, busy: 2, last: null }));
  assert.ok(!sameView({ reading: null, busy: 2, last: null }, { reading: null, busy: 3, last: null }));
  assert.ok(!sameView({ reading: null, busy: 0, last: null }, { reading: null, busy: 0, last: reading }));
});

/** The columns of ZCode's `model_usage` the reader touches, plus enough of the rest to look real. */
function usageDb(file: string) {
  const db = new sqlite!.DatabaseSync(file);
  db.exec("pragma journal_mode = wal");
  db.exec(`create table model_usage (id text primary key, session_id text not null, turn_id text, query_source text not null, model_id text not null,
    status text not null, started_at integer not null, first_token_at integer, completed_at integer, output_tokens integer not null default 0, input_tokens integer not null default 0)`);
  db.exec("create index model_usage_session_turn_idx on model_usage(session_id, turn_id)");
  db.exec("create index model_usage_query_source_idx on model_usage(query_source)");
  const insert = db.prepare("insert into model_usage values (?, ?, ?, ?, 'GLM-5.3', 'completed', ?, ?, ?, ?, 90000)");
  let id = 0;
  return { db, add: (sessionId: string, turnId: string, querySource: string, r: UsageRow) => insert.run(`u${++id}`, sessionId, turnId, querySource, r.startedAt, r.firstTokenAt, r.completedAt, r.outputTokens) };
}

test("the reader finds a turn's main-session rows, and recent ones of the session or else of any session", needsSqlite, () => {
  const dir = mkdtempSync(join(tmpdir(), "zc-pet-usage-"));
  const file = join(dir, "db.sqlite");
  const { db, add } = usageDb(file);
  add(MAIN, T1, "main_turn", row(0, 1000, 3000, 300));
  add(MAIN, T1, "main_turn", row(4000, null, 5000, 50));
  add(MAIN, T1, "session_title", row(0, 100, 200, 9));
  add(MAIN, T2, "main_turn", row(9000, 9500, 9900, 20));
  add(OTHER, T2, "main_turn", row(8000, 8100, 8200, 30));
  const reader = createUsageReader(file);
  assert.deepEqual(reader.turn(MAIN, T1), [row(0, 1000, 3000, 300), row(4000, null, 5000, 50)]);
  assert.deepEqual(reader.recent(MAIN), [row(9000, 9500, 9900, 20), row(0, 1000, 3000, 300)], "newest first, timed rows only");
  assert.deepEqual(reader.recent("sess_new"), [row(9000, 9500, 9900, 20), row(8000, 8100, 8200, 30), row(0, 1000, 3000, 300)]);
  assert.ok(existsSync(`${file}-wal`), "ZCode's write-ahead log is left alone: never checkpointed or removed");
  db.close();
});

test("an unreadable database throws, pauses reads for a while and creates nothing", needsSqlite, () => {
  const dir = mkdtempSync(join(tmpdir(), "zc-pet-usage-"));
  let clock = 0;
  const reader = createUsageReader(join(dir, "db.sqlite"), () => clock);
  assert.throws(() => reader.turn(MAIN, T1));
  assert.deepEqual(readdirSync(dir), [], "read-only: no database is created");
  const { db, add } = usageDb(join(dir, "db.sqlite"));
  add(MAIN, T1, "main_turn", row(0, 1000, 3000, 300));
  assert.throws(() => reader.turn(MAIN, T1), "still paused");
  clock += 10_000;
  assert.equal(reader.turn(MAIN, T1).length, 1);
  db.close();

  const other = mkdtempSync(join(tmpdir(), "zc-pet-usage-"));
  new sqlite!.DatabaseSync(join(other, "db.sqlite")).close();
  assert.throws(() => createUsageReader(join(other, "db.sqlite")).turn(MAIN, T1), /model_usage/, "a ZCode from before the usage table");
});

test("the database lives where ZCode keeps it, unless ZCode was told otherwise", () => {
  assert.match(zcodeUsageDb({}), /[\\/]\.zcode[\\/]cli[\\/]db[\\/]db\.sqlite$/);
  assert.equal(zcodeUsageDb({ ZCODE_SESSION_DB_PATH: "/data/zc.sqlite" }), "/data/zc.sqlite");
  assert.equal(zcodeUsageDb({ ZCODE_SESSION_DB: "~/zc.sqlite" }), join(homedir(), "zc.sqlite"));
});

test("the service reads usage only with the readout on, and pushes readings as they change", () => {
  const dir = mkdtempSync(join(tmpdir(), "zc-pet-service-"));
  const file = zcodeLogFile(dir, new Date());
  writeFileSync(file, "");
  const sent: PetPayload[] = [];
  let clock = 0;
  const assets = { image: "file:///a.png", sounds: { duck: { press: "file:///1", release: "file:///2" }, fx1: { press: "file:///3", release: "file:///4" } } };
  const usage = fakeUsage({}, { [MAIN]: [row(0, 1000, 2000, 70)] });
  const logs: string[] = [];
  const service = createPetService({ assets, logDir: dir, usage: usage.source, pages: () => [{ id: "w", shows: true }], send: (_page, payload) => sent.push(payload), log: (message) => logs.push(message), pollMs: 60_000, now: () => clock });
  const tick = () => service.refresh();

  service.configure(resolvePet({ enabled: true, tps: false }));
  appendFileSync(file, `${started()}\n`);
  tick();
  assert.deepEqual(usage.reads, [], "readout off: ZCode's database is never opened");
  assert.equal(sent.at(-1)?.tps, null);

  service.configure(resolvePet({ enabled: true }));
  tick();
  assert.deepEqual(sent.at(-1)?.tps?.reading, { turn: 1, phase: "warmup", value: 70 }, "turned on mid-turn, it still knows the turn");
  const count = sent.length;
  tick();
  assert.equal(sent.length, count, "an unchanged reading sends nothing");

  usage.rows[`${MAIN} ${T1}`] = [row(100, 1100, 3100, 100)];
  appendFileSync(file, `${requestDone()}\n${ended()}\n`);
  clock += PET_TIMING.holdMs;
  tick();
  assert.deepEqual([sent.at(-1)?.mood, sent.at(-1)?.tps?.reading], ["done", { turn: 1, phase: "final", value: 50, wait: 1000 }]);

  usage.source.recent = () => { throw new Error("database is locked"); };
  appendFileSync(file, `${started({ turnId: T2 })}\n`);
  clock += PET_TIMING.holdMs;
  tick();
  tick();
  assert.equal(sent.at(-1)?.tps, null, "a failed read shows nothing rather than an old figure");
  assert.equal(sent.at(-1)?.mood, "thinking", "and the mood carries on");
  assert.deepEqual(logs, ["pet speed readout unavailable: Error: database is locked"], "logged once");
});

test("an official streaming estimate shows live at the next refresh", () => {
  const dir = mkdtempSync(join(tmpdir(), "zc-pet-service-"));
  const file = zcodeLogFile(dir, new Date());
  writeFileSync(file, "");
  const sent: PetPayload[] = [];
  let clock = 0;
  const assets = { image: "file:///a.png", sounds: { duck: { press: "file:///1", release: "file:///2" }, fx1: { press: "file:///3", release: "file:///4" } } };
  const usage = fakeUsage({}, { [MAIN]: [row(0, 1000, 2000, 70)] });
  const service = createPetService({ assets, logDir: dir, usage: usage.source, pages: () => [{ id: "w", shows: true }], send: (_page, payload) => sent.push(payload), log: () => assert.fail("no failure"), pollMs: 60_000, now: () => clock });
  service.configure(resolvePet({ enabled: true }));
  appendFileSync(file, `${started()}\n`);
  clock += 10;
  service.refresh();
  assert.deepEqual(sent.at(-1)?.tps?.reading, { turn: 1, phase: "warmup", value: 70 });
  service.generate({ sessionId: MAIN, phase: "streaming", outputTokensPerSecond: 48.2 });
  service.refresh();
  assert.deepEqual(sent.at(-1)?.tps?.reading, { turn: 1, phase: "live", value: 48.2 }, "shown without waiting for a request to finish");
});

test("the meter's tiers follow how fast models really write, and figures show the precision they have", () => {
  // GLM-5.3 writes around 80–120, Claude Opus 100–200, DeepSeek V4 Flash 160–210, Haiku and GLM-5.3 highspeed 300–450.
  assert.deepEqual([0, 39.9, 40, 80, 150, 300, 1000].map(speedTier), [0, 0, 1, 2, 3, 4, 5]);
  assert.deepEqual([formatTps(48.26, "live"), formatTps(9.44, "warmup"), formatTps(48.26, "final"), formatTps(143.2, "final")], ["48", "9.4", "48.3", "143"]);
});

/** Three conversations: MAIN started first, OTHER and THIRD later; rows for each turn. */
function three() {
  const usage = fakeUsage(
    { [`${MAIN} ${T1}`]: [row(0, 1000, 2000, 50)], [`${OTHER} ${T2}`]: [row(0, 1000, 2000, 90)], [`${THIRD} ${T2}`]: [row(0, 1000, 2000, 120)] },
  );
  const tracker = createTpsTracker();
  feed(tracker, started(), 0);
  feed(tracker, started({ sessionId: OTHER, turnId: T2 }), 10);
  feed(tracker, requestDone(), 2000);
  feed(tracker, requestDone({ sessionId: OTHER, turnId: T2 }), 2000);
  return { usage, tracker, THIRD };
}

test("every window shows the same figure: all the conversations running, added up", () => {
  const { usage, tracker } = three();
  const shown = tracker.readings(2000, usage.source, [{ id: "a", viewing: MAIN }, { id: "b", viewing: OTHER }, { id: "c" }]);
  const total = { reading: { turn: 3, phase: "live", value: 140, sessions: 2 }, busy: 0, last: null };
  assert.deepEqual([shown.get("a"), shown.get("b"), shown.get("c")], [total, total, total], "whichever each has open, or none");
});

test("an open conversation with nothing running adds nothing; ZCode's start page shows the same figure", () => {
  const { usage, tracker, THIRD } = three();
  const total = { reading: { turn: 3, phase: "live", value: 140, sessions: 2 }, busy: 0, last: null };
  assert.deepEqual(view(tracker, 2000, usage.source, THIRD), total, "idle conversation");
  assert.deepEqual(view(tracker, 2000, usage.source, null), total, "ZCode's start page");
  usage.reads.length = 0;
  feed(tracker, started({ sessionId: THIRD }), 2100);
  assert.deepEqual(view(tracker, 2100, usage.source, THIRD), total, "it starts a turn: nothing of it is measured yet, so it adds nothing");
  assert.deepEqual(usage.reads, [`recent ${THIRD}`, `turn ${THIRD} ${T1}`], "only its own rows are read for it");
});

test("a conversation that finishes stays in the figure for twelve seconds; the pointer brings back the focused one's own", () => {
  const { usage, tracker } = three();
  const total = { turn: 3, phase: "live", value: 140, sessions: 2 };
  assert.deepEqual(one(tracker, 2000, usage.source, MAIN), total);
  assert.deepEqual(one(tracker, 2000, usage.source, OTHER), total, "switching changes nothing in the bubble");
  assert.equal(view(tracker, 2000, usage.source, OTHER).last, null, "nothing finished yet to bring back");
  feed(tracker, ended({ sessionId: OTHER, turnId: T2 }), 3000);
  assert.deepEqual(view(tracker, 3000, usage.source, OTHER), { reading: total, busy: 0, last: { turn: 2, phase: "final", value: 90, wait: 1000 } }, "still live while MAIN writes; OTHER's exact figure is the pointer's");
  assert.equal(view(tracker, 3000, usage.source, MAIN).last, null, "the pointer brings back the conversation focused, not any other's");
  assert.deepEqual(view(tracker, 3000 + TPS_TIMING.finalMs, usage.source, OTHER), { reading: { turn: 1, phase: "live", value: 50 }, busy: 0, last: { turn: 2, phase: "final", value: 90, wait: 1000 } }, "twelve seconds later OTHER's figure is gone: MAIN's alone");
});

test("a conversation stopped before writing anything leaves the figure, and has none for the pointer", () => {
  const { usage, tracker } = three();
  usage.rows[`${OTHER} ${T2}`] = [];
  feed(tracker, line("turn.failed", { sessionId: OTHER, turnId: T2, status: "cancelled" }), 2500);
  assert.deepEqual(view(tracker, 2500, usage.source, OTHER), { reading: { turn: 1, phase: "live", value: 50 }, busy: 0, last: null }, "MAIN's alone: nothing of OTHER's to add");
});

test("every turn followed is read, whichever conversation the viewer has open; pages that hide the pet read nothing", () => {
  const { usage, tracker } = three();
  tracker.readings(2000, usage.source, [{ id: "a", viewing: OTHER }]);
  assert.deepEqual(usage.reads, [`recent ${MAIN}`, `turn ${MAIN} ${T1}`, `recent ${OTHER}`, `turn ${OTHER} ${T2}`], "MAIN too: it is added up");
  usage.reads.length = 0;
  assert.equal(tracker.readings(2000, usage.source, []).size, 0);
  assert.deepEqual(usage.reads, []);
});

test("a conversation that finished keeps its exact figure for the pointer, in memory", () => {
  const { usage, tracker } = three();
  feed(tracker, ended(), 2500);
  assert.deepEqual(one(tracker, 2500, usage.source), { turn: 3, phase: "live", value: 140, sessions: 2 }, "finished, it stays in the figure while OTHER writes");
  usage.reads.length = 0;
  assert.equal(view(tracker, 2600, usage.source, OTHER).last, null, "OTHER has finished nothing");
  assert.deepEqual(usage.reads, [], "MAIN's rows were read once, as it finished");
  const later = 2500 + TPS_TIMING.finalMs;
  assert.deepEqual(view(tracker, later, usage.source, MAIN), { reading: { turn: 2, phase: "live", value: 90 }, busy: 0, last: { turn: 1, phase: "final", value: 50, wait: 1000 } }, "twelve seconds on it is out of the figure, but the pointer brings it back");
  feed(tracker, started(), later + 10);
  assert.equal(view(tracker, later + 10, usage.source, MAIN).last?.turn, 1, "kept while the next turn runs");
  const quiet = fakeUsage();
  const unknown = createTpsTracker();
  feed(unknown, started(), 0);
  feed(unknown, ended(), 10);
  assert.equal(one(unknown, 20, quiet.source), null, "nothing was written: no figure");
  assert.equal(view(unknown, 20 + TPS_TIMING.finalMs, quiet.source).last, null, "without word from ZCode there is no conversation to recall for");
});

test("the service sends every page the same figure, and none to pages that hide the pet", () => {
  const dir = mkdtempSync(join(tmpdir(), "zc-pet-service-"));
  const file = zcodeLogFile(dir, new Date());
  writeFileSync(file, "");
  const assets = { image: "file:///a.png", sounds: { duck: { press: "file:///1", release: "file:///2" }, fx1: { press: "file:///3", release: "file:///4" } } };
  const usage = fakeUsage({ [`${MAIN} ${T1}`]: [row(0, 1000, 2000, 50)], [`${OTHER} ${T2}`]: [row(0, 1000, 2000, 90)] });
  let pages: PetPage[] = [{ id: "a", shows: true, viewing: MAIN }, { id: "b", shows: true, viewing: OTHER }];
  const sent: Array<[string, PetPayload]> = [];
  const service = createPetService({ assets, logDir: dir, usage: usage.source, pages: () => pages, send: (page, payload) => sent.push([page, payload]), log: () => assert.fail("no failure"), pollMs: 60_000 });
  service.configure(resolvePet({ enabled: true }));
  appendFileSync(file, `${started()}\n${started({ sessionId: OTHER, turnId: T2 })}\n${requestDone()}\n${requestDone({ sessionId: OTHER, turnId: T2 })}\n`);
  service.refresh();
  const total = { turn: 3, phase: "live", value: 140, sessions: 2 };
  assert.deepEqual([service.payload("a").tps, service.payload("b").tps], [{ reading: total, busy: 0, last: null }, { reading: total, busy: 0, last: null }]);
  sent.length = 0;
  pages = [{ id: "a", shows: true, viewing: OTHER }, { id: "b", shows: true, viewing: OTHER }];
  service.refresh();
  assert.deepEqual(sent, [], "switching conversations sends nothing: the figure is the same, and neither has finished a turn to recall");
  pages = [{ id: "a", shows: false, viewing: OTHER }, { id: "desktop", shows: true, viewing: MAIN }];
  service.refresh();
  assert.deepEqual([service.payload("a").tps, service.payload("desktop").tps?.reading], [null, total], "desktop mode: the window's pet hides, the desktop one shows the same figure");
  assert.equal(service.payload("b").tps, null, "a closed page is forgotten");
});

test("a request too fast to have been seen writing is left out; with nothing left, the turn is timed from start", () => {
  // Claude Opus, thinking without streaming the thought: 358 output tokens, the visible tail of
  // them in the last 145 ms after a 15.9 s wait. Taken at its word: 2469 tokens per second.
  const hidden = row(0, 15_892, 16_037, 358);
  const writing = row(20_000, 21_000, 28_700, 1053);
  assert.deepEqual(measurePace([writing, hidden]), { value: 1053 * 1000 / 7700, buffered: false, wait: 1000 }, "the request seen writing alone");
  assert.deepEqual(measurePace([hidden]), { value: 358 * 1000 / 16_037, buffered: true, wait: null }, "nothing else: from start, waiting included");
  // A relay that flushed 1800 tokens 300 ms before the end of a 10 s request: the same.
  assert.deepEqual(measurePace([row(10_000, 19_700, 20_000, 1800)]), { value: 180, buffered: true, wait: null });
  assert.equal(pace([row(0, 1000, 3000, 1200)]), 600, "600 itself is believed");
  assert.equal(pace([row(0, null, 4000, 400)]), null, "a request without a first token is still left out, not timed from start");
  assert.equal(pace([row(0, null, 4000, 400), hidden]), (400 + 358) * 1000 / (4000 + 16_037), "unless the turn is timed from start anyway");
});

test("a turn not seen writing shows a believable figure, and its next warmup leaves those requests out", () => {
  const usage = fakeUsage({}, { [MAIN]: [row(0, 9700, 10_000, 1500), row(20_000, 21_000, 25_000, 400)] });
  const tracker = createTpsTracker();
  feed(tracker, started(), 0);
  assert.equal(one(tracker, 0, usage.source)?.value, 100, "the history's 5000/s request is not counted");
  usage.rows[`${MAIN} ${T1}`] = [row(1000, 5900, 6000, 600), row(6100, 9900, 10_000, 400)];
  feed(tracker, requestDone(), 6000);
  feed(tracker, requestDone(), 10_000);
  feed(tracker, ended(), 10_000);
  assert.deepEqual(one(tracker, 10_000, usage.source), { turn: 1, phase: "final", value: 1000 * 1000 / 8900, buffered: true }, "from start; no wait of its own to show");
});

test("ZCode's figures for requests too fast to be writing are left out, the rest still count", () => {
  const usage = fakeUsage({ [`${MAIN} ${T1}`]: [row(0, 15_892, 16_037, 358)] });
  const tracker = createTpsTracker();
  feed(tracker, started(), 0);
  tracker.generate(official({ requestId: "req_1", outputTokensPerSecond: 100, outputTokens: 400 }), 10);
  tracker.generate(official({ requestId: "req_2", outputTokensPerSecond: 2469, outputTokens: 358 }), 20);
  feed(tracker, ended(), 30);
  assert.equal(one(tracker, 30, usage.source)?.value, 100, "req_2 is left out");
  const alone = createTpsTracker();
  feed(alone, started(), 0);
  alone.generate(official({ requestId: "req_2", outputTokensPerSecond: 2469, outputTokens: 358 }), 20);
  feed(alone, requestDone(), 25);
  feed(alone, ended(), 30);
  assert.deepEqual(one(alone, 30, usage.source), { turn: 1, phase: "final", value: 358 * 1000 / 16_037, buffered: true }, "nothing left: the rows decide, from start");
});

test("the final figure carries the turn's wait for first tokens; decoded only when plausible", () => {
  assert.deepEqual(measurePace([row(0, 2000, 6000, 400), row(7000, 7500, 9500, 200)]), { value: 100, buffered: false, wait: 1250 });
  assert.equal(measurePace([row(0, null, 4000, 400)]).wait, null, "nothing timed, nothing to say");
  const base = { turn: 1, phase: "final", value: 48 };
  assert.equal(decodeTps({ ...base, wait: 2300 })?.wait, 2300);
  assert.equal(decodeTps({ ...base, wait: -1 })?.wait, undefined);
  assert.equal(decodeTps({ ...base, wait: "2s" })?.wait, undefined);
  assert.deepEqual(decodeTps({ ...base, wait: 2300, buffered: true }), { ...base, buffered: true }, "a buffered figure has no wait to show");
  assert.ok(!sameTps({ ...base, wait: 2300 } as PetTps, { ...base, wait: 2600 } as PetTps));
  assert.ok(sameTps({ ...base, wait: 2310 } as PetTps, { ...base, wait: 2340 } as PetTps), "the bubble shows tenths of a second");
});
