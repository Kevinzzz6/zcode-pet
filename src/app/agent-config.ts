import { constants, readFileSync, lstatSync, writeFileSync } from "node:fs";
import { open, readdir, lstat } from "node:fs/promises";
import { join } from "node:path";
import { PET_TIMING, WAITING_KINDS, type WaitingKind } from "../shared/pet-state.ts";
import { TPS_TIMING } from "../shared/pet-tps.ts";
import { agents, validBadge, validName, type Badge, type SessionRow } from "../shared/session.ts";

export interface CustomAgent {
  name: string;
  badge: Badge;
  openUrl?: string;
}
export interface AgentConfig {
  hidden: Set<string>;
  order?: string[];
  custom: Map<string, CustomAgent>;
}
export const defaults = {
  version: 1,
  hidden: [],
  custom: [
    {
      name: "Example",
      enabled: false,
      color: "#5067DE",
      path: "M12 1L23 12L12 23L1 12ZM12 6L6 12L12 18L18 12Z",
      openUrl: "example-agent://sessions/{id}",
    },
  ],
};
export function emptyAgents(): AgentConfig {
  return { hidden: new Set(), custom: new Map() };
}

// Only the local operator's config defines a destination. Never interpolate
// the scheme or authority. Events can supply just one URL-encoded identifier.
export function linkFor(template: string, id: string): string {
  if (
    typeof template !== "string" ||
    template.length > 2048 ||
    !/^[a-z][a-z0-9+.-]*:\/\/[a-z0-9.-]+(?::[0-9]+)?[/?#]/i.test(template) ||
    /[\s\\\x00-\x1f]/.test(template) ||
    template.split("{id}").length !== 2 ||
    /[{}]/.test(template.replace("{id}", "")) ||
    !validId(id)
  )
    throw Error("openUrl");
  const url = new URL(template.replace("{id}", encodeURIComponent(id)));
  if (
    [
      "javascript:",
      "data:",
      "file:",
      "blob:",
      "http:",
      "ftp:",
      "shell:",
      "iterm2:",
      "ssh:",
      "telnet:",
      "x-apple.systempreferences:",
    ].includes(url.protocol) ||
    url.username ||
    url.password ||
    !url.host
  )
    throw Error("openUrl");
  return url.href;
}
function validId(id: unknown): id is string {
  return typeof id === "string" && /^[\p{L}\p{N}_-][\p{L}\p{N}_.:@+-]{0,159}$/u.test(id);
}

export function parseAgents(raw: unknown): AgentConfig {
  const data = raw as Partial<{ version: number; hidden: string[]; order: string[]; custom: Record<string, unknown>[] }>;
  if (
    !data ||
    data.version !== 1 ||
    !Array.isArray(data.custom) ||
    data.custom.length > 32 ||
    (data.hidden !== undefined &&
      (!Array.isArray(data.hidden) || data.hidden.some((a) => !agents.some((b) => b === a))))
  )
    throw Error("version / hidden / custom");
  const config = emptyAgents();
  config.hidden = new Set(data.hidden);
  const names = new Set([...agents, "Claude", "全部"].map((a) => a.toLowerCase()));
  for (const [i, item] of data.custom.entries()) {
    const field = "custom[" + i + "]";
    if (!item || !validName(item.name) || names.has(item.name.normalize().toLowerCase())) throw Error(field + ".name");
    const name = item.name;
    names.add(name.normalize().toLowerCase());
    if (item.enabled !== undefined && typeof item.enabled !== "boolean") throw Error(field + ".enabled");
    if (item.enabled === false) continue;
    const badge = { color: item.color ?? "#5067DE", path: item.path };
    if (!validBadge(badge)) throw Error(field + ".color / path");
    const openUrl = item.openUrl;
    if (openUrl !== undefined) {
      if (typeof openUrl !== "string") throw Error(field + ".openUrl");
      try {
        linkFor(openUrl, "check");
      } catch {
        throw Error(field + ".openUrl");
      }
    }
    config.custom.set(name, { name, badge, openUrl });
  }
  if (data.order !== undefined) {
    const allowed = new Set<string>([...agents, ...data.custom.map(a => String(a.name))]);
    if (!Array.isArray(data.order) || new Set(data.order).size !== data.order.length ||
        data.order.some(name => !allowed.has(name))) throw Error("order");
    config.order = data.order;
  }
  return config;
}

export function loadAgents(file: string) {
  try {
    writeFileSync(file, JSON.stringify(defaults, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw Error("无法创建文件");
  }
  const st = lstatSync(file);
  if (!st.isFile() || st.size > 512 * 1024) throw Error("需要小于 512 KiB 的普通文件");
  let raw;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw Error("JSON 格式");
  }
  return parseAgents(raw);
}

type Snapshot = { row: SessionRow; speed?: number; failed?: boolean };
function fresh(row: SessionRow, now: number) {
  const ttl =
    row.status === "done"
      ? PET_TIMING.doneMs
      : row.status === "waiting"
        ? PET_TIMING.promptStaleMs
        : PET_TIMING.staleMs;
  return now - row.at < ttl;
}
export function snapshot(agent: CustomAgent, data: unknown, now: number): Snapshot | undefined {
  const result = parseSnapshot(agent, data, now);
  return result && fresh(result.row, now) ? result : undefined;
}
function parseSnapshot(agent: CustomAgent, data: unknown, now: number): Snapshot | undefined {
  if (!data || typeof data !== "object") return;
  const { id, status, at, title, actions, tps } = data as Record<string, unknown>;
  if (
    !validId(id) ||
    typeof at !== "number" ||
    !Number.isSafeInteger(at) ||
    at > now + 5000 ||
    (status !== "active" && status !== "waiting" && status !== "done" && status !== "failed")
  )
    return;
  const row: SessionRow = { agent: agent.name, badge: agent.badge, id, status: status === "failed" ? "done" : status, at, actions: [] };
  if (typeof title === "string" && title.trim() && !/[\x00-\x1f/\\]/.test(title))
    row.title = title.trim().slice(0, 100);
  if (status === "waiting") {
    row.actions = Array.isArray(actions)
      ? actions.slice(0, 64).filter((a): a is WaitingKind => WAITING_KINDS.includes(a))
      : [];
    if (!row.actions.length) row.actions.push("other");
  }
  const speed = typeof tps === "number" && Number.isFinite(tps) && tps > 0 && tps <= 1000000 ? tps : undefined;
  return { row, speed, failed: status === "failed" };
}

// One replaceable local snapshot per main session. Poll only explicitly
// configured directories, never load code from the configuration or events.
export function fileSource(home: string, current: () => AgentConfig) {
  let last: Snapshot[] = [];
  let polling = false,
    closed = false;
  let applied: AgentConfig | undefined;
  type Cache = { mtime: number; scanned: number; items: Snapshot[] };
  const cache = new Map<string, Cache>();
  function visible() {
    const config = current();
    if (applied === config) return last;
    return last.flatMap((item) => {
      const agent = config.custom.get(item.row.agent);
      return agent ? [{ ...item, row: { ...item.row, badge: agent.badge } }] : [];
    });
  }

  async function collect(dir: string, agent: CustomAgent, now: number, config: AgentConfig) {
    const stat = await lstat(dir).catch(() => null);
    if (!stat?.isDirectory()) {
      cache.delete(dir);
      return [];
    }
    const existing = cache.get(dir);
    // Atomic rename (the reporter's protocol) changes the directory mtime.
    // Also pick up in-place writes and age out stale data from other producers.
    if (existing && existing.mtime === stat.mtimeMs && now >= existing.scanned && now - existing.scanned < 5000)
      return existing.items;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    const files: { path: string; mtime: number }[] = [];
    for (const entry of entries) {
      if (closed || current() !== config) return [];
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      const path = join(dir, entry.name);
      const st = await lstat(path).catch(() => null);
      if (st?.isFile() && st.size <= 16384 && now - st.mtimeMs < PET_TIMING.promptStaleMs + 5000)
        files.push({ path, mtime: st.mtimeMs });
    }
    const next = new Map<string, Snapshot>();
    for (const { path } of files.sort((a, b) => b.mtime - a.mtime).slice(0, 512)) {
      if (closed || current() !== config) return [];
      try {
        const f = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        try {
          const st = await f.stat();
          if (!st.isFile() || st.size > 16384) continue;
          const item = parseSnapshot(agent, JSON.parse(await f.readFile("utf8")), now);
          if (!item) continue;
          if ((next.get(item.row.id)?.row.at ?? -1) < item.row.at) next.set(item.row.id, item);
        } finally {
          await f.close();
        }
      } catch {
        /* A broken or concurrently removed snapshot affects only this row. */
      }
    }
    const items = [...next.values()];
    if (!closed && current() === config) cache.set(dir, { mtime: stat.mtimeMs, scanned: now, items });
    return items;
  }
  async function poll(now: number) {
    if (closed || polling) return;
    polling = true;
    const config = current();
    if (applied !== config) cache.clear();
    try {
      const next: Snapshot[] = [];
      for (const [name, agent] of config.custom) {
        if (closed || current() !== config) return;
        const items = await collect(join(home, "agents", name), agent, now, config);
        next.push(...items.filter((item) => fresh(item.row, now)));
      }
      if (!closed && current() === config) {
        last = next;
        applied = config;
      }
    } finally {
      polling = false;
    }
  }
  function speed(now: number) {
    const stats = { active: 0, measured: 0, rate: 0, turn: 0 };
    for (const { row, speed, failed } of visible()) {
      if (failed) continue;
      if (row.status === "waiting") continue;
      if (row.status === "active") stats.active++;
      if (speed && now - row.at < TPS_TIMING.finalMs) {
        stats.rate += speed;
        stats.measured++;
        stats.turn = Math.max(stats.turn, row.at);
      }
    }
    return stats;
  }
  return {
    poll,
    rows: () => visible().filter(s=>!s.failed).map((s) => s.row),
    failures: () => visible().filter(s=>s.failed).map(({row:{agent,id,at}})=>({agent,id,at})),
    speed,
    close() {
      closed = true;
      last = [];
      cache.clear();
    },
  };
}
