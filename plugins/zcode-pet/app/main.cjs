"use strict";

// src/app/main.ts
var import_electron4 = require("electron");
var import_node_fs13 = require("node:fs");
var import_node_child_process2 = require("node:child_process");
var import_node_os5 = require("node:os");
var import_node_path16 = require("node:path");
var import_node_url = require("node:url");

// src/app/codex-approval.ts
var import_node_net = require("node:net");
var import_node_fs = require("node:fs");
var import_node_path = require("node:path");

// src/shared/pet-state.ts
var URGENCY = ["waiting", "error", "working", "thinking", "done", "idle"];
var PET_TIMING = {
  /** How long "done" / "error" stay before the pet calms down to idle. */
  resultMs: 3e4,
  /** How long a conversation whose turn ended counts as finished in the bubble's status row. */
  doneMs: 10 * 6e4,
  /** An open turn without any event for this long is assumed over (ZCode quit mid-turn, a lost line). */
  staleMs: 10 * 6e4,
  /** A card nobody answered for this long is assumed gone. */
  promptStaleMs: 4 * 60 * 6e4,
  /** How long after its PreToolUse a tool call may take to begin before it counts as a card waiting for the user. */
  cardMs: 2e3,
  /** Minimum time a calm mood is shown before another calm mood replaces it. */
  holdMs: 1500
};
var PROMPT_SHOWN = "pet.prompt.shown";
var TOOL_OFFERED = "pet.tool.offered";
var WAITING_KINDS = ["bash", "edit", "plan", "question", "command", "network", "permission", "mcp", "other"];
var EDIT_TOOLS = /* @__PURE__ */ new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
var PLAN_TOOL = "ExitPlanMode";
function promptKind(prompt2) {
  if (prompt2.category) return prompt2.category;
  if (prompt2.kind === "question" || prompt2.tool === QUESTION_TOOL) return "question";
  if (prompt2.tool === "Bash") return "bash";
  if (prompt2.tool === PLAN_TOOL) return "plan";
  return EDIT_TOOLS.has(prompt2.tool) ? "edit" : "other";
}
var PERMISSION_PREFIX = "perm_";
var SETTLED_MS = 5 * 6e4;
var SUBAGENT_PREFIX = "sess_subagent_";
var isSubagent = (sessionId) => sessionId.startsWith(SUBAGENT_PREFIX);
var RELEVANT = /"event":"(?:turn\.(?:started|completed|failed)|model\.request\.started|tool\.call\.(?:started|completed|failed)|tool\.permission\.(?:resolved|denied)|subagent\.(?:completed|failed|background\.(?:completed|stopped|failed)))"/;
var TURN_SOURCES = /* @__PURE__ */ new Set(["main_turn", "subagent"]);
var QUESTION_TOOL = "AskUserQuestion";
var text = (value) => typeof value === "string" && value ? value : void 0;
var record = (value) => value && typeof value === "object" && !Array.isArray(value) ? value : {};
function parseLogLine(line) {
  if (!RELEVANT.test(line)) return null;
  let raw;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  const entry = record(raw);
  const event = text(entry.event);
  const sessionId = text(entry.sessionId);
  if (!event || !sessionId) return null;
  const context = record(entry.context);
  return {
    event,
    sessionId,
    toolCallId: text(entry.toolCallId),
    status: text(entry.status),
    agentId: text(context.agentId),
    parentSessionId: text(context.parentSessionId),
    querySource: text(context.querySource),
    requestId: text(context.requestId)
  };
}
function parseHookEvent(payload) {
  const hook = record(payload);
  const sessionId = text(hook.session_id);
  const toolCallId = text(hook.tool_use_id);
  if (!sessionId) return null;
  if (hook.hook_event_name === "PermissionRequest") {
    const requestId = text(hook.requestId) ?? (toolCallId && `tool_${toolCallId}`);
    if (!requestId) return null;
    return { event: PROMPT_SHOWN, sessionId, requestId, toolCallId, prompt: { kind: "permission", tool: text(hook.tool_name) ?? "" } };
  }
  if (hook.hook_event_name === "PreToolUse" && toolCallId) {
    const tool = text(hook.tool_name) ?? "";
    if (tool === QUESTION_TOOL) return { event: PROMPT_SHOWN, sessionId, requestId: `ask_${toolCallId}`, toolCallId, prompt: { kind: "question", tool } };
    return { event: TOOL_OFFERED, sessionId, toolCallId, tool };
  }
  return null;
}
function createPetTracker(timing = PET_TIMING) {
  const sessions = /* @__PURE__ */ new Map();
  const seen = /* @__PURE__ */ new Set();
  const ended = /* @__PURE__ */ new Map();
  const errors = /* @__PURE__ */ new Map();
  const prompts = /* @__PURE__ */ new Map();
  const offered = /* @__PURE__ */ new Map();
  const settled = /* @__PURE__ */ new Map();
  const followed = /* @__PURE__ */ new Map();
  const rust2 = /* @__PURE__ */ new Set();
  const parents = /* @__PURE__ */ new Map();
  function mainSession(id) {
    const visited = /* @__PURE__ */ new Set();
    while (isSubagent(id)) {
      const parent = parents.get(id);
      if (!parent || visited.has(id)) return void 0;
      visited.add(id);
      id = parent;
    }
    return id;
  }
  function settle(key, now) {
    settled.set(key, now);
    prompts.delete(key);
    if (key.startsWith("tool:")) {
      for (const [requestId, prompt2] of prompts) if (`tool:${prompt2.toolCallId}` === key) prompts.delete(requestId);
    }
  }
  function opened(id, now) {
    const session = sessions.get(id) ?? { open: true, tools: /* @__PURE__ */ new Set(), result: null, at: now };
    session.open = true;
    session.result = null;
    session.at = now;
    sessions.set(id, session);
    if (!isSubagent(id)) {
      seen.add(id);
      errors.delete(id);
      ended.delete(id);
    }
    return session;
  }
  function clearCards(id, before = Infinity) {
    for (const [requestId, prompt2] of prompts) if (prompt2.sessionId === id && prompt2.at < before) prompts.delete(requestId);
    for (const [toolCallId, offer] of offered) if (offer.sessionId === id) offered.delete(toolCallId);
  }
  function finish(id, result, now) {
    followed.delete(id);
    clearCards(id);
    if (result) sessions.set(id, { open: false, tools: /* @__PURE__ */ new Set(), result, at: now });
    else sessions.delete(id);
    if (isSubagent(id)) return;
    if (result === "error") errors.set(id, now);
    else errors.delete(id);
    if (result === "done") {
      seen.add(id);
      ended.set(id, now);
    } else ended.delete(id);
  }
  const opens = (event) => sessions.get(event.sessionId)?.open === true || TURN_SOURCES.has(event.querySource ?? "");
  function ingestRust(event) {
    const { sessionId: id, at } = event;
    if (!rust2.has(id)) {
      if (event.kind !== "active" && event.kind !== "asked") {
        if (event.kind === "answered") settle(JSON.stringify([id, event.requestId]), at);
        return;
      }
      finish(id, null, at);
      rust2.add(id);
    }
    switch (event.kind) {
      case "closed":
        return finish(id, null, at);
      case "done":
        return finish(id, "done", at);
      case "error":
        return finish(id, "error", at);
      case "turn":
        return clearCards(id, event.startedAt);
      case "active":
        opened(id, at);
        break;
      case "asked":
      case "answered": {
        const key = JSON.stringify([id, event.requestId]);
        if (event.kind === "answered") {
          settle(key, at);
          if (sessions.get(id)?.open) opened(id, at);
        } else if (!settled.has(key) && !prompts.has(key)) {
          opened(id, at);
          prompts.set(key, { sessionId: id, at, prompt: event.prompt });
        }
        break;
      }
    }
  }
  function ingest(event, now) {
    if (rust2.has(event.sessionId)) {
      if (event.event !== "turn.started") return;
      rust2.delete(event.sessionId);
      clearCards(event.sessionId);
    }
    if (event.event === PROMPT_SHOWN) {
      if (!event.requestId || prompts.has(event.requestId) || settled.has(event.requestId)) return;
      if (event.toolCallId) {
        if (settled.has(`tool:${event.toolCallId}`)) return;
        for (const [key, prompt2] of prompts) {
          if (prompt2.toolCallId !== event.toolCallId) continue;
          if (key !== `card_${event.toolCallId}`) return;
          prompts.delete(key);
        }
        offered.delete(event.toolCallId);
      }
      if (!isSubagent(event.sessionId) && followed.has(event.sessionId)) seen.add(event.sessionId);
      prompts.set(event.requestId, { sessionId: event.sessionId, at: now, toolCallId: event.toolCallId, prompt: event.prompt ?? null });
      return;
    }
    if (event.event === TOOL_OFFERED) {
      if (!event.toolCallId || settled.has(`tool:${event.toolCallId}`) || offered.has(event.toolCallId)) return;
      for (const prompt2 of prompts.values()) if (prompt2.toolCallId === event.toolCallId) return;
      const last = followed.get(event.sessionId);
      if (last === void 0 || now - last > timing.staleMs) return;
      if (!sessions.get(event.sessionId)?.open && !isSubagent(event.sessionId)) return;
      offered.set(event.toolCallId, { sessionId: event.sessionId, tool: event.tool ?? "", at: now });
      return;
    }
    if (event.event === "turn.started" && (followed.has(event.sessionId) || seen.has(event.sessionId))) clearCards(event.sessionId);
    followed.set(event.sessionId, now);
    if (isSubagent(event.sessionId) && event.parentSessionId) parents.set(event.sessionId, event.parentSessionId);
    for (const [requestId, prompt2] of prompts) {
      if (prompt2.sessionId === event.sessionId && !prompt2.toolCallId && !requestId.startsWith(PERMISSION_PREFIX)) prompts.delete(requestId);
    }
    if (event.toolCallId) {
      offered.delete(event.toolCallId);
      for (const [requestId, prompt2] of prompts) if (prompt2.toolCallId === event.toolCallId) prompts.delete(requestId);
    }
    if (event.event === "turn.started" || event.event === "tool.call.started" || event.event === "model.request.started" && TURN_SOURCES.has(event.querySource ?? "")) {
      for (const [toolCallId, offer] of offered) if (offer.sessionId === event.sessionId && toolCallId !== event.toolCallId) offered.delete(toolCallId);
      for (const [key, card] of prompts) if (card.sessionId === event.sessionId && key === `card_${card.toolCallId}`) prompts.delete(key);
    }
    switch (event.event) {
      case "turn.started":
        opened(event.sessionId, now).tools.clear();
        break;
      case "model.request.started":
        if (opens(event)) opened(event.sessionId, now);
        break;
      case "tool.call.started":
        if (event.toolCallId) settled.set(`tool:${event.toolCallId}`, now);
        if (opens(event)) opened(event.sessionId, now).tools.add(event.toolCallId ?? "");
        break;
      case "tool.call.completed":
      case "tool.call.failed": {
        if (event.toolCallId) settle(`tool:${event.toolCallId}`, now);
        const session = sessions.get(event.sessionId);
        if (!session?.open) break;
        session.tools.delete(event.toolCallId ?? "");
        session.at = now;
        break;
      }
      // Answered, approved or denied alike.
      case "tool.permission.resolved":
      case "tool.permission.denied":
        if (event.toolCallId) settle(`tool:${event.toolCallId}`, now);
        if (event.requestId) settle(event.requestId, now);
        break;
      // A subagent's own turn ending is not news for the user; its parent's turn reports the outcome.
      case "turn.completed":
        finish(event.sessionId, isSubagent(event.sessionId) ? null : "done", now);
        break;
      case "turn.failed":
        finish(event.sessionId, isSubagent(event.sessionId) || ["cancelled", "canceled", "aborted"].includes(event.status ?? "") ? null : "error", now);
        break;
      default:
        if (event.event.startsWith("subagent.") && event.agentId) {
          const child = `${SUBAGENT_PREFIX}${event.agentId}`;
          finish(child, null, now);
          parents.delete(child);
        }
    }
  }
  function sessionMood(session, now) {
    const age = now - session.at;
    if (!session.open) return session.result && age < timing.resultMs ? session.result : null;
    if (age > timing.staleMs) return null;
    return session.tools.size ? "working" : "thinking";
  }
  function sweep(now) {
    for (const [requestId, prompt2] of prompts) if (now - prompt2.at > timing.promptStaleMs) prompts.delete(requestId);
    for (const [key, at] of settled) if (now - at > SETTLED_MS) settled.delete(key);
    for (const [toolCallId, offer] of offered) {
      if (now - offer.at <= timing.cardMs) continue;
      offered.delete(toolCallId);
      if (!followed.has(offer.sessionId)) continue;
      prompts.set(`card_${toolCallId}`, { sessionId: offer.sessionId, at: offer.at, toolCallId, prompt: { kind: "permission", tool: offer.tool } });
    }
  }
  const visible = (id) => followed.has(id) || rust2.has(id);
  const shown = () => [...prompts.values()].filter((prompt2) => visible(prompt2.sessionId));
  function mood(now) {
    sweep(now);
    const cards = shown();
    let best = cards.length ? 0 : URGENCY.length - 1;
    for (const [id, session] of sessions) {
      const own = sessionMood(session, now);
      if (own === null) {
        if (!cards.some((prompt2) => prompt2.sessionId === id)) sessions.delete(id);
        continue;
      }
      best = Math.min(best, URGENCY.indexOf(own));
    }
    return URGENCY[best];
  }
  function waiting() {
    return [...prompts].filter(([, { sessionId }]) => visible(sessionId)).sort((a, b) => a[1].at - b[1].at).map(([id, { sessionId, at, prompt: prompt2 }]) => ({ id, sessionId, at, prompt: prompt2 }));
  }
  function counts(now, rows) {
    sweep(now);
    const blocked = /* @__PURE__ */ new Map();
    for (const { sessionId, at, prompt: prompt2 } of shown()) {
      const main = mainSession(sessionId);
      if (!main) continue;
      seen.add(main);
      const row = blocked.get(main) ?? { agent: "ZCode", id: main, status: "waiting", at, actions: [] };
      row.updatedAt = Math.max(row.at, row.updatedAt ?? 0, at);
      row.expiresAt = row.updatedAt + timing.promptStaleMs;
      row.at = Math.min(row.at, at);
      row.actions.push(prompt2 ? promptKind(prompt2) : "other");
      if (rust2.has(main)) row.source = "rust";
      blocked.set(main, row);
    }
    rows?.push(...blocked.values());
    let active = 0;
    for (const [id, session] of sessions) {
      if (!isSubagent(id) && !blocked.has(id) && session.open && now - session.at <= timing.staleMs) {
        active++;
        rows?.push({ agent: "ZCode", id, status: "active", at: session.at, actions: [], ...rust2.has(id) && { source: "rust" } });
      }
    }
    let done = 0;
    for (const [id, at] of ended) {
      if (now - at >= timing.doneMs || sessions.get(id)?.open === true) ended.delete(id);
      else if (!blocked.has(id)) {
        done++;
        rows?.push({ agent: "ZCode", id, status: "done", at, actions: [], ...rust2.has(id) && { source: "rust" } });
      }
    }
    return { total: seen.size, active, done, waitingSessions: blocked.size };
  }
  function failures(now) {
    const failed = [];
    for (const [id, at] of errors) {
      if (now - at >= timing.doneMs) errors.delete(id);
      else failed.push({ agent: "ZCode", id, at });
    }
    return failed;
  }
  return { ingest, ingestRust, mood, waiting, counts, failures };
}
function createMoodStabilizer(holdMs) {
  let shown = "idle";
  let since = -Infinity;
  const calm = (mood) => mood === "idle" || mood === "thinking" || mood === "working";
  return (next, now) => {
    if (next !== shown && (!calm(next) || now - since >= holdMs)) {
      shown = next;
      since = now;
    }
    return shown;
  };
}

// src/shared/link.ts
var LINK_VERSION = 1;
var LINK_LINE_MAX = 4096;
var text2 = (value) => typeof value === "string" && value.length > 0 && value.length <= 200 ? value : null;
var amount = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0;
function parseLink(line) {
  if (line.length > LINK_LINE_MAX) return null;
  let raw;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const message = raw;
  switch (message.type) {
    case "hello":
      return typeof message.v === "number" ? { type: "hello", v: message.v } : null;
    case "focus":
      return message.sessionId === null || text2(message.sessionId) ? { type: "focus", sessionId: text2(message.sessionId) } : null;
    case "generate": {
      const sessionId = text2(message.sessionId);
      const rate = message.outputTokensPerSecond;
      if (!sessionId || message.phase !== "streaming" && message.phase !== "final") return null;
      if (!amount(rate)) return null;
      const event = { type: "generate", sessionId, phase: message.phase, outputTokensPerSecond: rate };
      const requestId = text2(message.requestId);
      if (requestId) event.requestId = requestId;
      if (amount(message.outputTokens)) event.outputTokens = message.outputTokens;
      if (amount(message.timeToFirstTokenMs)) event.timeToFirstTokenMs = message.timeToFirstTokenMs;
      return event;
    }
    default:
      return null;
  }
}
function createLineReader(onLine) {
  let pending2 = "";
  let overflow = false;
  return (chunk2) => {
    pending2 += chunk2;
    for (let index = pending2.indexOf("\n"); index !== -1; index = pending2.indexOf("\n")) {
      const line = pending2.slice(0, index);
      pending2 = pending2.slice(index + 1);
      if (!overflow && line) onLine(line);
      overflow = false;
    }
    if (pending2.length > LINK_LINE_MAX) {
      pending2 = "";
      overflow = true;
    }
  };
}

// src/app/codex-approval.ts
function listenApprovals(home2, receive, log2, onReady) {
  const dir = (0, import_node_path.join)(home2, "bridge");
  (0, import_node_fs.mkdirSync)(dir, { recursive: true, mode: 448 });
  const info = (0, import_node_fs.lstatSync)(dir);
  if (!info.isDirectory() || info.uid !== process.getuid?.()) throw Error("invalid bridge directory");
  (0, import_node_fs.chmodSync)(dir, 448);
  const path = (0, import_node_path.join)(dir, "codex.sock");
  if ((0, import_node_fs.lstatSync)(path, { throwIfNoEntry: false })?.isSocket()) (0, import_node_fs.unlinkSync)(path);
  const clients = /* @__PURE__ */ new Set();
  const server = (0, import_node_net.createServer)((socket) => {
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
          if (!["ask", "clear", "reset", "bind"].includes(s.action) || !WAITING_KINDS.includes(s.kind) || ![s.session, s.turn, s.key, s.tool].every((v) => typeof v === "string" && v.length && v.length <= 256) || s.call !== void 0 && typeof s.call !== "string" || !Number.isFinite(s.at) || Math.abs(s.at - Date.now()) > 1e4)
            return;
          receive(s);
        } catch {
        }
      })
    );
  });
  server.on("listening", () => onReady?.(true));
  server.on("close", () => onReady?.(false));
  server.on("error", () => {
    onReady?.(false);
    log2("Codex approval bridge unavailable");
  });
  server.listen(path);
  return () => {
    for (const client of clients) client.destroy();
    server.close();
  };
}
var Approvals = class {
  pending = [];
  resolved = /* @__PURE__ */ new Map();
  resetAt = 0;
  // PermissionRequest does not always carry tool_use_id. Bind matching pre-tool
  // fingerprints so a rejected call can settle via its rollout output alone.
  calls = /* @__PURE__ */ new Map();
  reset(at) {
    this.pending = [];
    this.resolved.clear();
    this.calls.clear();
    this.resetAt = at;
  }
  finish(call, at) {
    if (!call) return;
    this.calls.delete(call);
    this.resolved.set(call, at);
    this.pending = this.pending.filter((s) => s.call !== call);
    if (this.resolved.size > 256) this.resolved.delete(this.resolved.keys().next().value);
  }
  apply(s) {
    if (s.at < this.resetAt) return;
    if (s.action === "reset") {
      this.reset(s.at);
      return;
    }
    if (s.action === "bind") {
      if (!s.call || this.resolved.has(s.call)) return;
      this.calls.set(s.call, s);
      if (this.calls.size > 128) this.calls.delete(this.calls.keys().next().value);
      const ask = this.pending.find((p) => !p.call && p.key === s.key);
      if (ask) ask.call = s.call;
      return;
    }
    if (s.action === "ask" && !s.call) {
      const candidates = [...this.calls.values()].filter((p) => p.key === s.key && p.at <= s.at);
      if (candidates.length === 1) s = { ...s, call: candidates[0]?.call };
    }
    const same = (p) => s.call && p.call ? p.call === s.call : p.key === s.key;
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
  visible(now) {
    this.pending = this.pending.filter((p) => now - p.at < PET_TIMING.promptStaleMs);
    return this.pending.filter((p) => now - p.at >= PET_TIMING.cardMs);
  }
};

// src/shared/bridge.ts
var import_node_fs2 = require("node:fs");
var import_node_net2 = require("node:net");
var import_node_path2 = require("node:path");
var endpoint = (home2) => (0, import_node_path2.join)(home2, "bridge", "zcode.sock");
function listenForZCode(home2, receive, log2, onPeers) {
  const dir = (0, import_node_path2.join)(home2, "bridge");
  (0, import_node_fs2.mkdirSync)(dir, { recursive: true, mode: 448 });
  const info = (0, import_node_fs2.lstatSync)(dir);
  if (!info.isDirectory() || info.uid !== process.getuid?.()) throw Error("invalid bridge directory");
  (0, import_node_fs2.chmodSync)(dir, 448);
  const path = endpoint(home2);
  if ((0, import_node_fs2.lstatSync)(path, { throwIfNoEntry: false })?.isSocket()) (0, import_node_fs2.unlinkSync)(path);
  const clients = /* @__PURE__ */ new Set();
  const peers = /* @__PURE__ */ new Set();
  let focused;
  const server = (0, import_node_net2.createServer)((socket) => {
    clients.add(socket);
    let ready = false;
    socket.setEncoding("utf8");
    socket.on("error", () => socket.destroy());
    socket.on("close", () => {
      clients.delete(socket);
      if (peers.delete(socket)) onPeers?.(peers.size);
      if (focused === socket) {
        focused = void 0;
        deliver(void 0);
      }
    });
    function deliver(msg) {
      try {
        receive(msg);
      } catch (error) {
        log2(String(error));
      }
    }
    socket.on("data", createLineReader((line) => {
      const msg = parseLink(line);
      if (!msg) return;
      if (msg.type === "hello") {
        ready = msg.v === LINK_VERSION;
        if (!ready) socket.destroy();
        else {
          peers.add(socket);
          onPeers?.(peers.size);
          log2("ZCode bridge connected");
        }
      } else if (ready) {
        if (msg.type === "focus") focused = socket;
        deliver(msg);
      }
    }));
  });
  server.on("error", (error) => log2(String(error)));
  server.listen(path);
  return () => {
    for (const client of clients) client.destroy();
    server.close();
  };
}

// src/shared/session.ts
var agents = ["Codex", "ZCode", "Claude Code", "DSH"];
function validName(value) {
  return typeof value === "string" && /^[\p{L}][\p{L}\p{N} ._+-]{0,31}$/u.test(value) && !/[. ]$/.test(value) && !Object.hasOwn(Object.prototype, value) && value !== "\u5168\u90E8";
}
function validBadge(value) {
  const b = value;
  return !!b && typeof b.color === "string" && /^#[a-f0-9]{6}$/i.test(b.color) && (b.path === void 0 || typeof b.path === "string" && b.path.length <= 16e3 && /^[Mm][MLHVCSQTAZmlhvcsqtaz0-9eE+.,\s-]+$/.test(b.path));
}
function agentCounts(rows, order = []) {
  const counts = Object.fromEntries([...order, ...agents].map((agent3) => [agent3, 0]));
  for (const row of rows) counts[row.agent] = (counts[row.agent] ?? 0) + 1;
  return counts;
}

// src/shared/pet-tps.ts
var TPS_TIMING = {
  /** How long a finished turn's exact figure is shown before the readout moves on or goes away. */
  finalMs: 12e3,
  /** ZCode pushes its streaming estimate at most every 500 ms while chunks arrive; older is over. */
  streamingMs: 2e3,
  /** A turn without any event for this long is assumed over, as in pet-state.ts. */
  staleMs: 10 * 6e4
};
var MIN_TOKENS = 8;
var MIN_MS = 250;
var BURST_RATE = 600;
function measurePace(rows, hints = {}) {
  let tokens = 0, ms = 0;
  let allTokens = 0, allMs = 0;
  let waited = 0, waits = 0;
  let unseen = false;
  for (const row of rows) {
    const end = row.completedAt;
    if (end === null || !(row.outputTokens > 0) || end <= row.startedAt) continue;
    allTokens += row.outputTokens;
    allMs += end - row.startedAt;
    const first = row.firstTokenAt ?? hints.firstTokens?.find((at) => at >= row.startedAt && at <= end);
    if (first === void 0 || end <= first) continue;
    if (row.outputTokens * 1e3 / (end - first) > BURST_RATE) {
      unseen = true;
      continue;
    }
    tokens += row.outputTokens;
    ms += end - first;
    if (first > row.startedAt) {
      waited += first - row.startedAt;
      waits++;
    }
  }
  const timed = (t, m) => t >= MIN_TOKENS && m >= MIN_MS ? t * 1e3 / m : null;
  const value = timed(tokens, ms);
  if (value !== null) return { value, buffered: false, wait: waits ? waited / waits : null };
  const fromStart = unseen ? timed(allTokens, allMs) : null;
  return { value: fromStart, buffered: fromStart !== null, wait: null };
}
function pace(rows, hints = {}) {
  return measurePace(rows, hints).value;
}
var RELEVANT2 = /"event":"(?:turn\.(?:started|completed|failed)|model\.request\.completed|ttft\.model\.first_content)"/;
var SUBAGENT_PREFIX2 = "sess_subagent_";
var text3 = (value) => typeof value === "string" && value ? value : void 0;
var record2 = (value) => value && typeof value === "object" && !Array.isArray(value) ? value : {};
function parseTpsLine(line) {
  if (!RELEVANT2.test(line)) return null;
  let raw;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  const entry = record2(raw);
  const event = text3(entry.event);
  const sessionId = text3(entry.sessionId);
  if (!event || !sessionId || sessionId.startsWith(SUBAGENT_PREFIX2)) return null;
  const context = record2(entry.context);
  const at = context.at;
  const parsed = {
    event,
    sessionId,
    turnId: text3(entry.turnId),
    querySource: text3(context.querySource),
    at: typeof at === "number" && Number.isFinite(at) ? at : void 0
  };
  return parsed;
}
function officialPace(turn) {
  if (turn.finals.size === 0) return null;
  let tokens = 0, ms = 0, waited = 0, waits = 0;
  let counted = 0;
  for (const request of turn.finals.values()) {
    if (request.rate > BURST_RATE) continue;
    counted++;
    tokens += request.tokens;
    ms += request.ms;
    if (request.wait !== null) {
      waited += request.wait;
      waits++;
    }
  }
  if (counted === 0) return null;
  return { value: tokens >= MIN_TOKENS && ms >= MIN_MS ? tokens * 1e3 / ms : null, wait: waits ? waited / waits : null };
}
var CALIBRATION = { min: 0.25, bound: 10, weight: 0.5 };
var AGREEMENT = { min: 0.5, max: 2 };
function createTpsTracker(timing = TPS_TIMING, { onCompare } = {}) {
  const turns = /* @__PURE__ */ new Map();
  let seq = 0;
  let combo = { key: "", id: 0 };
  const lastFinals = /* @__PURE__ */ new Map();
  const recentPace = /* @__PURE__ */ new Map();
  let lastPace = null;
  let official = false;
  const calibrations = /* @__PURE__ */ new Map();
  let lastCalibration = null;
  const factor = (sessionId) => calibrations.get(sessionId) ?? lastCalibration ?? 1;
  function calibrate(sessionId, final, raw) {
    const sample = Math.min(CALIBRATION.bound, Math.max(CALIBRATION.min, final / raw));
    const previous = calibrations.get(sessionId);
    const next = previous === void 0 ? sample : previous * (1 - CALIBRATION.weight) + sample * CALIBRATION.weight;
    calibrations.set(sessionId, next);
    lastCalibration = next;
  }
  function begin(sessionId, turnId, now) {
    const next = { seq: ++seq, sessionId, turnId, firstTokens: [], dirty: true, prior: void 0, pace: null, wait: null, buffered: false, endedAt: null, at: now, streaming: null, finals: /* @__PURE__ */ new Map(), raw: /* @__PURE__ */ new Map(), compared: false, shown: null };
    turns.set(sessionId, next);
    return next;
  }
  function requestTurn(event, now) {
    if (!event.turnId || event.querySource !== "main_turn") return null;
    const turn = turns.get(event.sessionId);
    if (turn?.turnId !== event.turnId) return begin(event.sessionId, event.turnId, now);
    return turn.endedAt === null ? turn : null;
  }
  function ingest(event, now) {
    const turn = turns.get(event.sessionId);
    switch (event.event) {
      case "turn.started":
        if (event.turnId) begin(event.sessionId, event.turnId, now);
        return;
      case "ttft.model.first_content":
      case "model.request.completed": {
        const open5 = requestTurn(event, now);
        if (!open5) return;
        open5.at = now;
        if (event.event === "model.request.completed") open5.dirty = true;
        else if (event.at !== void 0) open5.firstTokens.push(event.at);
        return;
      }
      case "turn.completed":
      case "turn.failed":
        if (!turn || turn.turnId !== event.turnId || turn.endedAt !== null) return;
        turn.endedAt = now;
        turn.dirty = true;
    }
  }
  function generate(event, now) {
    const turn = turns.get(event.sessionId);
    const rate = event.outputTokensPerSecond;
    if (!turn || !(Number.isFinite(rate) && rate > 0)) return;
    official = true;
    if (event.phase === "streaming") {
      if (turn.endedAt !== null) return;
      turn.at = now;
      const value = rate * factor(event.sessionId);
      if (value > BURST_RATE) return;
      if (event.requestId) turn.raw.set(event.requestId, rate);
      turn.streaming = { value, at: now };
      return;
    }
    const tokens = event.outputTokens;
    if (!event.requestId || typeof tokens !== "number" || !(tokens > 0)) return;
    const raw = turn.raw.get(event.requestId);
    if (raw !== void 0 && rate <= BURST_RATE) calibrate(event.sessionId, rate, raw);
    turn.raw.delete(event.requestId);
    const wait = event.timeToFirstTokenMs;
    turn.finals.set(event.requestId, { tokens, ms: tokens * 1e3 / rate, rate, wait: typeof wait === "number" && Number.isFinite(wait) && wait >= 0 ? wait : null });
    turn.streaming = null;
    if (turn.endedAt === null) turn.at = now;
  }
  function drop(turn) {
    if (turns.get(turn.sessionId) === turn) turns.delete(turn.sessionId);
  }
  function backup(read2, otherwise) {
    if (!official) return read2();
    try {
      return read2();
    } catch {
      return otherwise;
    }
  }
  function compare(turn, value, usage) {
    turn.compared = true;
    let database = null;
    try {
      database = measurePace(usage.turn(turn.sessionId, turn.turnId), { firstTokens: turn.firstTokens });
    } catch {
    }
    const rates = [...turn.finals.values()].map((request) => request.rate);
    try {
      onCompare({
        sessionId: turn.sessionId,
        turnId: turn.turnId,
        official: value,
        database: database?.value ?? null,
        databaseBuffered: database?.buffered ?? false,
        requests: rates.length,
        peak: Math.max(...rates),
        calibration: calibrations.get(turn.sessionId) ?? null,
        live: turn.shown
      });
    } catch {
    }
  }
  function measure(turn, usage, now) {
    if (turn.prior === void 0 && turn.endedAt === null) {
      const known2 = recentPace.get(turn.sessionId) ?? lastPace ?? void 0;
      turn.prior = known2 ?? backup(() => pace(usage.recent(turn.sessionId)), null);
    }
    const theirs = officialPace(turn);
    if (theirs) {
      turn.pace = theirs.value;
      turn.wait = theirs.wait;
      turn.buffered = false;
      if (turn.endedAt !== null && theirs.value !== null) {
        recentPace.set(turn.sessionId, theirs.value);
        lastPace = theirs.value;
        if (onCompare && !turn.compared) compare(turn, theirs.value, usage);
      }
    } else if (turn.dirty) {
      const measured = backup(() => measurePace(usage.turn(turn.sessionId, turn.turnId), { firstTokens: turn.firstTokens }), null);
      if (measured) {
        turn.pace = measured.value;
        turn.wait = measured.wait;
        turn.buffered = measured.buffered;
        turn.dirty = false;
      }
    }
    if (turn.endedAt !== null) {
      if (turn.pace === null) {
        drop(turn);
        return null;
      }
      const final = { turn: turn.seq, phase: "final", value: turn.pace };
      if (turn.buffered) final.buffered = true;
      else if (turn.wait !== null) final.wait = turn.wait;
      lastFinals.set(turn.sessionId, final);
      return final;
    }
    const known = turn.pace ?? turn.prior ?? null;
    let live = turn.streaming && now - turn.streaming.at <= timing.streamingMs ? turn.streaming : null;
    if (live && turn.pace !== null && (live.value < turn.pace * AGREEMENT.min || live.value > turn.pace * AGREEMENT.max)) live = null;
    const from = live ? "streaming" : turn.pace !== null ? "requests" : "warmup";
    const value = live ? live.value : known;
    if (value !== null) turn.shown = { value, from };
    return { turn: turn.seq, phase: from === "warmup" ? "warmup" : "live", value };
  }
  function total(now, usage) {
    const measured = [], warmups = [];
    for (const turn of [...turns.values()]) {
      const reading2 = measure(turn, usage, now);
      if (reading2) (reading2.phase === "warmup" ? warmups : measured).push(reading2);
    }
    const parts = measured.length ? measured : warmups;
    const valued = parts.filter((part) => part.value !== null);
    if (valued.length === 0 && parts.length > 1) return null;
    if (parts.length <= 1) return parts[0] ?? null;
    const key = parts.map((part) => part.turn).join(",");
    if (key !== combo.key) combo = { key, id: ++seq };
    const reading = {
      turn: combo.id,
      phase: measured.length === 0 ? "warmup" : parts.every((part) => part.phase === "final") ? "final" : "live",
      value: valued.length ? valued.reduce((sum, { value }) => sum + (value ?? 0), 0) : null
    };
    if (valued.length > 1) reading.sessions = valued.length;
    if (parts.some((part) => part.buffered)) reading.buffered = true;
    return reading;
  }
  function readings(now, usage, viewers) {
    for (const turn of [...turns.values()]) {
      if (turn.endedAt === null ? now - turn.at > timing.staleMs : now - turn.endedAt >= timing.finalMs) drop(turn);
    }
    let running = 0;
    for (const turn of turns.values()) if (turn.endedAt === null) running++;
    const reading = viewers.length > 0 ? total(now, usage) : null;
    const shown = /* @__PURE__ */ new Map();
    for (const viewer of viewers) shown.set(viewer.id, { reading, busy: reading ? 0 : running, last: null });
    for (const viewer of viewers) {
      if (typeof viewer.viewing === "string") shown.get(viewer.id).last = lastFinals.get(viewer.viewing) ?? null;
    }
    return shown;
  }
  return { ingest, generate, readings };
}
function sameTps(a, b) {
  if (!a || !b) return a === b;
  const tenth = (value) => value === null ? null : Math.round(value * 10);
  const hundred = (wait) => wait === void 0 ? null : Math.round(wait / 100);
  return a.turn === b.turn && a.phase === b.phase && tenth(a.value) === tenth(b.value) && a.sessions === b.sessions && hundred(a.wait) === hundred(b.wait) && !!a.buffered === !!b.buffered;
}
function sameView(a, b) {
  if (!a || !b) return a === b;
  return sameTps(a.reading, b.reading) && a.busy === b.busy && sameTps(a.last, b.last);
}

// src/shared/protocol.ts
var CHANNEL_PET_GET = "zcode-pet:get";
var CHANNEL_PET = "zcode-pet:update";
var CHANNEL_PET_POINTER = "zcode-pet:pointer";
var CHANNEL_PET_PROBE = "zcode-pet:probe";
var CHANNEL_PET_DRAG = "zcode-pet:drag";
var CHANNEL_JUMP = "agent-pet:jump";
var CHANNEL_SESSIONS = "agent-pet:sessions";
var CHANNEL_DETAILS = "agent-pet:details";
var CHANNEL_PET_MENU = "zcode-pet:menu";
var CHANNEL_PET_FACING = "zcode-pet:facing";
var CHANNEL_PET_HOVER = "zcode-pet:hover";
var CHANNEL_PET_LOG = "zcode-pet:log";
var PROTOCOL_VERSION = 2;

// src/shared/pet.ts
var PET_SOUNDS = ["duck", "fx1"];
var PET_SCALE = { min: 0.6, max: 2.5, step: 0.1, fallback: 1.5 };
var PET_VOLUME_FALLBACK = 0.9;
function desktopPetSupported(platform) {
  return platform === "win32" || platform === "darwin";
}
function desktopPetAvailability(platform, env = {}) {
  if (desktopPetSupported(platform)) return "supported";
  return env.ZCODE_PET_DESKTOP === "force" ? "forced" : "unavailable";
}
function petBase(width, height, scale) {
  return Math.min(625, Math.max(122, Math.min(250, Math.min(width, height) * 0.28) * scale));
}
function clamp(value, min, max, fallback) {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}
function resolvePet(spec2, canvasEnabled = true, desktopAvailable2 = false) {
  const own = spec2 && typeof spec2 === "object" && !Array.isArray(spec2) ? spec2 : {};
  return {
    enabled: canvasEnabled && own.enabled === true,
    scale: Math.round(clamp(own.scale, PET_SCALE.min, PET_SCALE.max, PET_SCALE.fallback) * 10) / 10,
    volume: clamp(own.volume, 0, 1, PET_VOLUME_FALLBACK),
    sound: PET_SOUNDS.includes(own.sound) ? own.sound : "duck",
    bubble: own.bubble !== false,
    tps: own.tps !== false,
    desktop: desktopAvailable2 && own.desktop === true,
    capture: own.capture !== false
  };
}
function parsePetPatch(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("invalid pet request");
  const patch = {};
  for (const [key, value] of Object.entries(raw)) {
    if ((key === "enabled" || key === "bubble" || key === "tps" || key === "desktop" || key === "capture") && typeof value === "boolean") patch[key] = value;
    else if (key === "scale" && typeof value === "number" && value >= PET_SCALE.min && value <= PET_SCALE.max) patch.scale = value;
    else if (key === "volume" && typeof value === "number" && value >= 0 && value <= 1) patch.volume = value;
    else if (key === "sound" && PET_SOUNDS.includes(value)) patch.sound = value;
    else throw new Error(`invalid pet ${key}`);
  }
  return patch;
}
function encodePet(pet2, mood, assets2, tps = null, counts = null) {
  return { v: PROTOCOL_VERSION, pet: pet2, mood, assets: assets2, tps, counts };
}
function sameCounts(a, b) {
  if (!a || !b) return a === b;
  return a.total === b.total && a.active === b.active && a.done === b.done && a.waitingSessions === b.waitingSessions && WAITING_KINDS.every((kind) => (a.waiting[kind] ?? 0) === (b.waiting[kind] ?? 0));
}

// src/app/agent-config.ts
var import_node_fs3 = require("node:fs");
var import_promises = require("node:fs/promises");
var import_node_path3 = require("node:path");
var defaults = {
  version: 1,
  hidden: [],
  custom: [
    {
      name: "Example",
      enabled: false,
      color: "#5067DE",
      path: "M12 1L23 12L12 23L1 12ZM12 6L6 12L12 18L18 12Z",
      openUrl: "example-agent://sessions/{id}"
    }
  ]
};
function emptyAgents() {
  return { hidden: /* @__PURE__ */ new Set(), custom: /* @__PURE__ */ new Map() };
}
function linkFor(template, id) {
  if (typeof template !== "string" || template.length > 2048 || !/^[a-z][a-z0-9+.-]*:\/\/[a-z0-9.-]+(?::[0-9]+)?[/?#]/i.test(template) || /[\s\\\x00-\x1f]/.test(template) || template.split("{id}").length !== 2 || /[{}]/.test(template.replace("{id}", "")) || !validId(id))
    throw Error("openUrl");
  const url = new URL(template.replace("{id}", encodeURIComponent(id)));
  if ([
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
    "x-apple.systempreferences:"
  ].includes(url.protocol) || url.username || url.password || !url.host)
    throw Error("openUrl");
  return url.href;
}
function validId(id) {
  return typeof id === "string" && /^[\p{L}\p{N}_-][\p{L}\p{N}_.:@+-]{0,159}$/u.test(id);
}
function parseAgents(raw) {
  const data = raw;
  if (!data || data.version !== 1 || !Array.isArray(data.custom) || data.custom.length > 32 || data.hidden !== void 0 && (!Array.isArray(data.hidden) || data.hidden.some((a) => !agents.some((b) => b === a))))
    throw Error("version / hidden / custom");
  const config = emptyAgents();
  config.hidden = new Set(data.hidden);
  const names = new Set([...agents, "Claude", "\u5168\u90E8"].map((a) => a.toLowerCase()));
  for (const [i, item] of data.custom.entries()) {
    const field = "custom[" + i + "]";
    if (!item || !validName(item.name) || names.has(item.name.normalize().toLowerCase())) throw Error(field + ".name");
    const name = item.name;
    names.add(name.normalize().toLowerCase());
    if (item.enabled !== void 0 && typeof item.enabled !== "boolean") throw Error(field + ".enabled");
    if (item.enabled === false) continue;
    const badge = { color: item.color ?? "#5067DE", path: item.path };
    if (!validBadge(badge)) throw Error(field + ".color / path");
    const openUrl = item.openUrl;
    if (openUrl !== void 0) {
      if (typeof openUrl !== "string") throw Error(field + ".openUrl");
      try {
        linkFor(openUrl, "check");
      } catch {
        throw Error(field + ".openUrl");
      }
    }
    config.custom.set(name, { name, badge, openUrl });
  }
  if (data.order !== void 0) {
    const allowed = /* @__PURE__ */ new Set([...agents, ...data.custom.map((a) => String(a.name))]);
    if (!Array.isArray(data.order) || new Set(data.order).size !== data.order.length || data.order.some((name) => !allowed.has(name))) throw Error("order");
    config.order = data.order;
  }
  return config;
}
function loadAgents(file) {
  try {
    (0, import_node_fs3.writeFileSync)(file, JSON.stringify(defaults, null, 2) + "\n", { flag: "wx", mode: 384 });
  } catch (e) {
    if (e.code !== "EEXIST") throw Error("\u65E0\u6CD5\u521B\u5EFA\u6587\u4EF6");
  }
  const st = (0, import_node_fs3.lstatSync)(file);
  if (!st.isFile() || st.size > 512 * 1024) throw Error("\u9700\u8981\u5C0F\u4E8E 512 KiB \u7684\u666E\u901A\u6587\u4EF6");
  let raw;
  try {
    raw = JSON.parse((0, import_node_fs3.readFileSync)(file, "utf8"));
  } catch {
    throw Error("JSON \u683C\u5F0F");
  }
  return parseAgents(raw);
}
function fresh(row, now) {
  const ttl = row.status === "done" ? PET_TIMING.doneMs : row.status === "waiting" ? PET_TIMING.promptStaleMs : PET_TIMING.staleMs;
  return now - row.at < ttl;
}
function parseSnapshot(agent3, data, now) {
  if (!data || typeof data !== "object") return;
  const { id, status, at, title, actions, tps } = data;
  if (!validId(id) || typeof at !== "number" || !Number.isSafeInteger(at) || at > now + 5e3 || status !== "active" && status !== "waiting" && status !== "done" && status !== "failed")
    return;
  const row = { agent: agent3.name, badge: agent3.badge, id, status: status === "failed" ? "done" : status, at, actions: [] };
  if (typeof title === "string" && title.trim() && !/[\x00-\x1f/\\]/.test(title))
    row.title = title.trim().slice(0, 100);
  if (status === "waiting") {
    row.actions = Array.isArray(actions) ? actions.slice(0, 64).filter((a) => WAITING_KINDS.includes(a)) : [];
    if (!row.actions.length) row.actions.push("other");
  }
  const speed = typeof tps === "number" && Number.isFinite(tps) && tps > 0 && tps <= 1e6 ? tps : void 0;
  return { row, speed, failed: status === "failed" };
}
function fileSource(home2, current) {
  let last = [];
  let polling = false, closed = false;
  let applied;
  const cache = /* @__PURE__ */ new Map();
  function visible() {
    const config = current();
    if (applied === config) return last;
    return last.flatMap((item) => {
      const agent3 = config.custom.get(item.row.agent);
      return agent3 ? [{ ...item, row: { ...item.row, badge: agent3.badge } }] : [];
    });
  }
  async function collect(dir, agent3, now, config) {
    const stat = await (0, import_promises.lstat)(dir).catch(() => null);
    if (!stat?.isDirectory()) {
      cache.delete(dir);
      return [];
    }
    const existing = cache.get(dir);
    if (existing && existing.mtime === stat.mtimeMs && now >= existing.scanned && now - existing.scanned < 5e3)
      return existing.items;
    const entries2 = await (0, import_promises.readdir)(dir, { withFileTypes: true }).catch(() => []);
    const files2 = [];
    for (const entry of entries2) {
      if (closed || current() !== config) return [];
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      const path = (0, import_node_path3.join)(dir, entry.name);
      const st = await (0, import_promises.lstat)(path).catch(() => null);
      if (st?.isFile() && st.size <= 16384 && now - st.mtimeMs < PET_TIMING.promptStaleMs + 5e3)
        files2.push({ path, mtime: st.mtimeMs });
    }
    const next = /* @__PURE__ */ new Map();
    for (const { path } of files2.sort((a, b) => b.mtime - a.mtime).slice(0, 512)) {
      if (closed || current() !== config) return [];
      try {
        const f = await (0, import_promises.open)(path, import_node_fs3.constants.O_RDONLY | import_node_fs3.constants.O_NOFOLLOW | import_node_fs3.constants.O_NONBLOCK);
        try {
          const st = await f.stat();
          if (!st.isFile() || st.size > 16384) continue;
          const item = parseSnapshot(agent3, JSON.parse(await f.readFile("utf8")), now);
          if (!item) continue;
          if ((next.get(item.row.id)?.row.at ?? -1) < item.row.at) next.set(item.row.id, item);
        } finally {
          await f.close();
        }
      } catch {
      }
    }
    const items = [...next.values()];
    if (!closed && current() === config) cache.set(dir, { mtime: stat.mtimeMs, scanned: now, items });
    return items;
  }
  async function poll(now) {
    if (closed || polling) return;
    polling = true;
    const config = current();
    if (applied !== config) cache.clear();
    try {
      const next = [];
      for (const [name, agent3] of config.custom) {
        if (closed || current() !== config) return;
        const items = await collect((0, import_node_path3.join)(home2, "agents", name), agent3, now, config);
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
  function speed(now) {
    const stats = { active: 0, measured: 0, rate: 0, turn: 0 };
    for (const { row, speed: speed2, failed } of visible()) {
      if (failed) continue;
      if (row.status === "waiting") continue;
      if (row.status === "active") stats.active++;
      if (speed2 && now - row.at < TPS_TIMING.finalMs) {
        stats.rate += speed2;
        stats.measured++;
        stats.turn = Math.max(stats.turn, row.at);
      }
    }
    return stats;
  }
  return {
    poll,
    rows: () => visible().filter((s) => !s.failed).map((s) => s.row),
    failures: () => visible().filter((s) => s.failed).map(({ row: { agent: agent3, id, at } }) => ({ agent: agent3, id, at })),
    speed,
    close() {
      closed = true;
      last = [];
      cache.clear();
    }
  };
}

// src/app/session-jump.ts
var import_node_child_process = require("node:child_process");
var import_node_path5 = require("node:path");
var import_node_util = require("node:util");

// src/app/claude.ts
var import_promises2 = require("node:fs/promises");
var import_node_fs4 = require("node:fs");
var import_node_path4 = require("node:path");
var agent = "Claude Code";
var alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
async function files(dir) {
  try {
    return await (0, import_promises2.readdir)(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}
async function tail(path, limit) {
  const file = await (0, import_promises2.open)(path, import_node_fs4.constants.O_RDONLY | import_node_fs4.constants.O_NOFOLLOW | import_node_fs4.constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile()) return "";
    const length = Math.min(stat.size, limit);
    const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, stat.size - length);
    const text4 = buffer.toString("utf8", 0, bytesRead);
    return length === stat.size ? text4 : text4.slice(text4.indexOf("\n") + 1);
  } finally {
    await file.close();
  }
}
async function claudePids(home2, id, isAlive = alive) {
  const registry2 = (0, import_node_path4.join)(home2, "sessions");
  const pids = [];
  for (const entry of await files(registry2)) {
    if (!entry.isFile() || !/^\d+\.json$/.test(entry.name)) continue;
    try {
      const s = JSON.parse(await tail((0, import_node_path4.join)(registry2, entry.name), 65536));
      if (s.sessionId === id && s.kind === "interactive" && !s.parentSessionId && !s.agentId && Number.isSafeInteger(s.pid) && s.pid > 0 && entry.name === s.pid + ".json" && isAlive(s.pid)) pids.push(s.pid);
    } catch {
    }
  }
  return pids;
}
function transcript(id, text4) {
  const requests = /* @__PURE__ */ new Map();
  const result = { at: 0, done: false };
  for (const line of text4.split("\n")) {
    if (!line.startsWith("{")) continue;
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (e.sessionId !== id || e.isSidechain || e.agentId || e.isMeta) continue;
    if (e.type === "custom-title" && typeof e.customTitle === "string" && !/[\r\n/]/.test(e.customTitle))
      result.title = e.customTitle.slice(0, 100);
    const at = Date.parse(e.timestamp);
    if (e.type === "api-request" && typeof e.id === "string" && e.id && Number.isFinite(at) && (e.querySource === "sdk" || e.querySource === "repl_main_thread")) {
      requests.set(e.id, at);
      continue;
    }
    if (e.type !== "assistant" && e.type !== "user") continue;
    if (!Number.isFinite(at) || at < result.at) continue;
    result.at = at;
    result.failed = e.type === "assistant" && (e.isApiErrorMessage === true || !!e.error) && !["cancelled", "canceled", "aborted"].includes(e.error);
    if (e.type === "user" && !e.toolUseResult && !e.isCompactSummary && !e.message?.content?.some?.((part) => part?.type === "tool_result")) result.startedAt = at;
    result.done = e.type === "assistant" && !e.isApiErrorMessage && !e.error && e.message?.model !== "<synthetic>" && ["end_turn", "stop_sequence"].includes(e.message?.stop_reason);
    const content = e.message?.content;
    const toolResult = e.type === "user" && Array.isArray(content) && content.some((item) => item?.type === "tool_result");
    if (!toolResult) result.sample = void 0;
    const start = requests.get(e.requestRef);
    const output = e.message?.usage?.output_tokens;
    if (e.type === "assistant" && !e.isApiErrorMessage && !e.error && e.message?.model !== "<synthetic>" && (result.done || ["tool_use", "max_tokens"].includes(e.message?.stop_reason)) && start !== void 0 && at - start >= 250 && Number.isSafeInteger(output) && output > 0) {
      result.sample = { start, end: at, rate: output * 1e3 / (at - start) };
    }
    const tool = Array.isArray(content) && content.find((item) => item?.type === "tool_use")?.name;
    result.tool = tool === "AskUserQuestion" ? "question" : tool === "ExitPlanMode" ? "plan" : tool === "Bash" ? "bash" : ["Edit", "Write", "MultiEdit"].includes(tool) ? "edit" : typeof tool === "string" && tool.startsWith("mcp__") ? "mcp" : void 0;
  }
  return result;
}
function claudeSource(home2, isAlive = alive) {
  const registry2 = (0, import_node_path4.join)(home2, "sessions"), projects = (0, import_node_path4.join)(home2, "projects");
  const cache = /* @__PURE__ */ new Map();
  let rows = [];
  let polling = false;
  let closed = false;
  let scanAt = 0;
  let registryStamp = -1;
  let recent = /* @__PURE__ */ new Map();
  async function scan(now) {
    const next = /* @__PURE__ */ new Map();
    const retained = /* @__PURE__ */ new Set();
    for (const folder of await files(projects)) {
      if (closed) return;
      if (!folder.isDirectory()) continue;
      const dir = (0, import_node_path4.join)(projects, folder.name);
      for (const entry of await files(dir)) {
        if (closed) return;
        if (!entry.isFile() || !entry.name.endsWith(".jsonl") || entry.name.startsWith("agent-")) continue;
        const id = entry.name.slice(0, -6);
        const path = (0, import_node_path4.join)(dir, entry.name);
        try {
          const stat = await (0, import_promises2.lstat)(path);
          if (!stat.isFile() || now - stat.mtimeMs >= PET_TIMING.doneMs) continue;
          const stamp = [stat.ino, stat.size, stat.mtimeMs].join(":");
          const old = cache.get(path);
          const info = old?.stamp === stamp ? old.info : transcript(id, await tail(path, 512 * 1024));
          cache.set(path, { stamp, info });
          retained.add(path);
          if ((next.get(id)?.at ?? -1) < info.at) next.set(id, info);
        } catch {
        }
      }
    }
    for (const key of cache.keys()) if (!retained.has(key)) cache.delete(key);
    recent = next;
  }
  async function poll(now) {
    if (polling || closed) return;
    polling = true;
    try {
      const live = /* @__PURE__ */ new Map();
      for (const entry of await files(registry2)) {
        if (closed) return;
        if (!entry.isFile() || !/^\d+\.json$/.test(entry.name)) continue;
        try {
          const s = JSON.parse(await tail((0, import_node_path4.join)(registry2, entry.name), 65536));
          const id = s.sessionId, at = s.statusUpdatedAt ?? s.updatedAt;
          if (typeof id !== "string" || !id || s.kind !== "interactive" || s.parentSessionId || s.agentId || !Number.isSafeInteger(s.pid) || s.pid <= 0 || entry.name !== s.pid + ".json" || !Number.isFinite(at) || at > now + 5e3 || !isAlive(s.pid)) continue;
          const waiting = s.status === "waiting";
          if (!waiting && s.status !== "busy" || now - at > PET_TIMING.promptStaleMs) continue;
          if ((live.get(id)?.at ?? -1) >= at) continue;
          live.set(id, {
            agent,
            id,
            at,
            status: waiting ? "waiting" : "active",
            actions: waiting ? [s.waitingFor === "input needed" ? "question" : "permission"] : []
          });
        } catch {
        }
      }
      const stamp = await (0, import_promises2.lstat)(registry2).then((s) => s.mtimeMs, () => 0);
      const newWait = [...live.values()].some((r) => r.status === "waiting" && !rows.some((old) => old.id === r.id && old.status === "waiting" && old.at === r.at));
      const ended = rows.some((row) => row.status !== "done" && !live.has(row.id));
      const started = [...live.values()].some((r) => r.status === "active" && !rows.some((old) => old.id === r.id && old.status === "active" && old.at === r.at));
      if (started || now >= scanAt || stamp !== registryStamp || newWait || ended) {
        await scan(now);
        registryStamp = stamp;
        scanAt = now + (live.size ? 1e3 : ended ? 3e3 : 3e4);
      }
      for (const [id, info] of recent) {
        const row = live.get(id);
        if (row) {
          if (info.title) row.title = info.title;
          if (!info.done && !info.failed && info.startedAt && info.startedAt <= row.at) row.startedAt = info.startedAt;
          if (row.status === "waiting" && info.tool && Math.abs(row.at - info.at) < 3e4)
            row.actions = [info.tool];
        } else if (info.done && now >= info.at && now - info.at < PET_TIMING.doneMs) {
          live.set(id, { agent, id, at: info.at, startedAt: info.startedAt, title: info.title, status: "done", actions: [] });
        }
      }
      if (!closed) rows = [...live.values()];
    } finally {
      polling = false;
    }
  }
  function speed(now) {
    const stats = { active: 0, measured: 0, rate: 0, turn: 0 };
    for (const row of rows) {
      if (row.status === "waiting") continue;
      if (row.status === "active") stats.active++;
      const sample = recent.get(row.id)?.sample;
      if (!sample || now < sample.end || now - sample.end >= TPS_TIMING.finalMs) continue;
      if (row.status === "active" && sample.end < row.at) continue;
      stats.rate += sample.rate;
      stats.measured++;
      stats.turn = Math.max(stats.turn, sample.start);
    }
    return stats;
  }
  return { failures: (now) => [...recent].filter(([id, info]) => info.failed && now - info.at < PET_TIMING.doneMs && !rows.some((r) => r.id === id)).map(([id, info]) => ({ agent, id, at: info.at })), poll, speed, rows: () => rows, close() {
    closed = true;
    rows = [];
    cache.clear();
    recent.clear();
  } };
}

// src/app/session-jump.ts
var exec = (0, import_node_util.promisify)(import_node_child_process.execFile);
async function run(file, args, timeout = 3e3) {
  const { stdout } = await exec(file, args, { timeout, maxBuffer: 128 * 1024, encoding: "utf8" });
  return stdout.trim();
}
var success = { ok: true };
var missing = (message = "\u65E0\u6CD5\u5B9A\u4F4D\u8BE5\u4F1A\u8BDD") => ({ ok: false, message });
var terminalMissing = () => missing("\u65E0\u6CD5\u5B9A\u4F4D\u539F\u7EC8\u7AEF\u7A97\u53E3");
var uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var scripts = {
  iTerm: [
    "on run argv",
    "set wanted to item 1 of argv",
    'if application id "com.googlecode.iterm2" is not running then return "missing"',
    'tell application id "com.googlecode.iterm2"',
    "repeat with w in windows",
    "repeat with t in tabs of w",
    "repeat with s in sessions of t",
    "if tty of s is wanted then",
    "select s",
    "select t",
    "select w",
    "activate",
    'return "ok"',
    "end if",
    "end repeat",
    "end repeat",
    "end repeat",
    "end tell",
    "end run"
  ].join("\n"),
  Terminal: [
    "on run argv",
    "set wanted to item 1 of argv",
    'if application id "com.apple.Terminal" is not running then return "missing"',
    'tell application id "com.apple.Terminal"',
    "repeat with w in windows",
    "repeat with t in tabs of w",
    "if tty of t is wanted then",
    "set selected tab of w to t",
    "set index of w to 1",
    "activate",
    'return "ok"',
    "end if",
    "end repeat",
    "end repeat",
    "end tell",
    "end run"
  ].join("\n")
};
var locator = (0, import_node_path5.join)((0, import_node_path5.dirname)(process.execPath), "AgentPetLocate");
var tern = "/Applications/Tern.app/Contents/MacOS/tern";
async function focusTern(pid, execute) {
  const pane = await execute(locator, ["tern", String(pid)]);
  if (!/^\d+$/.test(pane) || !Number.isSafeInteger(Number(pane))) return terminalMissing();
  const inspect = async (key) => JSON.parse(await execute(tern, ["inspect", "--json", "--window", key]));
  const first = await inspect("");
  const windows = new Set(first.clients.filter((c) => c.kind === "window").map((c) => c.window));
  if (windows.size > 16) return terminalMissing();
  const matches = [];
  for (const key of windows) {
    if (typeof key !== "string" || key.startsWith("-")) continue;
    const data = key === "" ? first : await inspect(key);
    for (const session of data.sessions)
      for (const tab of session.tabs)
        for (const b of tab.blocks) {
          if (String(b.id) === pane && b.live === true && b.exited == null) matches.push(key);
        }
  }
  if (matches.length !== 1 || await execute(locator, ["tern", String(pid)]) !== pane) return terminalMissing();
  await execute(tern, ["focus", pane, "--window", matches[0]]);
  return await execute(locator, ["Tern", "activate"]) === "ok" ? success : terminalMissing();
}
async function terminalOwner(pid, agent3, execute) {
  let tty = "";
  for (let i = 0; i < 16 && pid > 1; i++) {
    const info = await execute("/bin/ps", ["-p", String(pid), "-o", "ppid=,tty=,comm="]);
    const match = /^\s*(\d+)\s+(\S+)\s+(.+)$/.exec(info);
    if (!match) return;
    const name = (0, import_node_path5.basename)(match[3]);
    if (i === 0) {
      if (agent3 === "Codex" ? !/^codex(?:-[\w-]+)?$/i.test(name) : !/^(?:claude|claude-code|\d+\.\d+\.\d+)$/i.test(name))
        return;
      if (!/^ttys\d+$/.test(match[2])) return;
      tty = "/dev/" + match[2];
    }
    if (match[3] === tern) return { tty, app: "Tern" };
    if (name === "iTermServer" && match[3]?.startsWith("/Applications/iTerm.app/"))
      return { tty, app: "iTerm" };
    if (name === "iTerm2" || name === "Terminal")
      return { tty, app: name === "iTerm2" ? "iTerm" : "Terminal" };
    if (/^(?:tmux|screen|sshd)/i.test(name)) return;
    pid = Number(match[1]);
  }
}
async function terminal(row, context, execute) {
  try {
    let pids;
    if (row.agent === "Codex") {
      const path = context.codexFile(row.id);
      if (!path) return terminalMissing();
      const output = await execute("/usr/sbin/lsof", ["-nP", "-a", "-c", "codex", "-Fp", "--", path]);
      pids = [...new Set([...output.matchAll(/^p(\d+)$/gm)].map((match) => Number(match[1])))];
    } else {
      pids = await claudePids(context.claudeHome, row.id);
    }
    if (pids.length !== 1) return terminalMissing();
    const target = await terminalOwner(pids[0], row.agent, execute);
    if (!target) return terminalMissing();
    if (target.app === "Tern") return await focusTern(pids[0], execute);
    const result = await execute("/usr/bin/osascript", ["-e", scripts[target.app], target.tty], 15e3);
    return result === "ok" ? success : terminalMissing();
  } catch {
    return terminalMissing();
  }
}
async function jumpSession(rows, agent3, id, context) {
  const row = rows.find((r) => r.agent === agent3 && r.id === id);
  if (!row || context.config.hidden.has(row.agent)) return missing("\u4F1A\u8BDD\u5DF2\u66F4\u65B0\uFF0C\u65E0\u6CD5\u5B9A\u4F4D");
  const execute = context.execute ?? run;
  try {
    if (row.agent === "Claude Code" || row.agent === "Codex" && (row.source === "cli" || row.source === "exec"))
      return await terminal(row, context, execute);
    if (row.agent === "Codex") {
      if (row.source !== "desktop" || !uuid.test(row.id)) return missing();
      await execute("/usr/bin/open", ["-b", "com.openai.codex", "codex://threads/" + row.id]);
      return success;
    }
    if (row.agent === "ZCode" || row.agent === "DSH") {
      if (row.agent === "ZCode" && context.viewing && context.viewing === row.id) {
        return await execute(locator, ["ZCode", ""]) === "ok" ? success : missing();
      }
      if (!row.title || rows.some((r) => r.agent === row.agent && r.id !== row.id && r.title === row.title))
        return missing("\u4F1A\u8BDD\u6807\u9898\u7F3A\u5931\u6216\u91CD\u540D\uFF0C\u65E0\u6CD5\u5B9A\u4F4D");
      const result = await execute(locator, [row.agent, row.title], 5500);
      if (result === "permission") return missing("\u65E0\u6CD5\u5B9A\u4F4D\uFF0C\u8BF7\u68C0\u67E5 Agent Pet \u7684\u8F85\u52A9\u529F\u80FD\u6743\u9650");
      return result === "ok" ? success : missing("\u65E0\u6CD5\u5B9A\u4F4D\uFF0C\u8BF7\u68C0\u67E5\u4FA7\u680F\u4E2D\u662F\u5426\u6709\u552F\u4E00\u540C\u540D\u4F1A\u8BDD");
    }
    const template = context.config.custom.get(row.agent)?.openUrl;
    if (!template) return missing("\u8BE5 Agent \u672A\u914D\u7F6E\u8DF3\u8F6C\u5730\u5740");
    await context.openExternal(linkFor(template, row.id));
    return success;
  } catch {
    return missing();
  }
}

// src/app/session-window.ts
var import_electron = require("electron");
var import_node_path9 = require("node:path");
var import_node_sqlite = require("node:sqlite");

// src/app/pet-usage.ts
var import_node_os = require("node:os");
var import_node_path6 = require("node:path");
function zcodeUsageDb(env = process.env) {
  const configured = env.ZCODE_SESSION_DB_PATH || env.ZCODE_SESSION_DB;
  if (configured) return /^~(?=$|[\\/])/.test(configured) ? (0, import_node_path6.join)((0, import_node_os.homedir)(), configured.slice(1)) : configured;
  return (0, import_node_path6.join)((0, import_node_os.homedir)(), ".zcode", "cli", "db", "db.sqlite");
}
var COLUMNS = "started_at, first_token_at, completed_at, output_tokens";
var TURN = `select ${COLUMNS} from model_usage where session_id = ? and turn_id = ? and +query_source = 'main_turn'`;
var RECENT_LIMIT = 20;
var SESSION_RECENT = `select ${COLUMNS} from model_usage where session_id = ? and +query_source = 'main_turn' and first_token_at is not null order by started_at desc limit ${RECENT_LIMIT}`;
var ANY_RECENT = `select ${COLUMNS} from model_usage where +query_source = 'main_turn' and first_token_at is not null order by started_at desc limit ${RECENT_LIMIT}`;
var PAUSE_MS = 1e4;
var number = (value) => typeof value === "number" && Number.isFinite(value) ? value : typeof value === "bigint" ? Number(value) : null;
function toRow(raw) {
  const startedAt = number(raw.started_at);
  if (startedAt === null) return null;
  return { startedAt, firstTokenAt: number(raw.first_token_at), completedAt: number(raw.completed_at), outputTokens: number(raw.output_tokens) ?? 0 };
}
function createUsageReader(file, now = Date.now) {
  let pausedUntil = 0;
  let pausedBy = null;
  function read2(sql, ...params) {
    if (now() < pausedUntil) throw pausedBy;
    try {
      const sqlite = process.getBuiltinModule?.("node:sqlite");
      if (!sqlite) throw new Error("node:sqlite is not available in this ZCode");
      const db = new sqlite.DatabaseSync(file, { readOnly: true });
      try {
        return db.prepare(sql).all(...params);
      } finally {
        db.close();
      }
    } catch (error) {
      pausedUntil = now() + PAUSE_MS;
      pausedBy = error;
      throw error;
    }
  }
  const query = (sql, ...params) => read2(sql, ...params).flatMap((raw) => toRow(raw) ?? []);
  return {
    turn: (sessionId, turnId) => query(TURN, sessionId, turnId),
    recent(sessionId) {
      const own = query(SESSION_RECENT, sessionId);
      return own.length ? own : query(ANY_RECENT);
    }
  };
}

// src/app/zcode-rust.ts
var import_node_fs6 = require("node:fs");
var import_node_os3 = require("node:os");
var import_node_path8 = require("node:path");

// src/app/pet-log.ts
var import_node_fs5 = require("node:fs");
var import_node_os2 = require("node:os");
var import_node_path7 = require("node:path");
function zcodeLogDir(env = process.env) {
  return env.ZCODE_LOG_DIR || (0, import_node_path7.join)((0, import_node_os2.homedir)(), ".zcode", "cli", "log");
}
function zcodeLogFile(dir, date) {
  const day = [date.getFullYear().toString().padStart(4, "0"), (date.getMonth() + 1).toString().padStart(2, "0"), date.getDate().toString().padStart(2, "0")].join("-");
  return (0, import_node_path7.join)(dir, `zcode-${day}.jsonl`);
}
var MAX_READ = 1024 * 1024;
var NEWLINE = 10;
function createLogTail(dir, onLine, lookbackMs = 0) {
  let file = null;
  let offset = 0;
  let rest = Buffer.alloc(0);
  let skipFirst = false;
  const size = (path) => (0, import_node_fs5.statSync)(path, { throwIfNoEntry: false })?.size ?? null;
  function restart(at, fragment) {
    offset = at;
    rest = Buffer.alloc(0);
    skipFirst = fragment;
  }
  function emit(bytes) {
    const data = rest.length ? Buffer.concat([rest, bytes]) : bytes;
    let start = 0;
    for (let index = data.indexOf(NEWLINE); index !== -1; index = data.indexOf(NEWLINE, start)) {
      const text4 = data.subarray(start, index).toString("utf8");
      start = index + 1;
      if (skipFirst) skipFirst = false;
      else if (text4) onLine(text4);
    }
    rest = Buffer.from(data.subarray(start));
  }
  function drain(path, limit = MAX_READ) {
    const end = size(path);
    if (end === null) return;
    if (end < offset) restart(0, false);
    if (end - offset > limit) restart(end - limit, true);
    if (end === offset) return;
    const chunk2 = Buffer.alloc(end - offset);
    const fd = (0, import_node_fs5.openSync)(path, "r");
    try {
      const read2 = (0, import_node_fs5.readSync)(fd, chunk2, 0, chunk2.length, offset);
      offset += read2;
      emit(chunk2.subarray(0, read2));
    } finally {
      (0, import_node_fs5.closeSync)(fd);
    }
  }
  return {
    poll(now = /* @__PURE__ */ new Date()) {
      const today = zcodeLogFile(dir, now);
      if (file === null) {
        if (lookbackMs > 0) {
          const previous = zcodeLogFile(dir, new Date(now.getTime() - lookbackMs));
          if (previous !== today) drain(previous, 4 * MAX_READ);
          restart(0, false);
          file = today;
          drain(today, 4 * MAX_READ);
          return;
        }
        file = today;
        restart(size(today) ?? 0, false);
        return;
      }
      if (file !== today) {
        drain(file);
        file = today;
        restart(0, false);
      }
      drain(file);
    }
  };
}

// src/app/zcode-rust.ts
function rustPaths(env = process.env, home2 = (0, import_node_os3.homedir)()) {
  const override = env.ZCODE_SESSION_DB_PATH || env.ZCODE_SESSION_DB;
  if (env.ZCODE_LOG_DIR) return { logDir: env.ZCODE_LOG_DIR, database: override ? zcodeUsageDb(env) : void 0 };
  const modern = (0, import_node_path8.join)(home2, ".zai");
  const legacy = (0, import_node_path8.join)(home2, ".zcode");
  const root = env.ZCODE_HOME || ((0, import_node_fs6.existsSync)((0, import_node_path8.join)(modern, "rust-cli", "log")) || !(0, import_node_fs6.existsSync)((0, import_node_path8.join)(legacy, "rust-cli", "log")) ? modern : legacy);
  return {
    logDir: (0, import_node_path8.join)(root, "rust-cli", "log"),
    database: override ? zcodeUsageDb(env) : (0, import_node_path8.join)(root, "cli", "db", "store.sqlite")
  };
}
function prompt(kind, tool) {
  switch (kind) {
    case "question":
      return { kind: "question", tool: "AskUserQuestion" };
    case "plan_approval":
      return { kind: "permission", tool: "ExitPlanMode" };
    case "mcp_sampling":
    case "mcp_elicitation":
      return { kind: "permission", tool: "", category: "mcp" };
    case "permission":
      return { kind: "permission", tool: typeof tool === "string" ? tool : "" };
    default:
      return { kind: "permission", tool: "", category: "other" };
  }
}
var RELEVANT3 = /"event"\s*:\s*"(?:model\.request\.start|interaction\.(?:asked|resolved|cancelled)|session\.close)"/;
function parseRustLine(line) {
  if (!RELEVANT3.test(line)) return null;
  let row;
  try {
    row = JSON.parse(line);
  } catch {
    return null;
  }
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
var LATEST = `select s.deleted_at, s.archived_at, s.parent_id, t.started_at, t.ended_at, t.outcome, t.hidden
  from session s left join turn t on t.session_id = s.id and t.turn_no = s.turn_no where s.id = ?`;
function createRustLog(paths2, ingest, log2) {
  const tracking = /* @__PURE__ */ new Map();
  let now = 0, nextRead = 0, warned = false;
  const tail2 = createLogTail(paths2.logDir, (line) => {
    const event = parseRustLine(line);
    if (!event || event.at < now - PET_TIMING.promptStaleMs || event.at > now + 5e3) return;
    const { sessionId, at, kind } = event;
    if (kind === "closed") tracking.delete(sessionId);
    else if (kind !== "answered" || tracking.has(sessionId)) tracking.set(sessionId, at);
    ingest(event);
  }, PET_TIMING.promptStaleMs);
  function reconcile(database) {
    const sqlite = process.getBuiltinModule?.("node:sqlite");
    if (!sqlite) return;
    const db = new sqlite.DatabaseSync(database, { readOnly: true });
    try {
      const latest = db.prepare(LATEST);
      for (const [sessionId, last] of tracking) {
        const t = latest.get(sessionId);
        if (!t) continue;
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
          ingest({ sessionId, at: now, kind: "turn", startedAt: t.started_at });
        }
      }
    } finally {
      db.close();
    }
  }
  return {
    poll(time) {
      now = time;
      tail2.poll(new Date(now));
      for (const [id, at] of tracking) if (now - at > PET_TIMING.promptStaleMs) tracking.delete(id);
      if (!tracking.size || !paths2.database || now < nextRead) return;
      nextRead = now + 1e3;
      try {
        if (!(0, import_node_fs6.existsSync)(paths2.database)) return;
        reconcile(paths2.database);
        warned = false;
      } catch {
        if (!warned) log2("ZCode \u56DE\u5408\u72B6\u6001\u6682\u4E0D\u53EF\u8BFB\uFF0C\u7EE7\u7EED\u6309\u4EA4\u4E92\u65E5\u5FD7\u8DDF\u8E2A\u5F85\u529E");
        warned = true;
        nextRead = now + 1e4;
      }
    }
  };
}

// src/app/session-window.ts
function withTitles(rows, codexHome2) {
  const result = rows.map((row) => ({ ...row }));
  for (const source of ["Codex", "ZCode", "rust"]) {
    const group = result.filter((row) => source === "Codex" ? row.agent === "Codex" : row.agent === "ZCode" && row.source === "rust" === (source === "rust"));
    if (!group.length) continue;
    let db;
    try {
      const codex = source === "Codex";
      const file = codex ? (0, import_node_path9.join)(codexHome2, "state_5.sqlite") : source === "rust" ? rustPaths().database : zcodeUsageDb();
      if (!file) continue;
      db = new import_node_sqlite.DatabaseSync(file, { readOnly: true });
      const query = db.prepare(codex ? "SELECT title FROM threads WHERE id=?" : "SELECT title FROM session WHERE id=?");
      for (const row of group) {
        const title = query.get(row.id)?.title;
        if (typeof title === "string" && !/[\r\n]/.test(title) && !title.includes("/") && title.length <= 100)
          row.title = title.trim();
      }
    } catch {
    } finally {
      db?.close();
    }
  }
  return result;
}
function createSessionWindow(log2) {
  let panel2 = null;
  let locating = null;
  function close() {
    if (panel2 && !panel2.isDestroyed()) panel2.destroy();
    panel2 = null;
  }
  function toggle2(owner, capture) {
    if (panel2) return close();
    const pet2 = owner.getBounds();
    const area = import_electron.screen.getDisplayMatching(pet2).workArea;
    const width = Math.min(360, area.width), height = Math.min(446, area.height);
    const left = pet2.x - width - 8;
    const right = pet2.x + pet2.width + 8;
    const x = Math.max(area.x, Math.min(left >= area.x ? left : right, area.x + area.width - width));
    const y = Math.max(area.y, Math.min(pet2.y + pet2.height - height, area.y + area.height - height));
    const win = new import_electron.BrowserWindow({
      x,
      y,
      width,
      height,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      skipTaskbar: true,
      fullscreenable: false,
      type: process.platform === "darwin" ? "panel" : void 0,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        preload: (0, import_node_path9.join)(__dirname, "pet-desktop-preload.cjs")
      }
    });
    panel2 = win;
    win.setContentProtection(!capture);
    win.setAlwaysOnTop(true, "screen-saver");
    if (process.platform === "darwin") win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    const dismiss = () => {
      if (panel2 === win) close();
    };
    owner.once("closed", dismiss);
    owner.once("move", dismiss);
    win.once("closed", () => {
      owner.off("closed", dismiss);
      owner.off("move", dismiss);
      if (panel2 === win) panel2 = null;
    });
    win.on("blur", () => {
      if (locating !== win) dismiss();
    });
    win.once("ready-to-show", () => {
      if (panel2 === win) win.showInactive();
    });
    win.loadFile((0, import_node_path9.join)(__dirname, "pet-desktop.html"), { hash: "sessions" }).catch(() => {
      dismiss();
      log2("session window unavailable");
    });
  }
  const owns = (sender) => !!panel2 && !panel2.isDestroyed() && panel2.webContents === sender;
  async function jump(sender, action) {
    if (!owns(sender) || locating) return { ok: false };
    locating = panel2;
    try {
      const result = await action();
      if (result.ok && owns(sender)) close();
      return result;
    } finally {
      locating = null;
    }
  }
  return { toggle: toggle2, close, owns, jump };
}

// src/app/home.ts
var import_node_fs7 = require("node:fs");
var import_node_os4 = require("node:os");
var import_node_path10 = require("node:path");
function petHome(env = process.env) {
  return env.ZCODE_PET_HOME || (0, import_node_path10.join)((0, import_node_os4.homedir)(), ".zcode-pet");
}
var paths = {
  config: (home2) => (0, import_node_path10.join)(home2, "config.json"),
  log: (home2) => (0, import_node_path10.join)(home2, "app.log"),
  position: (home2) => (0, import_node_path10.join)(home2, "pet-position.json"),
  /** The repository's marketplace, copied here for ZCode to read while the plugin is worked on. */
  marketplace: (home2) => (0, import_node_path10.join)(home2, "marketplace")
};
function readSpec(home2) {
  let text4;
  try {
    text4 = (0, import_node_fs7.readFileSync)(paths.config(home2), "utf8");
  } catch {
    return {};
  }
  const raw = JSON.parse(text4);
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
}
function writeSpec(home2, patch) {
  const current = readSpec(home2);
  (0, import_node_fs7.mkdirSync)(home2, { recursive: true });
  const file = paths.config(home2);
  const tmp = `${file}.tmp-${process.pid}`;
  (0, import_node_fs7.writeFileSync)(tmp, `${JSON.stringify({ ...current, ...patch }, null, 2)}
`);
  (0, import_node_fs7.renameSync)(tmp, file);
}
function resolveSettings(spec2, desktopAvailable2) {
  return resolvePet({ ...spec2, enabled: spec2.enabled !== false, desktop: true }, true, desktopAvailable2);
}

// src/app/inbox.ts
var import_node_fs8 = require("node:fs");
var import_node_path11 = require("node:path");
var MAX_FILES = 64;
var MAX_BYTES = 4 * 1024 * 1024;
function createInbox(home2, log2) {
  const dir = (0, import_node_path11.join)(home2, "inbox");
  const alive2 = (0, import_node_path11.join)(home2, "alive");
  function clear() {
    (0, import_node_fs8.rmSync)(dir, { recursive: true, force: true });
  }
  return {
    drain(onPayload) {
      let names;
      try {
        names = (0, import_node_fs8.readdirSync)(dir).filter((name) => name.endsWith(".json")).sort();
      } catch {
        return;
      }
      for (const [index, name] of names.entries()) {
        const file = (0, import_node_path11.join)(dir, name);
        let text4 = "";
        try {
          if (index < MAX_FILES) text4 = (0, import_node_fs8.readFileSync)(file, "utf8");
        } catch (error) {
          log2(`inbox read failed: ${String(error)}`);
        }
        try {
          (0, import_node_fs8.unlinkSync)(file);
        } catch {
        }
        if (!text4 || text4.length > MAX_BYTES) continue;
        try {
          onPayload(JSON.parse(text4));
        } catch {
        }
      }
    },
    open(pid) {
      clear();
      (0, import_node_fs8.mkdirSync)(dir, { recursive: true });
      (0, import_node_fs8.writeFileSync)(alive2, String(pid));
    },
    close() {
      (0, import_node_fs8.rmSync)(alive2, { force: true });
      clear();
    }
  };
}

// src/app/pet-desktop.ts
var import_node_fs9 = require("node:fs");
var import_node_path12 = require("node:path");

// src/app/pet-desktop-position.ts
var DEFAULT_DESKTOP_POSITION = { h: "right", dx: 0, v: "bottom", dy: 0 };
var finite = (n) => typeof n === "number" && Number.isFinite(n);
var isRect = (r) => {
  const o = r;
  return !!o && typeof o === "object" && finite(o.x) && finite(o.y) && finite(o.width) && finite(o.height) && o.width > 0 && o.height > 0;
};
function parseDesktopPosition(raw) {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_DESKTOP_POSITION };
  const { h, dx, v, dy, area } = raw;
  if (h !== "left" && h !== "right" || v !== "top" && v !== "bottom" || !finite(dx) || !finite(dy) || dx < 0 || dy < 0) return { ...DEFAULT_DESKTOP_POSITION };
  return { h, dx, v, dy, ...isRect(area) ? { area: { x: area.x, y: area.y, width: area.width, height: area.height } } : {} };
}
var center = (r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
var distance = (a, b) => {
  const dx = Math.max(b.x - a.x, 0, a.x - (b.x + b.width));
  const dy = Math.max(b.y - a.y, 0, a.y - (b.y + b.height));
  return Math.hypot(dx, dy);
};
function chooseArea(position, areas, primary) {
  const saved = position.area;
  if (!saved) return primary;
  const same = areas.find((a) => a.x === saved.x && a.y === saved.y && a.width === saved.width && a.height === saved.height);
  if (same) return same;
  const point = center(saved);
  return [...areas].sort((a, b) => distance(point, a) - distance(point, b))[0] ?? primary;
}
var clamp2 = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max));
function boundsFromPosition(position, area, size) {
  const left = position.h === "left" ? area.x + position.dx : area.x + area.width - size - position.dx;
  const top = position.v === "top" ? area.y + position.dy : area.y + area.height - size - position.dy;
  return {
    x: Math.round(clamp2(left, area.x, area.x + area.width - size)),
    y: Math.round(clamp2(top, area.y, area.y + area.height - size)),
    width: size,
    height: size
  };
}
function positionFromBounds(bounds, area) {
  const left = bounds.x - area.x, right = area.x + area.width - (bounds.x + bounds.width);
  const top = bounds.y - area.y, bottom = area.y + area.height - (bounds.y + bounds.height);
  return {
    h: left < right ? "left" : "right",
    dx: Math.max(0, Math.round(Math.min(left, right))),
    v: top < bottom ? "top" : "bottom",
    dy: Math.max(0, Math.round(Math.min(top, bottom))),
    area: { ...area }
  };
}
function snapToArea(bounds, area) {
  const axis = (start, size, from, span) => {
    const middle = start + size / 2 - from;
    if (middle < span / 4) return from;
    if (middle > span * 3 / 4) return from + span - size;
    return clamp2(start, from, from + span - size);
  };
  return {
    x: Math.round(axis(bounds.x, bounds.width, area.x, area.width)),
    y: Math.round(axis(bounds.y, bounds.height, area.y, area.height)),
    width: bounds.width,
    height: bounds.height
  };
}
function facesLeft(position) {
  return position.h === "left" && position.dx === 0;
}

// src/app/pet-pointer.ts
var POINTER_TIMING = {
  /** Main-process cursor poll: the fallback when the page hears nothing. */
  pollMs: 250,
  /** Native state is set again this often, and after drags, display changes and resume. */
  reissueMs: 5e3,
  /** A drag the page never ended (renderer gone) stops holding the window after this long. */
  dragHoldMs: 1e4
};
var NEAR_ENTER = 96;
var NEAR_EXIT = 128;
var SAME_POINT = 3;
var within = (point, rect, margin) => point.x >= rect.x - margin && point.x <= rect.x + rect.width + margin && point.y >= rect.y - margin && point.y <= rect.y + rect.height + margin;
function decidePointer(inputs, previous) {
  const { cursor: cursor2, window, report } = inputs;
  if (inputs.dragging && (!cursor2 || within(cursor2, window, NEAR_EXIT))) return { mode: "interactive", near: true };
  if (!cursor2) return { mode: "through", near: false };
  const body = report?.body ? { ...report.body, x: report.body.x + window.x, y: report.body.y + window.y } : window;
  const near = within(cursor2, body, previous.near ? NEAR_EXIT : NEAR_ENTER);
  const onPet = !!report?.hit && within(cursor2, window, 0) && Math.abs(cursor2.x - window.x - report.x) <= SAME_POINT && Math.abs(cursor2.y - window.y - report.y) <= SAME_POINT;
  return { mode: onPet ? "interactive" : near ? "forward" : "through", near: near || onPet };
}
function probePoint(inputs, state) {
  const { cursor: cursor2, window, report } = inputs;
  if (inputs.dragging || !state.near || !cursor2 || !within(cursor2, window, 0)) return null;
  const x = cursor2.x - window.x, y = cursor2.y - window.y;
  if (report && Math.abs(x - report.x) <= SAME_POINT && Math.abs(y - report.y) <= SAME_POINT) return null;
  return { x, y };
}
function parsePointerReport(raw) {
  if (!raw || typeof raw !== "object") return null;
  const { hit, x, y, body } = raw;
  const finite2 = (n) => typeof n === "number" && Number.isFinite(n);
  if (typeof hit !== "boolean" || !finite2(x) || !finite2(y)) return null;
  let rect = null;
  if (body && typeof body === "object") {
    const r = body;
    if (finite2(r.x) && finite2(r.y) && finite2(r.width) && finite2(r.height) && r.width >= 0 && r.height >= 0) rect = { x: r.x, y: r.y, width: r.width, height: r.height };
  }
  return { hit, x, y, body: rect };
}

// src/app/pet-desktop.ts
var DESKTOP_PET_PARTITION = "zcode-pet";
var DESKTOP_WINDOW_OPTIONS = {
  frame: false,
  transparent: true,
  // A click on her must never take the system focus away from the app the user is working in.
  focusable: false,
  skipTaskbar: true,
  resizable: false,
  maximizable: false,
  minimizable: false,
  fullscreenable: false,
  hasShadow: false,
  show: false
};
function desktopWindowOptions(platform) {
  return platform === "darwin" ? { ...DESKTOP_WINDOW_OPTIONS, type: "panel" } : { ...DESKTOP_WINDOW_OPTIONS };
}
function createDesktopPet({ electron, page, preload, positionFile, log: log2, menu, platform = process.platform }) {
  const { BaseWindow: Window, WebContentsView: View, screen: screen4 } = electron;
  let shown = null;
  let wanted = null;
  const guard = (where, action) => (...args) => {
    try {
      action(...args);
    } catch (error) {
      log2(`desktop pet ${where}: ${String(error)}`);
    }
  };
  function readPosition() {
    try {
      return parseDesktopPosition(JSON.parse((0, import_node_fs9.readFileSync)(positionFile, "utf8")));
    } catch {
      return parseDesktopPosition(null);
    }
  }
  function savePosition(position) {
    try {
      (0, import_node_fs9.mkdirSync)((0, import_node_path12.dirname)(positionFile), { recursive: true });
      const tmp = `${positionFile}.tmp-${process.pid}`;
      (0, import_node_fs9.writeFileSync)(tmp, `${JSON.stringify(position)}
`);
      (0, import_node_fs9.renameSync)(tmp, positionFile);
    } catch (error) {
      log2(`desktop pet position not saved: ${String(error)}`);
    }
  }
  function apply2(target, mode) {
    if (target.applied === mode || target.win.isDestroyed()) return;
    target.applied = mode;
    if (mode === "interactive") target.win.setIgnoreMouseEvents(false);
    else if (mode === "forward") target.win.setIgnoreMouseEvents(true, { forward: true });
    else target.win.setIgnoreMouseEvents(true);
  }
  function evaluate(target = shown, probe = false) {
    if (!target || target.win.isDestroyed()) return;
    if (target.drag && Date.now() - target.drag.at > POINTER_TIMING.dragHoldMs) target.drag = null;
    const inputs = { cursor: screen4.getCursorScreenPoint(), window: target.win.getContentBounds(), report: target.report, dragging: !!target.drag };
    target.pointer = decidePointer(inputs, target.pointer);
    apply2(target, target.pointer.mode);
    const hover = target.pointer.mode === "interactive" && !target.drag;
    if (hover !== target.hover && !target.contents.isDestroyed()) {
      target.hover = hover;
      target.contents.send(CHANNEL_PET_HOVER, hover);
    }
    const point = probe ? probePoint(inputs, target.pointer) : null;
    if (point && !target.contents.isDestroyed()) target.contents.send(CHANNEL_PET_PROBE, point);
  }
  function reissue(target = shown) {
    if (!target) return;
    target.applied = null;
    evaluate(target);
  }
  function sendFacing(target, position) {
    if (!target.contents.isDestroyed()) target.contents.send(CHANNEL_PET_FACING, facesLeft(position));
  }
  function setCapture(target, capture) {
    if (target.capture === capture || target.win.isDestroyed()) return;
    target.capture = capture;
    target.win.setContentProtection(!capture);
  }
  function create(scale, capture) {
    const position = readPosition();
    const area = chooseArea(position, screen4.getAllDisplays().map((display) => display.workArea), screen4.getPrimaryDisplay().workArea);
    const size = Math.round(petBase(area.width, area.height, scale));
    const bounds = boundsFromPosition(position, area, size);
    const win = new Window({ ...desktopWindowOptions(platform), ...bounds });
    let contents = null;
    try {
      win.setBounds(bounds);
      win.setContentProtection(!capture);
      win.setIgnoreMouseEvents(true);
      const view = new View({
        webPreferences: { partition: DESKTOP_PET_PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true, preload }
      });
      contents = view.webContents;
      view.setBackgroundColor("#00000000");
      win.contentView.addChildView(view);
      const content = win.getContentBounds();
      view.setBounds({ x: 0, y: 0, width: content.width, height: content.height });
      const target = { win, contents, scale, size, capture, report: null, pointer: { mode: "through", near: false }, applied: "through", hover: false, drag: null, timers: [] };
      const owned = contents;
      win.on("closed", guard("closed", () => {
        for (const timer of target.timers) clearInterval(timer);
        if (shown === target) shown = null;
        if (!owned.isDestroyed()) owned.close();
      }));
      owned.setWindowOpenHandler(() => ({ action: "deny" }));
      owned.on("will-navigate", (event) => event.preventDefault());
      owned.on("render-process-gone", guard("crash", (_event, details2) => {
        log2(`desktop pet page gone (${details2?.reason ?? "unknown"}); hidden until the next change`);
        if (!win.isDestroyed()) win.destroy();
      }));
      owned.once("did-finish-load", guard("loaded", () => {
        if (win.isDestroyed()) return;
        win.setAlwaysOnTop(true, "screen-saver");
        sendFacing(target, position);
        reissue(target);
      }));
      const poll = setInterval(guard("poll", () => evaluate(target, true)), POINTER_TIMING.pollMs);
      const heal = setInterval(guard("reissue", () => reissue(target)), POINTER_TIMING.reissueMs);
      poll.unref?.();
      heal.unref?.();
      target.timers.push(poll, heal);
      shown = target;
      win.showInactive();
      win.setAlwaysOnTop(true, "screen-saver");
      void owned.loadFile(page).catch(guard("load", (error) => {
        if (win.isDestroyed()) return;
        log2(`desktop pet page failed to load: ${String(error)}; hidden until the next change`);
        win.destroy();
      }));
    } catch (error) {
      if (contents && !contents.isDestroyed()) contents.close();
      if (!win.isDestroyed()) win.destroy();
      throw error;
    }
  }
  function destroy() {
    const target = shown;
    shown = null;
    if (!target) return;
    for (const timer of target.timers) clearInterval(timer);
    if (!target.win.isDestroyed()) target.win.destroy();
    if (!target.contents.isDestroyed()) target.contents.close();
  }
  function recreate() {
    if (!shown || !wanted) return;
    destroy();
    create(wanted.scale, wanted.capture);
  }
  const fromPage = (event) => !!shown && !shown.contents.isDestroyed() && event.sender === shown.contents;
  function drag(kind) {
    const target = shown;
    if (!target || target.win.isDestroyed()) return;
    if (kind === "start") {
      target.drag = { cursor: screen4.getCursorScreenPoint(), bounds: target.win.getBounds(), at: Date.now() };
      evaluate(target);
    } else if (kind === "move" && target.drag) {
      const cursor2 = screen4.getCursorScreenPoint();
      const { bounds } = target.drag;
      target.drag.at = Date.now();
      target.win.setBounds({ x: bounds.x + cursor2.x - target.drag.cursor.x, y: bounds.y + cursor2.y - target.drag.cursor.y, width: target.size, height: target.size });
    } else if (kind === "end" && target.drag) {
      target.drag = null;
      const current = { ...target.win.getBounds(), width: target.size, height: target.size };
      const area = screen4.getDisplayMatching(current).workArea;
      const snapped = snapToArea(current, area);
      target.win.setBounds(snapped);
      const position = positionFromBounds(snapped, area);
      savePosition(position);
      sendFacing(target, position);
      reissue(target);
    }
  }
  electron.ipcMain.on(CHANNEL_PET_POINTER, guard("pointer", (event, raw) => {
    if (!fromPage(event) || !shown) return;
    shown.report = parsePointerReport(raw);
    evaluate();
  }));
  electron.ipcMain.on(CHANNEL_PET_DRAG, guard("drag", (event, kind) => {
    if (fromPage(event)) drag(kind);
  }));
  electron.ipcMain.on(CHANNEL_PET_LOG, guard("log", (event, message) => {
    if (fromPage(event) && typeof message === "string") log2(`desktop pet page: ${message.slice(0, 1e3)}`);
  }));
  electron.ipcMain.on(CHANNEL_PET_MENU, guard("menu", (event) => {
    if (fromPage(event)) menu();
  }));
  screen4.on("display-metrics-changed", guard("display", recreate));
  screen4.on("display-added", guard("display", recreate));
  screen4.on("display-removed", guard("display", recreate));
  electron.powerMonitor.on("resume", guard("resume", () => reissue()));
  return {
    /**
     * Shows the pet while it is on, in desktop mode, and there is a page to show it on; otherwise
     * destroys it at once. This app has exactly one page, so main.ts passes 1; a caller with no
     * page keeps her gone rather than leaving an invisible window behind.
     */
    sync: guard("sync", (pet2, mainPages) => {
      wanted = pet2.enabled && pet2.desktop && mainPages > 0 ? { scale: pet2.scale, capture: pet2.capture } : null;
      if (!wanted) return destroy();
      if (shown && shown.scale !== wanted.scale) destroy();
      if (!shown) create(wanted.scale, wanted.capture);
      else setCapture(shown, wanted.capture);
    }),
    /** The pet page, for pushing payloads; null while there is none. */
    contents: () => shown && !shown.contents.isDestroyed() ? shown.contents : null,
    /** Her window, for her menu; null while there is none. */
    window: () => shown && !shown.win.isDestroyed() ? shown.win : null,
    /** Identity, not URL: only this exact webContents counts as the pet page. */
    isPage: (sender) => !!shown && !shown.contents.isDestroyed() && sender === shown.contents
  };
}

// src/app/pet-menu.ts
var PET_SIZES = [["\u5F88\u5C0F", 0.8], ["\u5C0F", 1.1], ["\u4E2D\uFF08\u9ED8\u8BA4\uFF09", 1.5], ["\u5927", 2], ["\u5F88\u5927", 2.5]];
function petMenuTemplate(settings2, actions, linked) {
  return [
    ...actions.codex?.() && settings2.enabled ? [{ label: actions.codex(), enabled: false }, { type: "separator" }] : [],
    { label: settings2.enabled ? "\u9690\u85CF\u684C\u5BA0" : "\u663E\u793A\u684C\u5BA0", click: () => actions.toggle({ enabled: !settings2.enabled }) },
    { label: "\u5927\u5C0F", submenu: PET_SIZES.map(([label, scale]) => ({ label, type: "radio", checked: settings2.scale === scale, click: () => actions.resize(scale) })) },
    { label: "\u663E\u793A\u901F\u5EA6", type: "checkbox", checked: settings2.tps, click: () => actions.toggle({ tps: !settings2.tps }) },
    { label: "\u8BF4\u8BDD", type: "checkbox", checked: settings2.bubble, click: () => actions.toggle({ bubble: !settings2.bubble }) },
    { label: "\u5141\u8BB8\u622A\u56FE", type: "checkbox", checked: settings2.capture, click: () => actions.toggle({ capture: !settings2.capture }) },
    ...actions.login ? [{ label: "\u767B\u5F55\u65F6\u81EA\u52A8\u542F\u52A8", type: "checkbox", checked: actions.login.enabled(), click: () => actions.login?.set(!actions.login.enabled()) }] : [],
    { type: "separator" },
    ...actions.preferences ? [
      { label: "\u684C\u5BA0\u8BBE\u7F6E\u2026", click: () => actions.preferences?.("general") },
      { label: "\u72B6\u6001\u8BCA\u65AD\u2026", click: () => actions.preferences?.("diagnosis") },
      { label: "\u667A\u80FD\u63D0\u9192\u2026", click: () => actions.preferences?.("reminders") },
      { type: "separator" }
    ] : [],
    ...actions.agentError?.() ? [{ label: actions.agentError(), enabled: false }] : [],
    ...actions.openAgents ? [{ label: "\u7F16\u8F91 Agent \u914D\u7F6E\u2026", click: actions.openAgents }] : [],
    { label: "\u6253\u5F00\u8BBE\u7F6E\u6587\u4EF6\u5939", click: () => actions.openSettings() },
    { label: linked ? "\u9000\u51FA\uFF08\u968F ZCode \u4E0B\u6B21\u542F\u52A8\u518D\u51FA\u73B0\uFF09" : "\u9000\u51FA", click: () => actions.quit() }
  ];
}

// src/app/codex.ts
var import_node_fs10 = require("node:fs");
var import_promises3 = require("node:fs/promises");
var import_node_path13 = require("node:path");
var import_node_string_decoder = require("node:string_decoder");
var emptyCodex = () => ({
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
  turn: 0
});
function withAgentRates(view, ...sources) {
  const c = { active: 0, measured: 0, rate: 0, turn: 0 };
  for (const source of sources) {
    c.active += source.active;
    c.measured += source.measured;
    c.rate += source.rate;
    c.turn += source.turn;
  }
  if (!c.measured)
    return c.active && !view?.reading ? { reading: null, busy: (view?.busy ?? 0) + c.active, last: view?.last ?? null } : view;
  const z = view?.reading;
  const include = z && z.phase !== "warmup" && z.value !== null;
  const sessions = c.measured + (include ? z.sessions ?? 1 : 0);
  return {
    last: view?.last ?? null,
    busy: 0,
    reading: {
      turn: -(c.turn + (include ? z.turn : 0)),
      phase: "live",
      value: c.rate + (include ? z.value ?? 0 : 0),
      ...sessions > 1 ? { sessions } : {},
      buffered: true
    }
  };
}
var CodexTurn = class {
  constructor(since, thread = "", source = "") {
    this.since = since;
    this.thread = thread;
    this.source = source;
  }
  since;
  thread;
  source;
  id = "";
  start = 0;
  at = 0;
  end = "";
  seen = false;
  working = false;
  approvals = new Approvals();
  questions = /* @__PURE__ */ new Map();
  automatic;
  tokens;
  sampleAt = 0;
  output = 0;
  elapsed = 0;
  // A long turn may start before the initial tail. Recover only its reviewer;
  // never replay old actions, token counts or prompts from the skipped prefix.
  async restoreReviewer(file, before, stopped) {
    if (!this.id || this.end || this.automatic !== void 0) return;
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
        if (/"type"\s*:\s*"turn_context"/.test(data.toString("utf8", start, Math.min(end, start + 160)))) {
          try {
            const entry = JSON.parse(data.toString("utf8", start, end));
            if (entry.type === "turn_context") {
              if (entry.payload?.turn_id === this.id) this.automatic = entry.payload.approvals_reviewer === "auto_review";
              return;
            }
          } catch {
          }
        }
        end = start - 1;
      }
      suffix = data.subarray(0, Math.max(0, Math.min(chunk, end)));
    }
  }
  signal(s) {
    if (this.end || this.id !== s.turn || !this.start) return;
    this.approvals.apply(s);
  }
  ingest(line) {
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
          this.questions.set(p.call_id, { async: p.name.endsWith("_async"), at: time });
      } else if (p.type === "function_call_output" || p.type === "custom_tool_call_output") {
        this.at = time;
        this.working = false;
        this.approvals.finish(p.call_id, time);
        if (!this.questions.get(p.call_id)?.async || !/"accepted"\s*:\s*true/.test(p.output)) this.questions.delete(p.call_id);
      } else if (p.type === "message" && p.role === "user" && Array.isArray(p.content)) {
        for (const part of p.content) {
          const text4 = part?.text;
          if (typeof text4 !== "string" || !text4.trimStart().startsWith("<send_user_message_question_reply>")) continue;
          for (const key of this.questions.keys()) if (text4.includes(key)) this.questions.delete(key);
        }
      }
      return;
    }
    if (entry.type !== "event_msg") return;
    if (p.type === "task_started") {
      if (this.start && p.turn_id && p.turn_id === this.id) return;
      this.start = this.sampleAt = this.at = time;
      this.id = p.turn_id ?? "";
      this.automatic = void 0;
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
        const delta = this.tokens === void 0 || value < this.tokens ? Number.isSafeInteger(last) && last <= value ? last : 0 : value - this.tokens;
        this.tokens = value;
        if (this.start && !this.end && delta > 0 && time > this.sampleAt) {
          this.output += delta;
          this.elapsed = time - this.start;
          this.sampleAt = time;
        }
      }
    }
    if (!this.start && !this.end && p.type === "item_completed" && p.turn_id) {
      this.id = p.turn_id;
      this.start = this.sampleAt = time;
    }
    if (this.start && !this.end) this.at = time;
  }
  add(stats, now) {
    const age = now - this.at;
    const cards = this.end ? [] : this.approvals.visible(now).filter(
      (s) => !this.automatic || !["command", "network", "edit"].includes(s.kind)
    );
    const questions = !this.end && age < PET_TIMING.promptStaleMs ? this.questions.size : 0;
    const pending2 = questions + cards.length;
    const active = this.start && !this.end && (age < PET_TIMING.staleMs || pending2);
    if (active) this.seen = true;
    if (!this.seen) return;
    stats.total++;
    if (active || this.end === "task_complete" && age < PET_TIMING.doneMs) {
      const waitAt = Math.min(...cards.map((s) => s.at), ...questions ? [...this.questions.values()].map((q) => q.at) : []);
      const ends = pending2 ? Math.max(...cards.map((s) => s.at), questions ? this.at : 0) + PET_TIMING.promptStaleMs : this.at + (active ? PET_TIMING.staleMs : PET_TIMING.doneMs);
      stats.rows.push({
        agent: "Codex",
        id: this.thread,
        source: this.source,
        status: pending2 ? "waiting" : active ? "active" : "done",
        at: pending2 ? waitAt : active ? this.start : this.at,
        startedAt: this.start,
        updatedAt: Math.max(this.at, ...cards.map((s) => s.at)),
        expiresAt: ends,
        actions: [...cards.map((card) => card.kind), ...Array(questions).fill("question")]
      });
    }
    if (active) {
      if (pending2) stats.waitingSessions++;
      else stats.active++;
      stats.questions += questions;
      for (const { kind } of cards) stats.approvals[kind] = (stats.approvals[kind] ?? 0) + 1;
      if (pending2) stats.mood = "waiting";
      else if (stats.mood !== "waiting" && stats.mood !== "error" && stats.mood !== "working")
        stats.mood = this.working ? "working" : "thinking";
    } else if (this.end === "task_complete" && age < PET_TIMING.doneMs) {
      stats.done++;
      if (stats.mood === "idle" && age < PET_TIMING.resultMs) stats.mood = "done";
    } else if (this.end.endsWith("_failed") && age < PET_TIMING.resultMs && stats.mood !== "waiting")
      stats.mood = "error";
    if (!pending2 && this.output && this.elapsed >= 1e3 && (active && now - this.sampleAt < 3e4 || this.end === "task_complete" && age < TPS_TIMING.finalMs)) {
      stats.measured++;
      stats.turn = Math.max(stats.turn, this.start);
      stats.rate += this.output * 1e3 / (this.end ? Math.max(this.elapsed, this.at - this.start) : this.elapsed);
    }
  }
};
var chunk = 256 * 1024;
var tailSize = 4 * 1024 * 1024;
var rollout = /(?:^|\/)rollout-[^/]+\.jsonl$/;
function cursor(ino) {
  return { ino, pos: 0, decoder: new import_node_string_decoder.StringDecoder("utf8"), rest: "", skip: false, id: "", ignored: false };
}
function codexSource(root, since, warn) {
  const files2 = /* @__PURE__ */ new Map();
  const sessions = /* @__PURE__ */ new Map();
  const changed = /* @__PURE__ */ new Set();
  const archived = /* @__PURE__ */ new Set();
  function forget(path) {
    const id = files2.get(path)?.id;
    files2.delete(path);
    if (!id || [...files2.values()].some((f) => f.id === id)) return;
    if (sessions.get(id)?.seen) archived.add(id);
    sessions.delete(id);
    backlog = backlog.filter((s) => s.session !== id);
  }
  let backlog = [];
  function signal(s) {
    const turn = sessions.get(s.session);
    if (turn && turn.id === s.turn) turn.signal(s);
    else if (backlog.length < 256) backlog.push(s);
  }
  let watcher;
  let stopped = false, busy = false, scan = 0, warned = false;
  function report(error) {
    if (error?.code === "ENOENT" || warned) return;
    warned = true;
    warn("Codex session reader: " + error?.code);
  }
  async function read2(path, now) {
    const stat = await (0, import_promises3.lstat)(path);
    if (!stat.isFile() || !stat.size) return;
    let f = files2.get(path);
    if (!f && stat.mtimeMs < now - PET_TIMING.promptStaleMs) return;
    if (!f || f.ino !== stat.ino || stat.size < f.pos) {
      if (f) forget(path);
      files2.set(path, f = cursor(stat.ino));
    }
    if (f.ignored || f.pos === stat.size) return;
    const file = await (0, import_promises3.open)(path, "r");
    try {
      if (!f.id) {
        const head = Buffer.alloc(Math.min(stat.size, 1024 * 1024));
        await file.read(head, 0, head.length, 0);
        const nl = head.indexOf(10);
        if (nl < 0) return;
        const meta = JSON.parse(head.toString("utf8", 0, nl));
        const m = meta.payload;
        if (meta.type !== "session_meta" || typeof m?.id !== "string" || !["cli", "vscode", "exec", "appServer", "desktop"].includes(m.source) || m.agent_role || m.agent_nickname || m.parent_thread_id) {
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
      const state = sessions.get(f.id);
      const initialOffset = f.skip && !state.start ? f.pos : 0;
      const buffer = Buffer.alloc(chunk);
      while (!stopped && f.pos < stat.size) {
        const { bytesRead } = await file.read(buffer, 0, Math.min(chunk, stat.size - f.pos), f.pos);
        if (!bytesRead) break;
        f.pos += bytesRead;
        const lines = (f.rest + f.decoder.write(buffer.subarray(0, bytesRead))).split("\n");
        f.rest = lines.pop();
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
  async function poll(now) {
    if (busy || stopped) return;
    busy = true;
    try {
      if (now >= scan) {
        scan = now + 3e4;
        if (!watcher) {
          try {
            watcher = (0, import_node_fs10.watch)(root, { recursive: true, persistent: false }, (_, name) => {
              if (!name) scan = 0;
              else if (rollout.test(name)) changed.add((0, import_node_path13.join)(root, name));
            });
            watcher.on("error", () => {
              watcher?.close();
              watcher = void 0;
            });
          } catch (error) {
            report(error);
          }
        }
        for (const name of await (0, import_promises3.readdir)(root, { recursive: true }))
          if (rollout.test(name)) changed.add((0, import_node_path13.join)(root, name));
      }
      for (const [path, f] of files2) {
        const turn = sessions.get(f.id);
        if (turn && !turn.end && now - turn.at < PET_TIMING.promptStaleMs) changed.add(path);
      }
      const paths2 = [...changed];
      changed.clear();
      for (const path of paths2) {
        if (stopped) return;
        try {
          await read2(path, now);
        } catch (error) {
          if (error?.code === "ENOENT") forget(path);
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
    failures(now) {
      const failed = [];
      for (const [id, s] of sessions) {
        if (s.end.endsWith("_failed") && now - s.at < PET_TIMING.doneMs) failed.push({ agent: "Codex", id, at: s.at });
      }
      return failed;
    },
    fileFor(id) {
      const paths2 = [...files2].filter(([, entry]) => entry.id === id);
      return paths2.length === 1 ? paths2[0]?.[0] : void 0;
    },
    close() {
      stopped = true;
      watcher?.close();
    },
    stats(now) {
      backlog = backlog.filter((s) => {
        const turn = sessions.get(s.session);
        if (!turn || turn.id !== s.turn) return now - s.at < 6e4;
        turn.signal(s);
        return false;
      });
      const result = emptyCodex();
      result.total = archived.size;
      for (const s of sessions.values()) s.add(result, now);
      return result;
    }
  };
}

// src/app/dsh.ts
var import_node_fs11 = require("node:fs");
var import_promises4 = require("node:fs/promises");
var import_node_path14 = require("node:path");
var import_node_util2 = require("node:util");
var import_node_zlib = require("node:zlib");
var decompress = typeof import_node_zlib.zstdDecompress === "function" ? (0, import_node_util2.promisify)(import_node_zlib.zstdDecompress) : void 0;
var agent2 = "DSH";
var maxChunk = 8 * 1024 * 1024;
var magic = Buffer.from([40, 181, 47, 253]);
function approval(tool) {
  const name = typeof tool === "string" ? tool.toLowerCase() : "";
  if (["bash", "shell", "exec_command", "run_command"].includes(name)) return "command";
  if (["write", "edit", "apply_patch", "write_file", "edit_file"].includes(name)) return "edit";
  if (name.startsWith("mcp")) return "mcp";
  return "permission";
}
function pending(blocks) {
  if (!Array.isArray(blocks)) return false;
  const text4 = blocks.find((b) => b?.type === "text")?.text;
  try {
    return typeof text4 === "string" && JSON.parse(text4)?.pending === true;
  } catch {
    return false;
  }
}
var Session = class {
  id = "";
  title;
  turn = -1;
  startedAt = 0;
  failedAt = 0;
  at = 0;
  state = "idle";
  step = -1;
  start = 0;
  actions = /* @__PURE__ */ new Map();
  sample;
  ingest(line) {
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
    const d = e?.data, at = e?.time;
    if (!this.id || !d || !Number.isSafeInteger(at) || at < this.at) return;
    if (e.type === "session/end-seed" && d.inherited) {
      this.state = "idle";
      this.actions.clear();
      this.sample = void 0;
      this.title = void 0;
      return;
    }
    if (e.type === "session/title") {
      this.title = typeof d.title === "string" && !/[\r\n/]/.test(d.title) && d.title.length <= 100 ? d.title.trim() : void 0;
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
      this.sample = void 0;
      return;
    }
    if (this.state !== "active" || d.turn !== void 0 && d.turn !== this.turn) return;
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
        const first = stream.find((part) => part?.type === "text-chunks")?.time0;
        const finish = stream.find((part) => part?.chunk?.type === "finish")?.time;
        const end = Number.isFinite(finish) && finish <= at && finish > this.start ? finish : at;
        const begin = Number.isFinite(first) && first >= this.start && end - first >= 250 ? first : this.start;
        this.sample = Number.isSafeInteger(tokens) && tokens > 0 && end - begin >= 250 ? { at, rate: tokens * 1e3 / (end - begin) } : void 0;
        break;
      }
      case "approval/asked":
        if (typeof d.id === "string") this.actions.set("a:" + d.id, { at, kind: approval(d.toolName) });
        break;
      case "approval/decided":
        this.actions.delete("a:" + d.id);
        this.sample = void 0;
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
          this.sample = void 0;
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
  row(now) {
    if (!this.id || !this.at || this.at > now + 5e3) return;
    const cards = [...this.actions.values()].filter((a) => now - a.at < PET_TIMING.promptStaleMs);
    const status = cards.length ? "waiting" : this.state;
    if (status === "idle" || status === "active" && now - this.at >= PET_TIMING.staleMs || status === "done" && now - this.at >= PET_TIMING.doneMs)
      return;
    return {
      agent: agent2,
      id: this.id,
      status,
      at: cards[0]?.at ?? this.at,
      startedAt: this.startedAt,
      updatedAt: this.at,
      expiresAt: cards.length ? Math.max(...cards.map((a) => a.at)) + PET_TIMING.promptStaleMs : this.at + (status === "done" ? PET_TIMING.doneMs : PET_TIMING.staleMs),
      actions: cards.map((a) => a.kind),
      title: this.title
    };
  }
};
async function entries(dir) {
  try {
    return await (0, import_promises4.readdir)(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}
async function update(path, old, now) {
  const stat = await (0, import_promises4.lstat)(path);
  if (!stat.isFile() || now - stat.mtimeMs > PET_TIMING.promptStaleMs) return;
  if (old && old.ino === stat.ino && old.offset === stat.size && old.mtime === stat.mtimeMs) return old;
  const cursor2 = old && old.ino === stat.ino && old.offset < stat.size ? old : { ino: stat.ino, offset: 0, mtime: 0, session: new Session() };
  const file = await (0, import_promises4.open)(path, import_node_fs11.constants.O_RDONLY | import_node_fs11.constants.O_NOFOLLOW | import_node_fs11.constants.O_NONBLOCK);
  try {
    const compressed = path.endsWith(".zstd");
    while (cursor2.offset < stat.size) {
      const size = Math.min(maxChunk, stat.size - cursor2.offset);
      const { buffer, bytesRead } = await file.read(Buffer.alloc(size), 0, size, cursor2.offset);
      let bytes = buffer.subarray(0, bytesRead);
      if (cursor2.offset + bytesRead < stat.size) {
        const split = compressed ? bytes.lastIndexOf(magic) : bytes.lastIndexOf(10) + 1;
        if (split <= 0) break;
        bytes = bytes.subarray(0, split);
      }
      if (!bytes.length) break;
      if (compressed && !decompress) return;
      const block = compressed ? await decompress(bytes, { maxOutputLength: 64 * 1024 * 1024 }) : bytes;
      if (block.at(-1) !== 10) break;
      for (const line of block.toString("utf8").split("\n")) if (line) cursor2.session.ingest(line);
      cursor2.offset += bytes.length;
      if (!cursor2.session.id) {
        cursor2.offset = stat.size;
        break;
      }
    }
    cursor2.mtime = stat.mtimeMs;
    return cursor2;
  } finally {
    await file.close();
  }
}
function dshSource(home2) {
  const root = (0, import_node_path14.join)(home2, "sessions");
  const cursors = /* @__PURE__ */ new Map();
  let sessions = /* @__PURE__ */ new Map();
  let rows = [];
  let archived = /* @__PURE__ */ new Set();
  let scanning = false, closed = false, nextScan = 0;
  let watcher;
  const changed = /* @__PURE__ */ new Set();
  async function scan(now) {
    if (!watcher) {
      try {
        watcher = (0, import_node_fs11.watch)(root, { recursive: true, persistent: false }, (event, name) => {
          const path = name && (0, import_node_path14.join)(root, name);
          if (path && cursors.has(path)) changed.add(path);
          else if (!path || event === "rename" || name?.endsWith(".zstd") || name?.endsWith(".jsonl")) nextScan = 0;
        });
        watcher.on("error", () => {
          watcher?.close();
          watcher = void 0;
          nextScan = 0;
        });
      } catch {
      }
    }
    const paths2 = /* @__PURE__ */ new Set();
    for (const workspace of await entries(root)) {
      if (closed || !workspace.isDirectory()) continue;
      const dir = (0, import_node_path14.join)(root, workspace.name);
      for (const entry of await entries(dir)) {
        if (!entry.isDirectory() || !entry.name.startsWith("session-")) continue;
        const folder = (0, import_node_path14.join)(dir, entry.name);
        for (const file of await entries(folder)) {
          if (file.isFile() && /^session\.v4\.jsonl(?:\.zstd)?$/.test(file.name)) paths2.add((0, import_node_path14.join)(folder, file.name));
        }
      }
    }
    for (const path of cursors.keys()) if (!paths2.has(path)) cursors.delete(path);
    await refresh(paths2, now);
  }
  async function refresh(paths2, now) {
    for (const path of paths2) {
      if (closed) return;
      try {
        const cursor2 = await update(path, cursors.get(path), now);
        if (cursor2) cursors.set(path, cursor2);
        else cursors.delete(path);
      } catch (error) {
        if (error.code === "ENOENT") cursors.delete(path);
      }
    }
  }
  let archiveStamp = "";
  async function readArchive() {
    const path = (0, import_node_path14.join)(home2, "storages", "workspace.json");
    try {
      const stat = await (0, import_promises4.lstat)(path);
      const stamp = [stat.ino, stat.size, stat.mtimeMs].join(":");
      if (!stat.isFile() || stat.size > maxChunk || stamp === archiveStamp) return;
      const f = await (0, import_promises4.open)(path, import_node_fs11.constants.O_RDONLY | import_node_fs11.constants.O_NOFOLLOW | import_node_fs11.constants.O_NONBLOCK);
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
    }
  }
  async function poll(now) {
    if (closed || scanning) return;
    scanning = true;
    try {
      const dirty = new Set(changed);
      changed.clear();
      for (const [path, cursor2] of cursors) {
        if (cursor2.session.state === "active" || cursor2.session.actions.size) dirty.add(path);
      }
      if (now >= nextScan) {
        nextScan = now + (watcher ? 15e3 : 2e3);
        await scan(now);
      } else if (dirty.size) await refresh(dirty, now);
      await readArchive();
      if (closed) return;
      sessions = /* @__PURE__ */ new Map();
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
  function speed(now) {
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
    failures: (now) => [...sessions.values()].filter((s) => s.failedAt && now - s.failedAt < PET_TIMING.doneMs).map((s) => ({ agent: agent2, id: s.id, at: s.failedAt })),
    speed,
    close() {
      closed = true;
      watcher?.close();
      cursors.clear();
      sessions.clear();
      rows = [];
    }
  };
}

// src/app/pet-service.ts
function createPetService({ assets: assets2, logDir, rust: rust2, codexDir, claudeDir, dshDir, home: home2, agentConfig, observe, onCodex, usage, pages, send, log: log2, pollMs = 500, now = Date.now }) {
  let pet2 = resolvePet(void 0);
  let codex = emptyCodex();
  let mood = "idle";
  const sent = /* @__PURE__ */ new Map();
  let rows = [];
  const seenExtra = /* @__PURE__ */ new Map();
  const defaults2 = emptyAgents();
  const config = agentConfig ?? (() => defaults2);
  let previousConfig = config();
  let shown = null;
  let running = null;
  const lastError = { mood: "", tps: "" };
  function tally(extra, showZCode) {
    if (!pet2.enabled || !running) return null;
    const tracker = running.tracker;
    rows = [...codex.rows, ...extra];
    const z = showZCode ? tracker.counts(now(), rows) : { total: 0 };
    const waiting = {};
    for (const row of extra) {
      if (!seenExtra.has(row.agent)) seenExtra.set(row.agent, /* @__PURE__ */ new Set());
      seenExtra.get(row.agent).add(row.id);
      for (const kind of row.actions) waiting[kind] = (waiting[kind] ?? 0) + 1;
    }
    for (const { prompt: prompt2 } of showZCode ? tracker.waiting() : []) {
      const kind = prompt2 ? promptKind(prompt2) : "other";
      waiting[kind] = (waiting[kind] ?? 0) + 1;
    }
    for (const kind of WAITING_KINDS) {
      const n = codex.approvals[kind];
      if (n) waiting[kind] = (waiting[kind] ?? 0) + n;
    }
    if (codex.questions) waiting.question = (waiting.question ?? 0) + codex.questions;
    return {
      total: z.total + codex.total + Array.from(seenExtra.values()).reduce((sum, ids) => sum + ids.size, 0),
      active: rows.filter((row) => row.status === "active").length,
      done: rows.filter((row) => row.status === "done").length,
      waitingSessions: rows.filter((row) => row.status === "waiting").length,
      waiting
    };
  }
  const payload = (page) => encodePet(pet2, mood, assets2, pet2.tps ? sent.get(page) ?? null : null, shown);
  function deliver(page) {
    try {
      send(page, payload(page));
    } catch (error) {
      log2(`pet update failed: ${String(error)}`);
    }
  }
  function failed(part, error) {
    if (String(error) !== lastError[part]) log2(`pet ${part === "mood" ? "" : "speed readout "}unavailable: ${lastError[part] = String(error)}`);
  }
  function tick() {
    if (!running) return;
    const time = now();
    const currentConfig = config();
    const { hidden } = currentConfig;
    const showZCode = !hidden.has("ZCode");
    const adapters = running.adapters.filter((a) => !a.agent || !hidden.has(a.agent));
    if (currentConfig !== previousConfig) {
      for (const name of seenExtra.keys()) {
        if (hidden.has(name) || name !== "DSH" && name !== "Claude Code" && !currentConfig.custom.has(name)) seenExtra.delete(name);
      }
    }
    for (const adapter of adapters) void adapter.poll(time).catch(() => failed("mood", "session source unavailable"));
    void running.source?.poll(time);
    codex = hidden.has("Codex") ? emptyCodex() : running.source?.stats(time) ?? emptyCodex();
    onCodex?.(codex);
    try {
      running.poll(time);
      lastError.mood = "";
    } catch (error) {
      failed("mood", error);
    }
    const trackedMood = running.tracker.mood(time);
    const zMood = showZCode ? trackedMood : "idle";
    const combined = URGENCY.indexOf(zMood) < URGENCY.indexOf(codex.mood) ? zMood : codex.mood;
    const extra = adapters.flatMap((adapter) => adapter.rows());
    const additional = extra.some((row) => row.status === "waiting") ? "waiting" : extra.some((row) => row.status === "active") ? "working" : extra.some((row) => time - row.at < PET_TIMING.resultMs) ? "done" : "idle";
    const nextMood = running.stabilize(URGENCY.indexOf(combined) < URGENCY.indexOf(additional) ? combined : additional, time);
    const all = pages();
    let readings = /* @__PURE__ */ new Map();
    if (pet2.tps && showZCode) {
      try {
        readings = running.speed.readings(now(), usage, all.filter((page) => page.shows));
        lastError.tps = "";
      } catch (error) {
        failed("tps", error);
      }
    }
    const moodChanged = nextMood !== mood;
    mood = nextMood;
    const previous = agentCounts(rows);
    const nextCounts = tally(extra, showZCode);
    if (currentConfig.order?.length) {
      const order = new Map(currentConfig.order.map((name, index) => [name, index]));
      rows.sort((a, b) => (order.get(a.agent) ?? 100) - (order.get(b.agent) ?? 100));
    }
    if (observe) {
      const failures = adapters.flatMap((adapter) => adapter.failures?.(time) ?? []);
      if (showZCode) failures.push(...running.tracker.failures(time));
      if (!hidden.has("Codex")) failures.push(...running.source?.failures(time) ?? []);
      try {
        observe(rows, failures, time);
      } catch {
        failed("mood", "reminders unavailable");
      }
    }
    const current = agentCounts(rows);
    const countsChanged = !running.first && (!sameCounts(nextCounts, shown) || previousConfig !== currentConfig || JSON.stringify(previous) !== JSON.stringify(current));
    previousConfig = currentConfig;
    running.first = false;
    shown = nextCounts;
    const sources = pet2.tps ? [codex, ...adapters.map((adapter) => adapter.speed(time))] : [];
    const present = /* @__PURE__ */ new Set();
    for (const page of all) {
      present.add(page.id);
      const view = pet2.tps && page.shows ? withAgentRates(readings.get(page.id), ...sources) : readings.get(page.id);
      const next = view && (view.reading || view.busy || view.last) ? view : null;
      const changed = !sameView(next, sent.get(page.id) ?? null);
      sent.set(page.id, next);
      if (moodChanged || changed || countsChanged) deliver(page.id);
    }
    for (const page of sent.keys()) if (!present.has(page)) sent.delete(page);
  }
  function start() {
    const tracker = createPetTracker();
    const speed = createTpsTracker(void 0, {
      onCompare: (c) => log2(`tps compare session=${c.sessionId} turn=${c.turnId} official=${c.official.toFixed(1)} database=${c.database === null ? "none" : c.database.toFixed(1)}${c.databaseBuffered ? " (buffered)" : ""} requests=${c.requests} peak=${c.peak.toFixed(1)} calibration=${c.calibration === null ? "none" : c.calibration.toFixed(2)} live=${c.live === null ? "none" : `${c.live.value.toFixed(1)}(${c.live.from})`}`)
    });
    const tail2 = createLogTail(logDir, (line) => {
      const event = parseLogLine(line);
      if (event) tracker.ingest(event, now());
      const speedEvent = parseTpsLine(line);
      if (speedEvent) speed.ingest(speedEvent, now());
    });
    const rustLog = rust2 && createRustLog(rust2, tracker.ingestRust, log2);
    const timer = setInterval(tick, pollMs);
    timer.unref?.();
    const source = codexDir ? codexSource(codexDir, now(), log2) : void 0;
    const adapters = [];
    if (claudeDir) adapters.push({ agent: "Claude Code", ...claudeSource(claudeDir) });
    if (dshDir) adapters.push({ agent: "DSH", ...dshSource(dshDir) });
    if (home2) adapters.push(fileSource(home2, config));
    function poll(time) {
      try {
        tail2.poll();
      } finally {
        rustLog?.poll(time);
      }
    }
    running = { source, adapters, tracker, speed, stabilize: createMoodStabilizer(PET_TIMING.holdMs), poll, timer, first: true };
    tick();
  }
  function stop() {
    if (running) clearInterval(running.timer);
    running?.source?.close();
    for (const adapter of running?.adapters ?? []) adapter.close();
    seenExtra.clear();
    codex = emptyCodex();
    onCodex?.(codex);
    running = null;
    mood = "idle";
    sent.clear();
    shown = null;
    rows = [];
  }
  return {
    /** Applies the resolved settings; starts or stops following the log. */
    configure(next) {
      if (JSON.stringify(next) === JSON.stringify(pet2)) return;
      pet2 = next;
      if (!pet2.tps) sent.clear();
      if (pet2.enabled && !running) start();
      if (!pet2.enabled && running) stop();
      for (const page of pages()) deliver(page.id);
    },
    /**
     * One hook payload from the inbox: a card, or a tool call about to run. Only taken while the pet
     * is on; whether it changes what is shown is told by refresh(), which the caller gives once the
     * inbox is read through (one reading can bring many tool calls at once).
     */
    hook(raw) {
      if (!running) return false;
      const event = parseHookEvent(raw);
      if (!event) return false;
      running.tracker.ingest(event, now());
      return true;
    },
    /** ZCode's generation metrics, relayed by the extension; shown at the next poll. */
    generate(event) {
      running?.speed.generate(event, now());
    },
    /** ZCode focused another conversation: update at once. */
    approval(signal) {
      running?.source?.signal(signal);
    },
    refresh: tick,
    sessions: () => rows,
    codexFile: (id) => running?.source?.fileFor(id),
    payload
  };
}

// src/app/preferences-window.ts
var import_electron2 = require("electron");
var import_node_path15 = require("node:path");
function preferencesWindow(deps) {
  let win = null;
  let selected = "general";
  function open5(section) {
    selected = section;
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      win.webContents.send("prefs:open", selected);
      return;
    }
    const area = import_electron2.screen.getDisplayNearestPoint(import_electron2.screen.getCursorScreenPoint()).workArea;
    const width = Math.min(870, area.width), height = Math.min(712, area.height);
    const w = new import_electron2.BrowserWindow({
      width,
      height,
      minWidth: Math.min(680, width),
      minHeight: Math.min(496, height),
      x: Math.round(area.x + (area.width - width) / 2),
      y: Math.round(area.y + (area.height - height) / 2),
      title: "Agent Pet \u8BBE\u7F6E",
      show: false,
      autoHideMenuBar: true,
      titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
      fullscreenable: false,
      backgroundColor: "#f6f7fb",
      webPreferences: {
        preload: (0, import_node_path15.join)(__dirname, "preferences-preload.cjs"),
        sandbox: true,
        nodeIntegration: false,
        contextIsolation: true
      }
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
    w.loadFile((0, import_node_path15.join)(__dirname, "preferences.html"), { hash: section }).catch(() => {
      deps.log("preferences window unavailable");
      if (!w.isDestroyed()) w.destroy();
    });
  }
  function register() {
    const owns = (event) => !!win && !win.isDestroyed() && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame;
    import_electron2.ipcMain.handle("prefs:state", (e) => owns(e) ? deps.state() : null);
    import_electron2.ipcMain.handle("prefs:report", (e) => owns(e) ? deps.report() : null);
    import_electron2.ipcMain.handle("prefs:change", (e, change) => {
      if (!owns(e)) return { ok: false, message: "\u65E0\u6743\u4FEE\u6539\u8BBE\u7F6E" };
      try {
        return deps.change(change);
      } catch (error) {
        const reason = error instanceof Error && !("code" in error) && !(error instanceof SyntaxError) ? error.message : "";
        return {
          ok: false,
          message: reason.startsWith("custom[") ? "\u8BF7\u68C0\u67E5\u540D\u79F0\u3001\u989C\u8272\u3001SVG \u8DEF\u5F84\u6216\u8DF3\u8F6C\u94FE\u63A5" : /^[\u4e00-\u9fff]/.test(reason) ? reason : "\u65E0\u6CD5\u4FDD\u5B58\uFF0C\u8BF7\u68C0\u67E5\u914D\u7F6E\u683C\u5F0F\u4E0E\u5199\u5165\u6743\u9650"
        };
      }
    });
  }
  return {
    open: open5,
    register,
    refresh(capture) {
      if (win && !win.isDestroyed()) {
        win.setContentProtection(!capture);
        win.webContents.send("prefs:update");
      }
    }
  };
}

// src/app/preference-store.ts
var import_node_fs12 = require("node:fs");
var import_node_crypto = require("node:crypto");
var revision = (text4) => (0, import_node_crypto.createHash)("sha256").update(text4).digest("hex");
function read(file) {
  const stat = (0, import_node_fs12.lstatSync)(file);
  if (!stat.isFile() || stat.size > 524288) throw Error("\u914D\u7F6E\u6587\u4EF6\u7C7B\u578B\u6216\u5927\u5C0F\u6709\u8BEF");
  const text4 = (0, import_node_fs12.readFileSync)(file, "utf8");
  const value = JSON.parse(text4);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("\u8BF7\u68C0\u67E5\u914D\u7F6E\u6587\u4EF6");
  return { value, revision: revision(text4) };
}
function readDocument(file) {
  const { value, revision: revision2 } = read(file);
  parseAgents(value);
  return { agents: value, revision: revision2 };
}
function saveDocument(file, expected, doc) {
  const previous = read(file);
  if (expected !== previous.revision) throw Error("\u914D\u7F6E\u5DF2\u5728\u5916\u90E8\u4FEE\u6539\uFF0C\u8BF7\u91CD\u65B0\u8F7D\u5165\u540E\u518D\u4FDD\u5B58");
  parseAgents(doc);
  const body = JSON.stringify({ ...previous.value, ...doc }, null, 2) + "\n";
  if (Buffer.byteLength(body) > 524288) throw Error("\u914D\u7F6E\u6587\u4EF6\u8FC7\u5927");
  const tmp = file + "." + (0, import_node_crypto.randomUUID)() + ".tmp";
  try {
    (0, import_node_fs12.writeFileSync)(tmp, body, { flag: "wx", mode: 384 });
    if (read(file).revision !== expected) throw Error("\u914D\u7F6E\u5DF2\u5728\u5916\u90E8\u4FEE\u6539\uFF0C\u8BF7\u91CD\u65B0\u8F7D\u5165\u540E\u518D\u4FDD\u5B58");
    (0, import_node_fs12.renameSync)(tmp, file);
  } finally {
    try {
      (0, import_node_fs12.unlinkSync)(tmp);
    } catch {
    }
  }
}
function saveGeneral(home2, raw, rules2 = false) {
  const file = paths.config(home2);
  if ((0, import_node_fs12.lstatSync)(file, { throwIfNoEntry: false })) read(file);
  const patch = rules2 ? { reminders: raw } : parsePetPatch(raw);
  if ("desktop" in patch) throw Error("\u72EC\u7ACB\u7248\u4EC5\u652F\u6301\u684C\u9762\u6A21\u5F0F");
  writeSpec(home2, patch);
  return patch;
}

// src/shared/preferences.ts
var defaultRules = {
  bubble: true,
  system: false,
  waiting: true,
  waitMinutes: 2,
  failed: true,
  completed: true,
  longMinutes: 5,
  quiet: false,
  from: "22:00",
  to: "08:00"
};
function parseRules(patch, base = defaultRules) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw Error("\u63D0\u9192\u8BBE\u7F6E\u683C\u5F0F\u6709\u8BEF");
  const next = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (!Object.hasOwn(defaultRules, key)) throw Error("\u672A\u77E5\u63D0\u9192\u8BBE\u7F6E");
    if (key === "waitMinutes" || key === "longMinutes") {
      if (!Number.isInteger(value) || value < 1 || value > 180) throw Error("\u8BF7\u8F93\u5165 1 \u5230 180 \u4E4B\u95F4\u7684\u6574\u6570\u5206\u949F");
    } else if (key === "from" || key === "to") {
      if (typeof value !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw Error("\u8BF7\u68C0\u67E5\u65F6\u95F4\u683C\u5F0F");
    } else if (typeof value !== "boolean") throw Error("\u5F00\u5173\u503C\u65E0\u6548");
    Object.assign(next, { [key]: value });
  }
  if (next.quiet && next.from === next.to) throw Error("\u514D\u6253\u6270\u5F00\u59CB\u548C\u7ED3\u675F\u65F6\u95F4\u987B\u4E0D\u540C");
  return next;
}
function isQuiet(r, now) {
  if (!r.quiet) return false;
  const d = new Date(now);
  const time = String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  return r.from < r.to ? time >= r.from && time < r.to : time >= r.from || time < r.to;
}

// src/app/monitor.ts
var keyOf = (r) => r.agent + ":" + r.id;
var shortId = (id) => id.slice(-8).replace(/[^a-z0-9_-]/gi, "\xB7");
function expiry(row) {
  if (row.expiresAt) return row.expiresAt;
  const lifetime = row.status === "done" ? PET_TIMING.doneMs : row.status === "waiting" || row.agent === "Claude Code" ? PET_TIMING.promptStaleMs : PET_TIMING.staleMs;
  return (row.updatedAt ?? row.at) + lifetime;
}
function createMonitor(boot, rules2, notify) {
  let checkedAt = 0, paused = false;
  let live = /* @__PURE__ */ new Map();
  let details2 = [];
  const seen = /* @__PURE__ */ new Map(), last = /* @__PURE__ */ new Map();
  const notices = [];
  let nextDelivery = 0;
  const pending2 = /* @__PURE__ */ new Map();
  function observe(rows, failures, now) {
    if (paused) {
      boot = now;
      paused = false;
    }
    checkedAt = now;
    const policy = rules2();
    const next = /* @__PURE__ */ new Map();
    const relevant = /* @__PURE__ */ new Set();
    details2 = [];
    for (const [key, until] of seen) if (until < now) seen.delete(key);
    function consider(row, kind, time, minutes, expires) {
      const id = kind + ":" + keyOf(row) + ":" + time;
      relevant.add(id);
      if (seen.has(id)) {
        seen.set(id, expires);
        return;
      }
      seen.set(id, expires);
      if ((kind === "waiting" ? time + policy.waitMinutes * 6e4 : time) < boot || time > now || !policy[kind] || isQuiet(policy, now) || !policy.bubble && !policy.system)
        return;
      pending2.set(id, { kind, agent: row.agent, short: shortId(row.id), at: now, minutes });
    }
    for (const row of rows) {
      const key = keyOf(row), prev = live.get(key);
      const updated = row.updatedAt ?? row.at, expires = expiry(row);
      if (expires <= now) continue;
      last.set(row.agent, Math.max(updated, last.get(row.agent) ?? 0));
      const continued = prev && (prev.status !== "done" || row.status === "done" && row.at === prev.at);
      const started = row.startedAt || (continued ? prev.started : row.at);
      const waiting = row.status === "waiting" ? prev?.waiting || row.at : 0;
      next.set(key, { started, waiting, at: row.at, status: row.status });
      details2.push({
        agent: row.agent,
        short: shortId(row.id),
        status: row.status,
        at: updated,
        expires,
        actions: row.actions,
        source: row.source,
        since: waiting || (row.status === "done" ? row.at : started)
      });
      if (waiting && now - waiting >= policy.waitMinutes * 6e4) {
        consider(row, "waiting", waiting, Math.floor((now - waiting) / 6e4), expires);
      } else if (row.status === "done" && row.at - started >= policy.longMinutes * 6e4) {
        consider(row, "completed", row.at, Math.floor((row.at - started) / 6e4), expires);
      }
    }
    for (const f of failures) {
      if (f.at > now || now - f.at >= PET_TIMING.doneMs || next.has(keyOf(f))) continue;
      last.set(f.agent, Math.max(f.at, last.get(f.agent) ?? 0));
      const expires = f.at + PET_TIMING.doneMs;
      details2.push({
        agent: f.agent,
        short: shortId(f.id),
        at: f.at,
        since: f.at,
        status: "failed",
        expires,
        actions: []
      });
      consider(f, "failed", f.at, 0, expires);
    }
    live = next;
    for (const [id, item] of pending2)
      if (!relevant.has(id) || !policy[item.kind] || isQuiet(policy, now) || !policy.bubble && !policy.system)
        pending2.delete(id);
    if (pending2.size && now >= nextDelivery) {
      const batch = [...pending2.values()];
      pending2.clear();
      nextDelivery = now + 6500;
      notices.unshift(...batch.slice(0, 30));
      notices.length = Math.min(30, notices.length);
      notify(batch);
    }
  }
  return {
    observe,
    snapshot: () => ({ checkedAt, rows: details2, notices: [...notices] }),
    last: (name) => last.get(name) ?? 0,
    pause() {
      paused = true;
      live.clear();
      details2 = [];
      pending2.clear();
      checkedAt = 0;
    }
  };
}

// src/app/reminders.ts
var import_electron3 = require("electron");
function reminderText(batch) {
  const first = batch[0];
  if (!first) return "Agent Pet\n\u63D0\u9192\u5DF2\u5C31\u7EEA";
  const name = Array.from(first.agent).length > 12 ? Array.from(first.agent).slice(0, 10).join("") + "\u2026" : first.agent;
  if (batch.length > 1) return "Agent Pet\n" + batch.length + " \u6761\u65B0\u63D0\u9192";
  const duration = first.minutes < 60 ? first.minutes + " \u5206\u949F" : Math.floor(first.minutes / 60) + " \u5C0F\u65F6";
  return name + "\n" + (first.kind === "failed" ? "\u4EFB\u52A1\u5931\u8D25" : first.kind === "waiting" ? "\u5DF2\u7B49\u5F85 " + duration : "\u5DF2\u5B8C\u6210 \xB7 " + duration);
}
function reminders(contents, open5, log2) {
  let current;
  let error = "";
  function deliver(batch, rules2) {
    const message = reminderText(batch);
    const page = contents();
    const bubble = rules2.bubble && !!page && !page.isDestroyed() && !page.isLoadingMainFrame();
    if (bubble) page.send("pet:notice", message);
    let system = false;
    if (rules2.system && import_electron3.Notification.isSupported()) {
      try {
        const [title, body] = message.split("\n");
        current = new import_electron3.Notification({ title: "Agent Pet \xB7 " + title, body, silent: true });
        current.on("click", open5);
        current.on("failed", () => {
          error = "\u7CFB\u7EDF\u901A\u77E5\u53D1\u9001\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5 macOS \u901A\u77E5\u8BBE\u7F6E";
          log2("notification failed");
        });
        error = "";
        current.show();
        system = true;
      } catch {
        error = "\u7CFB\u7EDF\u901A\u77E5\u6682\u65F6\u4E0D\u53EF\u7528";
      }
    }
    if (!bubble && !system) throw Error("\u8BF7\u5148\u663E\u793A\u684C\u5BA0\u6216\u5F00\u542F\u7CFB\u7EDF\u901A\u77E5");
    return bubble ? system ? "\u6C14\u6CE1\u5DF2\u663E\u793A\uFF0C\u5DF2\u8BF7\u6C42\u7CFB\u7EDF\u901A\u77E5" : "\u5DF2\u53D1\u9001\u684C\u5BA0\u6C14\u6CE1" : "\u5DF2\u8BF7\u6C42\u7CFB\u7EDF\u901A\u77E5";
  }
  return { deliver, error: () => error };
}

// src/app/main.ts
var home = petHome();
var logFile = paths.log(home);
var zcodePeers = 0;
var hookAt = 0;
var hookReady = false;
var stopApprovals;
var disconnect;
var PAGE = "desktop";
function log(message) {
  try {
    if (((0, import_node_fs13.statSync)(logFile, { throwIfNoEntry: false })?.size ?? 0) > 256 * 1024) (0, import_node_fs13.renameSync)(logFile, `${logFile}.old`);
    (0, import_node_fs13.appendFileSync)(logFile, `${(/* @__PURE__ */ new Date()).toISOString()} ${message}
`);
  } catch {
  }
}
var desktopAvailable = desktopPetAvailability(process.platform, process.env) !== "unavailable";
var spec = {};
var rules = defaultRules;
var generalIssue = "";
var switches = {};
var settings = resolveSettings(spec, desktopAvailable);
function resettle() {
  settings = resolveSettings({ ...spec, ...switches }, desktopAvailable);
}
function loadSettings() {
  try {
    const next = readSpec(home);
    rules = parseRules(next.reminders ?? {});
    spec = next;
    generalIssue = "";
  } catch (error) {
    generalIssue = "\u901A\u7528\u6216\u63D0\u9192\u914D\u7F6E\u6709\u8BEF\uFF0C\u6CBF\u7528\u4E0A\u6B21\u8BBE\u7F6E";
    log(`config error, keeping previous settings: ${String(error)}`);
  }
  resettle();
}
var assets = (() => {
  const url = (name) => (0, import_node_url.pathToFileURL)((0, import_node_path16.join)(__dirname, "pets", "fox", name)).href;
  return { image: url("fox.png"), sounds: { duck: { press: url("Ya1.mp3"), release: url("Ya2.mp3") }, fx1: { press: url("D1.mp3"), release: url("D2.mp3") } } };
})();
var viewing;
var desktop = null;
var details = createSessionWindow(log);
var agentFile = (0, import_node_path16.join)(home, "agents.json");
var registry = emptyAgents();
var agentError = "";
var documentState = { agents: { version: 1, custom: [] }, revision: "" };
function reloadAgents() {
  try {
    const next = loadAgents(agentFile);
    documentState = readDocument(agentFile);
    registry = next;
    agentError = "";
  } catch (error) {
    agentError = "Agent \u914D\u7F6E\u9519\u8BEF\uFF0C\u6CBF\u7528\u4E0A\u6B21\u8BBE\u7F6E";
    log("agents.json: " + String(error));
  }
}
function decorations() {
  const rows = pet.sessions();
  return {
    agents: agentCounts(rows, registry.order),
    badges: Object.fromEntries(rows.filter((row) => row.badge).map((row) => [row.agent, row.badge]))
  };
}
var claudeHome = process.env.CLAUDE_CONFIG_DIR || (0, import_node_path16.join)((0, import_node_os5.homedir)(), ".claude");
var codexHome = process.env.CODEX_HOME || (0, import_node_path16.join)((0, import_node_os5.homedir)(), ".codex");
var dshHome = process.env.DSH_HOME || (0, import_node_path16.join)((0, import_node_os5.homedir)(), ".dsh");
var delivery = reminders(() => desktop?.contents(), () => panel.open("diagnosis"), log);
var monitor = createMonitor(Date.now(), () => rules, (batch) => {
  delivery.deliver(batch, rules);
});
var codexLabel = "";
var zcodeLabel = "";
var rust = rustPaths();
var pet = createPetService({
  codexDir: (0, import_node_path16.join)(codexHome, "sessions"),
  dshDir: dshHome,
  observe(rows, failures, time) {
    monitor.observe(rows, failures, time);
    const zcode = rows.filter((row) => row.agent === "ZCode");
    const active = zcode.filter((row) => row.status === "active").length;
    const done = zcode.filter((row) => row.status === "done").length;
    const waiting = zcode.filter((row) => row.status === "waiting");
    const actions = waiting.reduce((sum, row) => sum + row.actions.length, 0);
    const label = `ZCode   \u6D3B\u8DC3 ${active} \xB7 \u5B8C\u6210 ${done} \xB7 \u7B49\u4F60 ${waiting.length}\uFF08${actions} \u9879\uFF09`;
    if (zcodeLabel !== label) {
      zcodeLabel = label;
      log(label);
    }
  },
  claudeDir: claudeHome,
  home,
  agentConfig: () => registry,
  onCodex({ active, done, questions, approvals, waitingSessions }) {
    const pending2 = questions + Object.values(approvals).reduce((sum, n) => sum + n, 0);
    const label = `Codex   \u6D3B\u8DC3 ${active} \xB7 \u5B8C\u6210 ${done} \xB7 \u7B49\u4F60 ${waitingSessions}${pending2 > waitingSessions ? `\uFF08${pending2} \u9879\uFF09` : ""}`;
    if (label === codexLabel) return;
    codexLabel = label;
    log(label);
    rebuildTray();
  },
  assets,
  logDir: zcodeLogDir(),
  rust,
  usage: createUsageReader(zcodeUsageDb()),
  log,
  pages: () => desktop?.contents() ? [{ id: PAGE, shows: true, viewing }] : [],
  send(_page, payload) {
    const contents = desktop?.contents();
    if (contents && !contents.isDestroyed()) contents.send(CHANNEL_PET, { ...payload, ...decorations() });
  }
});
var inbox = createInbox(home, log);
function apply() {
  details.close();
  pet.configure(settings);
  desktop?.sync(settings, 1);
  if (!settings.enabled) monitor.pause();
  panel.refresh(settings.capture);
  rebuildTray();
}
function startBridge() {
  try {
    disconnect = listenForZCode(home, (message) => {
      if (!message || message.type === "focus") {
        viewing = message?.sessionId;
        pet.refresh();
      } else if (message.type === "generate") pet.generate(message);
    }, log, (count) => {
      zcodePeers = count;
    });
  } catch (error) {
    log(`bridge unavailable: ${String(error)}`);
  }
}
function loginEnabled() {
  try {
    return import_electron4.app.getLoginItemSettings().openAtLogin;
  } catch (error) {
    log(`login settings: ${String(error)}`);
    return false;
  }
}
function setLogin(enabled) {
  try {
    import_electron4.app.setLoginItemSettings({ openAtLogin: enabled });
    log(`login requested=${enabled} enabled=${loginEnabled()}`);
  } catch (error) {
    log(`login: ${String(error)}`);
  }
  panel.refresh(settings.capture);
  rebuildTray();
}
var tray = null;
var menuActions = {
  preferences: (section) => panel.open(section),
  codex: () => registry.hidden.has("Codex") ? "" : codexLabel,
  agentError: () => agentError,
  openAgents: () => {
    if (process.platform === "darwin") (0, import_node_child_process2.execFile)("/usr/bin/open", ["-e", agentFile], (err) => {
      if (err) void import_electron4.shell.openPath(home);
    });
    else void import_electron4.shell.openPath(agentFile);
  },
  login: import_electron4.app.isPackaged && process.platform === "darwin" ? { enabled: loginEnabled, set: setLogin } : void 0,
  toggle,
  resize,
  openSettings: () => void import_electron4.shell.openPath(home),
  quit: () => import_electron4.app.quit()
};
function preferences() {
  return {
    general: settings,
    login: menuActions.login?.enabled() ?? null,
    rules,
    ...documentState,
    systemSupported: import_electron4.Notification.isSupported(),
    issue: [generalIssue, agentError].filter(Boolean).join(" \xB7 ")
  };
}
function diagnosticReport() {
  const directories = {
    Codex: [[(0, import_node_path16.join)(codexHome, "sessions")], "\u4F1A\u8BDD\u65E5\u5FD7 \xB7 " + (hookReady ? hookAt ? "\u5DF2\u6536\u5230 Hook" : "\u7AEF\u53E3\u5C31\u7EEA" : "\u7AEF\u53E3\u4E0D\u53EF\u7528")],
    ZCode: [[rust.logDir, zcodeLogDir()], "\u4EA4\u4E92\u4E0E\u56DE\u5408\u72B6\u6001 \xB7 " + (zcodePeers ? "\u63D2\u4EF6\u5DF2\u8FDE\u63A5" : "\u63D2\u4EF6\u672A\u8FDE\u63A5")],
    "Claude Code": [[(0, import_node_path16.join)(claudeHome, "sessions"), (0, import_node_path16.join)(claudeHome, "projects")], "\u8FDB\u7A0B\u767B\u8BB0\u4E0E\u4F1A\u8BDD\u8BB0\u5F55"],
    DSH: [[(0, import_node_path16.join)(dshHome, "sessions")], "\u672C\u5730\u4F1A\u8BDD\u65E5\u5FD7"]
  };
  const names = /* @__PURE__ */ new Set([...registry.order ?? [], ...agents, ...documentState.agents.custom.map((item) => item.name)]);
  const sources = [...names].map((name) => {
    const [folders, via] = directories[name] ?? [[(0, import_node_path16.join)(home, "agents", name)], "\u672C\u5730 JSON \u5FEB\u7167"];
    const readable = folders.some((dir) => {
      try {
        if (!(0, import_node_fs13.statSync)(dir).isDirectory()) return false;
        (0, import_node_fs13.accessSync)(dir, import_node_fs13.constants.R_OK | import_node_fs13.constants.X_OK);
        return true;
      } catch {
        return false;
      }
    });
    return { name, enabled: agents.some((a) => a === name) ? !registry.hidden.has(name) : registry.custom.has(name), via, readable, last: monitor.last(name) };
  });
  const warnings = [agentError, generalIssue, rules.system ? delivery.error() : ""];
  if (!settings.enabled) warnings.push("\u684C\u5BA0\u5DF2\u9690\u85CF\uFF0C\u4F1A\u8BDD\u91C7\u96C6\u548C\u667A\u80FD\u63D0\u9192\u5DF2\u6682\u505C");
  return { ...monitor.snapshot(), sources, warnings: warnings.filter(Boolean) };
}
var panel = preferencesWindow({ state: preferences, report: diagnosticReport, log, change(request) {
  let note;
  switch (request.kind) {
    case "general": {
      if (generalIssue) throw Error(generalIssue);
      const patch = saveGeneral(home, request.patch);
      for (const k of Object.keys(patch)) delete switches[k];
      loadSettings();
      apply();
      break;
    }
    case "login":
      if (!menuActions.login || typeof request.enabled !== "boolean") throw Error("\u6B64\u7248\u672C\u65E0\u6CD5\u8BBE\u7F6E\u767B\u5F55\u81EA\u542F");
      setLogin(request.enabled);
      if (loginEnabled() !== request.enabled) throw Error("\u767B\u5F55\u9879\u672A\u751F\u6548\uFF0C\u8BF7\u68C0\u67E5\u7CFB\u7EDF\u8BBE\u7F6E");
      break;
    case "rules": {
      if (generalIssue) throw Error(generalIssue);
      const next = parseRules(request.patch, rules);
      saveGeneral(home, next, true);
      loadSettings();
      break;
    }
    case "agents":
      if (agentError) throw Error(agentError);
      saveDocument(agentFile, request.revision, request.value);
      reloadAgents();
      pet.refresh();
      rebuildTray();
      break;
    case "test":
      note = delivery.deliver([], rules);
      break;
    case "folder":
      void import_electron4.shell.openPath(home);
      break;
    default:
      throw Error("\u672A\u77E5\u8BBE\u7F6E");
  }
  return { ok: true, state: preferences(), note };
} });
function rebuildTray() {
  if (!tray) return;
  tray.setContextMenu(import_electron4.Menu.buildFromTemplate(petMenuTemplate(settings, menuActions, false)));
}
function popupMenu() {
  const petWindow = desktop?.window();
  if (!petWindow) return;
  try {
    import_electron4.Menu.buildFromTemplate(petMenuTemplate(settings, menuActions, false)).popup({ window: petWindow });
  } catch (error) {
    log(`menu: ${String(error)}`);
  }
}
function toggle(patch) {
  switches = { ...switches, ...patch };
  resettle();
  apply();
}
function resize(scale) {
  try {
    writeSpec(home, { scale });
    spec = { ...spec, scale };
    const { scale: _unsaved, ...rest } = switches;
    switches = rest;
    resettle();
    apply();
  } catch (error) {
    log(`size not saved, applied for this run: ${String(error)}`);
    toggle({ scale });
  }
}
function createTray() {
  try {
    const icon = import_electron4.nativeImage.createFromPath((0, import_node_path16.join)(__dirname, "pets", "fox", "fox.png")).resize({ width: 18, height: 18 });
    tray = new import_electron4.Tray(icon);
    tray.setToolTip("Agent Pet");
    rebuildTray();
  } catch (error) {
    log(`tray unavailable: ${String(error)}`);
  }
}
import_electron4.app.setName("Agent Pet");
import_electron4.app.setPath("userData", (0, import_node_path16.join)(home, "electron"));
if (!import_electron4.app.requestSingleInstanceLock()) import_electron4.app.exit(0);
else run2();
function run2() {
  import_electron4.app.on("window-all-closed", () => {
  });
  import_electron4.app.on("will-quit", () => {
    try {
      stopApprovals?.();
      disconnect?.();
      inbox.close();
    } catch {
    }
  });
  import_electron4.app.whenReady().then(() => {
    try {
      if (process.platform === "darwin") import_electron4.app.dock?.hide();
      loadSettings();
      if (!desktopAvailable) log(`desktop pet is not supported on ${process.platform}; set ZCODE_PET_DESKTOP=force to try`);
      inbox.open(process.pid);
      panel.register();
      reloadAgents();
      desktop = createDesktopPet({
        electron: { BaseWindow: import_electron4.BaseWindow, WebContentsView: import_electron4.WebContentsView, screen: import_electron4.screen, ipcMain: import_electron4.ipcMain, powerMonitor: import_electron4.powerMonitor },
        page: (0, import_node_path16.join)(__dirname, "pet-desktop.html"),
        preload: (0, import_node_path16.join)(__dirname, "pet-desktop-preload.cjs"),
        positionFile: paths.position(home),
        menu: popupMenu,
        log
      });
      import_electron4.ipcMain.handle(CHANNEL_PET_GET, (event) => {
        if (!desktop?.isPage(event.sender)) throw new Error("refused: not the pet page");
        return { ...pet.payload(PAGE), ...decorations() };
      });
      import_electron4.ipcMain.on(CHANNEL_DETAILS, (event) => {
        if (details.owns(event.sender)) return details.close();
        const owner = desktop?.window();
        if (!owner || !desktop?.isPage(event.sender)) return;
        try {
          details.toggle(owner, settings.capture);
        } catch {
          details.close();
          log("session window unavailable");
        }
      });
      import_electron4.ipcMain.handle(CHANNEL_JUMP, (event, agent3, id) => details.jump(event.sender, () => jumpSession(withTitles(pet.sessions(), codexHome), agent3, id, {
        config: registry,
        viewing,
        codexFile: pet.codexFile,
        claudeHome,
        openExternal: (url) => import_electron4.shell.openExternal(url)
      })));
      import_electron4.ipcMain.handle(CHANNEL_SESSIONS, (event) => {
        if (!details.owns(event.sender)) return [];
        return withTitles(pet.sessions(), codexHome);
      });
      createTray();
      apply();
      const poll = setInterval(() => {
        let told = false;
        try {
          inbox.drain((payload) => {
            told = pet.hook(payload) || told;
          });
        } catch (error) {
          log(`inbox: ${String(error)}`);
        }
        if (!told) return;
        try {
          pet.refresh();
        } catch (error) {
          log(`inbox refresh: ${String(error)}`);
        }
      }, 500);
      poll.unref?.();
      try {
        let pending2;
        const watcher = (0, import_node_fs13.watch)(home, (_event, file) => {
          if (String(file) === "config.json") {
            loadSettings();
            apply();
          }
          if (String(file) === "agents.json") {
            clearTimeout(pending2);
            pending2 = setTimeout(() => {
              reloadAgents();
              pet.refresh();
              rebuildTray();
              panel.refresh(settings.capture);
            }, 200);
          }
        });
        watcher.on("error", (error) => {
          log(`config watch stopped: ${String(error)}`);
          watcher.close();
        });
      } catch (error) {
        log(`config watch unavailable: ${String(error)}`);
      }
      startBridge();
      try {
        stopApprovals = listenApprovals(home, (s) => {
          hookAt = s.at;
          pet.approval(s);
        }, log, (ready) => {
          hookReady = ready;
        });
      } catch {
        log("Codex approval listener unavailable");
      }
      if (menuActions.login && process.argv.includes("--enable-login")) setLogin(true);
      log(`started (standalone, login=${menuActions.login?.enabled()}, electron ${process.versions.electron})`);
    } catch (error) {
      log(`start failed: ${String(error)}`);
      import_electron4.app.quit();
    }
  }).catch((error) => log(`ready failed: ${String(error)}`));
}
