import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createLogTail, zcodeLogDir, zcodeLogFile } from "../src/app/pet-log.ts";
import { createPetService, type PetPage } from "../src/app/pet-service.ts";
import { decodePet, encodePet, parsePetPatch, resolvePet, sameCounts, type PetPayload } from "../src/shared/pet.ts";
import { createMoodStabilizer, createPetTracker, parseHookEvent, parseLogLine, PET_TIMING, PROMPT_SHOWN, promptKind, TOOL_OFFERED, type PetPrompt } from "../src/shared/pet-state.ts";

const MAIN = "sess_143ad587-8312-4016-b752-befbcc65d8df";
const AGENT = "agent_e8e21487-0a8c-461a-b387-3c47da3edb48";
const PERM = "perm_1e0bb7fa-6c3e-4e1f-8c33-69096d995186";

/** Shaped like ZCode 3.14.4's ~/.zcode/cli/log lines, trimmed to the fields that matter. */
function line(event: string, fields: Record<string, unknown> = {}, context: Record<string, unknown> = {}): string {
  return JSON.stringify({ timestamp: "2026-10-06T09:39:43.978Z", level: "info", event, module: "core.runtime", sessionId: MAIN, turnId: "turn_1", ...fields, context: { turnNumber: 0, ...context } });
}
const tool = (event: string, id: string, toolName: string, extra: Record<string, unknown> = {}) =>
  line(event, { toolCallId: id, status: event.split(".").at(-1), ...extra }, { querySource: "main_turn", toolName });
const resolved = (requestId: string, decision = "allow", fields: Record<string, unknown> = {}) =>
  line("tool.permission.resolved", { toolCallId: "toolu_q", status: decision === "deny" ? "failed" : "completed", ...fields }, { querySource: "main_turn", toolName: "Bash", decision, requestId });
/** ZCode's PermissionRequest hook stdin: the interaction id, and the tool call it is about. */
const permission = (requestId: string, toolCallId?: string, sessionId = MAIN) =>
  ({ hook_event_name: "PermissionRequest", session_id: sessionId, tool_name: "Bash", requestId, ...(toolCallId ? { tool_use_id: toolCallId } : {}) });
/** ZCode's PreToolUse hook of the question tool, which asks the user in every mode of ZCode's. */
const question = (toolCallId: string, sessionId = MAIN) =>
  ({ hook_event_name: "PreToolUse", session_id: sessionId, tool_name: "AskUserQuestion", tool_use_id: toolCallId });
/** ZCode's PreToolUse hook of Bash: only says a command is about to run; whether a card comes up for it, the log tells. */
const offer = (toolCallId: string, sessionId = MAIN) =>
  ({ hook_event_name: "PreToolUse", session_id: sessionId, tool_name: "Bash", tool_use_id: toolCallId, permission_mode: "guarded", tool_input: { command: "rm -rf build" } });

function run(lines: string[], start = 0) {
  const tracker = createPetTracker();
  let now = start;
  for (const text of lines) {
    const event = parseLogLine(text);
    if (event) tracker.ingest(event, now);
    now += 10;
  }
  const show = (payload: unknown, at = now) => {
    const event = parseHookEvent(payload);
    assert.ok(event, JSON.stringify(payload));
    tracker.ingest(event, at);
  };
  const feed = (text: string, at = now) => {
    const event = parseLogLine(text);
    assert.ok(event, text);
    tracker.ingest(event, at);
  };
  return { tracker, now, show, feed };
}

test("log lines become events; noise and broken lines are skipped", () => {
  assert.deepEqual(parseLogLine(tool("tool.call.started", "toolu_1", "Read")), {
    event: "tool.call.started", sessionId: MAIN, toolCallId: "toolu_1", status: "started", agentId: undefined, parentSessionId: undefined, querySource: "main_turn", requestId: undefined,
  });
  assert.equal(parseLogLine(resolved(PERM))?.requestId, PERM);
  assert.equal(parseLogLine(line("tool.permission.denied", { toolCallId: "toolu_1", level: "warn" }, { toolName: "Bash" }))?.event, "tool.permission.denied", "a call refused by a rule before any card ends what was told of it");
  assert.equal(parseLogLine(line("session.event.persistence.started")), null);
  assert.equal(parseLogLine(line("model.request.completed", {}, { toolCallCount: 1 })), null);
  assert.equal(parseLogLine('{"event":"turn.started","sessionId":'), null);
  assert.equal(parseLogLine(JSON.stringify({ event: "turn.started" })), null);
});

test("approval cards and the question tool's PreToolUse count as prompts; another tool's PreToolUse only offers a call", () => {
  assert.equal(PROMPT_SHOWN, "pet.prompt.shown");
  assert.equal(TOOL_OFFERED, "pet.tool.offered");
  const bash: PetPrompt = { kind: "permission", tool: "Bash" };
  assert.deepEqual(parseHookEvent(permission(PERM)), { event: PROMPT_SHOWN, sessionId: MAIN, requestId: PERM, toolCallId: undefined, prompt: bash });
  assert.deepEqual(parseHookEvent(permission(PERM, "toolu_9")), { event: PROMPT_SHOWN, sessionId: MAIN, requestId: PERM, toolCallId: "toolu_9", prompt: bash });
  assert.deepEqual(parseHookEvent({ hook_event_name: "PermissionRequest", session_id: MAIN, tool_use_id: "toolu_9" }), {
    event: PROMPT_SHOWN, sessionId: MAIN, requestId: "tool_toolu_9", toolCallId: "toolu_9", prompt: { kind: "permission", tool: "" },
  }, "a permission card without an interaction id is keyed by its tool call");
  assert.deepEqual(parseHookEvent(question("toolu_q")), { event: PROMPT_SHOWN, sessionId: MAIN, requestId: "ask_toolu_q", toolCallId: "toolu_q", prompt: { kind: "question", tool: "AskUserQuestion" } });
  assert.deepEqual(parseHookEvent(offer("toolu_9")), { event: TOOL_OFFERED, sessionId: MAIN, toolCallId: "toolu_9", tool: "Bash" }, "a command about to run: in guarded mode its confirmation is told of by no other hook");
  assert.deepEqual(parseHookEvent({ hook_event_name: "PreToolUse", session_id: MAIN, tool_use_id: "toolu_8" }), { event: TOOL_OFFERED, sessionId: MAIN, toolCallId: "toolu_8", tool: "" }, "a call that does not say its tool");
  for (const other of [
    { hook_event_name: "PostToolUse", session_id: MAIN, tool_name: "AskUserQuestion", tool_use_id: "toolu_q" },
    { hook_event_name: "PreToolUse", session_id: MAIN, tool_name: "Bash" },
    { hook_event_name: "PreToolUse", session_id: MAIN, tool_name: "AskUserQuestion" },
    { hook_event_name: "PermissionRequest", session_id: MAIN },
  ]) assert.equal(parseHookEvent(other), null);
  for (const bad of [null, "x", [], {}, { hook_event_name: "PermissionRequest", session_id: "" }, { hook_event_name: "PermissionRequest", requestId: PERM }]) {
    assert.equal(parseHookEvent(bad), null);
  }
});

test("a card keeps only what it is, its kind and its tool: never the command, the file or the question on it", () => {
  const prompt = (payload: unknown) => parseHookEvent(payload)?.prompt;
  const bash = { ...permission(PERM, "tool_1"), cwd: "/w", permission_mode: "build", riskLevel: "high",
    tool_input: { command: "rm  -rf\n\tdrafts/x.ts &&\n  git status", description: "clean" } };
  assert.deepEqual(prompt(bash), { kind: "permission", tool: "Bash" });
  assert.deepEqual(Object.keys(prompt(bash)!).sort(), ["kind", "tool"], "neither the risk ZCode marks nor the command itself is kept");
  assert.deepEqual(prompt({ ...permission(PERM, "tool_2"), tool_name: "Write", riskLevel: "low", tool_input: { file_path: "/w/a.ts", content: "…" } }),
    { kind: "permission", tool: "Write" }, "a file by its tool, never by its path or its content");
  assert.deepEqual(prompt({ ...permission(PERM, "tool_3"), tool_name: "mcp__x__y", tool_input: { other: 1 } }), { kind: "permission", tool: "mcp__x__y" });
  const questions = [
    { header: "范围", question: " 改哪一种\n「更多」？ ", multiSelect: false, options: [{ label: "改气泡", description: "x" }] },
    { header: "时机", question: "什么时候？", multiSelect: true, options: [{ label: "现在" }, { label: "稍后" }] },
  ];
  assert.deepEqual(prompt({ ...question("toolu_5"), tool_input: { questions } }), { kind: "question", tool: "AskUserQuestion" }, "neither how many questions nor what they ask is kept");
  assert.deepEqual(prompt({ ...question("toolu_6"), tool_input: { questions: [] } }), { kind: "question", tool: "AskUserQuestion" });
  assert.deepEqual(parseHookEvent(offer("toolu_7")), { event: TOOL_OFFERED, sessionId: MAIN, toolCallId: "toolu_7", tool: "Bash" }, "of a tool call about to run, neither the command nor the mode is kept either");
});

test("the cards waiting are listed oldest first, each with what it is about, until answered", () => {
  const { tracker, show, feed, now } = run([line("turn.started")]);
  assert.deepEqual(tracker.waiting(), []);
  show({ ...permission(PERM, "toolu_a"), tool_input: { command: "npm test" } });
  show(question("toolu_q"), now + 1_000);
  feed(line("turn.started", { sessionId: "sess_other" }), now);
  show({ ...permission("perm_2", "toolu_b", "sess_other"), tool_name: "Write", tool_input: { file_path: "/w/b.ts" } }, now);
  assert.deepEqual(tracker.waiting(), [
    { id: PERM, sessionId: MAIN, at: now, prompt: { kind: "permission", tool: "Bash" } },
    { id: "perm_2", sessionId: "sess_other", at: now, prompt: { kind: "permission", tool: "Write" } },
    { id: "ask_toolu_q", sessionId: MAIN, at: now + 1_000, prompt: { kind: "question", tool: "AskUserQuestion" } },
  ]);
  show(permission(PERM, "toolu_a"), now + 2_000);
  assert.equal(tracker.waiting().length, 3, "a second report of a card adds nothing");
  feed(resolved(PERM, "allow", { toolCallId: "toolu_a" }), now + 3_000);
  assert.deepEqual(tracker.waiting().map((card) => card.id), ["perm_2", "ask_toolu_q"]);
  feed(tool("tool.call.started", "toolu_q", "AskUserQuestion"), now + 3_000);
  assert.deepEqual(tracker.waiting().map((card) => card.id), ["perm_2"], "the question's own call begun: answered, whatever logs its end");
  assert.equal(tracker.mood(now + 3_000 + PET_TIMING.promptStaleMs + 1), "idle", "a card nobody answers is dropped as before");
  assert.deepEqual(tracker.waiting(), []);
});

test("a card counts under what it asks the user for: a command, a file edit, a plan, a question, anything else", () => {
  const kind = (payload: unknown) => {
    const prompt = parseHookEvent(payload)?.prompt;
    assert.ok(prompt, JSON.stringify(payload));
    return promptKind(prompt);
  };
  assert.equal(kind(permission(PERM)), "bash");
  assert.equal(kind({ ...permission(PERM), tool_name: "ExitPlanMode", tool_input: { plan: "# 计划" } }), "plan", "leaving plan mode is a plan to approve");
  for (const tool of ["Write", "Edit", "MultiEdit"]) assert.equal(kind({ ...permission(PERM), tool_name: tool, tool_input: { file_path: "/w/a.ts" } }), "edit");
  assert.equal(kind(question("toolu_q")), "question");
  assert.equal(kind({ ...permission(PERM), tool_name: "AskUserQuestion" }), "question", "the question tool's card is also told of by the permission hook, and is a question all the same");
  assert.equal(kind({ ...permission(PERM), tool_name: "mcp__x__y" }), "other");
  assert.equal(kind({ ...permission(PERM), tool_name: "" }), "other", "a card that does not say its tool");
});

test("the status row counts conversations seen, running, and done within the last ten minutes", () => {
  const other = { sessionId: "sess_other" };
  const { tracker, now, feed } = run([line("turn.started"), tool("tool.call.started", "a", "Bash"), line("turn.started", other), line("model.request.started", {}, { querySource: "session_title" })]);
  assert.deepEqual(tracker.counts(now), { total: 2, active: 2, done: 0, waitingSessions: 0 }, "two conversations seen and running; a request outside a turn makes no third");
  feed(line("turn.completed"), now + 1_000);
  assert.deepEqual(tracker.counts(now + 1_000), { total: 2, active: 1, done: 1, waitingSessions: 0 });
  feed(line("turn.started"), now + 2_000);
  assert.equal(tracker.counts(now + 2_000).done, 0, "the same conversation running again is no longer done");
  feed(line("turn.completed"), now + 3_000);
  const ended = now + 3_000;
  assert.equal(tracker.counts(ended + PET_TIMING.doneMs - 1).done, 1);
  assert.equal(tracker.counts(ended + PET_TIMING.doneMs).done, 0, "done for ten minutes, then no longer counted");

  const cancelled = run([line("turn.started")]);
  cancelled.feed(line("turn.failed", { level: "error", status: "cancelled" }), cancelled.now);
  assert.deepEqual(cancelled.tracker.counts(cancelled.now), { total: 1, active: 0, done: 0, waitingSessions: 0 }, "stopped by hand: seen, not done");
  const failed = run([line("turn.started")]);
  failed.feed(line("turn.failed", { level: "error", status: "failed" }), failed.now);
  assert.deepEqual(failed.tracker.counts(failed.now), { total: 1, active: 0, done: 0, waitingSessions: 0 }, "failed: seen, not done");
  const mid = run([line("turn.completed", { sessionId: "sess_late" })]);
  assert.deepEqual(mid.tracker.counts(mid.now), { total: 1, active: 0, done: 1, waitingSessions: 0 }, "turned on mid-turn: the end alone counts the conversation");
  const child = { sessionId: `sess_subagent_${AGENT}` };
  const agents = run([line("turn.started"), line("turn.started", child), line("turn.completed", child)]);
  assert.deepEqual(agents.tracker.counts(agents.now), { total: 1, active: 1, done: 0, waitingSessions: 0 }, "a subagent is part of its parent's conversation");
  const stuck = run([line("turn.started")]);
  assert.equal(stuck.tracker.counts(stuck.now + PET_TIMING.staleMs + 1).active, 0, "an open turn without events is assumed over");
  const alone = run([]);
  alone.show(permission(PERM, undefined, "sess_alone"));
  assert.deepEqual(alone.tracker.counts(alone.now), { total: 0, active: 0, done: 0, waitingSessions: 0 }, "a card of a conversation the log has not mentioned is shown, and counts, nowhere");
  const asked = run([line("turn.started", { sessionId: "sess_asked" }), line("turn.failed", { sessionId: "sess_asked", level: "error", status: "cancelled" })]);
  const then = asked.now;
  asked.show(permission(PERM, undefined, "sess_asked"), then);
  assert.equal(asked.tracker.counts(then).total, 1, "seen, as its log lines said");
  assert.equal(asked.tracker.counts(then).active, 0, "waiting excludes it from active");
});

test("a turn moves through thinking, working and done, then calms down", () => {
  const { tracker, feed } = run([]);
  feed(line("turn.started", { status: "started" }), 0);
  assert.equal(tracker.mood(0), "thinking");
  feed(line("model.request.started", { status: "started" }, { querySource: "main_turn" }), 10);
  assert.equal(tracker.mood(10), "thinking");
  feed(tool("tool.call.started", "a", "Bash"), 20);
  feed(tool("tool.call.started", "b", "Read"), 21);
  assert.equal(tracker.mood(30), "working");
  feed(tool("tool.call.completed", "a", "Bash"), 40);
  assert.equal(tracker.mood(40), "working");
  feed(tool("tool.call.failed", "b", "Read"), 50);
  assert.equal(tracker.mood(50), "thinking", "a failed tool call is not a failed turn");
  feed(line("turn.completed", { status: "completed" }), 60);
  assert.equal(tracker.mood(60), "done");
  assert.equal(tracker.mood(60 + PET_TIMING.resultMs - 1), "done");
  assert.equal(tracker.mood(60 + PET_TIMING.resultMs), "idle");
});

test("a card waits for the user until ZCode logs its resolution, answered or denied", () => {
  for (const decision of ["allow", "modify", "deny"]) {
    const { tracker, show, feed, now } = run([line("turn.started")]);
    show(permission(PERM, "toolu_q"));
    assert.equal(tracker.mood(now), "waiting", "at once, no delay");
    const later = now + PET_TIMING.staleMs + 1;
    assert.equal(tracker.mood(later), "waiting", "a card may wait longer than a silent turn lives");
    feed(resolved(PERM, decision), later);
    assert.equal(tracker.mood(later), "idle", `${decision}: the card is gone, and the silent turn expired meanwhile`);
    feed(tool("tool.call.started", "q", "Bash"), later);
    assert.equal(tracker.mood(later), "working", "the answered tool reopens the turn");
  }
});

test("waiting beats running tools; slow tools or hooks alone never mean waiting", () => {
  const { tracker, show, feed, now } = run([line("turn.started"), tool("tool.call.started", "a", "Bash")]);
  assert.equal(tracker.mood(now + 60_000), "working", "a slow tool or PreToolUse hook is just work");
  show(permission(PERM, "toolu_q"));
  assert.equal(tracker.mood(now), "waiting", "a card next to a running tool is not hidden by it");
  feed(tool("tool.call.completed", "a", "Bash"));
  assert.equal(tracker.mood(now), "waiting", "another tool finishing does not answer the card");
  feed(resolved(PERM));
  assert.equal(tracker.mood(now), "thinking");
});

test("queued cards and repeated reports: waiting lasts until every card is answered", () => {
  const second = "perm_66b5fb5c-0842-41d2-b4ae-c24391874b33";
  const { tracker, show, feed, now } = run([line("turn.started")]);
  show(permission(PERM, "toolu_a"));
  show(permission(PERM, "toolu_a"), now + 5_000);
  show(permission(second, "toolu_b"));
  feed(resolved(PERM));
  assert.equal(tracker.mood(now), "waiting");
  feed(resolved(second));
  assert.equal(tracker.mood(now), "thinking");

  const repeated = run([]);
  repeated.show(permission(PERM));
  repeated.show(permission(PERM), repeated.now + 5_000);
  assert.equal(repeated.tracker.mood(repeated.now + PET_TIMING.promptStaleMs + 1), "idle", "a second report does not restart the card's clock");
});

test("cards outside the permission flow end when their session moves on", () => {
  const { tracker, show, feed, now } = run([line("turn.started"), tool("tool.call.started", "m", "mcp__server__tool")]);
  show(permission("elicit_7")); // no tool call and not perm_: its session moving on answers it
  show(permission(PERM, undefined, "sess_other"));
  feed(line("model.request.started", { sessionId: "sess_other" }, { querySource: "main_turn" }));
  assert.equal(tracker.mood(now), "waiting", "another session's activity answers nothing");
  feed(tool("tool.call.completed", "m", "mcp__server__tool"));
  feed(resolved(PERM, "allow", { sessionId: "sess_other" }));
  assert.equal(tracker.mood(now), "thinking");
});

test("a turn that ends drops its cards; stopping it by hand is not an error", () => {
  const cancelled = run([line("turn.started")]);
  cancelled.show(permission(PERM, "toolu_q"));
  cancelled.feed(line("turn.failed", { level: "error", status: "cancelled" }));
  assert.equal(cancelled.tracker.mood(cancelled.now), "idle");
  const failed = run([line("turn.started")]);
  failed.show(question("toolu_q"));
  failed.feed(line("turn.failed", { level: "error", status: "failed" }));
  assert.equal(failed.tracker.mood(failed.now), "error");
  const forgotten = run([]);
  forgotten.show(permission(PERM));
  assert.equal(forgotten.tracker.mood(forgotten.now + PET_TIMING.promptStaleMs + 1), "idle");
});

test("sessions merge by urgency: a waiting card beats an error beats work", () => {
  const other = { sessionId: "sess_other" };
  const { tracker, show, feed, now } = run([
    line("turn.started", other), line("tool.call.started", { ...other, toolCallId: "x" }, { querySource: "main_turn", toolName: "Bash" }),
    line("turn.started"), line("turn.completed"),
  ]);
  assert.equal(tracker.mood(now), "working", "another session still works after this one is done");
  feed(line("turn.failed", { sessionId: "sess_third", status: "failed" }));
  assert.equal(tracker.mood(now), "error");
  feed(line("model.request.started", { sessionId: "sess_fourth" }, { querySource: "session_title" }), now);
  show(permission(PERM, undefined, "sess_fourth"));
  assert.equal(tracker.mood(now), "waiting");
});

test("subagents count as work, but their own turns never announce done or error", () => {
  const child = { sessionId: `sess_subagent_${AGENT}` };
  const { tracker, now, feed } = run([
    line("turn.started", child),
    line("tool.call.started", { ...child, toolCallId: "c" }, { querySource: "subagent", toolName: "Read", agentId: AGENT }),
  ]);
  assert.equal(tracker.mood(now), "working");
  feed(line("turn.completed", child));
  assert.equal(tracker.mood(now), "idle");

  const background = run([line("model.request.started", child, { querySource: "subagent", agentId: AGENT })]);
  assert.equal(background.tracker.mood(background.now), "thinking", "joining mid-turn still notices running agents");
  background.feed(line("subagent.background.completed", {}, { agentId: AGENT }));
  assert.equal(background.tracker.mood(background.now), "idle");
});

test("requests outside a turn (titles, summaries) and stale turns never leave the pet busy", () => {
  const side = run([line("model.request.started", {}, { querySource: "session_title" })]);
  assert.equal(side.tracker.mood(side.now), "idle");
  const stuck = run([line("turn.started"), tool("tool.call.started", "a", "Bash")]);
  assert.equal(stuck.tracker.mood(stuck.now + PET_TIMING.staleMs + 1), "idle");
});

test("a card about a tool call ends only with that tool call, its request, or the turn", () => {
  const { tracker, show, feed, now } = run([line("turn.started")]);
  show(permission(PERM, "toolu_p"));
  feed(tool("tool.call.started", "toolu_other", "Read"), now + 10);
  feed(tool("tool.call.completed", "toolu_other", "Read"), now + 20);
  feed(resolved("perm_other"), now + 30);
  feed(line("model.request.started", {}, { querySource: "main_turn" }), now + 40);
  assert.equal(tracker.mood(now + 50), "waiting", "another tool, another request's resolution or session activity answers nothing");
  feed(tool("tool.call.failed", "toolu_p", "Bash"), now + 60);
  assert.equal(tracker.mood(now + 60), "thinking", "the card's own tool call failed: it is gone");

  const plain = run([line("turn.started")]);
  plain.show(permission(PERM));
  plain.feed(tool("tool.call.completed", "toolu_x", "Read"));
  assert.equal(plain.tracker.mood(plain.now), "waiting", "a card with a request id and no tool call waits for that id");
  plain.feed(resolved(PERM));
  assert.equal(plain.tracker.mood(plain.now), "thinking");
});

test("a settled card is remembered for five minutes, so a late hook is not taken for a new card", () => {
  const { tracker, show, feed, now } = run([line("turn.started")]);
  feed(resolved(PERM), now);
  show(permission(PERM, "toolu_late"), now + 1_000);
  assert.equal(tracker.mood(now + 1_000), "thinking", "a hook read after the log already resolved it");
  show(question("toolu_q"), now + 2_000);
  feed(tool("tool.call.completed", "toolu_q", "AskUserQuestion"), now + 2_000);
  show(question("toolu_q"), now + 3_000);
  show(permission("perm_other", "toolu_q"), now + 3_000);
  assert.equal(tracker.mood(now + 3_000), "thinking", "a repeated question hook or a new card for a finished tool call");
  const after = now + 5 * 60_000 + 1;
  assert.equal(tracker.mood(after), "thinking", "settled ids are forgotten after five minutes; the turn is still live");
  show(permission(PERM, "toolu_late"), after);
  assert.equal(tracker.mood(after), "waiting", "the same interaction id, long after it was settled, is a card again");
});

test("a tool call ZCode has not begun two seconds after its PreToolUse is a card: guarded mode asks for a dangerous command without telling the PermissionRequest hook", () => {
  const { tracker, now, show, feed } = run([line("turn.started"), tool("tool.call.started", "call_0", "Bash"), tool("tool.call.completed", "call_0", "Bash")]);
  show(offer("call_1"), now);
  assert.equal(tracker.mood(now), "thinking", "told of, it is a call about to run: no card yet");
  assert.equal(tracker.mood(now + PET_TIMING.cardMs), "thinking", "ZCode may take that long to get to it");
  show(offer("call_1"), now + PET_TIMING.cardMs + 1);
  assert.equal(tracker.waiting().length, 0, "said twice, it is still no card, and the second time puts nothing off");
  const up = now + PET_TIMING.cardMs + 2;
  assert.equal(tracker.mood(up), "waiting");
  assert.deepEqual(tracker.waiting(), [{ id: "card_call_1", sessionId: MAIN, at: now, prompt: { kind: "permission", tool: "Bash" } }], "counted as a card of its tool, from when its hook said so");
  assert.equal(promptKind(tracker.waiting()[0]!.prompt!), "bash");
  const late = now + PET_TIMING.staleMs + 1;
  assert.equal(tracker.mood(late), "waiting", "however long the user takes");
  assert.deepEqual(tracker.counts(late), { total: 1, active: 0, done: 0, waitingSessions: 1 }, "a conversation with a card up stays waiting, be its last event however long ago");
  feed(resolved("perm_1", "allow", { toolCallId: "call_1" }), late + 10);
  assert.deepEqual(tracker.waiting(), [], "answered: the card is gone before the call is begun");
  assert.deepEqual(tracker.counts(late + 10), { total: 1, active: 0, done: 0, waitingSessions: 0 }, "and long since quiet, the conversation counts as over until the call begins");
  feed(tool("tool.call.started", "call_1", "Bash"), late + 13);
  assert.equal(tracker.mood(late + 13), "working");
  assert.deepEqual(tracker.counts(late + 13), { total: 1, active: 1, done: 0, waitingSessions: 0 });
});

test("a call begun in time is no card, whichever of the inbox and the log is read first", () => {
  const late = run([line("turn.started"), tool("tool.call.started", "call_1", "Bash"), tool("tool.call.completed", "call_1", "Bash")]);
  late.show(offer("call_1"), late.now);
  assert.equal(late.tracker.mood(late.now + PET_TIMING.cardMs + 1), "thinking", "the log had the call begun and finished: the offer read after it is late");
  const quick = run([line("turn.started")]);
  quick.show(offer("call_2"), quick.now);
  quick.feed(tool("tool.call.started", "call_2", "Bash"), quick.now + 3);
  assert.equal(quick.tracker.mood(quick.now + PET_TIMING.cardMs + 1), "working", "begun three milliseconds later, as ZCode does when no card is up");
  const card = run([line("turn.started")]);
  card.show(permission("perm_2", "call_3"), card.now);
  card.show(offer("call_3"), card.now);
  assert.deepEqual(card.tracker.waiting().map((waiting) => waiting.id), ["perm_2"], "an offer read after a hook told of the card adds nothing");
  assert.equal(card.tracker.mood(card.now + PET_TIMING.cardMs + 1), "waiting");
  assert.equal(card.tracker.waiting().length, 1);
  const told = run([line("turn.started")]);
  told.show(offer("call_4"), told.now);
  told.show(permission("perm_4", "call_4"), told.now + 10);
  assert.equal(told.tracker.mood(told.now + 10), "waiting", "a card a hook tells of is one at once, not in two seconds");
  assert.deepEqual(told.tracker.waiting().map((waiting) => waiting.id), ["perm_4"], "in the place of the offer of its call");
});

test("an offer ends with its own call, refused or stopped, or with its conversation moving on; another of its calls finishing ends nothing", () => {
  const refused = run([line("turn.started")]);
  refused.show(offer("call_1"), refused.now);
  assert.equal(refused.tracker.mood(refused.now + PET_TIMING.cardMs + 1), "waiting");
  refused.feed(resolved("perm_1", "deny", { toolCallId: "call_1" }), refused.now + PET_TIMING.cardMs + 11);
  assert.deepEqual(refused.tracker.waiting(), [], "refused: no tool.call.started follows, the resolution alone ends the card");
  const ruled = run([line("turn.started")]);
  ruled.show(offer("call_1b"), ruled.now);
  ruled.feed(line("tool.permission.denied", { toolCallId: "call_1b", level: "warn" }, { toolName: "Bash" }), ruled.now + 5);
  assert.equal(ruled.tracker.mood(ruled.now + PET_TIMING.cardMs + 1), "thinking", "refused by a rule before any card is up");
  const stopped = run([line("turn.started")]);
  stopped.show(offer("call_2"), stopped.now);
  stopped.feed(line("turn.failed", { level: "error", status: "cancelled" }), stopped.now + PET_TIMING.cardMs + 1);
  assert.equal(stopped.tracker.mood(stopped.now + PET_TIMING.cardMs + 1), "idle", "stopped by hand while the card was up");
  const moved = run([line("turn.started")]);
  moved.show(offer("call_3"), moved.now);
  moved.feed(tool("tool.call.started", "call_4", "Read"), moved.now + 10);
  assert.equal(moved.tracker.mood(moved.now + PET_TIMING.cardMs + 1), "working", "refused by a hook or with an input ZCode would not take, it logs no line of its own: another of its calls begun says it is over");
  const next = run([line("turn.started")]);
  next.show(offer("call_6"), next.now);
  next.feed(line("model.request.started", {}, { querySource: "main_turn" }), next.now + 10);
  assert.equal(next.tracker.mood(next.now + PET_TIMING.cardMs + 1), "thinking", "the turn's next model request: no call of it waits any more");
  const background = run([line("turn.started"), tool("tool.call.started", "call_bg", "Bash")]);
  background.show(offer("call_5"), background.now);
  background.feed(tool("tool.call.completed", "call_bg", "Bash"), background.now + 10);
  assert.equal(background.tracker.mood(background.now + PET_TIMING.cardMs + 1), "waiting", "a command of that conversation running in the background, finishing while the card waits, says nothing");
});

test("a question is one card, a question, whichever of its two hooks is read first", () => {
  const asApproval = { ...permission("perm_q", "toolu_q"), tool_name: "AskUserQuestion", tool_input: { questions: [{ question: "用哪个？" }] } };
  for (const order of [[question("toolu_q"), asApproval], [asApproval, question("toolu_q")]]) {
    const { tracker, show, now } = run([line("turn.started")]);
    for (const payload of order) show(payload, now);
    assert.equal(tracker.mood(now), "waiting");
    assert.equal(tracker.waiting().length, 1, "one card for one tool call");
    assert.equal(promptKind(tracker.waiting()[0]!.prompt!), "question");
  }
});

test("a conversation with a card up is never assumed over, and counts as running", () => {
  const held = run([line("turn.started")]);
  held.show(permission("perm_h", "call_h"), held.now);
  const late = held.now + PET_TIMING.staleMs + 1;
  assert.equal(held.tracker.mood(late), "waiting");
  assert.deepEqual(held.tracker.counts(late), { total: 1, active: 0, done: 0, waitingSessions: 1 }, "ten minutes without an event, its card still up: it stays waiting");
  held.feed(resolved("perm_h", "deny", { toolCallId: "call_h" }), late + 10);
  assert.equal(held.tracker.mood(late + 10), "idle", "answered, and long since quiet: over, as any other quiet conversation");
  const childLog = { sessionId: `sess_subagent_${AGENT}` };
  const agent = run([line("turn.started"), line("tool.call.started", { sessionId: childLog.sessionId, toolCallId: "call_o", status: "started" })]);
  agent.show(offer("call_s", childLog.sessionId), agent.now);
  assert.equal(agent.tracker.mood(agent.now + PET_TIMING.cardMs + 1), "waiting", "a subagent's card waits all the same, once the log has shown the subagent");
  assert.deepEqual(agent.tracker.counts(agent.now + PET_TIMING.cardMs + 1), { total: 1, active: 1, done: 0, waitingSessions: 0 }, "no parent id: keep the action without guessing which main thread is waiting");
});

test("a conversation the log has not mentioned since the pet was turned on is not followed: whatever its hooks say shows nothing", () => {
  // ZCode Preview runs its conversations with a Rust CLI: their hooks still reach the pet, but no
  // turn, tool call or answer of theirs reaches the log. What the pet could make of the hooks alone
  // it could never put away, so it makes nothing of them.
  const { tracker, now, show, feed } = run([line("turn.started", { sessionId: "sess_node" })]);
  show(offer("call_r1", "sess_rust"), now);
  show(question("call_r2", "sess_rust"), now);
  show({ ...permission("perm_r3", "call_r3", "sess_rust"), tool_name: "Write" }, now);
  const soon = now + PET_TIMING.cardMs + 1;
  assert.equal(tracker.mood(soon), "thinking", "not waiting, though a command of it was offered and two cards of it were told of");
  assert.deepEqual(tracker.waiting(), []);
  assert.deepEqual(tracker.counts(soon), { total: 1, active: 1, done: 0, waitingSessions: 0 }, "only the conversation the log carries is counted");
  const quiet = now + PET_TIMING.staleMs + PET_TIMING.cardMs + 1;
  assert.equal(tracker.mood(quiet), "idle", "the conversation the log carries went quiet, as any other");
  assert.deepEqual(tracker.counts(quiet), { total: 1, active: 0, done: 0, waitingSessions: 0 }, "and the other, with hooks still arriving, is still nowhere");

  // The log mentions the conversation at last: from then on the pet follows it, and what its hooks said by then tells.
  const then = quiet + 10;
  feed(tool("tool.call.started", "call_x", "Bash", { sessionId: "sess_rust" }), then);
  assert.equal(tracker.mood(then), "waiting");
  assert.deepEqual(tracker.waiting().map((card) => card.id), ["ask_call_r2", "perm_r3"], "the cards its hooks told of are cards now: the log would tell when they are answered. The offer of call_r1 is none: it was never followed by its call beginning");
  show(permission("perm_9", undefined, "sess_never"), then);
  assert.deepEqual(tracker.waiting().map((card) => card.id), ["ask_call_r2", "perm_r3"], "a card of a conversation the log still has not mentioned stays untold");
  assert.deepEqual(tracker.counts(then), { total: 2, active: 0, done: 0, waitingSessions: 1 }, "seen now that the log has said of it; the conversation that went quiet ten minutes ago is no longer running");
});

test("a legacy session id reused after migration cannot turn 53 ordinary Bash hooks into approvals", () => {
  const { tracker, now, show, feed } = run([]);
  let index = 0;
  for (const n of [35, 8, 7, 3]) {
    const sessionId = "sess_" + n;
    feed(line("turn.started", { sessionId }), now);
    feed(line("turn.completed", { sessionId }), now + 100);
    for (let i = 0; i < n; i++) show(offer("call_" + index++, sessionId), now + 500);
  }
  const later = now + PET_TIMING.cardMs + 600;
  assert.deepEqual(tracker.counts(later), { total: 4, active: 0, done: 4, waitingSessions: 0 });
  assert.deepEqual(tracker.waiting(), []);
  feed(line("model.request.started", { sessionId: "sess_35" }, { querySource: "session_title" }), later);
  show(offer("late", "sess_35"), later);
  assert.equal(tracker.mood(later + PET_TIMING.cardMs + 1), "done");
});

test("only current legacy activity can infer an approval and a new request supersedes an inferred one", () => {
  const { tracker, now, show, feed } = run([line("turn.started")]);
  show(offer("guarded"), now);
  const later = now + PET_TIMING.cardMs + 1;
  assert.equal(tracker.mood(later), "waiting");
  feed(line("model.request.started", {}, { querySource: "main_turn" }), later);
  assert.equal(tracker.mood(later), "thinking");
  show(offer("stale"), later + PET_TIMING.staleMs + 100);
  assert.equal(tracker.mood(later + PET_TIMING.staleMs + 5000), "idle");
  feed(line("turn.started"), later + PET_TIMING.staleMs + 6000);
  assert.deepEqual(tracker.waiting(), []);
});

test("a real approval replaces an inferred one and resolution or denial prevents a late hook", () => {
  const { tracker, now, show, feed } = run([line("turn.started")]);
  const later = now + PET_TIMING.cardMs + 1;
  show(offer("late"), now);
  tracker.mood(later);
  show(permission(PERM, "late"), later);
  assert.deepEqual(tracker.waiting().map(card => card.id), [PERM]);
  feed(line("tool.permission.resolved", {}, { requestId: PERM }), later);
  feed(line("tool.permission.denied", { toolCallId: "blocked" }), later);
  show(offer("blocked"), later);
  assert.equal(tracker.mood(later + PET_TIMING.cardMs + 1), "thinking");
});

test("calm moods are held long enough not to flicker; attention moods show at once", () => {
  const stabilize = createMoodStabilizer(1500);
  assert.equal(stabilize("thinking", 0), "thinking");
  assert.equal(stabilize("working", 500), "thinking");
  assert.equal(stabilize("working", 1500), "working");
  assert.equal(stabilize("thinking", 1600), "working");
  assert.equal(stabilize("waiting", 1700), "waiting");
  assert.equal(stabilize("done", 1800), "done");
  assert.equal(stabilize("idle", 2000), "done");
  assert.equal(stabilize("idle", 3300), "idle");
});

test("the service follows the log only while the pet is on and pushes every change", () => {
  const dir = mkdtempSync(join(tmpdir(), "zc-pet-service-"));
  const file = zcodeLogFile(dir, new Date());
  writeFileSync(file, `${line("turn.started")}\n`);
  const sent: PetPayload[] = [];
  let clock = 0;
  const assets = { image: "file:///a.png", sounds: { duck: { press: "file:///1", release: "file:///2" }, fx1: { press: "file:///3", release: "file:///4" } } };
  const usage = { turn: () => assert.fail("no turn is followed"), recent: () => assert.fail("no turn is followed") };
  const service = createPetService({ assets, logDir: dir, usage, pages: () => [{ id: "w", shows: true }], send: (_page, payload) => sent.push(payload), log: () => {}, pollMs: 60_000, now: () => clock });
  assert.equal(service.hook(permission(PERM, "toolu_s")), false, "an off pet ignores cards");
  assert.equal(sent.length, 0);
  service.configure(resolvePet({ enabled: true }));
  assert.deepEqual(sent.map((payload) => [payload.pet.enabled, payload.mood]), [[true, "idle"]], "history before turning on is skipped");
  // The pet follows a conversation once the log has mentioned it since it was turned on.
  appendFileSync(file, `${line("model.request.started", {}, { querySource: "session_title" })}\n`);
  service.refresh();
  assert.equal(service.hook(permission(PERM, "toolu_s")), true, "taken");
  assert.equal(sent.length, 1, "taking a card sends nothing by itself: the app refreshes once the inbox is read through");
  service.refresh();
  assert.equal(sent.at(-1)?.mood, "waiting", "and shows it without waiting for the next poll");
  appendFileSync(file, `${resolved(PERM)}\n`);
  clock += PET_TIMING.holdMs;
  service.refresh();
  assert.equal(sent.at(-1)?.mood, "idle");
  service.configure(resolvePet({ enabled: true }));
  assert.equal(sent.length, 3, "unchanged settings send nothing");
  service.configure(resolvePet({ enabled: false }));
  assert.deepEqual([sent.at(-1)?.pet.enabled, service.payload("w").mood], [false, "idle"]);
});

test("the service counts conversations and cards for every page, and tells them as that changes", () => {
  const dir = mkdtempSync(join(tmpdir(), "zc-pet-service-"));
  const file = zcodeLogFile(dir, new Date());
  writeFileSync(file, "");
  const sent: Array<[string, PetPayload]> = [];
  let pages: PetPage[] = [{ id: "a", shows: true, viewing: MAIN }, { id: "b", shows: true, viewing: "sess_third" }];
  const assets = { image: "file:///a.png", sounds: { duck: { press: "file:///1", release: "file:///2" }, fx1: { press: "file:///3", release: "file:///4" } } };
  const usage = { turn: () => assert.fail("no turn is followed"), recent: () => assert.fail("no turn is followed") };
  const service = createPetService({ assets, logDir: dir, usage, pages: () => pages, send: (page, payload) => sent.push([page, payload]), log: () => {}, pollMs: 60_000 });
  service.configure(resolvePet({ enabled: true }));
  assert.deepEqual(service.payload("a").counts, { total: 0, active: 0, done: 0, waitingSessions: 0, waiting: {} }, "nothing is counted until the pet is on");

  appendFileSync(file, `${line("turn.started")}\n${line("turn.started", { sessionId: "sess_third" })}\n`);
  service.refresh();
  assert.deepEqual(service.payload("a").counts, { total: 2, active: 2, done: 0, waitingSessions: 0, waiting: {} }, "seen as their turns start");

  sent.length = 0;
  service.hook({ ...permission(PERM, "toolu_s"), tool_input: { command: "npm ci" } });
  service.refresh();
  assert.deepEqual(sent.map(([page]) => page), ["a", "b"], "every page at once, without waiting for the next poll");
  assert.deepEqual(service.payload("a").counts, { total: 2, active: 1, done: 0, waitingSessions: 1, waiting: { bash: 1 } });
  sent.length = 0;
  service.refresh();
  assert.deepEqual(sent, [], "nothing changed: nothing is sent");

  // What a card asks for is all the bubble tells of it: never the command, the plan or the question.
  service.hook({ ...permission("perm_plan", "toolu_p", "sess_third"), tool_name: "ExitPlanMode", tool_input: { plan: "# 计划" } });
  service.hook({ ...question("toolu_q", "sess_third"), tool_input: { questions: [{ question: "用哪个？" }] } });
  // The question tool goes through the permission flow too: that hook tells of the same card, which stays one.
  service.hook({ ...permission("perm_ask", "toolu_q", "sess_third"), tool_name: "AskUserQuestion", tool_input: { questions: [{ question: "用哪个？" }] } });
  service.refresh();
  assert.deepEqual(service.payload("a").counts, { total: 2, active: 0, done: 0, waitingSessions: 2, waiting: { bash: 1, plan: 1, question: 1 } }, "a second and a third card: told while the mood stays waiting");
  pages = [{ id: "a", shows: true, viewing: "sess_third" }];
  service.refresh();
  assert.deepEqual(service.payload("a").counts?.waiting, { bash: 1, plan: 1, question: 1 }, "the same for whichever page shows her");

  appendFileSync(file, `${resolved(PERM, "allow", { toolCallId: "toolu_s" })}\n`);
  service.refresh();
  assert.deepEqual(service.payload("a").counts?.waiting, { plan: 1, question: 1 }, "one answered: the others are still waited for");
  appendFileSync(file, `${tool("tool.call.completed", "toolu_q", "AskUserQuestion")}\n${line("turn.completed")}\n`);
  service.refresh();
  assert.deepEqual(service.payload("a").counts, { total: 2, active: 0, done: 1, waitingSessions: 1, waiting: { plan: 1 } }, "a question answered and a turn ended");
  service.configure(resolvePet({ enabled: false }));
  assert.equal(service.hook(permission(PERM)), false, "an off pet takes no card");
  assert.equal(service.payload("a").counts, null, "and counts nothing");
});

test("the service shows the card no hook tells of: a command not begun two seconds after its PreToolUse", () => {
  const dir = mkdtempSync(join(tmpdir(), "zc-pet-service-"));
  const file = zcodeLogFile(dir, new Date());
  writeFileSync(file, "");
  const sent: PetPayload[] = [];
  let clock = 1_000;
  const assets = { image: "file:///a.png", sounds: { duck: { press: "file:///1", release: "file:///2" }, fx1: { press: "file:///3", release: "file:///4" } } };
  const usage = { turn: () => assert.fail("no turn is followed"), recent: () => assert.fail("no turn is followed") };
  const service = createPetService({ assets, logDir: dir, usage, pages: () => [{ id: "w", shows: true }], send: (_page, payload) => sent.push(payload), log: () => {}, pollMs: 60_000, now: () => clock });
  service.configure(resolvePet({ enabled: true }));
  appendFileSync(file, `${line("turn.started")}\n`);
  service.refresh();
  sent.length = 0;
  assert.equal(service.hook(offer("call_1")), true, "taken");
  assert.equal(sent.length, 0, "taking is not telling: the app refreshes once the inbox is read through");
  service.refresh();
  assert.deepEqual(service.payload("w").counts, { total: 1, active: 1, done: 0, waitingSessions: 0, waiting: {} }, "a command about to run is no card yet");
  clock += PET_TIMING.cardMs + 1;
  service.refresh();
  assert.deepEqual([sent.at(-1)?.mood, service.payload("w").counts?.waiting], ["waiting", { bash: 1 }], "not begun in time: a card, told as any other");
  appendFileSync(file, `${resolved("perm_1", "allow", { toolCallId: "call_1" })}\n${tool("tool.call.started", "call_1", "Bash")}\n`);
  service.refresh();
  assert.deepEqual(service.payload("w").counts, { total: 1, active: 1, done: 0, waitingSessions: 0, waiting: {} }, "approved and begun: the card is gone");
  assert.equal(service.hook({ hook_event_name: "PostToolUse", session_id: MAIN, tool_use_id: "call_9" }), false, "a payload that tells of nothing is not taken");
});

test("pet settings default to off and are clamped; the master switch hides the pet", () => {
  assert.deepEqual(resolvePet(undefined), { enabled: false, scale: 1.5, volume: 0.9, sound: "duck", bubble: true, tps: true, desktop: false, capture: true });
  assert.deepEqual(resolvePet({ enabled: true, scale: 9, volume: -1, sound: "loud", bubble: false, tps: false, capture: false }), { enabled: true, scale: 2.5, volume: 0, sound: "duck", bubble: false, tps: false, desktop: false, capture: false });
  assert.equal(resolvePet({ enabled: true }, false).enabled, false);
  assert.equal(resolvePet({ scale: 1.23 }).scale, 1.2);
  assert.equal(resolvePet("on").enabled, false);
});

test("panel pet requests are checked field by field", () => {
  assert.deepEqual(parsePetPatch({ enabled: true, scale: 1, volume: 0, sound: "fx1", bubble: false, tps: false, capture: false }), { enabled: true, scale: 1, volume: 0, sound: "fx1", bubble: false, tps: false, capture: false });
  for (const bad of [null, [], { enabled: "yes" }, { scale: 3 }, { volume: 2 }, { sound: "x" }, { tps: 1 }, { capture: 1 }, { image: "C:/x.png" }]) assert.throws(() => parsePetPatch(bad));
});

test("the pet payload round-trips and ignores a newer protocol", () => {
  const assets = { image: "file:///a.png", sounds: { duck: { press: "file:///1", release: "file:///2" }, fx1: { press: "file:///3", release: "file:///4" } } };
  const pet = resolvePet({ enabled: true });
  assert.deepEqual(decodePet(encodePet(pet, "waiting", assets)), { pet, mood: "waiting", assets, tps: null, counts: null });
  const tps = { reading: { turn: 3, phase: "live", value: 48.3 }, busy: 0, last: { turn: 2, phase: "final", value: 51.2, wait: 900 } } as const;
  assert.deepEqual(decodePet(encodePet(pet, "working", assets, tps))?.tps, tps);
  assert.deepEqual(decodePet(encodePet(pet, "working", assets, { reading: null, busy: 2, last: null }))?.tps, { reading: null, busy: 2, last: null });
  assert.deepEqual(decodePet({ ...encodePet(pet, "working", assets), tps: { reading: { turn: 3, phase: "racing", value: 1 }, busy: 0, last: null } })?.tps, { reading: null, busy: 0, last: null }, "a reading it cannot read is dropped, the rest still shows");
  const { tps: _, ...older } = encodePet(pet, "idle", assets);
  assert.deepEqual(decodePet({ ...older, pet: { ...pet, tps: undefined } }), { pet, mood: "idle", assets, tps: null, counts: null }, "a main from before the readout");
  const counts = { total: 7, active: 3, done: 1, waitingSessions: 2, waiting: { bash: 2, edit: 1 } } as const;
  assert.deepEqual(decodePet(encodePet(pet, "waiting", assets, null, counts))?.counts, counts, "the counts come through");
  assert.deepEqual(decodePet({ ...encodePet(pet, "waiting", assets), counts: { total: 7.5, active: -1, done: "2", waiting: { bash: 2, racing: 1, edit: 0, plan: 1.5 } } })?.counts,
    { total: 0, active: 0, done: 0, waitingSessions: 0, waiting: { bash: 2 } }, "each count on its own: what it cannot read is dropped, the rest still shows");
  assert.equal(decodePet({ ...encodePet(pet, "waiting", assets), counts: "x" })?.counts, null, "no counts it can read");
  assert.ok(sameCounts(counts, { ...counts }));
  assert.ok(!sameCounts(counts, { ...counts, done: 2 }), "a conversation no longer done shows");
  assert.ok(!sameCounts(counts, { ...counts, waiting: { bash: 2 } }), "one card answered shows");
  assert.ok(!sameCounts(null, { total: 0, active: 0, done: 0, waitingSessions: 0, waiting: {} }));
  assert.ok(sameCounts(null, null));
  assert.equal(decodePet({ ...encodePet(pet, "idle", assets), v: 3 }), null, "a newer protocol");
  assert.equal(decodePet({ ...encodePet(pet, "idle", assets), v: 1 }), null, "the protocol of before the status panel: its cards are not this payload");
  assert.equal(decodePet({ ...encodePet(pet, "idle", assets), mood: "dancing" }), null);
  assert.equal(decodePet(null), null);
});

test("the log lives where ZCode writes it, one file per local day", () => {
  assert.equal(zcodeLogDir({ ZCODE_LOG_DIR: "/tmp/logs" }), "/tmp/logs");
  assert.match(zcodeLogDir({}), /[\\/]\.zcode[\\/]cli[\\/]log$/);
  assert.equal(zcodeLogFile("/d", new Date(2026, 0, 5, 23, 59)), join("/d", "zcode-2026-01-05.jsonl"));
});

test("the tail skips history, hands over complete lines only, and follows a new day", () => {
  const dir = mkdtempSync(join(tmpdir(), "zc-pet-log-"));
  const day1 = new Date(2026, 9, 6, 23, 59);
  const day2 = new Date(2026, 9, 7, 0, 1);
  const lines: string[] = [];
  const tail = createLogTail(dir, (text) => lines.push(text));
  tail.poll(day1);
  writeFileSync(zcodeLogFile(dir, day1), "old 1\nold 2\n");
  tail.poll(day1);
  assert.deepEqual(lines, ["old 1", "old 2"], "a file created after the first look is read from its start");

  const later = createLogTail(dir, (text) => lines.push(`later:${text}`));
  later.poll(day1);
  appendFileSync(zcodeLogFile(dir, day1), "new 1\nhalf");
  later.poll(day1);
  assert.deepEqual(lines.slice(2), ["later:new 1"], "history is skipped and a half-written line waits");
  appendFileSync(zcodeLogFile(dir, day1), " line\n");
  writeFileSync(zcodeLogFile(dir, day2), "next day\n");
  later.poll(day2);
  assert.deepEqual(lines.slice(2), ["later:new 1", "later:half line", "later:next day"]);
  writeFileSync(zcodeLogFile(dir, day2), "new\n");
  later.poll(day2);
  assert.equal(lines.at(-1), "later:new", "a file that shrank is reread from the start");
  later.poll(day2);
  assert.equal(lines.length, 6);
});

test("a missing log directory is not an error", () => {
  const tail = createLogTail(join(tmpdir(), "zc-pet-log-missing", String(Date.now())), () => assert.fail("no lines"));
  tail.poll();
  tail.poll();
});

test("parent and child cards share one waiting session; a child finishing clears its own card", () => {
  const child = "sess_subagent_" + AGENT;
  const {tracker, now, show, feed} = run([
    line("turn.started"),
    line("turn.started", {sessionId:child}, {parentSessionId:MAIN}),
  ]);
  show(question("child_q",child));
  show(permission("perm_parent","parent_bash"));
  assert.equal(tracker.waiting().length,2);
  assert.deepEqual(tracker.counts(now), {total:1,active:0,done:0,waitingSessions:1});
  feed(resolved("perm_parent","allow",{toolCallId:"parent_bash"}));
  assert.equal(tracker.counts(now).waitingSessions,1);
  feed(line("subagent.completed",{}, {agentId:AGENT}));
  assert.deepEqual(tracker.counts(now), {total:1,active:1,done:0,waitingSessions:0});
  assert.equal(tracker.waiting().length,0);
  feed(line("turn.completed"));
  assert.deepEqual(tracker.counts(now), {total:1,active:0,done:1,waitingSessions:0});
});

test("redistribute equal action counts across conversations and still refresh", () => {
  const a={total:3,active:0,done:0,waitingSessions:1,waiting:{bash:2}};
  assert.equal(sameCounts(a,{...a,waitingSessions:2}),false);
});

test("ZCode details keep action counts separate from visible conversations", () => {
  const r = run([line("turn.started")]);
  r.show(permission(PERM));
  r.show(question("toolu_q"));
  const rows: import("../src/shared/session.ts").SessionRow[] = [];
  const counts = r.tracker.counts(r.now, rows);
  assert.equal(counts.active, 0);
  assert.equal(rows.length, counts.waitingSessions);
  assert.deepEqual(rows.map(row => [row.id, row.status, row.actions]), [[MAIN, "waiting", ["bash","question"]]]);
});
