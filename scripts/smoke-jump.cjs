// Run with Electron from the repository root after npm run build.
// An isolated home, synthetic rows and an intercepted URL handler keep the
// user's agents, desktop pet, and login settings out of the test.
const { app, webContents, BrowserWindow, shell } = require("electron"),
  fs = require("node:fs"),
  assert = require("node:assert/strict"),
  wait = (ms) => new Promise((r) => setTimeout(r, ms));
const { execFileSync } = require("node:child_process");
// Another desktop pet can obscure the test instance at the same position.
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
const home = fs.mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "pet-jump-test-"));
console.log("Fixture", home);
Object.assign(process.env, {
  ZCODE_PET_HOME: home,
  ZCODE_LOG_DIR: home,
  ZCODE_SESSION_DB_PATH: home + "/test.db",
  CODEX_HOME: home,
  CLAUDE_CONFIG_DIR: home,
  DSH_HOME: home + "/dsh",
});
fs.mkdirSync(home + "/sessions");
fs.writeFileSync(home + "/config.json", JSON.stringify({ scale: 1.1, volume: 0 }));
const line = (type, payload) => JSON.stringify({ timestamp: new Date().toISOString(), type, payload }) + "\n";
fs.writeFileSync(
  home + "/sessions/rollout-test.jsonl",
  line("session_meta", { id: "11111111-2222-4333-8444-555555555555", source: "vscode", originator: "Codex Desktop" }) +
    line("event_msg", { type: "task_started", turn_id: "t" }),
);
fs.writeFileSync(
  home + "/sessions/" + process.pid + ".json",
  JSON.stringify({
    sessionId: "claude-demo",
    kind: "interactive",
    status: "busy",
    pid: process.pid,
    statusUpdatedAt: Date.now(),
  }),
);
const config = {
  version: 1,
  custom: [
    {
      name: "Nova",
      color: "#7354D4",
      path: "M12 0L23 10L14 23L1 13ZM8 12L12 16L16 12L12 8Z",
      openUrl: "demo://sessions/{id}",
    },
    { name: "墨迹" },
  ],
};
const writeConfig = () => fs.writeFileSync(home + "/agents.json", JSON.stringify(config));
writeConfig();
const report = (name, data) =>
  execFileSync(process.env.NODE_BIN || "node", ["plugins/zcode-pet/app/report.cjs", name], {
    input: JSON.stringify(data),
    env: process.env,
  });
report("Nova", { id: "custom-1234", title: "测试仪表盘 · 权限确认与超长标题测试", status: "active" });
report("Nova", {
  id: "custom-1234",
  title: "测试仪表盘 · 权限确认与超长标题测试",
  status: "waiting",
  actions: ["command", "permission"],
});
report("墨迹", { id: "abc", status: "done", title: "周报整理" });
const d = home + "/dsh/sessions/project/session-1";
fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(
  d + "/session.v4.jsonl",
  [
    { type: "session", version: 4, id: "dsh-data" },
    { type: "session/title", time: Date.now(), data: { title: "测试 DSH 的会话详情" } },
    { type: "turn/start", time: Date.now(), data: { turn: 1 } },
  ]
    .map((s) => JSON.stringify(s) + "\n")
    .join(""),
);
const opened = [];
const capture = async (url) => {
  opened.push(url);
  await wait(250);
};
Object.defineProperty(shell, "openExternal", { value: capture });
assert.equal(require("electron").shell.openExternal, capture);
require("../plugins/zcode-pet/app/main.cjs");
setTimeout(() => app.exit(2), 35000);
app
  .whenReady()
  .then(async () => {
    await wait(1250);
    const pet = webContents.getAllWebContents().find((w) => w.getURL().includes("pet-desktop.html"));
    const now = new Date();
    fs.appendFileSync(
      home +
        "/zcode-" +
        [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0")].join(
          "-",
        ) +
        ".jsonl",
      JSON.stringify({ event: "turn.started", sessionId: "sess_demo02" }) + "\n",
    );
    const snap = async (wc, name) => {
      for (let attempt = 0; ; attempt++) {
        try {
          const frame = await wc.capturePage(undefined, { stayAwake: true });
          assert(!frame.isEmpty());
          fs.writeFileSync(home + "/" + name + ".png", frame.toPNG());
          return;
        } catch (error) {
          if (attempt >= 8 || !String(error).includes("display surface not available")) throw error;
          wc.invalidate();
          await wait(200);
        }
      }
    };
    const get = () => pet.executeJavaScript("window.zcodePet.get()");
    const click = async () => {
      for (const type of ["mouseMove", "mouseDown", "mouseUp"]) {
        pet.sendInputEvent({ type, x: 130, y: 65, button: "left", clickCount: 1 });
        await wait(75);
      }
    };
    await wait(1100);
    const v = await get();
    console.log(v.agents, v.counts);
    assert.equal(v.counts.active, 4);
    assert.equal(v.counts.waitingSessions, 1);
    assert.equal(v.counts.done, 1);
    assert.equal(v.agents.Nova, 1);
    assert.equal(v.badges.Nova.path, config.custom[0].path);
    await snap(pet, "bubble");
    assert.equal(fs.readdirSync(home + "/agents/Nova").filter((name) => name.endsWith(".json")).length, 1);
    assert.equal(await pet.executeJavaScript('window.zcodePet.jump("Nova","custom-1234").then(r=>r.ok)'), false);
    await click();
    await wait(700);
    const detail = BrowserWindow.getAllWindows()[0].webContents;
    const js = (s) => detail.executeJavaScript(s);
    assert.match(await js("document.body.innerText"), /DeepSeek Harness/);
    assert.equal(await js('document.querySelectorAll(".row").length'), 6);
    assert.equal(await js('document.querySelectorAll(".expand").length'), 6);
    assert.equal(
      await js('document.querySelector(".row.waiting svg path").getAttribute("fill")'),
      config.custom[0].color,
    );
    assert.equal(
      await js('document.querySelector("main").scrollWidth <= document.querySelector("main").clientWidth'),
      true,
    );
    await snap(detail, "details");
    await js('document.querySelector(".expand").click()');
    assert.equal(await js('document.querySelector(".expand").ariaExpanded'), "true");
    await snap(detail, "expanded");
    assert.equal(opened.length, 0);
    await js('document.querySelector("[data-key=\\"Claude Code\\"]").click()');
    await js('document.querySelector(".row").click()');
    await wait(650);
    assert.equal(await js('document.querySelector("footer").innerText'), "无法定位原终端窗口");
    assert.equal(opened.length, 0);
    await snap(detail, "failure");
    fs.writeFileSync(home + "/agents.json", '{"version":');
    await wait(850);
    assert.equal((await get()).agents.Nova, 1);
    assert.match(fs.readFileSync(home + "/app.log", "utf8"), /agents.json/);
    config.hidden = ["ZCode", "Codex", "DSH", "Claude Code"];
    config.custom[1].enabled = false;
    config.custom[0].color = "#D42C87";
    writeConfig();
    await wait(2400);
    assert.equal((await get()).counts.active, 0);
    assert.equal((await get()).counts.done, 0);
    assert.equal((await get()).counts.waitingSessions, 1);
    assert.equal(await js('document.querySelectorAll(".row").length'), 1);
    assert.equal(await js('document.querySelector(".row svg path").getAttribute("fill")'), config.custom[0].color);
    assert.match(await js('document.querySelector("footer").innerText'), /点击会话跳转/);
    await snap(detail, "refresh");
    await js('document.querySelector(".row").click();document.querySelector(".row").click()');
    await wait(570);
    assert.deepEqual(opened, ["demo://sessions/custom-1234"]);
    assert.ok(detail.isDestroyed());
    console.log(
      "PASS isolated window, config, registry, atomic reporter, terminal miss, sender check, one click dispatch",
    );
    if (!process.env.KEEP_PET_FIXTURE) app.once("quit", () => fs.rmSync(home, { recursive: true, force: true }));
    app.quit();
  })
  .catch((err) => {
    console.error(err.stack);
    console.error(fs.readFileSync(home + "/app.log", "utf8").slice(-450));
    app.exit(1);
  });
