// Rust ZCode logs actual interactions but no legacy tool.call.* or turn.completed events.
// Follow the log for requests and read only the latest turn metadata to reconcile missed ends.
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { PET_TIMING, type PetPrompt, type RustActivity } from "../shared/pet-state.ts";
import { createLogTail } from "./pet-log.ts";
import { zcodeUsageDb } from "./pet-usage.ts";

export interface RustPaths { logDir: string; database?: string }

export function rustPaths(env: NodeJS.ProcessEnv = process.env, home = homedir()): RustPaths {
  const override = env.ZCODE_SESSION_DB_PATH || env.ZCODE_SESSION_DB;
  // A custom log directory is an explicit boundary, including in isolated tests.
  if (env.ZCODE_LOG_DIR) return { logDir: env.ZCODE_LOG_DIR, database: override ? zcodeUsageDb(env) : undefined };
  const modern = join(home, ".zai");
  const legacy = join(home, ".zcode");
  const root = env.ZCODE_HOME || (existsSync(join(modern, "rust-cli", "log")) || !existsSync(join(legacy, "rust-cli", "log")) ? modern : legacy);
  return {
    logDir: join(root, "rust-cli", "log"),
    database: override ? zcodeUsageDb(env) : join(root, "cli", "db", "store.sqlite"),
  };
}

function prompt(kind: unknown, tool: unknown): PetPrompt {
  switch (kind) {
    case "question": return { kind: "question", tool: "AskUserQuestion" };
    case "plan_approval": return { kind: "permission", tool: "ExitPlanMode" };
    case "mcp_sampling":
    case "mcp_elicitation": return { kind: "permission", tool: "", category: "mcp" };
    case "permission": return { kind: "permission", tool: typeof tool === "string" ? tool : "" };
    default: return { kind: "permission", tool: "", category: "other" };
  }
}

const RELEVANT = /"event"\s*:\s*"(?:model\.request\.start|interaction\.(?:asked|resolved|cancelled)|session\.close)"/;
export function parseRustLine(line: string): RustActivity | null {
  if (!RELEVANT.test(line)) return null;
  let row;
  try { row = JSON.parse(line); } catch { return null; }
  const id = row?.sessionId;
  if (typeof id !== "string" || !id || typeof row.timestamp !== "string") return null;
  const at = Date.parse(row.timestamp);
  if (!Number.isFinite(at)) return null;
  if (row.event === "session.close") return { sessionId: id, at, kind: "closed" };
  const ctx = row.context;
  if (row.event === "model.request.start") {
    return ctx?.source === "MainThread" ? { sessionId: id, at, kind: "active" } : null;
  }
  const requestId = ctx?.interaction;
  if (typeof requestId !== "string" || !requestId) return null;
  if (row.event === "interaction.asked") {
    return { sessionId: id, at, kind: "asked", requestId, prompt: prompt(ctx.kind, ctx.tool) };
  }
  if (row.event === "interaction.resolved" || row.event === "interaction.cancelled") {
    return { sessionId: id, at, kind: "answered", requestId };
  }
  return null;
}

// Indexed lookups by session id and (session_id, turn_no). A model request ending alone
// is not a completed turn: it can be followed by any number of tools or user decisions.
const LATEST = `select s.deleted_at, s.archived_at, s.parent_id, t.started_at, t.ended_at, t.outcome, t.hidden
  from session s left join turn t on t.session_id = s.id and t.turn_no = s.turn_no where s.id = ?`;

export function createRustLog(paths: RustPaths, ingest: (event: RustActivity) => void, log: (message: string) => void) {
  const tracking = new Map<string, number>();
  let now = 0, nextRead = 0, warned = false;
  const tail = createLogTail(paths.logDir, line => {
    const event = parseRustLine(line);
    if (!event || event.at < now - PET_TIMING.promptStaleMs || event.at > now + 5000) return;
    const { sessionId, at, kind } = event;
    if (kind === "closed") tracking.delete(sessionId);
    else if (kind !== "answered" || tracking.has(sessionId)) tracking.set(sessionId, at);
    ingest(event);
  }, PET_TIMING.promptStaleMs);

  function reconcile(database: string) {
    const sqlite = process.getBuiltinModule?.("node:sqlite") as typeof import("node:sqlite") | undefined;
    if (!sqlite) return;
    const db = new sqlite.DatabaseSync(database, { readOnly: true });
    try {
      const latest = db.prepare(LATEST);
      for (const [sessionId, last] of tracking) {
        const t = latest.get(sessionId);
        if (!t) continue; // The first transaction may still be in flight.
        if (t.archived_at || t.deleted_at || t.parent_id || t.hidden) {
          ingest({ sessionId, at: now, kind: "closed" });
          tracking.delete(sessionId);
          continue;
        }
        if (typeof t.started_at !== "number") continue;
        if (typeof t.ended_at === "number" && t.ended_at >= last) {
          const kind = t.outcome === "completed" ? "done" : t.outcome === "failed" ? "error" : "closed";
          ingest({ sessionId, at: t.ended_at, kind });
          tracking.delete(sessionId);
        } else if (t.ended_at == null && !t.outcome) {
          // A later open turn supersedes any cards from a missing end, not its own cards.
          ingest({ sessionId, at: now, kind: "turn", startedAt: t.started_at });
        }
      }
    } finally { db.close(); }
  }

  return {
    poll(time: number) {
      now = time;
      tail.poll(new Date(now));
      for (const [id, at] of tracking) if (now - at > PET_TIMING.promptStaleMs) tracking.delete(id);
      if (!tracking.size || !paths.database || now < nextRead) return;
      nextRead = now + 1000;
      try {
        if (!existsSync(paths.database)) return;
        reconcile(paths.database);
        warned = false;
      } catch {
        if (!warned) log("ZCode 回合状态暂不可读，继续按交互日志跟踪待办");
        warned = true;
        nextRead = now + 10_000;
      }
    },
  };
}
