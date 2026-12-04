// The pet app's main process: its own Electron app, outside ZCode. It reads what ZCode leaves on
// disk (the event log, the usage table), takes the hooks' cards from its inbox, and, when the
// plugin's extension started it (`--link`), what the extension relays on stdin. It shows one pet on
// the desktop and quits when the extension's pipe closes, i.e. with ZCode.
import { app, BaseWindow, ipcMain, Menu, nativeImage, powerMonitor, screen, shell, Tray, WebContentsView } from "electron";
import { appendFileSync, renameSync, statSync, watch } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createLineReader, parseLink, TAKEOVER_EXIT } from "../shared/link.ts";
import { desktopPetAvailability, type PetAssets, type PetSpec, type ResolvedPet } from "../shared/pet.ts";
import { CHANNEL_PET, CHANNEL_PET_GET } from "../shared/protocol.ts";
import { paths, petHome, readSpec, resolveSettings, writeSpec } from "./home.ts";
import { createInbox } from "./inbox.ts";
import { createDesktopPet } from "./pet-desktop.ts";
import { zcodeLogDir } from "./pet-log.ts";
import { createPetService } from "./pet-service.ts";
import { createUsageReader, zcodeUsageDb } from "./pet-usage.ts";

const home = petHome();
const logFile = paths.log(home);
const linked = process.argv.includes("--link");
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
/** The tray's switches: for this run only, over config.json, kept when it is read again. */
let switches: PetSpec = {};
let settings: ResolvedPet = resolveSettings(spec, desktopAvailable);

function resettle() {
  settings = resolveSettings({ ...spec, ...switches }, desktopAvailable);
}

function loadSettings() {
  try {
    spec = readSpec(home);
  } catch (error) {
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

const pet = createPetService({
  assets,
  logDir: zcodeLogDir(),
  usage: createUsageReader(zcodeUsageDb()),
  log,
  pages: () => (desktop?.contents() ? [{ id: PAGE, shows: true, viewing }] : []),
  send(_page, payload) {
    const contents = desktop?.contents();
    if (contents && !contents.isDestroyed()) contents.send(CHANNEL_PET, payload);
  },
});

const inbox = createInbox(home, log);

function apply() {
  pet.configure(settings);
  desktop?.sync(settings, 1);
  rebuildTray();
}

/** Reads the extension's lines until the pipe closes, then quits: ZCode or the extension went away. */
function followLink() {
  const read = createLineReader((line) => {
    const message = parseLink(line);
    if (!message) return;
    if (message.type === "focus") {
      viewing = message.sessionId;
      pet.refresh();
    } else if (message.type === "generate") {
      pet.generate(message);
    }
  });
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk: string) => { try { read(chunk); } catch (error) { log(`link: ${String(error)}`); } });
  process.stdin.on("end", () => app.quit());
  process.stdin.on("error", () => app.quit());
}

let tray: Tray | null = null;

/** The tray's sizes; config.json takes any scale in PET_SCALE's range. */
const SIZES: ReadonlyArray<readonly [string, number]> = [["很小", 0.8], ["小", 1.1], ["中（默认）", 1.5], ["大", 2], ["很大", 2.5]];

function rebuildTray() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: settings.enabled ? "隐藏桌宠" : "显示桌宠", click: () => toggle({ enabled: !settings.enabled }) },
    { label: "大小", submenu: SIZES.map(([label, scale]) => ({ label, type: "radio" as const, checked: settings.scale === scale, click: () => resize(scale) })) },
    { label: "显示速度", type: "checkbox", checked: settings.tps, click: () => toggle({ tps: !settings.tps }) },
    { label: "说话", type: "checkbox", checked: settings.bubble, click: () => toggle({ bubble: !settings.bubble }) },
    { type: "separator" },
    { label: "打开设置文件夹", click: () => void shell.openPath(home) },
    { label: linked ? "退出（随 ZCode 下次启动再出现）" : "退出", click: () => app.quit() },
  ]));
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
    tray.setToolTip("ZCode Pet");
    rebuildTray();
  } catch (error) {
    log(`tray unavailable: ${String(error)}`);
  }
}

/**
 * One pet. The lock lives in the pet's own directory: under bare Electron the default one is shared
 * with every other app run that way. A start that finds it held leaves: a linked one asks the holder
 * to yield and exits TAKEOVER_EXIT, and the extension starts it again shortly (shared/link.ts). A
 * standalone holder yields; a linked one keeps it, and the extension's retries run out. Retrying in
 * this process does not work: once denied the lock, Electron never becomes ready.
 */
app.setName("zcode-pet");
app.setPath("userData", join(home, "electron"));
const locked = app.requestSingleInstanceLock({ link: linked });
/** Below the extension's TAKEOVER_DELAY_MS, so the retry finds the lock free. */
const HANDOVER_DELAY_MS = 500;

app.on("second-instance", (_event, _argv, _cwd, data) => {
  const wantsLink = !!data && typeof data === "object" && (data as { link?: unknown }).link === true;
  if (wantsLink && !linked) {
    log("ZCode's extension started the pet; handing over");
    // Not at once: a holder that quits while the newcomer's request is still being answered leaves
    // the newcomer holding a lock with which Electron never becomes ready. It must see a plain no.
    setTimeout(() => app.quit(), HANDOVER_DELAY_MS).unref?.();
  }
});

if (!locked) app.exit(linked ? TAKEOVER_EXIT : 0);
else run();

function run() {
  app.on("window-all-closed", () => { /* The pet window coming and going never quits the app. */ });
  app.on("will-quit", () => { try { inbox.close(); } catch { /* Best effort. */ } });
  app.whenReady().then(() => {
    try {
      if (process.platform === "darwin") app.dock?.hide();
      loadSettings();
      if (!desktopAvailable) log(`desktop pet is not supported on ${process.platform}; set ZCODE_PET_DESKTOP=force to try`);
      inbox.open(process.pid);
      desktop = createDesktopPet({
        electron: { BaseWindow, WebContentsView, screen, ipcMain, powerMonitor },
        page: join(__dirname, "pet-desktop.html"),
        preload: join(__dirname, "pet-desktop-preload.cjs"),
        positionFile: paths.position(home),
        log,
      });
      ipcMain.handle(CHANNEL_PET_GET, (event) => {
        if (!desktop?.isPage(event.sender)) throw new Error("refused: not the pet page");
        return pet.payload(PAGE);
      });
      createTray();
      apply();
      const poll = setInterval(() => { try { inbox.drain((payload) => pet.hook(payload)); } catch (error) { log(`inbox: ${String(error)}`); } }, 500);
      poll.unref?.();
      try {
        const watcher = watch(home, (_event, file) => { if (String(file) === "config.json") { loadSettings(); apply(); } });
        watcher.on("error", (error) => { log(`config watch stopped: ${String(error)}`); watcher.close(); });
      } catch (error) { log(`config watch unavailable: ${String(error)}`); }
      if (linked) followLink();
      log(`started (${linked ? "linked to ZCode" : "standalone"}, electron ${process.versions.electron})`);
    } catch (error) {
      log(`start failed: ${String(error)}`);
      app.quit();
    }
  }).catch((error: unknown) => log(`ready failed: ${String(error)}`));
}
