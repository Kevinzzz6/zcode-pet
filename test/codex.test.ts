import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, appendFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { codexSource, CodexTurn, emptyCodex, withCodex } from "../src/app/codex.ts";
import { createPetService } from "../src/app/pet-service.ts";
import { zcodeLogFile } from "../src/app/pet-log.ts";
import { resolvePet } from "../src/shared/pet.ts";
const base = Date.now();
const line = (ms: number, type: string, fields: object = {}, kind = "event_msg") =>
  JSON.stringify({ timestamp: new Date(base + ms).toISOString(), type: kind, payload: { type, ...fields } }) + "\n";
const meta = (id: string, source: unknown) => JSON.stringify({ type: "session_meta", payload: { id, source } }) + "\n";
const stats = (s: CodexTurn, ms: number) => {
  const v = emptyCodex();
  s.add(v, base + ms);
  return v;
};
const tokens = (n: number) => ({
  info: { total_token_usage: { output_tokens: n }, last_token_usage: { output_tokens: 10 } },
});
test("Codex output deltas, mixed rate, final window and abort", () => {
  const s = new CodexTurn(base);
  s.ingest(line(-10, "token_count", tokens(2000)));
  s.ingest(line(0, "task_started", { turn_id: "a" }));
  s.ingest(line(2000, "token_count", tokens(2100)));
  s.ingest(line(2010, "token_count", tokens(2100)));
  const c = stats(s, 2050);
  assert.equal(c.rate, 50);
  const v = withCodex({ busy: 0, last: null, reading: { turn: 1, value: 40, phase: "live" } }, c);
  assert.equal(v?.reading?.value, 90);
  assert.equal(v?.reading?.sessions, 2);
  s.ingest(line(3000, "task_complete", { turn_id: "other" }));
  assert.equal(stats(s, 3000).active, 1);
  s.ingest(line(4000, "task_complete", { turn_id: "a" }));
  assert.equal(stats(s, 5000).rate, 25);
  assert.equal(stats(s, 17000).rate, 0);
  assert.equal(stats(s, 17000).done, 1);
  s.ingest(line(18000, "task_started", { turn_id: "b" }));
  s.ingest(line(19000, "turn_aborted"));
  assert.deepEqual(stats(s, 20000), { ...emptyCodex(), total: 1 });
});
test("async acknowledgement does not clear question; answer, timeout and cancellation do", () => {
  const s = new CodexTurn(base);
  s.ingest(line(0, "task_started"));
  const ask = (n: number) =>
    line(n, "function_call", { name: "request_user_input_async", call_id: "call_a" }, "response_item");
  s.ingest(ask(100));
  s.ingest(line(200, "function_call_output", { call_id: "call_a", output: '{"accepted":true}' }, "response_item"));
  assert.equal(stats(s, 700000).mood, "waiting");
  assert.equal(stats(s, 15000000).questions, 0);
  s.ingest(
    line(
      701000,
      "message",
      { role: "user", content: [{ text: "<send_user_message_question_reply>call_a" }] },
      "response_item",
    ),
  );
  assert.equal(stats(s, 701000).questions, 0);
  s.ingest(ask(702000));
  s.ingest(line(703000, "turn_aborted"));
  assert.equal(stats(s, 703000).active, 0);
});
test("desktop and CLI count once, ignore history and children, split line, malformed line, stale turn", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ap-codex-"));
  const reader = codexSource(dir, base, assert.fail);
  t.after(() => {
    reader.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const path = (i: number) => join(dir, "rollout-" + i + ".jsonl");
  for (const [i, source] of ["cli", "vscode", { subagent: {} }].entries())
    writeFileSync(path(i), meta(String(i), source) + line(-50, "task_started"));
  writeFileSync(path(4), meta("4", "vscode") + line(-500, "task_started") + line(-100, "task_complete"));
  await reader.poll(base);
  assert.equal(reader.stats(base).total, 2);
  const finish = line(50, "task_complete");
  appendFileSync(path(0), "bad\n" + finish.slice(0, -4));
  await reader.poll(base + 31000);
  assert.equal(reader.stats(base + 31000).active, 2);
  appendFileSync(path(0), finish.slice(-4));
  await reader.poll(base + 62000);
  assert.equal(reader.stats(base + 62000).done, 1);
  assert.equal(reader.stats(base + 62000).active, 1);
  assert.equal(reader.stats(base + 700000).active, 0);
});
test("service shows combined ZCode and Codex activity and clears on hide", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ap-mix-"));
  writeFileSync(join(dir, "rollout-a.jsonl"), meta("a", "vscode") + line(0, "task_started"));
  const file = zcodeLogFile(dir, new Date());
  writeFileSync(file, "");
  const sounds = { press: "file:///a", release: "file:///b" };
  const service = createPetService({
    assets: { image: "file:///a", sounds: { duck: sounds, fx1: sounds } },
    usage: { turn: () => [], recent: () => [] },
    codexDir: dir,
    logDir: dir,
    pages: () => [{ id: "w", shows: true }],
    send: () => {},
    log: () => {},
    pollMs: 20,
  });
  t.after(() => {
    service.configure(resolvePet({ enabled: false }));
    rmSync(dir, { recursive: true, force: true });
  });
  service.configure(resolvePet({ enabled: true, tps: false }));
  appendFileSync(file, JSON.stringify({ event: "turn.started", sessionId: "sess_main" }) + "\n");
  for (let i = 0; i < 50 && service.payload("w").counts?.active !== 2; i++) await wait(25);
  assert.equal(service.payload("w").counts?.active, 2);
  assert.deepEqual(service.sessions().map(row => row.agent).sort(), ["Codex", "ZCode"]);
  assert.equal(service.payload("w").tps, null);
  service.configure(resolvePet({ enabled: false }));
  assert.equal(service.payload("w").counts, null);
});

test("rapid archive clears an open turn and prompts, resume counts it once", async t => {
  const dir = mkdtempSync(join(tmpdir(), "ap-archive-"));
  const reader = codexSource(dir, base, assert.fail);
  t.after(() => { reader.close(); rmSync(dir, {recursive:true,force:true}); });
  const path = join(dir,"rollout-fast.jsonl");
  writeFileSync(path, meta("fast","cli") + line(0,"task_started",{turn_id:"a"}));
  await reader.poll(base);
  reader.signal({session:"fast",turn:"a",action:"ask",tool:"Bash",key:"test",kind:"command",at:base});
  assert.equal(reader.stats(base+3000).approvals.command,1);
  appendFileSync(path,line(3200,"task_complete",{turn_id:"a"}));
  rmSync(path);
  await reader.poll(base+3500);
  assert.deepEqual(reader.stats(base+3500),{...emptyCodex(),total:1});
  writeFileSync(path,meta("fast","cli")+line(31000,"task_started",{turn_id:"b"}));
  await reader.poll(base+32000);
  assert.equal(reader.stats(base+32000).active,1);
  assert.equal(reader.stats(base+32000).total,1);
  appendFileSync(path,line(33000,"turn_aborted",{turn_id:"b"}));
  await reader.poll(base+33500);
  assert.equal(reader.stats(base+33500).active,0);
});

test("restore reviewer across a large tail without applying another turn's mode", async t => {
  const dir = mkdtempSync(join(tmpdir(), "ap-long-"));
  const reader = codexSource(dir, base, assert.fail);
  t.after(() => { reader.close(); rmSync(dir, {recursive:true,force:true}); });
  for (const id of ["automatic","unknown"]) {
    const path = join(dir,"rollout-"+id+".jsonl");
    writeFileSync(path,meta(id,"vscode")+line(0,"task_started",{turn_id:"old"})+
      line(1,"context",{turn_id:"old",approvals_reviewer:"auto_review"},"turn_context")+
      JSON.stringify({padding:"x".repeat(5*1024*1024)})+"\n"+
      line(50,"item_completed",{turn_id:id==="automatic"?"old":"new"}));
  }
  await reader.poll(base+100);
  for (const id of ["automatic","unknown"]) reader.signal({
    session:id,turn:id==="automatic"?"old":"new",action:"ask",tool:"Bash",key:"mock",kind:"command",at:base+100});
  const snapshot = reader.stats(base+5000);
  assert.deepEqual([snapshot.total,snapshot.active,snapshot.waitingSessions,snapshot.approvals.command],[2,1,1,1]);
});

test("details count one waiting thread, then replace it with one completion and expire it", () => {
  const turn = new CodexTurn(base, "example", "desktop");
  turn.ingest(line(0, "task_started", { turn_id: "a" }));
  for (const call_id of ["a","b"]) turn.ingest(line(100, "function_call",
    { call_id, name: "request_user_input", arguments: "private" }, "response_item"));
  assert.deepEqual(stats(turn, 200).rows, [{
    agent: "Codex", id: "example", source: "desktop", at: base+100,
    updatedAt: base+100, startedAt: base, expiresAt: base+100+4*3600000,
    status: "waiting", actions: ["question", "question"],
  }]);
  turn.ingest(line(300, "task_complete"));
  assert.deepEqual(stats(turn, 400).rows.map(r => [r.status, r.actions]), [["done", []]]);
  assert.equal(stats(turn, 601000).rows.length, 0);
});
