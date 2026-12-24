import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zstdCompressSync } from "node:zlib";
import { dshSource } from "../src/app/dsh.ts";
import { agentCounts, agentPages } from "../src/shared/session.ts";
import { PET_TIMING } from "../src/shared/pet-state.ts";

function fixture(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "dsh-pet-"));
  const now = Date.now();
  mkdirSync(join(home, "storages"));
  const source = dshSource(home);
  t.after(() => {
    source.close();
    rmSync(home, { recursive: true, force: true });
  });
  const event = (type: string, data: object = {}, ms = 0) => ({ type, data, time: now + ms });
  const start = event("turn/start", { turn: 1 });
  const finish = event("turn/end", { turn: 1, reason: { kind: "completed" } }, 2500);
  const frame = (...events: object[]) =>
    zstdCompressSync(Buffer.from(events.map((e) => JSON.stringify(e) + "\n").join("")));
  function session(id: string, ...events: object[]) {
    const dir = join(home, "sessions", "workspace", "session-" + id);
    mkdirSync(dir, { recursive: true });
    const path = join(dir, "session.v4.jsonl.zstd");
    writeFileSync(path, frame({ type: "session", id, version: 4 }));
    appendFileSync(path, frame(...events));
    return path;
  }
  function archive(ids: string[]) {
    writeFileSync(join(home, "storages", "workspace.json"), JSON.stringify({ global: { archivedSessionIds: ids } }));
  }
  return { now, source, event, session, start, finish, frame, archive, home };
}

test("DSH main sessions, inherited prefixes, error, archive, restore, deletion and expiry", async (t) => {
  const { now, source, event, session, start, finish, frame, archive } = fixture(t);
  const path = session("main", start, finish);
  session("error", start, event("turn/end", { turn: 1, reason: { kind: "error" } }));
  session("fork", start, finish, event("session/end-seed", { inherited: true }, 2600));
  for (const data of [{ origin: "subagent" }, { delegationDepth: 1 }])
    writeFileSync(
      session(JSON.stringify(data), start),
      frame({ type: "session", version: 4, id: "child", ...data }, start),
    );
  session("only-policy", event("approval/policy", { policy: "ask" }));
  await source.poll(now + 3000);
  assert.deepEqual(
    source.rows().map((r) => [r.id, r.status]),
    [["main", "done"]],
  );
  assert.deepEqual(source.failures(now+3000),[{agent:"DSH",id:"error",at:now}]);
  archive(["main"]);
  await source.poll(now + 3200);
  assert.equal(source.rows().length, 0);
  archive([]);
  await source.poll(now + 3400);
  assert.equal(source.rows().length, 1);
  await source.poll(now + 2500 + PET_TIMING.doneMs);
  assert.equal(source.rows().length, 0);
  rmSync(path);
  await source.poll(now + 700000);
  assert.equal(source.rows().length, 0);
});

test("DSH retries incomplete frames, pairs concurrent approvals and questions, never exposes payloads", async (t) => {
  const { now, source, event, session, start, frame } = fixture(t);
  const path = session("s", start);
  await source.poll(now);
  assert.equal(source.rows()[0]?.status, "active");
  const bytes = frame(
    event("approval/asked", { id: "1", toolName: "bash", reason: "private" }, 100),
    event("approval/asked", { id: "2", toolName: "apply_patch" }, 110),
    event("tool/call", { name: "ask_user_question", callId: "q", arguments: "private" }, 120),
  );
  appendFileSync(path, bytes.subarray(0, 8));
  await source.poll(now + 3000);
  assert.equal(source.rows()[0]?.status, "active");
  appendFileSync(path, bytes.subarray(8));
  await source.poll(now + 19000);
  assert.deepEqual(
    source.rows().map((r) => [r.status, r.actions]),
    [["waiting", ["command", "edit", "question"]]],
  );
  assert(!JSON.stringify(source.rows()).includes("private"));
  assert.equal(source.speed(now + 19000).active, 0);
  appendFileSync(
    path,
    frame(
      event("approval/decided", { id: "2", outcome: "rejected" }, 20000),
      event("tool/result", { message: { toolCallId: "q", content: [] } }, 21000),
    ),
  );
  await source.poll(now + 35000);
  assert.deepEqual(source.rows()[0]?.actions, ["command"]);
  appendFileSync(path, frame(event("approval/decided", { id: "1", outcome: "cancelled" }, 36000)));
  await source.poll(now + 52000);
  assert.equal(source.rows()[0]?.status, "active");
});

test("DSH timed question waits through completion until a late answer", async (t) => {
  const { now, source, event, session, start, finish, frame } = fixture(t);
  const path = session(
    "s",
    start,
    event("tool/call", { name: "ask_user_question", callId: "q" }),
    event("tool/result", { message: { toolCallId: "q", content: [{ type: "text", text: '{"pending":true}' }] } }),
    finish,
  );
  await source.poll(now + 3000);
  assert.equal(source.rows()[0]?.status, "waiting");
  appendFileSync(path, frame(event("user/message", { source: { kind: "user-question-reply", callId: "q" } }, 4000)));
  await source.poll(now + 6000);
  assert.equal(source.rows()[0]?.status, "done");
});

test("DSH measures from first text through finish, falls back to step timing, drops expired samples", async (t) => {
  const { now, source, event, session, start, finish } = fixture(t);
  const step = event("step/start", { turn: 1, step: 1 });
  const message = (stream: object[]) =>
    event("assistant/message", { turn: 1, step: 1, usage: { outputTokens: 40 }, stream }, 2000);
  session(
    "a",
    start,
    step,
    message([
      { type: "text-chunks", time0: now + 1000 },
      { type: "chunk", time: now + 2000, chunk: { type: "finish" } },
    ]),
    finish,
  );
  session("b", start, step, message([]), finish);
  session("c", start, step, message([]), event("approval/asked", { id: "id" }, 2100));
  await source.poll(now + 3000);
  assert.equal(source.speed(now + 3000).rate, 60);
  assert.equal(source.speed(now + 3000).measured, 2);
  assert.equal(source.speed(now + 14000).rate, 0);
  const counts = agentCounts(source.rows());
  assert.equal(counts.DSH, 3);
  assert.deepEqual(agentPages({ ...counts, Codex: 1, ZCode: 1, "Claude Code": 1 }), [
    ["Codex", "ZCode"],
    ["Claude Code", "DSH"],
  ]);
});

test("plain v4 handles a rewritten file, expiry, deletion and a corrupt neighbor", async (t) => {
  const { now, source, session, start, finish, home } = fixture(t);
  const plain = join(home, "sessions", "workspace", "session-local", "session.v4.jsonl");
  writeFileSync(session("local", start), "corrupt");
  const header = { type: "session", id: "local", version: 4 };
  function write(events: object[]) {
    writeFileSync(plain, events.map((e) => JSON.stringify(e) + "\n").join(""));
  }
  write([header, start, finish]);
  await source.poll(now + 3000);
  assert.equal(source.rows()[0]?.status, "done");
  write([header, start]);
  await source.poll(now + 6000);
  assert.equal(source.rows()[0]?.status, "active");
  rmSync(plain);
  await source.poll(now + 22000);
  assert.equal(source.rows().length, 0);
});
