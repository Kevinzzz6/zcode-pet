import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
import { agentCounts, agentPages, type SessionRow } from "../src/shared/session.ts";
import { decodePet, resolvePet } from "../src/shared/pet.ts";
import { PET_TIMING } from "../src/shared/pet-state.ts";
import { fileSource, linkFor, loadAgents, parseAgents, snapshot, emptyAgents } from "../src/app/agent-config.ts";
import { createPetService } from "../src/app/pet-service.ts";
import { zcodeLogFile } from "../src/app/pet-log.ts";
import { jumpSession } from "../src/app/session-jump.ts";

const custom = { name: "助手", color: "#3077E3", path: "M0 0H22L10 10Z", openUrl: "demo://sessions/{id}" };
const settings = (hidden: string[] = []) => parseAgents({ version: 1, hidden, custom: [custom, { name: "Local" }] });
const homeFor = (t: TestContext) => {
  const dir = mkdtempSync(join(tmpdir(), "agent-config-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test("initial config is opt-in, never overwrites existing choices and rejects invalid entries", (t) => {
  const file = join(homeFor(t), "agents.json");
  assert.equal(loadAgents(file).custom.size, 0);
  const text = JSON.stringify({ version: 1, hidden: ["DSH"], custom: [custom] });
  writeFileSync(file, text);
  assert.equal(loadAgents(file).custom.get(custom.name)?.badge.color, custom.color);
  assert.equal(readFileSync(file, "utf8"), text);
  for (const entry of [
    { name: "Codex" },
    { name: "claude" },
    { name: "全部" },
    { name: "constructor" },
    { name: "../bad" },
    { name: "A", path: "M1 2<script>" },
    { name: "A", color: "red" },
    { name: "A", enabled: 1 },
    { name: "A", openUrl: "file://path/{id}" },
  ])
    assert.throws(() => parseAgents({ version: 1, custom: [entry] }));
  assert.throws(() => parseAgents({ version: 1, custom: [{ name: "ABC" }, { name: "abc" }] }));
  assert.throws(() => settings(["bad"]));
  assert.throws(() => parseAgents({ version: 2, custom: [] }));
  writeFileSync(file, "{");
  assert.throws(() => loadAgents(file), /JSON/);
  assert.equal(readFileSync(file, "utf8"), "{");
});
test("only encode one id in the trusted path or query", () => {
  assert.equal(linkFor("https://demo.example/t?id={id}", "a:b+5"), "https://demo.example/t?id=a%3Ab%2B5");
  for (const url of [
    "file://path/{id}",
    "https://{id}/",
    "https://ok/{id}/{id}",
    "http://ok/{id}",
    "ssh://ok/{id}",
    "demo://bad@host/{id}",
    "demo://ok/{oops}",
    "demo://x\\evil/{id}",
  ])
    assert.throws(() => linkFor(url, "ok"));
  for (const id of ["", "..", "%2e%2e", "a/b", "a\nb", "?x=1", "a#b"]) assert.throws(() => linkFor(custom.openUrl, id));
});

test("snapshots ignore malformed data and never pass commands, injected links or raw fields to the renderer", () => {
  const agent = settings().custom.get(custom.name)!;
  const at = Date.now(),
    data = {
      id: "x",
      status: "waiting",
      at,
      title: "Hello",
      openUrl: "bad",
      command: "anything",
      actions: ["unknown"],
    };
  assert.deepEqual(snapshot(agent, data, at)?.row, {
    agent: custom.name,
    badge: agent.badge,
    id: "x",
    at,
    status: "waiting",
    actions: ["other"],
    title: "Hello",
  });
  for (const change of [{ at: at + 5001 }, { at: at - PET_TIMING.promptStaleMs }, { status: "bogus" }, { id: "../" }])
    assert.equal(snapshot(agent, { ...data, ...change }, at), undefined);
});
test("per-agent isolation, newest state wins even after expiration, dynamic icons, speed and hot removal", async (t) => {
  const home = homeFor(t),
    at = Date.now();
  let config = settings();
  const src = fileSource(home, () => config);
  t.after(() => src.close());
  const dir = join(home, "agents", custom.name);
  mkdirSync(dir, { recursive: true });
  const other = join(home, "agents", "Local");
  mkdirSync(other);
  function write(path: string, status: string, ms: number) {
    writeFileSync(path, JSON.stringify({ id: "same", status, tps: 10, at: ms, actions: ["command", "question"] }));
  }
  write(join(dir, "older.json"), "waiting", at - 1);
  write(join(dir, "new.json"), "done", at);
  write(join(other, "one.json"), "waiting", at);
  writeFileSync(join(dir, "broken.json"), "{");
  writeFileSync(
    join(dir, "big.json"),
    JSON.stringify({ id: "too-big", status: "active", at, other: "x".repeat(17000) }),
  );
  symlinkSync(join(other, "one.json"), join(dir, "link.json"));
  await src.poll(at);
  assert.deepEqual(
    src.rows().map((r) => r.status),
    ["done", "waiting"],
  );
  assert.deepEqual(agentPages(agentCounts(src.rows())), [[custom.name, "Local"]]);
  assert.equal(src.rows()[0]?.badge?.path, custom.path);
  assert.equal(src.speed(at).rate, 10);
  assert.equal(src.speed(at + 30000).rate, 0);
  await src.poll(at + PET_TIMING.doneMs);
  assert.deepEqual(
    src.rows().map((r) => r.agent),
    ["Local"],
  );
  config = emptyAgents();
  assert.deepEqual(src.rows(), []);
  await src.poll(at + PET_TIMING.doneMs);
  assert.deepEqual(src.rows(), []);
});

test("hiding sources updates all session counts, badges and actions while the service remains live", async (t) => {
  const home = homeFor(t),
    dir = join(home, "agents", custom.name);
  let config = settings();
  mkdirSync(dir, { recursive: true });
  const file = zcodeLogFile(home, new Date());
  writeFileSync(file, "");
  const at = Date.now();
  writeFileSync(
    join(dir, "one.json"),
    JSON.stringify({ id: "same", at, status: "waiting", actions: ["permission", "command"] }),
  );
  const sound = { press: "file:///a", release: "file:///b" };
  const service = createPetService({
    home,
    agentConfig: () => config,
    assets: { image: "file:///a", sounds: { duck: sound, fx1: sound } },
    usage: { turn: () => [], recent: () => [] },
    logDir: home,
    pages: () => [{ id: "w", shows: true }],
    send: () => {},
    log: () => {},
    pollMs: 20,
  });
  t.after(() => service.configure(resolvePet({ enabled: false })));
  service.configure(resolvePet({ enabled: true, tps: false }));
  appendFileSync(file, JSON.stringify({ event: "turn.started", sessionId: "sess_123" }) + "\n");
  for (let i = 0; i < 50 && service.sessions().length !== 2; i++) await wait(25);
  const payload = service.payload("w");
  assert.equal(payload.counts?.active, 1);
  assert.equal(payload.counts?.waitingSessions, 1);
  assert.deepEqual(payload.counts?.waiting, { permission: 1, command: 1 });
  const view = decodePet({
    ...payload,
    agents: agentCounts(service.sessions()),
    badges: { [custom.name]: config.custom.get(custom.name)!.badge, invalid: { color: "red" } },
  });
  assert.equal(view?.agents?.[custom.name], 1);
  assert.equal(view?.badges?.[custom.name]?.path, custom.path);
  assert.equal(view?.badges?.invalid, undefined);
  config = settings(["ZCode"]);
  for (let i = 0; i < 50 && service.sessions().some((r) => r.agent === "ZCode"); i++) await wait(25);
  for (let i = 0; i < 50 && !service.sessions().length; i++) await wait(25);
  assert.equal(service.payload("w").counts?.active, 0);
  assert.equal(service.payload("w").counts?.waitingSessions, 1);
  config = emptyAgents();
  service.refresh();
  assert.deepEqual(
    service.sessions().map((r) => r.agent),
    ["ZCode"],
  );
  assert.deepEqual(service.payload("w").counts?.waiting, {});
});

const id = "11111111-2222-4333-8444-555555555555";
function row(agent: string, source = "desktop"): SessionRow {
  return { agent, source, id, status: "active", at: Date.now(), actions: [], title: "demo" };
}
function jumpFixture(t: TestContext) {
  const claudeHome = homeFor(t);
  mkdirSync(join(claudeHome, "sessions"));
  const calls: string[][] = [],
    urls: string[] = [];
  const context = {
    config: settings(),
    claudeHome,
    codexFile: () => "/some/rollout.jsonl",
    openExternal: async (url: string) => {
      urls.push(url);
    },
    execute: async (file: string, args: string[]) => {
      calls.push([file, ...args]);
      return "ok";
    },
  };
  const jump = (r: SessionRow) => jumpSession([r], r.agent, r.id, context);
  return { calls, urls, context, jump };
}
test("only a known live row may route a desktop or configured link", async (t) => {
  const { context, calls, urls, jump } = jumpFixture(t);
  assert.equal((await jump(row("Codex"))).ok, true);
  assert.deepEqual(calls, [["/usr/bin/open", "-b", "com.openai.codex", "codex://threads/" + id]]);
  assert.equal((await jump(row("Codex", "vscode"))).ok, false);
  assert.equal((await jump({ ...row("Codex"), id: "anything" })).ok, false);
  assert.equal((await jumpSession([row("Codex")], "Codex", "missing", context)).ok, false);
  assert.equal((await jumpSession([], custom.name, id, context)).ok, false);
  assert.equal((await jump(row("Local"))).ok, false);
  assert.equal((await jump(row(custom.name))).ok, true);
  assert.deepEqual(urls, ["demo://sessions/" + id]);
  context.config = settings(["Codex"]);
  assert.equal((await jump(row("Codex"))).ok, false);
  assert.equal(calls.length, 1);
});
test("native session routing refuses ambiguous titles, preserves permission failures and handles already focused ZCode", async (t) => {
  const { context, calls, jump } = jumpFixture(t);
  const r = row("ZCode");
  assert.equal((await jumpSession([r, { ...r, id: "two" }], r.agent, id, context)).ok, false);
  assert.equal((await jump({ ...r, title: undefined })).ok, false);
  assert.equal(calls.length, 0);
  assert.equal((await jumpSession([r], r.agent, id, { ...context, viewing: id })).ok, true);
  assert.deepEqual(calls[0]?.slice(1), ["ZCode", ""]);
  assert.equal((await jump(row("DSH"))).ok, true);
  assert.deepEqual(calls[1]?.slice(1), ["DSH", "demo"]);
  context.execute = async () => "permission";
  assert.match((await jump(r)).message!, /辅助功能/);
});
test("missing or ambiguous CLI owners only show a locating error with no fallback launch", async (t) => {
  const { context, calls, urls, jump } = jumpFixture(t);
  const fail = { ok: false, message: "无法定位原终端窗口" };
  assert.deepEqual(await jump(row("Claude Code")), fail);
  assert.equal(calls.length, 0);
  context.execute = async (file, args) => {
    calls.push([file, ...args]);
    return "p123\np321";
  };
  assert.deepEqual(await jump(row("Codex", "cli")), fail);
  assert.deepEqual(
    calls.map((c) => c[0]),
    ["/usr/sbin/lsof"],
  );
  context.execute = async () => {
    throw Error("no command should leak");
  };
  assert.deepEqual(await jump(row("Codex", "exec")), fail);
  assert.deepEqual(urls, []);
});
test("Codex CLI selects only the exact live tty in its terminal and rejects non-tty owners", async (t) => {
  const { context, calls, jump } = jumpFixture(t);
  let tty = "ttys004",
    app = "Terminal";
  context.execute = async (file, args) => {
    calls.push([file, ...args]);
    if (file.endsWith("lsof")) return "p123";
    if (file.endsWith("ps")) return args[1] === "123" ? "221 " + tty + " /path/codex" : "1 ?? /app/" + app;
    return "ok";
  };
  assert.equal((await jump(row("Codex", "cli"))).ok, true);
  assert.equal(calls.at(-1)?.at(-1), "/dev/ttys004");
  assert.match(calls.at(-1)?.[2] ?? "", /com.apple.Terminal/);
  app = "iTerm2";
  assert.equal((await jump(row("Codex", "cli"))).ok, true);
  assert.match(calls.at(-1)?.[2] ?? "", /com.googlecode.iterm2/);
  tty = "??";
  assert.equal((await jump(row("Codex", "cli"))).ok, false);
  assert.equal(calls.at(-1)?.[0], "/bin/ps");
});
test("Claude resolves an idle matching PID and a unique live Tern pane, and rechecks before focus", async (t) => {
  const { context, calls, jump } = jumpFixture(t);
  const file = join(context.claudeHome, "sessions", process.pid + ".json");
  writeFileSync(file, JSON.stringify({ kind: "interactive", pid: process.pid, sessionId: id, status: "idle" }));
  let pane = 345,
    secondRead = false;
  context.execute = async (file, args) => {
    calls.push([file, ...args]);
    if (file.endsWith("ps"))
      return args[1] === String(process.pid)
        ? "99 ttys005 /path/claude"
        : "1 ?? /Applications/Tern.app/Contents/MacOS/tern";
    if (args[0] === "tern") return secondRead ? String(++pane) : "345";
    if (args[0] === "inspect")
      return JSON.stringify({
        clients: [{ kind: "window", window: "" }],
        sessions: [{ tabs: [{ blocks: [{ id: pane, live: true, exited: null }] }] }],
      });
    return "ok";
  };
  assert.equal((await jump(row("Claude Code"))).ok, true);
  assert.deepEqual(calls.find((c) => c[1] === "focus")?.slice(1), ["focus", "345", "--window", ""]);
  calls.length = 0;
  pane = 123;
  assert.equal((await jump(row("Claude Code"))).ok, false);
  assert.ok(!calls.some((c) => c[1] === "focus"));
  secondRead = true;
  pane = 344;
  assert.equal((await jump(row("Claude Code"))).ok, false);
  assert.ok(!calls.some((c) => c[1] === "focus"));
});
