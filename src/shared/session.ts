import type { WaitingKind } from "./pet-state.ts";

export const agents = ["Codex", "ZCode", "Claude Code", "DSH"] as const;
export type BuiltinAgent = (typeof agents)[number];
export type Agent = string;
export interface Badge {
  color: string;
  path?: string;
}
export type Badges = Record<string, Badge>;
export interface SessionRow {
  agent: Agent;
  id: string;
  source?: string;
  status: "waiting" | "active" | "done";
  at: number;
  actions: WaitingKind[];
  title?: string;
  badge?: Badge;
  /** When available, distinct from the timestamp used for the list. */
  startedAt?: number;
  updatedAt?: number;
  expiresAt?: number;
}

export type Failure = Pick<SessionRow, "agent" | "id" | "at">;

export type AgentCounts = Record<BuiltinAgent, number> & Record<string, number>;
export function validName(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[\p{L}][\p{L}\p{N} ._+-]{0,31}$/u.test(value) &&
    !/[. ]$/.test(value) &&
    !Object.hasOwn(Object.prototype, value) &&
    value !== "全部"
  );
}
export function validBadge(value: unknown): value is Badge {
  const b = value as Badge;
  return (
    !!b &&
    typeof b.color === "string" &&
    /^#[a-f0-9]{6}$/i.test(b.color) &&
    (b.path === undefined ||
      (typeof b.path === "string" && b.path.length <= 16000 && /^[Mm][MLHVCSQTAZmlhvcsqtaz0-9eE+.,\s-]+$/.test(b.path)))
  );
}

export function agentPages(counts?: AgentCounts): Agent[][] {
  const visible = Object.keys(counts ?? {}).filter((agent) => counts?.[agent]);
  const pages: Agent[][] = [];
  for (let i = 0; i < visible.length; i += 2) pages.push(visible.slice(i, i + 2));
  return pages;
}

export function agentCounts(rows: SessionRow[], order: string[] = []) {
  const counts = Object.fromEntries([...order,...agents].map((agent) => [agent, 0])) as AgentCounts;
  for (const row of rows) counts[row.agent] = (counts[row.agent] ?? 0) + 1;
  return counts;
}

export interface JumpResult {
  ok: boolean;
  message?: string;
}
