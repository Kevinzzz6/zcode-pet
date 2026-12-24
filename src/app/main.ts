// Independent desktop application. ZCode is an optional data source.
import { app, Notification, BaseWindow, ipcMain, Menu, nativeImage, powerMonitor, screen, shell, Tray, WebContentsView } from "electron";
import { accessSync, constants, appendFileSync, renameSync, statSync, watch } from "node:fs";
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { listenApprovals } from "./codex-approval.ts";
import { listenForZCode } from "../shared/bridge.ts";
import { desktopPetAvailability, type PetAssets, type PetSpec, type ResolvedPet } from "../shared/pet.ts";
import { emptyAgents, loadAgents } from "./agent-config.ts";
import { jumpSession } from "./session-jump.ts";
import { agentCounts } from "../shared/session.ts";
import { createSessionWindow, withTitles } from "./session-window.ts";
import { CHANNEL_JUMP, CHANNEL_DETAILS, CHANNEL_SESSIONS, CHANNEL_PET, CHANNEL_PET_GET } from "../shared/protocol.ts";
import { paths, petHome, readSpec, resolveSettings, writeSpec } from "./home.ts";
import { createInbox } from "./inbox.ts";
import { createDesktopPet } from "./pet-desktop.ts";
import { petMenuTemplate, type PetMenuActions } from "./pet-menu.ts";
import { zcodeLogDir } from "./pet-log.ts";
import { rustPaths } from "./zcode-rust.ts";
import { createPetService } from "./pet-service.ts";
import { createUsageReader, zcodeUsageDb } from "./pet-usage.ts";

import { preferencesWindow } from "./preferences-window.ts";
import { readDocument, saveDocument, saveGeneral } from "./preference-store.ts";
import { createMonitor } from "./monitor.ts";
import { reminders } from "./reminders.ts";
import { agents } from "../shared/session.ts";
import { defaultRules, parseRules, type Preferences, type Report, type AgentDocument } from "../shared/preferences.ts";

const home = petHome();
const logFile = paths.log(home);
let zcodePeers = 0, hookAt = 0, hookReady = false;
let stopApprovals: (() => void) | undefined;
let disconnect: (() => void) | undefined;
const PAGE = "desktop";

function log(message: string) {
  try {
    if ((statSync(logFile, { throwIfNoEntry: false })?.size ?? 0) > 256 * 1024) renameSync(logFile, `${logFile}.old`);
    appendFileSync(logFile, `${new Date().toISOString()} ${message}\n`);
  } catch {
    // Logging is best effort.
  }
}

const desktopAvailable = desktopPetAvailability(process.platform, process.env) !== "unavailable";
/** config.json, as last read. */
let spec: PetSpec = {};
let rules = defaultRules;
let generalIssue = "";
/** The tray's switches: for this run only, over config.json, kept when it is read again. */
let switches: PetSpec = {};
let settings: ResolvedPet = resolveSettings(spec, desktopAvailable);

function resettle() {
  settings = resolveSettings({ ...spec, ...switches }, desktopAvailable);
}

function loadSettings() {
  try {
    const next = readSpec(home) as PetSpec & {reminders?:unknown};
    rules = parseRules(next.reminders ?? {});
    spec = next;
    generalIssue = "";
  } catch (error) {
    generalIssue = "通用或提醒配置有误，沿用上次设置";
    // A half-written config.json during editing is normal; keep the last good one.
    log(`config error, keeping previous settings: ${String(error)}`);
  }
  resettle();
}

const assets: PetAssets = (() => {
  const url = (name: string) => pathToFileURL(join(__dirname, "pets", "fox", name)).href;
  return { image: url("fox.png"), sounds: { duck: { press: url("Ya1.mp3"), release: url("Ya2.mp3") }, fx1: { press: url("D1.mp3"), release: url("D2.mp3") } } };
})();

/** The conversation focused in ZCode, as the extension says; undefined without the extension. */
let viewing: string | null | undefined;
let desktop: ReturnType<typeof createDesktopPet> | null = null;

const details = createSessionWindow(log);
const agentFile = join(home, "agents.json");
let registry = emptyAgents();
let agentError = "";
let documentState:{agents:AgentDocument;revision:string} = {agents:{version:1,custom:[]},revision:""};
function reloadAgents() {
  try {
    const next = loadAgents(agentFile);
    documentState = readDocument(agentFile);
    registry = next;
    agentError = "";
  } catch (error) {
    agentError = "Agent 配置错误，沿用上次设置";
    log("agents.json: " + String(error));
  }
}
function decorations() {
  const rows = pet.sessions();
  return {
    agents: agentCounts(rows, registry.order),
    badges: Object.fromEntries(rows.filter(row => row.badge).map(row => [row.agent, row.badge!])),
  };
}
const claudeHome = process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
const codexHome = process.env.CODEX_HOME || join(homedir(), ".codex");
const dshHome = process.env.DSH_HOME || join(homedir(), ".dsh");
const delivery = reminders(()=>desktop?.contents(),()=>panel.open("diagnosis"),log);
const monitor = createMonitor(Date.now(),()=>rules,batch=>{delivery.deliver(batch,rules)});
let codexLabel = "";
let zcodeLabel = "";
const rust = rustPaths();
const pet = createPetService({
  codexDir: join(codexHome, "sessions"),
  dshDir: dshHome,
  observe(rows, failures, time) {
    monitor.observe(rows, failures, time);
    const zcode = rows.filter(row => row.agent === "ZCode");
    const active = zcode.filter(row => row.status === "active").length;
    const done = zcode.filter(row => row.status === "done").length;
    const waiting = zcode.filter(row => row.status === "waiting");
    const actions = waiting.reduce((sum, row) => sum + row.actions.length, 0);
    const label = `ZCode   活跃 ${active} · 完成 ${done} · 等你 ${waiting.length}（${actions} 项）`;
    if (zcodeLabel !== label) {
      zcodeLabel = label;
      log(label);
    }
  },
  claudeDir: claudeHome,
  home,
  agentConfig: () => registry,
  onCodex({active, done, questions, approvals, waitingSessions}) {
    const pending = questions + Object.values(approvals).reduce((sum, n) => sum + n, 0);
    const label = `Codex   活跃 ${active} · 完成 ${done} · 等你 ${waitingSessions}${pending > waitingSessions ? `（${pending} 项）` : ""}`;
    if (label === codexLabel) return;
    codexLabel = label;
    log(label);
    rebuildTray();
  },
  assets,
  logDir: zcodeLogDir(),
  rust,
  usage: createUsageReader(zcodeUsageDb()),
  log,
  pages: () => (desktop?.contents() ? [{ id: PAGE, shows: true, viewing }] : []),
  send(_page, payload) {
    const contents = desktop?.contents();
    if (contents && !contents.isDestroyed()) contents.send(CHANNEL_PET, { ...payload, ...decorations() });
  },
});

const inbox = createInbox(home, log);

function apply() {
  details.close();
  pet.configure(settings);
  desktop?.sync(settings, 1);
  if (!settings.enabled) monitor.pause();
  panel.refresh(settings.capture);
  rebuildTray();
}

function startBridge() {
  try {
    disconnect = listenForZCode(home, message => {
      if (!message || message.type === "focus") {
        viewing = message?.sessionId;
        pet.refresh();
      } else if (message.type === "generate") pet.generate(message);
    }, log, count => {zcodePeers = count;});
  } catch (error) { log(`bridge unavailable: ${String(error)}`); }
}

function loginEnabled() {
  try { return app.getLoginItemSettings().openAtLogin; }
  catch (error) { log(`login settings: ${String(error)}`); return false; }
}

function setLogin(enabled: boolean) {
  try {
    app.setLoginItemSettings({ openAtLogin: enabled });
    log(`login requested=${enabled} enabled=${loginEnabled()}`);
  } catch (error) { log(`login: ${String(error)}`); }
  panel.refresh(settings.capture);
  rebuildTray();
}

let tray: Tray | null = null;

/** What the menu's items do, whether it is the tray's or the one a right-click on her pops up. */
const menuActions: PetMenuActions = {
  preferences: section => panel.open(section),
  codex: () => registry.hidden.has("Codex") ? "" : codexLabel,
  agentError: () => agentError,
  openAgents: () => {
    if (process.platform === "darwin") execFile("/usr/bin/open", ["-e", agentFile], err => { if (err) void shell.openPath(home); });
    else void shell.openPath(agentFile);
  },
  login: app.isPackaged && process.platform === "darwin" ? { enabled: loginEnabled, set: setLogin } : undefined,
  toggle,
  resize,
  openSettings: () => void shell.openPath(home),
  quit: () => app.quit(),
};

function preferences(): Preferences {
  return { general:settings, login:menuActions.login?.enabled() ?? null, rules, ...documentState,
    systemSupported: Notification.isSupported(), issue: [generalIssue,agentError].filter(Boolean).join(" · ") };
}
function diagnosticReport(): Report {
  const directories: Record<string,[string[],string]> = {
    Codex:[[join(codexHome,"sessions")],"会话日志 · " + (hookReady ? hookAt ? "已收到 Hook" : "端口就绪" : "端口不可用")],
    ZCode:[[rust.logDir,zcodeLogDir()],"交互与回合状态 · " + (zcodePeers ? "插件已连接" : "插件未连接")],
    "Claude Code":[[join(claudeHome,"sessions"),join(claudeHome,"projects")],"进程登记与会话记录"],
    DSH:[[join(dshHome,"sessions")],"本地会话日志"],
  };
  const names=new Set([...(registry.order??[]),...agents,...documentState.agents.custom.map(item=>item.name)]);
  const sources=[...names].map(name=>{
    const [folders,via]=directories[name]??[[join(home,"agents",name)],"本地 JSON 快照"];
    const readable=folders.some(dir=>{try{
      if (!statSync(dir).isDirectory()) return false;
      accessSync(dir,constants.R_OK|constants.X_OK);return true;
    }catch{return false}});
    return {name,enabled:agents.some(a=>a===name)?!registry.hidden.has(name):registry.custom.has(name),via,readable,last:monitor.last(name)};
  });
  const warnings=[agentError,generalIssue, rules.system?delivery.error():""];
  if(!settings.enabled) warnings.push("桌宠已隐藏，会话采集和智能提醒已暂停");
  return {...monitor.snapshot(),sources,warnings:warnings.filter(Boolean)};
}
const panel = preferencesWindow({state:preferences,report:diagnosticReport,log,change(request){
  let note:string|undefined;
  switch(request.kind){
    case "general": {
      if(generalIssue)throw Error(generalIssue);
      const patch=saveGeneral(home,request.patch);
      for(const k of Object.keys(patch))delete switches[k as keyof PetSpec];
      loadSettings();apply();break;
    }
    case "login":
      if(!menuActions.login||typeof request.enabled!=="boolean")throw Error("此版本无法设置登录自启");
      setLogin(request.enabled);
      if(loginEnabled()!==request.enabled)throw Error("登录项未生效，请检查系统设置");
      break;
    case "rules": {
      if(generalIssue)throw Error(generalIssue);
      const next=parseRules(request.patch,rules);
      saveGeneral(home,next,true);
      loadSettings();break;
    }
    case "agents":
      if(agentError)throw Error(agentError);
      saveDocument(agentFile,request.revision,request.value);
      reloadAgents();pet.refresh();rebuildTray();break;
    case "test":
      note=delivery.deliver([],rules);break;
    case "folder":
      void shell.openPath(home);break;
    default: throw Error("未知设置");
  }
  return {ok:true,state:preferences(),note};
}});

function rebuildTray() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate(petMenuTemplate(settings, menuActions, false)));
}

/** Asked for when she is right-clicked: the tray's menu, in her window, where the cursor is. */
function popupMenu() {
  const petWindow = desktop?.window();
  if (!petWindow) return;
  try {
    Menu.buildFromTemplate(petMenuTemplate(settings, menuActions, false)).popup({ window: petWindow });
  } catch (error) {
    log(`menu: ${String(error)}`);
  }
}

/** Tray switches apply at once and only for this run; config.json stays the user's to edit. */
function toggle(patch: PetSpec) {
  switches = { ...switches, ...patch };
  resettle();
  apply();
}

/** Unlike the switches, a size is kept: written to config.json, the only setting the app writes. */
function resize(scale: number) {
  try {
    writeSpec(home, { scale });
    spec = { ...spec, scale };
    // A size kept for this run only, after an earlier failure, would hide the saved one.
    const { scale: _unsaved, ...rest } = switches;
    switches = rest;
    resettle();
    apply();
  } catch (error) {
    log(`size not saved, applied for this run: ${String(error)}`);
    toggle({ scale });
  }
}

function createTray() {
  try {
    const icon = nativeImage.createFromPath(join(__dirname, "pets", "fox", "fox.png")).resize({ width: 18, height: 18 });
    tray = new Tray(icon);
    tray.setToolTip("Agent Pet");
    rebuildTray();
  } catch (error) {
    log(`tray unavailable: ${String(error)}`);
  }
}

app.setName("Agent Pet");
app.setPath("userData", join(home, "electron"));
if (!app.requestSingleInstanceLock()) app.exit(0);
else run();

function run() {
  app.on("window-all-closed", () => { /* The pet window coming and going never quits the app. */ });
  app.on("will-quit", () => { try { stopApprovals?.(); disconnect?.(); inbox.close(); } catch { /* Best effort. */ } });
  app.whenReady().then(() => {
    try {
      if (process.platform === "darwin") app.dock?.hide();
      loadSettings();
      if (!desktopAvailable) log(`desktop pet is not supported on ${process.platform}; set ZCODE_PET_DESKTOP=force to try`);
      inbox.open(process.pid);
      panel.register();
      reloadAgents();
      desktop = createDesktopPet({
        electron: { BaseWindow, WebContentsView, screen, ipcMain, powerMonitor },
        page: join(__dirname, "pet-desktop.html"),
        preload: join(__dirname, "pet-desktop-preload.cjs"),
        positionFile: paths.position(home),
        menu: popupMenu,
        log,
      });
      ipcMain.handle(CHANNEL_PET_GET, (event) => {
        if (!desktop?.isPage(event.sender)) throw new Error("refused: not the pet page");
        return { ...pet.payload(PAGE), ...decorations() };
      });
      ipcMain.on(CHANNEL_DETAILS, event => {
        if (details.owns(event.sender)) return details.close();
        const owner = desktop?.window();
        if (!owner || !desktop?.isPage(event.sender)) return;
        try { details.toggle(owner, settings.capture); }
        catch { details.close(); log("session window unavailable"); }
      });
      ipcMain.handle(CHANNEL_JUMP, (event, agent: unknown, id: unknown) =>
        details.jump(event.sender, () => jumpSession(withTitles(pet.sessions(), codexHome), agent, id, {
          config: registry, viewing, codexFile: pet.codexFile, claudeHome,
          openExternal: url => shell.openExternal(url),
        })));
      ipcMain.handle(CHANNEL_SESSIONS, event => {
        if (!details.owns(event.sender)) return [];
        return withTitles(pet.sessions(), codexHome);
      });
      createTray();
      apply();
      // What the inbox brought is shown at once. The log is read first in there, so a tool call ZCode has already begun is no card.
      const poll = setInterval(() => {
        let told = false;
        try {
          inbox.drain((payload) => {
            told = pet.hook(payload) || told;
          });
        } catch (error) {
          log(`inbox: ${String(error)}`);
        }
        if (!told) return;
        try {
          pet.refresh();
        } catch (error) {
          log(`inbox refresh: ${String(error)}`);
        }
      }, 500);
      poll.unref?.();
      try {
        let pending: ReturnType<typeof setTimeout> | undefined;
        const watcher = watch(home, (_event, file) => {
          if (String(file) === "config.json") { loadSettings(); apply(); }
          if (String(file) === "agents.json") {
            clearTimeout(pending);
            pending = setTimeout(() => { reloadAgents(); pet.refresh(); rebuildTray(); panel.refresh(settings.capture); }, 200);
          }
        });
        watcher.on("error", (error) => { log(`config watch stopped: ${String(error)}`); watcher.close(); });
      } catch (error) { log(`config watch unavailable: ${String(error)}`); }
      startBridge();
      try { stopApprovals = listenApprovals(home, s => { hookAt = s.at; pet.approval(s); }, log, ready => { hookReady = ready; }); }
      catch { log("Codex approval listener unavailable"); }
      if (menuActions.login && process.argv.includes("--enable-login")) setLogin(true);
      log(`started (standalone, login=${menuActions.login?.enabled()}, electron ${process.versions.electron})`);
    } catch (error) {
      log(`start failed: ${String(error)}`);
      app.quit();
    }
  }).catch((error: unknown) => log(`ready failed: ${String(error)}`));
}
