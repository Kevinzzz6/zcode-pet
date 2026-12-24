import { Approvals, type Signal } from "./codex-approval.ts";
import type { WaitingKind } from "../shared/pet-state.ts";
import { watch, type FSWatcher } from "node:fs";
import { open, readdir, lstat } from "node:fs/promises";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { PET_TIMING, type PetMood } from "../shared/pet-state.ts";
import { TPS_TIMING, type TpsView } from "../shared/pet-tps.ts";

import type { SessionRow } from "../shared/session.ts";
export interface CodexStats {
  rows: SessionRow[];
  total: number;
  active: number;
  done: number;
  waitingSessions: number;
  questions: number;
  approvals: Partial<Record<WaitingKind, number>>;
  mood: PetMood;
  rate: number;
  measured: number;
  turn: number;
}
export const emptyCodex = (): CodexStats => ({
  rows: [],
  total: 0,
  active: 0,
  done: 0,
  waitingSessions: 0,
  questions: 0,
  approvals: {},
  mood: "idle",
  rate: 0,
  measured: 0,
  turn: 0,
});

type Rate = Pick<CodexStats, "active" | "rate" | "measured" | "turn">;

export function withAgentRates(view: TpsView | undefined, ...sources: Rate[]): TpsView | undefined {
  const c = { active: 0, measured: 0, rate: 0, turn: 0 };
  for (const source of sources) {
    c.active += source.active;
    c.measured += source.measured;
    c.rate += source.rate;
    c.turn += source.turn;
  }
  if (!c.measured)
    return c.active && !view?.reading
      ? { reading: null, busy: (view?.busy ?? 0) + c.active, last: view?.last ?? null }
      : view;
  const z = view?.reading;
  const include = z && z.phase !== "warmup" && z.value !== null;
  const sessions = c.measured + (include ? (z.sessions ?? 1) : 0);
  return {
    last: view?.last ?? null,
    busy: 0,
    reading: {
      turn: -(c.turn + (include ? z.turn : 0)),
      phase: "live",
      value: c.rate + (include ? (z.value ?? 0) : 0),
      ...(sessions > 1 ? { sessions } : {}),
      buffered: true,
    },
  };
}

export const withCodex = withAgentRates;

export class CodexTurn {
  id = "";
  start = 0;
  at = 0;
  end = "";
  seen = false;
  working = false;
  approvals = new Approvals();
  questions = new Map<string, {async: boolean; at: number}>();
  private automatic?: boolean;
  private tokens?: number;
  private sampleAt = 0;
  private output = 0;
  private elapsed = 0;

  constructor(private since: number, private thread = "", private source = "") {}

  // A long turn may start before the initial tail. Recover only its reviewer;
  // never replay old actions, token counts or prompts from the skipped prefix.
  async restoreReviewer(file: import("node:fs/promises").FileHandle, before: number, stopped: () => boolean) {
    if (!this.id || this.end || this.automatic !== undefined) return;
    const block = Buffer.alloc(chunk);
    let suffix = Buffer.alloc(0);
    while (before > 0 && !stopped()) {
      const length = Math.min(before, chunk);
      before -= length;
      const { bytesRead } = await file.read(block, 0, length, before);
      if (bytesRead !== length) return;
      const data = Buffer.concat([block.subarray(0, length), suffix]);
      let end = data.length;
      while (end > 0) {
        const start = data.lastIndexOf(10, end - 1) + 1;
        if (!start && before) break;
        if (/"type"\s*:\s*"turn_context"/.test(data.toString("utf8", start, Math.min(end, start+160)))) {
          try {
            const entry = JSON.parse(data.toString("utf8", start, end));
            if (entry.type === "turn_context") {
              if (entry.payload?.turn_id === this.id) this.automatic = entry.payload.approvals_reviewer === "auto_review";
              return;
            }
          } catch { /* The first partial row may straddle the tail boundary. */ }
        }
        end = start - 1;
      }
      suffix = data.subarray(0, Math.max(0, Math.min(chunk, end)));
    }
  }

  signal(s: Signal) {
    if (this.end || this.id !== s.turn || !this.start) return;
    this.approvals.apply(s);
  }

  ingest(line: string) {
    if (!line.includes('"turn_context"') && !line.includes('"event_msg"') && !line.includes('"response_item"')) return;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      return;
    }
    const p = entry?.payload;
    const time = Date.parse(entry?.timestamp);
    if (!p || !Number.isFinite(time) || time < this.at) return;
    if (entry.type === "turn_context") {
      if (p.turn_id && p.turn_id === this.id && typeof p.approvals_reviewer === "string")
        this.automatic = p.approvals_reviewer === "auto_review";
      return;
    }
    if (entry.type === "response_item") {
      if (!this.start || this.end) return;
      if (p.type === "function_call" || p.type === "custom_tool_call") {
        this.at = time;
        this.working = true;
        if (typeof p.call_id === "string" && /^request_user_input(_async)?$/.test(p.name))
          this.questions.set(p.call_id, {async: p.name.endsWith("_async"), at: time});
      } else if (p.type === "function_call_output" || p.type === "custom_tool_call_output") {
        this.at = time;
        this.working = false;
        this.approvals.finish(p.call_id, time);
        if (!this.questions.get(p.call_id)?.async || !/"accepted"\s*:\s*true/.test(p.output)) this.questions.delete(p.call_id);
      } else if (p.type === "message" && p.role === "user" && Array.isArray(p.content)) {
        for (const part of p.content) {
          const text = part?.text;
          if (typeof text !== "string" || !text.trimStart().startsWith("<send_user_message_question_reply>")) continue;
          for (const key of this.questions.keys()) if (text.includes(key)) this.questions.delete(key);
        }
      }
      return;
    }
    if (entry.type !== "event_msg") return;
    if (p.type === "task_started") {
      if (this.start && p.turn_id && p.turn_id === this.id) return;
      this.start = this.sampleAt = this.at = time;
      this.id = p.turn_id ?? "";
      this.automatic = undefined;
      this.approvals.reset(time);
      this.questions.clear();
      this.working = false;
      this.end = "";
      this.output = this.elapsed = 0;
      if (time >= this.since) this.seen = true;
      return;
    }
    if (this.id && p.turn_id && this.id !== p.turn_id) return;
    if (["task_complete", "turn_aborted", "turn_failed", "task_failed"].includes(p.type)) {
      this.at = time;
      this.end = p.type;
      this.approvals.reset(time);
      this.questions.clear();
      if (time >= this.since) this.seen = true;
      return;
    }
    if (p.type === "item_completed" && p.item?.id) this.approvals.finish(p.item.id, time);
    if (p.type !== "item_completed" && p.type !== "token_count") return;
    if (p.type === "token_count") {
      const value = p.info?.total_token_usage?.output_tokens;
      if (Number.isSafeInteger(value) && value >= 0) {
        const last = p.info?.last_token_usage?.output_tokens;
        const delta =
          this.tokens === undefined || value < this.tokens
            ? Number.isSafeInteger(last) && last <= value
              ? last
              : 0
            : value - this.tokens;
        this.tokens = value;
        if (this.start && !this.end && delta > 0 && time > this.sampleAt) {
          this.output += delta;
          this.elapsed = time - this.start;
          this.sampleAt = time;
        }
      }
    }
    // The beginning of a long turn can be outside the initial tail.
    if (!this.start && !this.end && p.type === "item_completed" && p.turn_id) {
      this.id = p.turn_id;
      this.start = this.sampleAt = time;
    }
    if (this.start && !this.end) this.at = time;
  }

  add(stats: CodexStats, now: number) {
    const age = now - this.at;
    // A permission hook also fires before automatic review. It may have no
    // reviewer field of its own. Keep explicit questions and MCP consent.
    const cards = this.end ? [] : this.approvals.visible(now).filter(
      s => !this.automatic || !["command", "network", "edit"].includes(s.kind)
    );
    const questions = !this.end && age < PET_TIMING.promptStaleMs ? this.questions.size : 0;
    const pending = questions + cards.length;
    const active = this.start && !this.end && (age < PET_TIMING.staleMs || pending);
    if (active) this.seen = true;
    if (!this.seen) return;
    stats.total++;
    if (active || (this.end === "task_complete" && age < PET_TIMING.doneMs)) {
      const waitAt = Math.min(...cards.map(s => s.at), ...(questions ? [...this.questions.values()].map(q => q.at) : []));
      const ends = pending ? Math.max(...cards.map(s => s.at), questions ? this.at : 0) + PET_TIMING.promptStaleMs
        : this.at + (active ? PET_TIMING.staleMs : PET_TIMING.doneMs);
      stats.rows.push({
        agent: "Codex", id: this.thread, source: this.source,
        status: pending ? "waiting" : active ? "active" : "done",
        at: pending ? waitAt : active ? this.start : this.at,
        startedAt: this.start, updatedAt: Math.max(this.at, ...cards.map(s => s.at)), expiresAt: ends,
        actions: [...cards.map(card => card.kind), ...Array<WaitingKind>(questions).fill("question")],
      });
    }
    if (active) {
      if (pending) stats.waitingSessions++;
      else stats.active++;
      stats.questions += questions;
      for (const { kind } of cards) stats.approvals[kind] = (stats.approvals[kind] ?? 0) + 1;
      if (pending) stats.mood = "waiting";
      else if (stats.mood !== "waiting" && stats.mood !== "error" && stats.mood !== "working")
        stats.mood = this.working ? "working" : "thinking";
    } else if (this.end === "task_complete" && age < PET_TIMING.doneMs) {
      stats.done++;
      if (stats.mood === "idle" && age < PET_TIMING.resultMs) stats.mood = "done";
    } else if (this.end.endsWith("_failed") && age < PET_TIMING.resultMs && stats.mood !== "waiting")
      stats.mood = "error";
    if (
      !pending &&
      this.output &&
      this.elapsed >= 1000 &&
      ((active && now - this.sampleAt < 30000) || (this.end === "task_complete" && age < TPS_TIMING.finalMs))
    ) {
      stats.measured++;
      stats.turn = Math.max(stats.turn, this.start);
      stats.rate += (this.output * 1000) / (this.end ? Math.max(this.elapsed, this.at - this.start) : this.elapsed);
    }
  }
}

const chunk = 256 * 1024;
const tailSize = 4 * 1024 * 1024;
const rollout = /(?:^|\/)rollout-[^/]+\.jsonl$/;
function cursor(ino: number) {
  return { ino, pos: 0, decoder: new StringDecoder("utf8"), rest: "", skip: false, id: "", ignored: false };
}

// Watch nested day folders, including threads resumed from earlier dates.
// All I/O is asynchronous. Keep offsets, counters and incomplete lines only.
export function codexSource(root: string, since: number, warn: (message: string) => void) {
  const files = new Map<string, ReturnType<typeof cursor>>();
  const sessions = new Map<string, CodexTurn>();
  const changed = new Set<string>();
  // Removing a rollout must clear activity, but not the lifetime total.
  const archived = new Set<string>();
  function forget(path: string) {
    const id = files.get(path)?.id;
    files.delete(path);
    if (!id || [...files.values()].some(f => f.id === id)) return;
    if (sessions.get(id)?.seen) archived.add(id);
    sessions.delete(id);
    backlog = backlog.filter(s => s.session !== id);
  }
  let backlog: Signal[] = [];
  function signal(s: Signal) {
    const turn = sessions.get(s.session);
    if (turn && turn.id === s.turn) turn.signal(s);
    else if (backlog.length < 256) backlog.push(s);
  }
  let watcher: FSWatcher | undefined;
  let stopped = false,
    busy = false,
    scan = 0,
    warned = false;
  function report(error: unknown) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT" || warned) return;
    warned = true;
    warn("Codex session reader: " + (error as NodeJS.ErrnoException)?.code);
  }
  async function read(path: string, now: number) {
    const stat = await lstat(path);
    if (!stat.isFile() || !stat.size) return;
    let f = files.get(path);
    if (!f && stat.mtimeMs < now - PET_TIMING.promptStaleMs) return;
    if (!f || f.ino !== stat.ino || stat.size < f.pos) {
      if (f) forget(path);
      files.set(path, (f = cursor(stat.ino)));
    }
    if (f.ignored || f.pos === stat.size) return;
    const file = await open(path, "r");
    try {
      if (!f.id) {
        const head = Buffer.alloc(Math.min(stat.size, 1024 * 1024));
        await file.read(head, 0, head.length, 0);
        const nl = head.indexOf(10);
        if (nl < 0) return;
        const meta = JSON.parse(head.toString("utf8", 0, nl));
        const m = meta.payload;
        if (
          meta.type !== "session_meta" ||
          typeof m?.id !== "string" ||
          !["cli", "vscode", "exec", "appServer", "desktop"].includes(m.source) ||
          m.agent_role ||
          m.agent_nickname ||
          m.parent_thread_id
        ) {
          f.ignored = true;
          return;
        }
        f.id = m.id;
        f.pos = Math.max(nl + 1, stat.size - tailSize);
        f.skip = f.pos > nl + 1;
        if (!sessions.has(f.id)) {
          const session = new CodexTurn(since, f.id, m.originator === "Codex Desktop" ? "desktop" : m.source);
          session.seen = archived.delete(f.id);
          sessions.set(f.id, session);
        }
      }
      const state = sessions.get(f.id)!;
      const initialOffset = f.skip && !state.start ? f.pos : 0;
      const buffer = Buffer.alloc(chunk);
      while (!stopped && f.pos < stat.size) {
        const { bytesRead } = await file.read(buffer, 0, Math.min(chunk, stat.size - f.pos), f.pos);
        if (!bytesRead) break;
        f.pos += bytesRead;
        const lines = (f.rest + f.decoder.write(buffer.subarray(0, bytesRead))).split("\n");
        f.rest = lines.pop()!;
        for (const line of lines) {
          if (!f.skip) state.ingest(line);
          f.skip = false;
        }
        if (f.rest.length > 1024 * 1024) {
          f.rest = "";
          f.skip = true;
        }
      }
      if (initialOffset) await state.restoreReviewer(file, Math.min(stat.size, initialOffset + chunk), () => stopped);
    } finally {
      await file.close();
    }
  }
  async function poll(now: number) {
    if (busy || stopped) return;
    busy = true;
    try {
      if (now >= scan) {
        scan = now + 30000;
        if (!watcher) {
          try {
            watcher = watch(root, { recursive: true, persistent: false }, (_, name) => {
              if (!name) scan = 0;
              else if (rollout.test(name)) changed.add(join(root, name));
            });
            watcher.on("error", () => {
              watcher?.close();
              watcher = undefined;
            });
          } catch (error) {
            report(error);
          }
        }
        for (const name of await readdir(root, { recursive: true }))
          if (rollout.test(name)) changed.add(join(root, name));
      }
      // FSEvents may coalesce the final append with a move to archived_sessions.
      // Probe only open turns between scans. Unchanged files cost one stat.
      for (const [path, f] of files) {
        const turn = sessions.get(f.id);
        if (turn && !turn.end && now - turn.at < PET_TIMING.promptStaleMs) changed.add(path);
      }
      const paths = [...changed];
      changed.clear();
      for (const path of paths) {
        if (stopped) return;
        try {
          await read(path, now);
        } catch (error) {
          if ((error as NodeJS.ErrnoException)?.code === "ENOENT") forget(path);
          else report(error);
        }
      }
    } catch (error) {
      report(error);
    } finally {
      busy = false;
    }
  }
  return {
    poll,
    signal,
    failures(now: number) {
      const failed = [];
      for (const [id, s] of sessions) {
        if (s.end.endsWith("_failed") && now - s.at < PET_TIMING.doneMs) failed.push({agent:"Codex", id, at:s.at});
      }
      return failed;
    },
    fileFor(id: string) {
      const paths = [...files].filter(([, entry]) => entry.id === id);
      return paths.length === 1 ? paths[0]?.[0] : undefined;
    },
    close() {
      stopped = true;
      watcher?.close();
    },
    stats(now: number) {
      backlog = backlog.filter((s) => {
        const turn = sessions.get(s.session);
        if (!turn || turn.id !== s.turn) return now - s.at < 60000;
        turn.signal(s);
        return false;
      });
      const result = emptyCodex();
      result.total = archived.size;
      for (const s of sessions.values()) s.add(result, now);
      return result;
    },
  };
}
