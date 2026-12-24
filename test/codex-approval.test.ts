import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { listenApprovals, type Signal } from "../src/app/codex-approval.ts";
import { CodexTurn, emptyCodex } from "../src/app/codex.ts";

const base = Date.now();
const signal: Signal = { session: "s", turn: "t", tool: "Bash", key: "one", kind: "command", action: "ask", at: base };
function event(type: string, turn_id = "t", delta = 0) {
  return JSON.stringify({
    type: "event_msg",
    timestamp: new Date(base + delta).toISOString(),
    payload: { type, turn_id },
  });
}
function fixture() {
  const t = new CodexTurn(base);
  t.ingest(event("task_started"));
  return {
    t,
    stats: (delta = 3000) => {
      const c = emptyCodex();
      t.add(c, base + delta);
      return c;
    },
  };
}
test("delay, auto clearance, duplicate, wrong turn and concurrent prompt resolution", () => {
  const { t, stats } = fixture();
  t.signal(signal);
  assert.deepEqual(stats(1000).approvals, {});
  t.signal({ ...signal, action: "clear", at: base + 1100 });
  assert.deepEqual(stats().approvals, {});
  t.signal({ ...signal, turn: "previous" });
  assert.deepEqual(stats().approvals, {});
  t.signal(signal);
  t.signal(signal);
  t.signal({ ...signal, key: "two", kind: "network" });
  assert.deepEqual(stats().approvals, { command: 1, network: 1 });
  t.signal({ ...signal, action: "clear", key: "two", at: base + 4000 });
  assert.deepEqual(stats(5000).approvals, { command: 1 });
  assert.equal(stats(5000).mood, "waiting");
  t.signal({ ...signal, action: "reset", at: base + 6000 });
  assert.deepEqual(stats(9000).approvals, {});
});
test("denied tool output, stale calls, completion, new turn, abort and timeout", () => {
  for (const end of ["task_complete", "turn_aborted", "turn_failed", "task_started"]) {
    const { t, stats } = fixture();
    t.signal({ ...signal, call: "abc" });
    t.ingest(
      JSON.stringify({
        timestamp: new Date(base + 10).toISOString(),
        type: "response_item",
        payload: { type: "function_call_output", call_id: "abc", output: "denied" },
      }),
    );
    t.signal({ ...signal, call: "abc" });
    assert.deepEqual(stats().approvals, {});
    t.signal({ ...signal, call: "next" });
    assert.equal(stats().approvals.command, 1);
    assert.equal(stats(5 * 3600000).approvals.command, undefined);
    t.signal({ ...signal, call: "last" });
    t.ingest(event(end, end === "task_started" ? "new" : "t", 5000));
    assert.deepEqual(stats(7000).approvals, {});
  }
});
test("observer and private socket: classify minimal signals, ignore automatic and child, no output or payload leaks", async (t) => {
  const home = mkdtempSync("/tmp/ap-observe-");
  const seen: Signal[] = [];
  const close = listenApprovals(home, (s) => seen.push(s), assert.fail);
  t.after(() => {
    close();
    rmSync(home, { recursive: true, force: true });
  });
  async function send(data: object) {
    const child = spawn(process.execPath, ["src/plugin/codex-hook.cjs"], {
      env: { ...process.env, ZCODE_PET_HOME: home },
    });
    let out = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (buf) => (out += buf));
    const done = once(child, "close");
    child.stdin.end(
      JSON.stringify({
        session_id: "s",
        turn_id: "t",
        tool_name: "Bash",
        hook_event_name: "PermissionRequest",
        tool_input: { command: "private-sample" },
        ...data,
      }),
    );
    assert.equal((await done)[0], 0);
    assert.equal(out, "");
  }
  await send({ approval_reviewer: "auto_review" });
  await send({ agent_id: "worker" });
  await send({ hook_event_name: "PreToolUse", tool_name: "Bash" });
  assert.equal(seen.length, 0);
  await send({});
  await send({ tool_name: "apply_patch" });
  await send({ tool_name: "mcp__sample__x" });
  await send({ network_approval_context: { host: "private-sample" } });
  await send({ hook_event_name: "PreToolUse", tool_name: "request_permissions" });
  await send({ hook_event_name: "PostToolUse" });
  await send({ hook_event_name: "Interrupt" });
  await send({ hook_event_name: "Stop" });
  assert.deepEqual(
    seen.map((s) => (s.action === "ask" ? s.kind : s.action)),
    ["command", "edit", "mcp", "network", "permission", "clear", "reset", "reset"],
  );
  assert.equal(JSON.stringify(seen).includes("private-sample"), false);
});

test("bind missing permission id and never settle a different concurrent command", () => {
  const { t, stats } = fixture();
  t.signal({ ...signal, action: "bind", call: "waiting" });
  t.signal(signal);
  t.signal({ ...signal, action: "clear", call: "other", key: "unrelated" });
  assert.equal(stats().approvals.command, 1);
  t.ingest(
    JSON.stringify({
      timestamp: new Date(base + 3500).toISOString(),
      type: "response_item",
      payload: { type: "function_call_output", call_id: "waiting", output: "declined" },
    }),
  );
  assert.deepEqual(stats(4000).approvals, {});
});

test("turn_context suppresses slow auto-reviewed commands, keeps questions and resets next turn", () => {
  const { t, stats } = fixture();
  t.signal(signal);
  t.ingest(JSON.stringify({type:"turn_context",timestamp:new Date(base+1).toISOString(),
    payload:{turn_id:"t",approvals_reviewer:"auto_review"}}));
  assert.deepEqual(stats(20000).approvals,{});
  t.ingest(JSON.stringify({type:"response_item",timestamp:new Date(base+21000).toISOString(),
    payload:{type:"function_call",name:"request_user_input_async",call_id:"question"}}));
  assert.equal(stats(22000).questions,1);
  t.ingest(event("task_started","manual",23000));
  t.signal({...signal,turn:"manual",at:base+24000});
  assert.equal(stats(28000).approvals.command,1);
});

test("one thread with a question and two approvals counts once until all clear", () => {
  const {t,stats}=fixture();
  t.ingest(JSON.stringify({type:"response_item",timestamp:new Date(base+1).toISOString(),
    payload:{type:"function_call",name:"request_user_input",call_id:"q"}}));
  t.signal(signal);
  t.signal({...signal,kind:"edit",key:"other"});
  const state=stats();
  assert.deepEqual([state.total,state.active,state.waitingSessions,state.done],[1,0,1,0]);
  assert.equal(state.questions,1);
  assert.deepEqual(state.approvals,{command:1,edit:1});
  t.signal({...signal,action:"clear",at:base+3100});
  t.signal({...signal,action:"clear",key:"other",at:base+3200});
  assert.equal(stats(3300).waitingSessions,1);
  t.ingest(JSON.stringify({type:"response_item",timestamp:new Date(base+3400).toISOString(),
    payload:{type:"function_call_output",call_id:"q",output:"ok"}}));
  assert.deepEqual([stats(3500).active,stats(3500).waitingSessions],[1,0]);
  t.ingest(event("task_complete","t",4000));
  assert.deepEqual([stats(4100).active,stats(4100).waitingSessions,stats(4100).done],[0,0,1]);
});
