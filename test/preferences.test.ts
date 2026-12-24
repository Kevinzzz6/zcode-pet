import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { defaultRules, parseRules, isQuiet, type Notice } from "../src/shared/preferences.ts";
import { createMonitor, expiry } from "../src/app/monitor.ts";
import { type SessionRow, agentCounts, agentPages } from "../src/shared/session.ts";
import { createPetTracker, parseLogLine, PET_TIMING } from "../src/shared/pet-state.ts";
import { readDocument, saveDocument, saveGeneral } from "../src/app/preference-store.ts";
import { parseAgents, fileSource } from "../src/app/agent-config.ts";
import { codexSource } from "../src/app/codex.ts";
const now = Date.now(),
  minute = 60000;
function home(t: TestContext) {
  const path = mkdtempSync(join(tmpdir(), "pet-prefs-"));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}
const make = (status: SessionRow["status"], at: number, id = "main", agent = "Codex"): SessionRow => ({
  agent,
  id,
  at,
  status,
  actions: status === "waiting" ? ["command", "question"] : [],
});
function fixture(boot = now) {
  const r = { ...defaultRules },
    sent: Notice[][] = [];
  const monitor = createMonitor(
    boot,
    () => r,
    (batch) => sent.push(batch),
  );
  return { monitor, r, sent, observe: monitor.observe };
}
test("wait starts at the prompt, not the turn, and repeats only after a new stretch of waiting", () => {
  const { observe, sent, monitor } = fixture();
  const ask = { ...make("waiting", now), startedAt: now - 12 * minute, title: "private title" };
  observe([ask], [], now + 2 * minute - 1);
  assert.equal(sent.length, 0);
  observe([ask], [], now + 2 * minute);
  observe([{ ...ask, at: now + 2 * minute }], [], now + 4 * minute);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]![0]!.minutes, 2);
  assert.equal(monitor.snapshot().rows.length, 1);
  assert.equal(monitor.snapshot().rows[0]!.actions.length, 2);
  assert(!JSON.stringify(monitor.snapshot()).includes("private title"));
  observe([make("active", now + 4 * minute)], [], now + 4 * minute);
  observe([make("waiting", now + 5 * minute)], [], now + 7 * minute);
  assert.equal(sent.length, 2);
});
test("old results, old waits, disappearance and short runs stay silent", () => {
  const { observe, sent, monitor } = fixture();
  observe(
    [{ ...make("done", now - 1), startedAt: now - 10 * minute }, make("waiting", now - 20 * minute, "old")],
    [{ agent: "DSH", id: "fail", at: now - 1 }],
    now,
  );
  observe([make("active", now, "new")], [], now);
  observe([make("done", now + minute, "new")], [], now + minute);
  observe([make("active", now + minute)], [], now + minute);
  observe([], [], now + 10 * minute);
  assert.equal(sent.length, 0);
  assert.equal(monitor.snapshot().rows.length, 0);
});
test("one batch for concurrent incidents, queue only live alerts, and retain observed duration until delivery", () => {
  const { observe, sent } = fixture();
  const failures = ["Codex", "ZCode"].map((agent) => ({ agent, id: "same", at: now + 5 * minute }));
  const at = now + 5 * minute;
  observe([make("active", now)], [], now);
  observe([make("active", at)], failures, at);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.length, 2);
  const done = make("done", at + 1000);
  observe([done, make("waiting", at - 2 * minute, "cleared")], failures, at + 1000);
  observe([done], failures, at + 7000);
  assert.equal(sent.length, 2);
  assert.deepEqual(
    sent[1]!.map((n) => n.kind),
    ["completed"],
  );
  observe([done], failures, at + 18000);
  assert.equal(sent.length, 2);
});
test("replayed events after hiding the pet do not trigger, a fresh long turn can fire from explicit evidence", () => {
  const { observe, sent, monitor } = fixture();
  monitor.pause();
  observe([], [{ agent: "Nova", id: "main", at: now + 100 }], now + 2000);
  assert.equal(sent.length, 0);
  observe([{ ...make("done", now + 2500), startedAt: now - 6 * minute }], [], now + 3000);
  assert.equal(sent[0]?.[0]?.kind, "completed");
});
test("cross-midnight quiet hours, disabled rules, and no deferred alerts on re-enable", () => {
  const late = new Date(2026, 11, 15, 23, 30).getTime();
  const { observe, r, sent } = fixture(late);
  r.quiet = true;
  assert(isQuiet(r, late));
  assert(isQuiet(r, new Date(2026, 11, 16, 7, 59).getTime()));
  assert(!isQuiet(r, new Date(2026, 11, 16, 8, 0).getTime()));
  const fail = { agent: "Codex", id: "test", at: late };
  observe([], [fail], late);
  r.quiet = false;
  observe([], [fail], late + 1000);
  r.waiting = false;
  observe([make("waiting", late)], [], late + 2 * minute);
  r.waiting = true;
  observe([make("waiting", late)], [], late + 4 * minute);
  assert.equal(sent.length, 0);
  assert.equal(parseRules({ longMinutes: 7 }).longMinutes, 7);
  for (const patch of [
    { system: 1 },
    { waitMinutes: 0 },
    { longMinutes: 1.5 },
    { longMinutes: 181 },
    { from: "25:00" },
    { quiet: true, to: "22:00" },
    { extra: 1 },
  ])
    assert.throws(() => parseRules(patch));
});
test("expiration follows actual source and last event, not apparent session start", () => {
  assert.equal(expiry({ ...make("active", now), updatedAt: now + minute }), now + minute + PET_TIMING.staleMs);
  assert.equal(expiry(make("active", now, "a", "Claude Code")), now + PET_TIMING.promptStaleMs);
  assert.equal(expiry({ ...make("waiting", now), expiresAt: now + 500 }), now + 500);
});
test("ZCode failures outlive mood, cancellations and subagents do not count", () => {
  const tracker = createPetTracker();
  for (const [id, status] of [
    ["sess_x", "cancelled"],
    ["sess_subagent_child", "failed"],
    ["sess_main", "failed"],
  ]) {
    const event = parseLogLine(JSON.stringify({ sessionId: id, event: "turn.failed", status, level: "error" }));
    assert(event);
    tracker.ingest(event, now);
  }
  tracker.mood(now + minute);
  assert.deepEqual(tracker.failures(now + minute), [{ agent: "ZCode", id: "sess_main", at: now }]);
  assert.equal(tracker.counts(now + minute).done, 0);
  assert.equal(tracker.failures(now + PET_TIMING.doneMs).length, 0);
});
test("Codex abort is not an error, explicit failure is independent of counted rows", async (t) => {
  const dir = home(t),
    reader = codexSource(dir, now, () => {});
  t.after(() => reader.close());
  for (const type of ["task_failed", "turn_aborted"]) {
    const payloads = [
      { type: "session_meta", payload: { source: "cli", id: type } },
      ...["task_started", type].map((event) => ({
        timestamp: new Date(now).toISOString(),
        type: "event_msg",
        payload: { turn_id: "x", type: event },
      })),
    ];
    writeFileSync(join(dir, "rollout-" + type + ".jsonl"), payloads.map((x) => JSON.stringify(x) + "\n").join(""));
  }
  await reader.poll(now + 50);
  assert.deepEqual(reader.failures(now + 50), [{ agent: "Codex", id: "task_failed", at: now }]);
  assert.equal(reader.stats(now + 50).rows.length, 0);
});
test("custom failure reported in place never inflates done, tps or action totals", async (t) => {
  const dir = home(t),
    registry = parseAgents({ version: 1, custom: [{ name: "Acme" }] });
  const src = fileSource(dir, () => registry);
  t.after(() => src.close());
  const sub = join(dir, "agents", "Acme");
  mkdirSync(sub, { recursive: true });
  const write = (status: string, at: number) =>
    writeFileSync(join(sub, "a.json"), JSON.stringify({ id: "a", status, at, tps: 15 }));
  write("active", now);
  await src.poll(now);
  assert.equal(src.rows().length, 1);
  write("failed", now + 3000);
  await src.poll(now + 5500);
  assert.equal(src.rows().length, 0);
  assert.equal(src.speed(now + 5500).rate, 0);
  assert.equal(src.failures().length, 1);
  await src.poll(now + PET_TIMING.doneMs + 6000);
  assert.equal(src.failures().length, 0);
});
test("agent editor preserves unknown fields and refuses stale edits, invalid order and corrupt settings", (t) => {
  const dir = home(t),
    file = join(dir, "agents.json"),
    prefs = join(dir, "config.json");
  const doc = { version: 1, custom: [{ name: "Test", enabled: false }], unknown: 45 };
  writeFileSync(file, JSON.stringify(doc));
  const { agents, revision } = readDocument(file);
  assert.throws(() => saveDocument(file, revision, { ...agents, order: ["Test", "Test"] }));
  saveDocument(file, revision, { ...agents, order: ["Test", "DSH"], hidden: ["Codex"] });
  assert.equal(JSON.parse(readFileSync(file, "utf8")).unknown, 45);
  assert.throws(() => saveDocument(file, revision, doc), /外部/);
  assert.deepEqual(agentPages(agentCounts([make("active", now), make("done", now, "d", "DSH")], ["DSH", "Codex"])), [
    ["DSH", "Codex"],
  ]);
  writeFileSync(prefs, JSON.stringify({ future: 2 }));
  saveGeneral(dir, { scale: 1.2 });
  assert.deepEqual(JSON.parse(readFileSync(prefs, "utf8")), { future: 2, scale: 1.2 });
  assert.throws(() => saveGeneral(dir, { volume: -1 }));
  assert.throws(() => saveGeneral(dir, { desktop: false }));
  writeFileSync(prefs, "{");
  assert.throws(() => saveGeneral(dir, { tps: true }));
  assert.equal(readFileSync(prefs, "utf8"), "{");
});
