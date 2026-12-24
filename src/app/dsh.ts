// DeepSeek Harness v4 stores JSON lines in concatenated, independently
// compressed frames. Keep a cursor and only the state needed by the pet.
import { constants, watch, type FSWatcher } from "node:fs";
import { lstat, open, readdir } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { zstdDecompress } from "node:zlib";
import { PET_TIMING, type WaitingKind } from "../shared/pet-state.ts";
import { TPS_TIMING } from "../shared/pet-tps.ts";
import type { SessionRow } from "../shared/session.ts";

const decompress = typeof zstdDecompress === "function" ? promisify(zstdDecompress) : undefined;
const agent = "DSH";
const maxChunk = 8 * 1024 * 1024;
const magic = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);

function approval(tool: unknown): WaitingKind {
  const name = typeof tool === "string" ? tool.toLowerCase() : "";
  if (["bash", "shell", "exec_command", "run_command"].includes(name)) return "command";
  if (["write", "edit", "apply_patch", "write_file", "edit_file"].includes(name)) return "edit";
  if (name.startsWith("mcp")) return "mcp";
  return "permission";
}

function pending(blocks: unknown) {
  if (!Array.isArray(blocks)) return false;
  const text = blocks.find((b) => b?.type === "text")?.text;
  try {
    return typeof text === "string" && JSON.parse(text)?.pending === true;
  } catch {
    return false;
  }
}

interface Action {
  kind: WaitingKind;
  at: number;
  continued?: boolean;
}
class Session {
  id = "";
  title?: string;
  turn = -1;
  startedAt = 0;
  failedAt = 0;
  at = 0;
  state: "active" | "done" | "idle" = "idle";
  step = -1;
  start = 0;
  actions = new Map<string, Action>();
  sample?: { at: number; rate: number };
  ingest(line: string) {
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      return;
    }
    if (e?.type === "session") {
      if (e.version === 4 && typeof e.id === "string" && e.origin !== "subagent" && !e.delegationDepth) this.id = e.id;
      return;
    }
    const d = e?.data,
      at = e?.time;
    if (!this.id || !d || !Number.isSafeInteger(at) || at < this.at) return;
    if (e.type === "session/end-seed" && d.inherited) {
      this.state = "idle";
      this.actions.clear();
      this.sample = undefined;
      this.title = undefined;
      return;
    }
    if (e.type === "session/title") {
      this.title = typeof d.title === "string" && !/[\r\n/]/.test(d.title) && d.title.length <= 100 ? d.title.trim() : undefined;
      return;
    }
    if (e.type === "user/message" && d.source?.kind === "user-question-reply") {
      this.actions.delete("q:" + d.source.callId);
      return;
    }
    if (e.type === "turn/start" && Number.isSafeInteger(d.turn)) {
      for (const [key, action] of this.actions) if (!action.continued) this.actions.delete(key);
      this.turn = d.turn;
      this.startedAt = at;
      this.failedAt = 0;
      this.at = at;
      this.step = -1;
      this.start = 0;
      this.state = "active";
      this.sample = undefined;
      return;
    }
    if (this.state !== "active" || (d.turn !== undefined && d.turn !== this.turn)) return;
    switch (e.type) {
      case "turn/end":
        this.failedAt = ["error", "failed"].includes(d.reason?.kind) ? at : 0;
        this.state = d.reason?.kind === "completed" ? "done" : "idle";
        for (const [key, action] of this.actions)
          if (!action.continued || this.state === "idle") this.actions.delete(key);
        break;
      case "step/start":
        this.step = d.step;
        this.start = at;
        break;
      case "assistant/message": {
        if (d.interrupted || this.step !== d.step || !this.start) break;
        const tokens = d.usage?.outputTokens;
        const stream = Array.isArray(d.stream) ? d.stream : [];
        const first = stream.find((part: { type?: string }) => part?.type === "text-chunks")?.time0;
        const finish = stream.find((part: { chunk?: { type?: string } }) => part?.chunk?.type === "finish")?.time;
        const end = Number.isFinite(finish) && finish <= at && finish > this.start ? finish : at;
        // Coalesced bursts have no reliable first-to-last interval.
        const begin = Number.isFinite(first) && first >= this.start && end - first >= 250 ? first : this.start;
        this.sample =
          Number.isSafeInteger(tokens) && tokens > 0 && end - begin >= 250
            ? { at, rate: (tokens * 1000) / (end - begin) }
            : undefined;
        break;
      }
      case "approval/asked":
        if (typeof d.id === "string") this.actions.set("a:" + d.id, { at, kind: approval(d.toolName) });
        break;
      case "approval/decided":
        this.actions.delete("a:" + d.id);
        this.sample = undefined;
        break;
      case "tool/call":
        if (d.name === "ask_user_question" && typeof d.callId === "string")
          this.actions.set("q:" + d.callId, { at, kind: "question" });
        break;
      case "tool/result": {
        const key = "q:" + d.message?.toolCallId;
        const action = this.actions.get(key);
        if (action) {
          if (pending(d.message?.content)) action.continued = true;
          else this.actions.delete(key);
          this.sample = undefined;
        }
        break;
      }
      case "tool/ptc-dispatch":
        if (d.name === "ask_user_question" && !d.isError && typeof d.subCallId === "string" && pending(d.content))
          this.actions.set("q:" + d.subCallId, { at, kind: "question", continued: true });
        break;
      case "step/end":
      case "assistant/attempt":
        break;
      default:
        return;
    }
    this.at = at;
  }

  row(now: number): SessionRow | undefined {
    if (!this.id || !this.at || this.at > now + 5000) return;
    const cards = [...this.actions.values()].filter((a) => now - a.at < PET_TIMING.promptStaleMs);
    const status = cards.length ? "waiting" : this.state;
    if (
      status === "idle" ||
      (status === "active" && now - this.at >= PET_TIMING.staleMs) ||
      (status === "done" && now - this.at >= PET_TIMING.doneMs)
    )
      return;
    return {
      agent,
      id: this.id,
      status,
      at: cards[0]?.at ?? this.at,
      startedAt: this.startedAt, updatedAt: this.at,
      expiresAt: cards.length ? Math.max(...cards.map(a=>a.at)) + PET_TIMING.promptStaleMs
        : this.at + (status === "done" ? PET_TIMING.doneMs : PET_TIMING.staleMs),
      actions: cards.map((a) => a.kind),
      title: this.title,
    };
  }
}

async function entries(dir: string) {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

interface Cursor {
  ino: number;
  offset: number;
  mtime: number;
  session: Session;
}
async function update(path: string, old: Cursor | undefined, now: number) {
  const stat = await lstat(path);
  if (!stat.isFile() || now - stat.mtimeMs > PET_TIMING.promptStaleMs) return;
  if (old && old.ino === stat.ino && old.offset === stat.size && old.mtime === stat.mtimeMs) return old;
  const cursor =
    old && old.ino === stat.ino && old.offset < stat.size
      ? old
      : { ino: stat.ino, offset: 0, mtime: 0, session: new Session() };
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const compressed = path.endsWith(".zstd");
    while (cursor.offset < stat.size) {
      const size = Math.min(maxChunk, stat.size - cursor.offset);
      const { buffer, bytesRead } = await file.read(Buffer.alloc(size), 0, size, cursor.offset);
      let bytes = buffer.subarray(0, bytesRead);
      if (cursor.offset + bytesRead < stat.size) {
        const split = compressed ? bytes.lastIndexOf(magic) : bytes.lastIndexOf(10) + 1;
        if (split <= 0) break;
        bytes = bytes.subarray(0, split);
      }
      if (!bytes.length) break;
      // Do not advance on a partial frame/line. A subsequent append retries it.
      if (compressed && !decompress) return;
      const block = compressed ? await decompress!(bytes, { maxOutputLength: 64 * 1024 * 1024 }) : bytes;
      if (block.at(-1) !== 10) break;
      for (const line of block.toString("utf8").split("\n")) if (line) cursor.session.ingest(line);
      cursor.offset += bytes.length;
      if (!cursor.session.id) {
        cursor.offset = stat.size;
        break;
      }
    }
    cursor.mtime = stat.mtimeMs;
    return cursor;
  } finally {
    await file.close();
  }
}

export function dshSource(home: string) {
  const root = join(home, "sessions");
  const cursors = new Map<string, Cursor>();
  let sessions = new Map<string, Session>();
  let rows: SessionRow[] = [];
  let archived = new Set<string>();
  let scanning = false,
    closed = false,
    nextScan = 0;
  let watcher: FSWatcher | undefined;
  const changed = new Set<string>();
  async function scan(now: number) {
    if (!watcher) {
      try {
        watcher = watch(root, { recursive: true, persistent: false }, (event, name) => {
          const path = name && join(root, name);
          if (path && cursors.has(path)) changed.add(path);
          else if (!path || event === "rename" || name?.endsWith(".zstd") || name?.endsWith(".jsonl")) nextScan = 0;
        });
        watcher.on("error", () => {
          watcher?.close();
          watcher = undefined;
          nextScan = 0;
        });
      } catch {
        /* Missing install or unsupported recursive watch. */
      }
    }
    const paths = new Set<string>();
    for (const workspace of await entries(root)) {
      if (closed || !workspace.isDirectory()) continue;
      const dir = join(root, workspace.name);
      for (const entry of await entries(dir)) {
        if (!entry.isDirectory() || !entry.name.startsWith("session-")) continue;
        const folder = join(dir, entry.name);
        for (const file of await entries(folder)) {
          if (file.isFile() && /^session\.v4\.jsonl(?:\.zstd)?$/.test(file.name)) paths.add(join(folder, file.name));
        }
      }
    }
    for (const path of cursors.keys()) if (!paths.has(path)) cursors.delete(path);
    await refresh(paths, now);
  }
  async function refresh(paths: Set<string>, now: number) {
    for (const path of paths) {
      if (closed) return;
      try {
        const cursor = await update(path, cursors.get(path), now);
        if (cursor) cursors.set(path, cursor);
        else cursors.delete(path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") cursors.delete(path);
        // Incomplete compressed frames are retried on the next append or scan.
      }
    }
  }
  let archiveStamp = "";
  async function readArchive() {
    const path = join(home, "storages", "workspace.json");
    try {
      const stat = await lstat(path);
      const stamp = [stat.ino, stat.size, stat.mtimeMs].join(":");
      if (!stat.isFile() || stat.size > maxChunk || stamp === archiveStamp) return;
      const f = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const ids = JSON.parse(await f.readFile("utf8")).global?.archivedSessionIds;
        if (Array.isArray(ids)) {
          archived = new Set(ids);
          archiveStamp = stamp;
        }
      } finally {
        await f.close();
      }
    } catch {
      /* Keep the last valid index across atomic writes. */
    }
  }
  async function poll(now: number) {
    if (closed || scanning) return;
    scanning = true;
    try {
      const dirty = new Set(changed);
      changed.clear();
      // File system notifications can be coalesced while a frame is being written.
      // Re-stat just the live files during a turn, without rescanning history.
      for (const [path, cursor] of cursors) {
        if (cursor.session.state === "active" || cursor.session.actions.size) dirty.add(path);
      }
      if (now >= nextScan) {
        nextScan = now + (watcher ? 15000 : 2000);
        await scan(now);
      } else if (dirty.size) await refresh(dirty, now);
      await readArchive();
      if (closed) return;
      sessions = new Map();
      rows = [];
      for (const { session } of cursors.values()) {
        if (!archived.has(session.id) && session.at > (sessions.get(session.id)?.at ?? 0))
          sessions.set(session.id, session);
      }
      for (const session of sessions.values()) {
        const row = session.row(now);
        if (row) rows.push(row);
      }
    } finally {
      scanning = false;
    }
  }
  function speed(now: number) {
    const stats = { active: 0, measured: 0, rate: 0, turn: 0 };
    for (const row of rows) {
      if (row.status === "waiting") continue;
      if (row.status === "active") stats.active++;
      const sample = sessions.get(row.id)?.sample;
      if (!sample || sample.at > now || now - sample.at >= TPS_TIMING.finalMs) continue;
      stats.rate += sample.rate;
      stats.measured++;
      stats.turn = Math.max(stats.turn, sample.at);
    }
    return stats;
  }
  return {
    poll,
    rows: () => rows,
    failures: (now: number) => [...sessions.values()].filter(s => s.failedAt && now - s.failedAt < PET_TIMING.doneMs)
      .map(s => ({ agent, id: s.id, at: s.failedAt })),
    speed,
    close() {
      closed = true;
      watcher?.close();
      cursors.clear();
      sessions.clear();
      rows = [];
    },
  };
}
