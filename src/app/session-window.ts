import { BrowserWindow, screen, type BaseWindow } from "electron";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { SessionRow } from "../shared/session.ts";
import { zcodeUsageDb } from "./pet-usage.ts";
import { rustPaths } from "./zcode-rust.ts";

export function withTitles(rows: SessionRow[], codexHome: string) {
  const result = rows.map(row => ({ ...row }));
  for (const source of ["Codex", "ZCode", "rust"]) {
    const group = result.filter(row => source === "Codex" ? row.agent === "Codex"
      : row.agent === "ZCode" && (row.source === "rust") === (source === "rust"));
    if (!group.length) continue;
    let db: DatabaseSync | undefined;
    try {
      const codex = source === "Codex";
      const file = codex ? join(codexHome, "state_5.sqlite") : source === "rust" ? rustPaths().database : zcodeUsageDb();
      if (!file) continue;
      db = new DatabaseSync(file, { readOnly: true });
      const query = db.prepare(codex ? "SELECT title FROM threads WHERE id=?" : "SELECT title FROM session WHERE id=?");
      for (const row of group) {
        const title = query.get(row.id)?.title;
        if (typeof title === "string" && !/[\r\n]/.test(title) && !title.includes("/") && title.length <= 100)
          row.title = title.trim();
      }
    } catch { /* A missing or locked database leaves the short session number. */ }
    finally { db?.close(); }
  }
  return result;
}

export function createSessionWindow(log: (s: string) => void) {
  let panel: BrowserWindow | null = null;
  let locating: BrowserWindow | null = null;
  function close() {
    if (panel && !panel.isDestroyed()) panel.destroy();
    panel = null;
  }
  function toggle(owner: BaseWindow, capture: boolean) {
    if (panel) return close();
    const pet = owner.getBounds();
    const area = screen.getDisplayMatching(pet).workArea;
    const width = Math.min(360, area.width), height = Math.min(446, area.height);
    const left = pet.x - width - 8;
    const right = pet.x + pet.width + 8;
    const x = Math.max(area.x, Math.min(left >= area.x ? left : right, area.x + area.width - width));
    const y = Math.max(area.y, Math.min(pet.y + pet.height - height, area.y + area.height - height));
    const win = new BrowserWindow({
      x, y, width, height, show: false, frame: false, transparent: true, resizable: false,
      skipTaskbar: true, fullscreenable: false, type: process.platform === "darwin" ? "panel" : undefined,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false,
        preload: join(__dirname, "pet-desktop-preload.cjs") },
    });
    panel = win;
    win.setContentProtection(!capture);
    win.setAlwaysOnTop(true, "screen-saver");
    if (process.platform === "darwin") win.setVisibleOnAllWorkspaces(true, {visibleOnFullScreen:true});
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", e => e.preventDefault());
    const dismiss = () => { if (panel === win) close(); };
    owner.once("closed", dismiss);
    owner.once("move", dismiss);
    win.once("closed", () => {
      owner.off("closed", dismiss);
      owner.off("move", dismiss);
      if (panel === win) panel = null;
    });
    win.on("blur", () => { if (locating !== win) dismiss(); });
    win.once("ready-to-show", () => { if (panel === win) win.showInactive(); });
    win.loadFile(join(__dirname, "pet-desktop.html"), { hash: "sessions" }).catch(() => {
      dismiss();
      log("session window unavailable");
    });
  }
  const owns = (sender: unknown) => !!panel && !panel.isDestroyed() && panel.webContents === sender;
  async function jump(sender: unknown, action: () => Promise<import("../shared/session.ts").JumpResult>) {
    if (!owns(sender) || locating) return { ok: false };
    locating = panel;
    try {
      const result = await action();
      if (result.ok && owns(sender)) close();
      return result;
    } finally { locating = null; }
  }
  return { toggle, close, owns, jump };
}
