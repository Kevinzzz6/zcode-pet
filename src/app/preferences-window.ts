import { BrowserWindow, ipcMain, screen } from "electron";
import { join } from "node:path";
import type { Change, Report, Preferences, Section, Result } from "../shared/preferences.ts";

export function preferencesWindow(deps: {
  state(): Preferences;
  report(): Report;
  change(request: Change): Result;
  log(message: string): void;
}) {
  let win: BrowserWindow | null = null;
  let selected: Section = "general";
  function open(section: Section) {
    selected = section;
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      win.webContents.send("prefs:open", selected);
      return;
    }
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    const width = Math.min(870, area.width),
      height = Math.min(712, area.height);
    const w = new BrowserWindow({
      width,
      height,
      minWidth: Math.min(680, width),
      minHeight: Math.min(496, height),
      x: Math.round(area.x + (area.width - width) / 2),
      y: Math.round(area.y + (area.height - height) / 2),
      title: "Agent Pet 设置",
      show: false,
      autoHideMenuBar: true,
      titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
      fullscreenable: false,
      backgroundColor: "#f6f7fb",
      webPreferences: {
        preload: join(__dirname, "preferences-preload.cjs"),
        sandbox: true,
        nodeIntegration: false,
        contextIsolation: true,
      },
    });
    win = w;
    w.setContentProtection(!deps.state().general.capture);
    w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    w.webContents.on("will-navigate", (e) => e.preventDefault());
    w.once("closed", () => {
      if (win === w) win = null;
    });
    w.once("ready-to-show", () => {
      if (win === w) {
        w.webContents.send("prefs:open", selected);
        w.show();
        w.focus();
      }
    });
    w.loadFile(join(__dirname, "preferences.html"), { hash: section }).catch(() => {
      deps.log("preferences window unavailable");
      if (!w.isDestroyed()) w.destroy();
    });
  }
  function register() {
    const owns = (event: Electron.IpcMainInvokeEvent) =>
      !!win &&
      !win.isDestroyed() &&
      event.sender === win.webContents &&
      event.senderFrame === win.webContents.mainFrame;
    ipcMain.handle("prefs:state", (e) => (owns(e) ? deps.state() : null));
    ipcMain.handle("prefs:report", (e) => (owns(e) ? deps.report() : null));
    ipcMain.handle("prefs:change", (e, change: Change) => {
      if (!owns(e)) return { ok: false, message: "无权修改设置" };
      try {
        return deps.change(change);
      } catch (error) {
        const reason =
          error instanceof Error && !("code" in error) && !(error instanceof SyntaxError) ? error.message : "";
        return {
          ok: false,
          message: reason.startsWith("custom[")
            ? "请检查名称、颜色、SVG 路径或跳转链接"
            : /^[\u4e00-\u9fff]/.test(reason)
              ? reason
              : "无法保存，请检查配置格式与写入权限",
        };
      }
    });
  }
  return {
    open,
    register,
    refresh(capture: boolean) {
      if (win && !win.isDestroyed()) {
        win.setContentProtection(!capture);
        win.webContents.send("prefs:update");
      }
    },
  };
}
