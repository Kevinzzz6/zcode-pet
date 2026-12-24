// Standalone Electron smoke test. All inputs and generated data are isolated.
const { app, webContents, BrowserWindow, Menu, nativeTheme } = require("electron");
const fs = require("node:fs"),
  assert = require("node:assert/strict"),
  { join } = require("node:path");
const home = fs.mkdtempSync(join(require("node:os").tmpdir(), "pet-preferences-"));
const file = (name) => join(home, name);
const write = (name, x) => fs.writeFileSync(file(name), JSON.stringify(x));
const read = (name) => JSON.parse(fs.readFileSync(file(name), "utf8"));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
console.log("Fixture", home);
Object.assign(process.env, {
  ZCODE_PET_HOME: home,
  ZCODE_LOG_DIR: home,
  ZCODE_SESSION_DB_PATH: file("tmp.db"),
  CODEX_HOME: home,
  CLAUDE_CONFIG_DIR: home,
  DSH_HOME: file("dsh"),
});
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
nativeTheme.themeSource = "light";
// Keep optional system notifications fully isolated from the real OS.
const electron = require("electron"),
  sent = [];
const intercept = function () {
  sent.push({ title: this.title, body: this.body, silent: this.silent });
};
const prototype = electron.Notification.prototype;
if (!Reflect.set(prototype, "show", intercept) || prototype.show !== intercept) {
  console.error("No notification mock available");
  app.exit(1);
  process.exit(1);
}
let menu = [];
const build = Menu.buildFromTemplate;
Menu.buildFromTemplate = function (template) {
  if (template.some((i) => i.label === "桌宠设置…")) menu = template;
  return build.call(Menu, template);
};
for (const sub of ["sessions", "projects", "dsh/sessions", "agents/Nova"]) fs.mkdirSync(file(sub), { recursive: true });
write("config.json", { scale: 1.1, volume: 0, unknown: "keep" });
write("agents.json", { version: 1, custom: [{ name: "Nova", color: "#8756BD" }], future: true });
const stamp = Date.now();
const codex = (type, payload) => JSON.stringify({ timestamp: new Date(stamp).toISOString(), type, payload }) + "\n";
fs.writeFileSync(
  file("sessions/rollout-test.jsonl"),
  codex("session_meta", { id: "test-codex", source: "vscode", originator: "Codex Desktop" }) +
    codex("event_msg", { type: "task_started", turn_id: "abc" }),
);
write("sessions/" + process.pid + ".json", {
  sessionId: "cc-test01",
  kind: "interactive",
  status: "waiting",
  pid: process.pid,
  statusUpdatedAt: stamp,
});
write("agents/Nova/one.json", { at: stamp, status: "done", id: "nova-01", title: "no transcript contents here" });
const errors = [];
app.on("web-contents-created", (_, wc) =>
  wc.on("console-message", (m) => {
    if (m.level === "error") {
      errors.push(m.message);
      console.error("renderer", m.message);
    }
  }),
);
require("../plugins/zcode-pet/app/main.cjs");
setTimeout(() => app.exit(2), 50000);
app
  .whenReady()
  .then(async () => {
    await wait(1450);
    const pet = () => webContents.getAllWebContents().find((w) => w.getURL().includes("pet-desktop.html"));
    assert(pet());
    const open = (label) => menu.find((item) => item.label === label).click();
    open("桌宠设置…");
    await wait(900);
    const panel = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("preferences.html"));
    assert(panel);
    const wc = panel.webContents,
      js = (s) => wc.executeJavaScript(s);
    const snap = async (name, w = wc) => {
      await wait(200);
      for (let i = 0; ; i++) {
        try {
          const frame = await w.capturePage(undefined, { stayAwake: true });
          assert(!frame.isEmpty());
          fs.writeFileSync(file(name + ".png"), frame.resize({ width: Math.round(frame.getSize().width / 2) }).toPNG());
          break;
        } catch (e) {
          if (i >= 10) throw e;
          w.invalidate();
          await wait(250);
        }
      }
    };
    const click = async (sel) => {
      await js("document.querySelector(" + JSON.stringify(sel) + ").click()");
      await wait(260);
    };
    const select = (tab) => click('[data-section="' + tab + '"]');
    const input = async (sel, value) => {
      await js(
        "(()=>{const e=document.querySelector(" +
          JSON.stringify(sel) +
          "); e.value=" +
          JSON.stringify(value) +
          ";e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}))})()",
      );
      await wait(250);
    };
    const body = () => js("document.body.innerText");
    const check = async () =>
      assert(
        await js("document.querySelector('#content').scrollWidth <= document.querySelector('#content').clientWidth+1"),
      );

    assert.match(await body(), /桌宠大小/);
    await check();
    await snap("general");
    await click('[data-key="显示生成速度"]');
    assert.equal(read("config.json").tps, false);
    await input('[data-key="桌宠大小"]', "1.3");
    assert.equal(read("config.json").scale, 1.3);
    assert.equal(read("config.json").unknown, "keep");
    await select("agents");
    await check();
    await snap("agents");
    await click('[data-key="上移 ZCode"]');
    assert.equal(read("agents.json").order[0], "ZCode");
    await click('[data-key="显示 Codex"]');
    assert.deepEqual(read("agents.json").hidden, ["Codex"]);
    await click('[data-key="显示 Codex"]');
    assert.equal(read("agents.json").future, true);
    await click('[data-key="添加 Agent"]');
    await input("dialog input[type=text]", "ZCode");
    await click("dialog button[type=submit]");
    assert.match(await body(), /不重复/);
    await input("dialog input[type=text]", "Orbit");
    await input("dialog textarea", "M12 1L23 12L12 23L1 12Z");
    await input("dialog label:last-of-type input", "orbit://session/{id}");
    await snap("editor");
    await click("dialog button[type=submit]");
    assert(read("agents.json").custom.some((a) => a.name === "Orbit"));
    await click('[data-key="编辑 Orbit"]');
    await click("dialog .danger");
    await click("dialog .danger");
    assert.equal(read("agents.json").custom.length, 1);
    open("状态诊断…");
    await wait(480);
    assert.equal(BrowserWindow.getAllWindows().length, 1);
    assert.match(await body(), /test01/);
    assert(!JSON.stringify(await js("window.preferences.report()")).includes("no transcript contents"));
    await check();
    await snap("diagnosis");
    await click(".source");
    assert.match(await body(), /全部来源/);
    await select("reminders");
    await check();
    await snap("reminders");
    await input('[data-key="等待分钟"]', "3");
    assert.equal(read("config.json").reminders.waitMinutes, 3);
    await click('[data-key="定时静默"]');
    assert.equal(read("config.json").reminders.quiet, true);
    await click('[data-key="定时静默"]');
    assert.equal(read("config.json").reminders.system, false);
    await click('[data-key="测试提醒"]');
    assert.match(await body(), /已发送桌宠气泡/);
    await snap("test", pet());
    write("agents/Nova/one.tmp", { at: Date.now(), status: "failed", id: "nova-01" });
    fs.renameSync(file("agents/Nova/one.tmp"), file("agents/Nova/one.json"));
    for (let i = 0; i < 20; i++) {
      await wait(180);
      if (await js("window.preferences.report().then(r=>r.notices.length)")) break;
    }
    await snap("failure", pet());
    const report = await js("window.preferences.report()");
    console.log(
      "notices",
      report.notices,
      report.rows.map((r) => r.status),
    );
    assert.equal(report.notices.length, 1);
    assert.equal(report.notices[0].kind, "failed");
    assert.equal(report.rows.filter((r) => r.status === "failed").length, 1);
    assert.equal((await pet().executeJavaScript("zcodePet.get()")).counts.done, 0);
    assert.equal(sent.length, 0);
    await click('[data-key="macOS 通知"]');
    await click('[data-key="桌宠气泡"]');
    await click('[data-key="测试提醒"]');
    assert.equal(sent.length, 1);
    assert.equal(sent[0].silent, true);
    assert(!JSON.stringify(sent).includes("nova-01"));
    await click('[data-key="桌宠气泡"]');
    await click('[data-key="macOS 通知"]');
    assert.equal(read("config.json").reminders.system, false);
    nativeTheme.themeSource = "dark";
    panel.setSize(690, 530);
    await wait(320);
    await check();
    await snap("dark");
    await select("diagnosis");
    await check();
    await snap("compact");
    await select("general");
    await check();
    await snap("small");
    await click('[data-key="显示桌宠"]');
    assert.equal(read("config.json").enabled, false);
    assert.equal((await js("window.preferences.report()")).rows.length, 0);
    await click('[data-key="显示桌宠"]');
    assert.equal(read("config.json").enabled, true);
    panel.close();
    await wait(200);
    open("智能提醒…");
    await wait(550);
    const reopened = BrowserWindow.getAllWindows()[0].webContents;
    assert.equal(await reopened.executeJavaScript('document.querySelector("h1").textContent'), "智能提醒");
    assert.equal(await reopened.executeJavaScript("window.preferences.state().then(s=>s.rules.waitMinutes)"), 3);
    assert.equal(errors.length, 0);
    console.log("PASS settings, storage, agent editor, order, diagnostics, failure alert, light/dark, hide and reopen");
    if (!process.env.KEEP_PET_FIXTURE) app.once("quit", () => fs.rmSync(home, { force: true, recursive: true }));
    app.quit();
  })
  .catch((e) => {
    console.error(e.stack);
    console.error(fs.readFileSync(file("app.log"), "utf8").slice(-650));
    app.exit(1);
  });
