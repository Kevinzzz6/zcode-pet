import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createPetService } from "../src/app/pet-service.ts";
import { zcodeLogFile } from "../src/app/pet-log.ts";
import { createRustLog, parseRustLine, rustPaths } from "../src/app/zcode-rust.ts";
import { resolvePet } from "../src/shared/pet.ts";
import { createPetTracker, PET_TIMING, promptKind } from "../src/shared/pet-state.ts";

const start = new Date(2026, 11, 21, 0, 15).getTime();
const root = () => mkdtempSync(join(tmpdir(), "pet-rust-"));
const line = (at: number, event: string, context: object, sessionId = "a") =>
  JSON.stringify({ timestamp: new Date(at).toISOString(), event, sessionId, context }) + "\n";
const asked = (at: number, interaction: string, id = "a", kind = "permission") =>
  line(at, "interaction.asked", { interaction, kind, tool: "Bash" }, id);
const answered = (at: number, interaction: string, id = "a") =>
  line(at, "interaction.resolved", { interaction, decision: "deny" }, id);

test("the migrated Rust log and store take precedence, custom paths stay isolated", () => {
  const home = root();
  const old = join(home, ".zcode", "rust-cli", "log");
  const logDir = join(home, ".zai", "rust-cli", "log");
  mkdirSync(old, { recursive: true });
  assert.equal(rustPaths({}, home).logDir, old);
  mkdirSync(logDir, { recursive: true });
  assert.deepEqual(rustPaths({}, home), { logDir, database: join(home, ".zai", "cli", "db", "store.sqlite") });
  assert.deepEqual(rustPaths({ ZCODE_LOG_DIR: home }, home), { logDir: home, database: undefined });
  assert.equal(rustPaths({ ZCODE_LOG_DIR: old, ZCODE_SESSION_DB_PATH: "test.sqlite" }, home).database, "test.sqlite");
});

test("typed interactions retain their category without copying questions or MCP server names", () => {
  for (const [kind, expected] of Object.entries({ question: "question", plan_approval: "plan", mcp_sampling: "mcp", mcp_elicitation: "mcp", plugin_install: "other" })) {
    const event = parseRustLine(line(start, "interaction.asked", { kind, interaction: "123", tool: "private", body: "private" }));
    assert.ok(event?.kind === "asked");
    assert.equal(promptKind(event.prompt), expected);
    assert.doesNotMatch(JSON.stringify(event), /private/);
  }
  for (const invalid of ["null", "{", line(start, "interaction.asked", {}), line(start, "model.request.start", { source: "Side(PromptSuggestion)" }), line(start, "model.request.end", { tools: 2 })]) {
    assert.equal(parseRustLine(invalid), null);
  }
});

test("service switches a live legacy session to Rust, tracks only actual requests, and ignores repeated hooks", () => {
  const dir = root(), logDir = root();
  const file = zcodeLogFile(dir, new Date());
  const rust = zcodeLogFile(logDir, new Date(start));
  let time = start;
  const service = createPetService({
    logDir: dir, rust: { logDir }, pollMs: 60_000, now: () => time,
    assets: { image: "file:///a", sounds: { duck: { press: "a", release: "b" }, fx1: { press: "c", release: "d" } } },
    pages: () => [], send() {}, log() {}, usage: { turn: () => [], recent: () => [] },
  });
  service.configure(resolvePet({ enabled: true, tps: false }));
  const hook = (key: string) => service.hook({ hook_event_name: "PreToolUse", session_id: "a", tool_use_id: key, tool_name: "Bash" });
  const counts = () => { service.refresh(); return service.payload("w").counts; };
  try {
    appendFileSync(file, line(time, "turn.started", {}));
    assert.equal(counts()?.active, 1);
    hook("legacy");
    time += PET_TIMING.cardMs + 1;
    assert.deepEqual(counts()?.waiting, { bash: 1 });
    appendFileSync(rust, line(time, "model.request.start", { source: "MainThread" }));
    assert.deepEqual(counts()?.waiting, {});
    for (let n = 0; n < 53; n++) hook("rust-" + n);
    service.hook({ hook_event_name: "PermissionRequest", session_id: "a", requestId: "perm_fallback", tool_name: "Edit" });
    time += PET_TIMING.cardMs + 1;
    assert.deepEqual(counts(), { total: 1, active: 1, done: 0, waitingSessions: 0, waiting: {} });
    appendFileSync(rust, asked(time, "1") + asked(time, "1") + asked(time, "2", "a", "question") + asked(time, "1", "b"));
    assert.deepEqual(counts(), { total: 2, active: 0, done: 0, waitingSessions: 2, waiting: { bash: 2, question: 1 } });
    appendFileSync(rust, answered(time, "1") + answered(time, "1") + asked(time, "1"));
    assert.deepEqual(counts()?.waiting, { question: 1, bash: 1 });
    appendFileSync(rust, line(time, "interaction.cancelled", { interaction: "2" }));
    assert.deepEqual(counts(), { total: 2, active: 1, done: 0, waitingSessions: 1, waiting: { bash: 1 } });
    appendFileSync(rust, line(time, "session.close", {}, "b"));
    assert.deepEqual(counts(), { total: 2, active: 1, done: 0, waitingSessions: 0, waiting: {} });
    appendFileSync(file, line(time, "turn.started", {}));
    counts();
    hook("legacy-again");
    time += PET_TIMING.cardMs + 1;
    assert.deepEqual(counts()?.waiting, { bash: 1 }, "switching back to the legacy CLI keeps guarded approval support");
  } finally { service.configure(resolvePet({ enabled: false })); }
});

test("at restart a real outstanding request survives midnight, answered and expired ones do not", () => {
  const logDir = root();
  const yesterday = start - 30 * 60_000;
  writeFileSync(zcodeLogFile(logDir, new Date(yesterday)), asked(start - PET_TIMING.promptStaleMs - 1, "expired") + asked(yesterday, "1") + asked(yesterday, "2"));
  const file = zcodeLogFile(logDir, new Date(start));
  const end = answered(start + 2, "2");
  writeFileSync(file, answered(start, "1") + end.slice(0, -4));
  const tracker = createPetTracker();
  const reader = createRustLog({ logDir }, tracker.ingestRust, assert.fail);
  reader.poll(start);
  assert.equal(tracker.counts(start).waitingSessions, 1);
  assert.equal(tracker.waiting().length, 1);
  assert.equal(tracker.waiting()[0]?.at, yesterday);
  appendFileSync(file, end.slice(-4));
  reader.poll(start + 2);
  assert.equal(tracker.counts(start + 2).waitingSessions, 0);
});

const sqlite = (() => {
  try { return process.getBuiltinModule?.("node:sqlite") as typeof import("node:sqlite") | undefined; } catch { return undefined; }
})();

test("turn metadata removes orphaned requests on completion, failure, manual stop, archive and a new turn", { skip: !sqlite }, () => {
  const logDir = root(), database = join(logDir, "store.sqlite");
  const db = new sqlite!.DatabaseSync(database);
  try {
    db.exec(`create table session(id text primary key, turn_no integer, deleted_at integer, archived_at integer, parent_id text);
      create table turn(session_id text, turn_no integer, started_at integer, ended_at integer, outcome text, hidden integer, primary key(session_id,turn_no));`);
    for (const [id, outcome] of [["a","completed"],["b","failed"],["c","cancelled"],["d",null],["e",null]] as const) {
      db.prepare("insert into session values(?,1,null,?,null)").run(id, id === "d" ? start : null);
      db.prepare("insert into turn values(?,1,?,?,?,0)").run(id, start - 20, outcome ? start : null, outcome);
    }
    const file = zcodeLogFile(logDir, new Date(start));
    writeFileSync(file, ["a","b","c","d","e"].map(id => asked(start - 100, "missing-end", id)).join("") + asked(start - 5,"new","e"));
    const tracker = createPetTracker();
    const reader = createRustLog({ logDir, database }, tracker.ingestRust, assert.fail);
    reader.poll(start);
    assert.deepEqual(tracker.counts(start), { total: 5, waitingSessions: 1, active: 0, done: 1 });
    assert.deepEqual(tracker.waiting().map(w => [w.sessionId,w.at]), [["e",start - 5]]);
    assert.deepEqual(tracker.failures(start).map(f => f.id), ["b"]);
    db.prepare("update turn set ended_at=?,outcome='completed' where session_id='e'").run(start + 100);
    reader.poll(start + 1200);
    assert.deepEqual(tracker.counts(start + 1200), { total: 5, waitingSessions: 0, active: 0, done: 2 });
  } finally { db.close(); }
});

test("an unreadable store never prevents a real request from being resolved", () => {
  const logDir = root(), database = join(logDir, "store.sqlite");
  writeFileSync(database, "not a database");
  const file = zcodeLogFile(logDir, new Date(start));
  writeFileSync(file, asked(start, "1"));
  const tracker = createPetTracker();
  const warnings: string[] = [];
  const reader = createRustLog({ logDir, database }, tracker.ingestRust, message => warnings.push(message));
  reader.poll(start);
  assert.equal(tracker.mood(start), "waiting");
  appendFileSync(file, answered(start + 1, "1"));
  reader.poll(start + 1);
  assert.equal(tracker.mood(start + 1), "thinking");
  if (sqlite) assert.equal(warnings.length, 1);
});
