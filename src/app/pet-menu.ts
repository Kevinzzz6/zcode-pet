// The pet's menu: the tray's, and the one a right-click on her pops up. One list, so the two never
// differ; built afresh each time it is shown, so it tells the settings as they are now. Nothing of
// electron at run time, so what each item does can be tested outside it.
import type { MenuItemConstructorOptions } from "electron";
import type { PetSpec, ResolvedPet } from "../shared/pet.ts";

/** What the items do; main.ts wires them to its settings, its folder and its exit. */
export interface PetMenuActions {
  /** Applies a switch at once, for this run. */
  toggle(patch: PetSpec): void;
  /** Keeps a size in config.json. */
  resize(scale: number): void;
  openSettings(): void;
  preferences?: (section: import("../shared/preferences.ts").Section) => void;
  openAgents?: () => void;
  agentError?: () => string;
  codex?: () => string;
  login?: { enabled(): boolean; set(enabled: boolean): void };
  quit(): void;
}

/** The menu's sizes; config.json takes any scale in PET_SCALE's range. */
export const PET_SIZES: ReadonlyArray<readonly [string, number]> = [["很小", 0.8], ["小", 1.1], ["中（默认）", 1.5], ["大", 2], ["很大", 2.5]];

export function petMenuTemplate(settings: ResolvedPet, actions: PetMenuActions, linked: boolean): MenuItemConstructorOptions[] {
  return [
    ...(actions.codex?.() && settings.enabled ? [{ label: actions.codex(), enabled: false }, { type: "separator" as const }] : []),
    { label: settings.enabled ? "隐藏桌宠" : "显示桌宠", click: () => actions.toggle({ enabled: !settings.enabled }) },
    { label: "大小", submenu: PET_SIZES.map(([label, scale]) => ({ label, type: "radio" as const, checked: settings.scale === scale, click: () => actions.resize(scale) })) },
    { label: "显示速度", type: "checkbox", checked: settings.tps, click: () => actions.toggle({ tps: !settings.tps }) },
    { label: "说话", type: "checkbox", checked: settings.bubble, click: () => actions.toggle({ bubble: !settings.bubble }) },
    { label: "允许截图", type: "checkbox", checked: settings.capture, click: () => actions.toggle({ capture: !settings.capture }) },
    ...(actions.login ? [{ label: "登录时自动启动", type: "checkbox" as const, checked: actions.login.enabled(), click: () => actions.login?.set(!actions.login.enabled()) }] : []),
    { type: "separator" },
    ...(actions.preferences ? [
      {label:"桌宠设置…", click:()=>actions.preferences?.("general")},
      {label:"状态诊断…", click:()=>actions.preferences?.("diagnosis")},
      {label:"智能提醒…", click:()=>actions.preferences?.("reminders")},
      {type:"separator" as const}
    ] : []),
    ...(actions.agentError?.() ? [{ label: actions.agentError(), enabled: false }] : []),
    ...(actions.openAgents ? [{ label: "编辑 Agent 配置…", click: actions.openAgents }] : []),
    { label: "打开设置文件夹", click: () => actions.openSettings() },
    { label: linked ? "退出（随 ZCode 下次启动再出现）" : "退出", click: () => actions.quit() },
  ];
}
