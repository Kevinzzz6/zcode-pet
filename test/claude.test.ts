import { withAgentRates } from "../src/app/codex.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { claudeSource } from "../src/app/claude.ts";
import { agentCounts, agentPages } from "../src/shared/session.ts";
import { PET_TIMING } from "../src/shared/pet-state.ts";

function fixture(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "pet-claude-"));
  const projects = join(home, "projects", "test");
  mkdirSync(projects, { recursive: true });
  mkdirSync(join(home, "sessions"));
  const now = Date.now();
  const source = claudeSource(home, pid => pid !== 444);
  t.after(() => { source.close(); rmSync(home, { recursive: true, force: true }); });
  function state(pid: number, status: string, extra = {}) {
    writeFileSync(join(home, "sessions", pid + ".json"), JSON.stringify({
      sessionId: "one", kind: "interactive", pid, status, statusUpdatedAt: now, name: "private", ...extra,
    }));
  }
  function trace(id: string, ...events: object[]) {
    writeFileSync(join(projects, id + ".jsonl"), events.map(e => JSON.stringify({
      type: "assistant", sessionId: id, timestamp: new Date(now).toISOString(),
      message: { stop_reason: "end_turn", content: [{type:"text",text:"private"}] }, ...e,
    })).join("\n") + "\n");
  }
  return { source, now, state, trace };
}

test("Claude registry distinguishes busy, input, permission and idle, ignoring stale PID and nested sessions", async t => {
  const { source, now, state } = fixture(t);
  state(111, "busy");
  state(444, "waiting", { sessionId: "exited" });
  state(222, "busy", { sessionId: "child", parentSessionId: "one" });
  state(333, "busy", { sessionId: "old", updatedAt: now, statusUpdatedAt: now - PET_TIMING.promptStaleMs - 1 });
  await source.poll(now);
  assert.deepEqual(source.rows().map(r => [r.status, r.id]), [["active","one"]]);
  state(112, "waiting", { waitingFor: "input needed", statusUpdatedAt: now + 1 });
  await source.poll(now + 1);
  assert.deepEqual(source.rows().map(r => r.actions), [["question"]]);
  state(112, "waiting", { waitingFor: "permission prompt", statusUpdatedAt: now + 2 });
  await source.poll(now + 2);
  assert.deepEqual(source.rows().map(r => r.actions), [["permission"]]);
  assert.ok(!JSON.stringify(source.rows()).includes("private"));
  state(111, "idle"); state(112, "idle");
  await source.poll(now + 3);
  assert.deepEqual(source.rows(), []);
});

test("Claude tool trace only refines explicit waiting and never exposes input", async t => {
  const { source, now, state, trace } = fixture(t);
  trace("one", { message: {stop_reason:"tool_use", content:[{type:"tool_use",name:"Write",input:"private"}]} });
  await source.poll(now);
  assert.deepEqual(source.rows(), []);
  state(111, "waiting", { waitingFor: "permission prompt" });
  await source.poll(now + 500);
  assert.deepEqual(source.rows().map(r => r.actions), [["edit"]]);
  assert.ok(!JSON.stringify(source.rows()).includes("private"));
  state(111, "busy");
  await source.poll(now + 1000);
  assert.deepEqual(source.rows().map(r => r.status), ["active"]);
});

test("only a successful main turn counts as done and expires after ten minutes", async t => {
  const { source, now, state, trace } = fixture(t);
  trace("one", {}, {type:"custom-title",customTitle:"Test session"});
  trace("agent-demo", {});
  trace("child", {isSidechain:true});
  trace("failure", {isApiErrorMessage:true});
  trace("aborted", {}, {type:"user",message:{content:"[Request interrupted by user]"}});
  state(111, "busy");
  await source.poll(now);
  assert.deepEqual(source.rows().map(r => r.status), ["active"]);
  state(111, "idle");
  await source.poll(now+1000);
  assert.deepEqual(source.rows().map(r => [r.id,r.status,r.title]), [["one","done","Test session"]]);
  await source.poll(now + PET_TIMING.doneMs);
  assert.deepEqual(source.rows(), []);
});

test("two logos per page, no blank pages or empty sources", () => {
  const counts = agentCounts([]);
  assert.deepEqual(agentPages(counts), []);
  counts["Claude Code"] = 3;
  assert.deepEqual(agentPages(counts), [["Claude Code"]]);
  counts.Codex = counts.ZCode = 1;
  assert.deepEqual(agentPages(counts), [["Codex","ZCode"],["Claude Code"]]);
});

function request(id: string, time: number, querySource = "repl_main_thread") {
  return { type: "api-request", id, timestamp: new Date(time).toISOString(), querySource };
}
function response(requestRef: string, time: number, output_tokens: number, stop_reason = "end_turn") {
  return { requestRef, timestamp: new Date(time).toISOString(), message: { stop_reason, usage: {output_tokens} } };
}

test("last response block replaces repeated token totals, excludes tools, idle time and previous requests", async t => {
  const {source, now, trace} = fixture(t);
  trace("one", request("a", now-100000), response("a", now-99000, 45, "tool_use"),
    {type:"user", timestamp:new Date(now-5000).toISOString(), message:{content:[{type:"tool_result"}]}},
    request("b", now-4000, "sdk"), response("b", now-2000,48), response("b", now,48));
  await source.poll(now);
  assert.deepEqual(source.speed(now), {rate:12,active:0,measured:1,turn:now-4000});
  assert.equal(source.speed(now+11999).rate,12);
  assert.equal(source.speed(now+12000).rate,0);
  assert.equal(source.rows().length,1);
});

test("Claude starts busy, measures a completed model request and drops it on approval and resume", async t => {
  const {source, now, trace, state} = fixture(t);
  state(111,"busy");
  trace("one",request("a",now));
  await source.poll(now);
  assert.equal(withAgentRates(undefined,source.speed(now))?.busy,1);
  trace("one",request("a",now),response("a",now+2000,40,"tool_use"));
  await source.poll(now+2000);
  assert.equal(source.speed(now+2000).rate,20);
  state(111,"waiting",{statusUpdatedAt:now+2100});
  await source.poll(now+2100);
  assert.equal(withAgentRates(undefined,source.speed(now+2100)),undefined);
  state(111,"busy",{statusUpdatedAt:now+3000});
  await source.poll(now+3000);
  assert.equal(source.speed(now+3000).rate,0);
});

test("parallel Claude sessions add once alongside Codex and ZCode", async t => {
  const {source,now,trace,state}=fixture(t);
  for (const [pid,id,tokens] of [[111,"one",20],[112,"two",40]] as const) {
    state(pid,"busy",{sessionId:id,statusUpdatedAt:now-3000});
    trace(id,request("a",now-2000),response("a",now,tokens,"tool_use"));
  }
  await source.poll(now);
  const z = {busy:0,last:null,reading:{turn:1,phase:"live" as const,value:35}};
  const v=withAgentRates(z, {active:1,rate:15,measured:1,turn:now},source.speed(now));
  assert.equal(v?.reading?.value,80);
  assert.equal(v?.reading?.sessions,4);
  assert.equal(v?.reading?.buffered,true);
});

test("unpaired, failed, auxiliary, truncated timing and invalid Claude samples are ignored",async t=>{
  const {source,now,trace}=fixture(t);
  trace("missing",response("a",now,50));
  trace("wrong",request("a",now-1000),response("b",now,50));
  trace("side",request("a",now-1000,"session_title"),response("a",now,50));
  trace("short",request("a",now-100),response("a",now,50));
  trace("invalid",request("a",now-1000),response("a",now,-2));
  trace("failed",request("a",now-1000),{...response("a",now,50),isApiErrorMessage:true});
  await source.poll(now);
  assert.deepEqual(source.failures(now),[{agent:"Claude Code",id:"failed",at:now}]);
  assert.equal(source.speed(now).measured,0);
});
