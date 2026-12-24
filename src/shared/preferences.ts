import type { ResolvedPet } from "./pet.ts";
import type { SessionRow } from "./session.ts";
export const sections = ["general", "agents", "diagnosis", "reminders"] as const;
export type Section = (typeof sections)[number];
export const defaultRules = {
  bubble: true,
  system: false,
  waiting: true,
  waitMinutes: 2,
  failed: true,
  completed: true,
  longMinutes: 5,
  quiet: false,
  from: "22:00",
  to: "08:00",
};
export type Rules = typeof defaultRules;
export type Rule = "waiting" | "failed" | "completed";
export const ruleNames = { waiting: "等待超时", failed: "任务失败", completed: "长任务完成" };
export function parseRules(patch: unknown, base: Rules = defaultRules): Rules {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw Error("提醒设置格式有误");
  const next = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (!Object.hasOwn(defaultRules, key)) throw Error("未知提醒设置");
    if (key === "waitMinutes" || key === "longMinutes") {
      if (!Number.isInteger(value) || value < 1 || value > 180) throw Error("请输入 1 到 180 之间的整数分钟");
    } else if (key === "from" || key === "to") {
      if (typeof value !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw Error("请检查时间格式");
    } else if (typeof value !== "boolean") throw Error("开关值无效");
    Object.assign(next, { [key]: value });
  }
  if (next.quiet && next.from === next.to) throw Error("免打扰开始和结束时间须不同");
  return next;
}
export function isQuiet(r: Rules, now: number) {
  if (!r.quiet) return false;
  const d = new Date(now);
  const time = String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  return r.from < r.to ? time >= r.from && time < r.to : time >= r.from || time < r.to;
}
export interface AgentItem {
  name: string;
  enabled?: boolean;
  color?: string;
  path?: string;
  openUrl?: string;
}
export interface AgentDocument {
  version: 1;
  hidden?: string[];
  custom: AgentItem[];
  order?: string[];
}
export interface Diagnostic {
  agent: string;
  short: string;
  at: number;
  expires: number;
  status: SessionRow["status"] | "failed";
  actions: SessionRow["actions"];
  since: number;
  source?: string;
}
export interface Notice {
  agent: string;
  kind: Rule;
  short: string;
  at: number;
  minutes: number;
}
export interface Report {
  rows: Diagnostic[];
  sources: { name: string; enabled: boolean; last: number; readable: boolean; via: string }[];
  notices: Notice[];
  checkedAt: number;
  warnings: string[];
}
export interface Preferences {
  general: ResolvedPet;
  login: boolean | null;
  rules: Rules;
  agents: AgentDocument;
  revision: string;
  systemSupported: boolean;
  issue: string;
}
export type Change =
  | { kind: "general"; patch: Partial<ResolvedPet> }
  | { kind: "login"; enabled: boolean }
  | { kind: "rules"; patch: Partial<Rules> }
  | { kind: "agents"; value: AgentDocument; revision: string }
  | { kind: "test" | "folder" };
export type Result = { ok: true; state: Preferences; note?: string } | { ok: false; message: string };
export interface PreferencesApi {
  state(): Promise<Preferences>;
  report(): Promise<Report>;
  change(change: Change): Promise<Result>;
  onOpen(fn: (section: Section) => void): void;
  onUpdate(fn: () => void): void;
}
