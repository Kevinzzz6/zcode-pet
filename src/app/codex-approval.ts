import { createServer, type Socket } from "node:net";
import { chmodSync, lstatSync, mkdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { PET_TIMING, WAITING_KINDS, type WaitingKind } from "../shared/pet-state.ts";
import { createLineReader } from "../shared/link.ts";

export interface Signal {
  session: string;
  turn: string;
  action: "ask" | "clear" | "reset" | "bind";
  kind: WaitingKind;
  key: string;
  tool: string;
  call?: string;
  at: number;
}

export function listenApprovals(home: string, receive: (s: Signal) => void, log: (s: string) => void, onReady?: (ready:boolean) => void) {
  const dir = join(home, "bridge");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const info = lstatSync(dir);
  if (!info.isDirectory() || info.uid !== process.getuid?.()) throw Error("invalid bridge directory");
  chmodSync(dir, 0o700);
  const path = join(dir, "codex.sock");
  if (lstatSync(path, { throwIfNoEntry: false })?.isSocket()) unlinkSync(path);
  const clients = new Set<Socket>();
  const server = createServer((socket) => {
    clients.add(socket);
    socket.once("close", () => clients.delete(socket));
    socket.on("error", () => socket.destroy());
    socket.setTimeout(1500, () => socket.destroy());
    socket.setEncoding("utf8");
    socket.on(
      "data",
      createLineReader((line) => {
        try {
          const s = JSON.parse(line);
          if (
            !["ask", "clear", "reset", "bind"].includes(s.action) ||
            !WAITING_KINDS.includes(s.kind) ||
            ![s.session, s.turn, s.key, s.tool].every((v) => typeof v === "string" && v.length && v.length <= 256) ||
            (s.call !== undefined && typeof s.call !== "string") ||
            !Number.isFinite(s.at) ||
            Math.abs(s.at - Date.now()) > 10000
          )
            return;
          receive(s);
        } catch {
          /* Ignore invalid local messages. */
        }
      }),
    );
  });
  server.on("listening", () => onReady?.(true));
  server.on("close", () => onReady?.(false));
  server.on("error", () => { onReady?.(false); log("Codex approval bridge unavailable"); });
  server.listen(path);
  return () => {
    for (const client of clients) client.destroy();
    server.close();
  };
}

export class Approvals {
  private pending: Signal[] = [];
  private resolved = new Map<string, number>();
  private resetAt = 0;
  // PermissionRequest does not always carry tool_use_id. Bind matching pre-tool
  // fingerprints so a rejected call can settle via its rollout output alone.
  private calls = new Map<string, Signal>();
  reset(at: number) {
    this.pending = [];
    this.resolved.clear();
    this.calls.clear();
    this.resetAt = at;
  }
  finish(call: string, at: number) {
    if (!call) return;
    this.calls.delete(call);
    this.resolved.set(call, at);
    this.pending = this.pending.filter((s) => s.call !== call);
    if (this.resolved.size > 256) this.resolved.delete(this.resolved.keys().next().value!);
  }
  apply(s: Signal) {
    if (s.at < this.resetAt) return;
    if (s.action === "reset") {
      this.reset(s.at);
      return;
    }
    if (s.action === "bind") {
      if (!s.call || this.resolved.has(s.call)) return;
      this.calls.set(s.call, s);
      if (this.calls.size > 128) this.calls.delete(this.calls.keys().next().value!);
      const ask = this.pending.find((p) => !p.call && p.key === s.key);
      if (ask) ask.call = s.call;
      return;
    }
    if (s.action === "ask" && !s.call) {
      const candidates = [...this.calls.values()].filter((p) => p.key === s.key && p.at <= s.at);
      if (candidates.length === 1) s = { ...s, call: candidates[0]?.call };
    }
    const same = (p: Signal) => (s.call && p.call ? p.call === s.call : p.key === s.key);
    if (s.action === "ask") {
      if (s.call && this.resolved.has(s.call)) return;
      if (!this.pending.some(same) && this.pending.length < 64) this.pending.push(s);
      return;
    }
    const exact = this.pending.find(same);
    const target = exact;
    if (target && target.at <= s.at) this.pending = this.pending.filter((p) => p !== target);
    if (s.call) this.finish(s.call, s.at);
  }
  visible(now: number) {
    this.pending = this.pending.filter((p) => now - p.at < PET_TIMING.promptStaleMs);
    return this.pending.filter((p) => now - p.at >= PET_TIMING.cardMs);
  }
}
