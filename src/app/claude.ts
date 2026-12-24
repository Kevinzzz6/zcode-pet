// Read-only Claude Code adapter. The live session registry is authoritative for
// busy/waiting. Transcript tool calls alone never imply a permission prompt.
import { open, readdir, lstat } from "node:fs/promises";
import { constants } from "node:fs";
import { join } from "node:path";
import { PET_TIMING, type WaitingKind } from "../shared/pet-state.ts";
import { TPS_TIMING } from "../shared/pet-tps.ts";
import type { SessionRow } from "../shared/session.ts";

const agent = "Claude Code";
const alive = (pid: number) => {
  try { process.kill(pid, 0); return true; } catch { return false; }
};

async function files(dir: string) {
  try { return await readdir(dir, { withFileTypes: true }); }
  catch { return []; }
}

async function tail(path: string, limit: number) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile()) return "";
    const length = Math.min(stat.size, limit);
    const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, stat.size - length);
    const text = buffer.toString("utf8", 0, bytesRead);
    return length === stat.size ? text : text.slice(text.indexOf("\n") + 1);
  } finally { await file.close(); }
}

// A completed conversation can still be open at an idle prompt. Look up its
// current owner at click time, independently of the busy/waiting counters.
export async function claudePids(home: string, id: string, isAlive = alive): Promise<number[]> {
  const registry = join(home, "sessions");
  const pids: number[] = [];
  for (const entry of await files(registry)) {
    if (!entry.isFile() || !/^\d+\.json$/.test(entry.name)) continue;
    try {
      const s = JSON.parse(await tail(join(registry, entry.name), 65536));
      if (s.sessionId === id && s.kind === "interactive" && !s.parentSessionId && !s.agentId &&
          Number.isSafeInteger(s.pid) && s.pid > 0 && entry.name === s.pid + ".json" && isAlive(s.pid)) pids.push(s.pid);
    } catch { /* The registry can change while being read. */ }
  }
  return pids;
}

interface Transcript {
  at: number;
  done: boolean;
  failed?: boolean;
  startedAt?: number;
  title?: string;
  tool?: WaitingKind;
  sample?: { start: number; end: number; rate: number };
}

function transcript(id: string, text: string): Transcript {
  const requests = new Map<string, number>();
  const result: Transcript = { at: 0, done: false };
  for (const line of text.split("\n")) {
    if (!line.startsWith("{")) continue;
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    if (e.sessionId !== id || e.isSidechain || e.agentId || e.isMeta) continue;
    if (e.type === "custom-title" && typeof e.customTitle === "string" && !/[\r\n/]/.test(e.customTitle))
      result.title = e.customTitle.slice(0, 100);
    const at = Date.parse(e.timestamp);
    if (e.type === "api-request" && typeof e.id === "string" && e.id && Number.isFinite(at) &&
        (e.querySource === "sdk" || e.querySource === "repl_main_thread")) {
      requests.set(e.id, at);
      continue;
    }
    if (e.type !== "assistant" && e.type !== "user") continue;
    if (!Number.isFinite(at) || at < result.at) continue;
    result.at = at;
    result.failed = e.type === "assistant" && (e.isApiErrorMessage === true || !!e.error) &&
      !["cancelled", "canceled", "aborted"].includes(e.error);
    if (e.type === "user" && !e.toolUseResult && !e.isCompactSummary &&
        !e.message?.content?.some?.((part: {type?:string})=>part?.type === "tool_result")) result.startedAt = at;
    result.done = e.type === "assistant" && !e.isApiErrorMessage && !e.error &&
      e.message?.model !== "<synthetic>" && ["end_turn", "stop_sequence"].includes(e.message?.stop_reason);
    // Blocks of one response repeat the full output count. The last block
    // replaces the sample. Never bridge a tool call or user wait with a timer.
    const content = e.message?.content;
    const toolResult = e.type === "user" && Array.isArray(content) && content.some(item => item?.type === "tool_result");
    if (!toolResult) result.sample = undefined;
    const start = requests.get(e.requestRef);
    const output = e.message?.usage?.output_tokens;
    if (e.type === "assistant" && !e.isApiErrorMessage && !e.error && e.message?.model !== "<synthetic>" &&
        (result.done || ["tool_use", "max_tokens"].includes(e.message?.stop_reason)) &&
        start !== undefined && at - start >= 250 && Number.isSafeInteger(output) && output > 0) {
      result.sample = { start, end: at, rate: output * 1000 / (at - start) };
    }
    const tool = Array.isArray(content) && content.find(item => item?.type === "tool_use")?.name;
    result.tool = tool === "AskUserQuestion" ? "question" : tool === "ExitPlanMode" ? "plan" :
      tool === "Bash" ? "bash" : ["Edit","Write","MultiEdit"].includes(tool) ? "edit" :
      typeof tool === "string" && tool.startsWith("mcp__") ? "mcp" : undefined;
  }
  return result;
}

export function claudeSource(home: string, isAlive = alive) {
  const registry = join(home, "sessions"), projects = join(home, "projects");
  const cache = new Map<string, { stamp: string; info: Transcript }>();
  let rows: SessionRow[] = [];
  let polling = false;
  let closed = false;
  let scanAt = 0;
  let registryStamp = -1;
  let recent = new Map<string, Transcript>();
  async function scan(now: number) {
    const next = new Map<string, Transcript>();
    const retained = new Set<string>();
    for (const folder of await files(projects)) {
      if (closed) return;
      if (!folder.isDirectory()) continue;
      const dir = join(projects, folder.name);
      for (const entry of await files(dir)) {
        if (closed) return;
        // Subagent traces are nested in a subdirectory or named agent-*.jsonl.
        if (!entry.isFile() || !entry.name.endsWith(".jsonl") || entry.name.startsWith("agent-")) continue;
        const id = entry.name.slice(0, -6);
        const path = join(dir, entry.name);
        try {
          const stat = await lstat(path);
          if (!stat.isFile() || now - stat.mtimeMs >= PET_TIMING.doneMs) continue;
          const stamp = [stat.ino, stat.size, stat.mtimeMs].join(":");
          const old = cache.get(path);
          const info = old?.stamp === stamp ? old.info : transcript(id, await tail(path, 512 * 1024));
          cache.set(path, { stamp, info });
          retained.add(path);
          if ((next.get(id)?.at ?? -1) < info.at) next.set(id, info);
        } catch { /* A rotated or incomplete file is retried on the next scan. */ }
      }
    }
    for (const key of cache.keys()) if (!retained.has(key)) cache.delete(key);
    recent = next;
  }

  async function poll(now: number) {
    if (polling || closed) return;
    polling = true;
    try {
      const live = new Map<string, SessionRow>();
      for (const entry of await files(registry)) {
        if (closed) return;
        if (!entry.isFile() || !/^\d+\.json$/.test(entry.name)) continue;
        try {
          const s = JSON.parse(await tail(join(registry, entry.name), 65536));
          const id = s.sessionId, at = s.statusUpdatedAt ?? s.updatedAt;
          if (typeof id !== "string" || !id || s.kind !== "interactive" || s.parentSessionId || s.agentId ||
              !Number.isSafeInteger(s.pid) || s.pid <= 0 || entry.name !== s.pid + ".json" ||
              !Number.isFinite(at) || at > now + 5000 || !isAlive(s.pid)) continue;
          const waiting = s.status === "waiting";
          if ((!waiting && s.status !== "busy") || now - at > PET_TIMING.promptStaleMs) continue;
          if ((live.get(id)?.at ?? -1) >= at) continue;
          live.set(id, { agent, id, at, status: waiting ? "waiting" : "active",
            actions: waiting ? [s.waitingFor === "input needed" ? "question" : "permission"] : [] });
        } catch { /* Session closed or registry update in progress. */ }
      }
      // A short -p invocation can start and exit between polls. Its directory
      // change also invalidates the history cache, even if no live row was seen.
      const stamp = await lstat(registry).then(s => s.mtimeMs, () => 0);
      const newWait = [...live.values()].some(r => r.status === "waiting" &&
        !rows.some(old => old.id === r.id && old.status === "waiting" && old.at === r.at));
      const ended = rows.some(row => row.status !== "done" && !live.has(row.id));
      const started = [...live.values()].some(r => r.status === "active" && !rows.some(old =>
        old.id === r.id && old.status === "active" && old.at === r.at));
      if (started || now >= scanAt || stamp !== registryStamp || newWait || ended) {
        await scan(now);
        registryStamp = stamp;
        scanAt = now + (live.size ? 1000 : ended ? 3000 : 30000);
      }
      for (const [id, info] of recent) {
        const row = live.get(id);
        if (row) {
          if (info.title) row.title = info.title;
          if (!info.done && !info.failed && info.startedAt && info.startedAt <= row.at) row.startedAt = info.startedAt;
          if (row.status === "waiting" && info.tool && Math.abs(row.at - info.at) < 30000)
            row.actions = [info.tool];
        } else if (info.done && now >= info.at && now - info.at < PET_TIMING.doneMs) {
          live.set(id, { agent, id, at: info.at, startedAt: info.startedAt, title: info.title, status: "done", actions: [] });
        }
      }
      if (!closed) rows = [...live.values()];
    } finally { polling = false; }
  }
  function speed(now: number) {
    const stats = { active: 0, measured: 0, rate: 0, turn: 0 };
    for (const row of rows) {
      if (row.status === "waiting") continue;
      if (row.status === "active") stats.active++;
      const sample = recent.get(row.id)?.sample;
      if (!sample || now < sample.end || now - sample.end >= TPS_TIMING.finalMs) continue;
      // Busy can precede the new transcript write or follow an approval.
      if (row.status === "active" && sample.end < row.at) continue;
      stats.rate += sample.rate;
      stats.measured++;
      stats.turn = Math.max(stats.turn, sample.start);
    }
    return stats;
  }

  return { failures: (now: number) => [...recent].filter(([id,info]) => info.failed && now - info.at < PET_TIMING.doneMs &&
    !rows.some(r=>r.id===id)).map(([id,info])=>({agent,id,at:info.at})), poll, speed, rows: () => rows, close() { closed = true; rows = []; cache.clear(); recent.clear(); } };
}
