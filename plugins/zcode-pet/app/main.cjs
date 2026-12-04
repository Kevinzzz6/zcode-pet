"use strict";

// src/app/main.ts
var import_electron = require("electron");
var import_node_fs5 = require("node:fs");
var import_node_path6 = require("node:path");
var import_node_url = require("node:url");

// src/shared/link.ts
var TAKEOVER_EXIT = 75;
var LINK_LINE_MAX = 4096;
var text = (value) => typeof value === "string" && value.length > 0 && value.length <= 200 ? value : null;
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
      return message.sessionId === null || text(message.sessionId) ? { type: "focus", sessionId: text(message.sessionId) } : null;
    case "generate": {
      const sessionId = text(message.sessionId);
      const rate = message.outputTokensPerSecond;
      if (!sessionId || message.phase !== "streaming" && message.phase !== "final") return null;
      if (!amount(rate)) return null;
      const event = { type: "generate", sessionId, phase: message.phase, outputTokensPerSecond: rate };
      const requestId = text(message.requestId);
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
  let pending = "";
  let overflow = false;
  return (chunk) => {
    pending += chunk;
    for (let index = pending.indexOf("\n"); index !== -1; index = pending.indexOf("\n")) {
      const line = pending.slice(0, index);
      pending = pending.slice(index + 1);
      if (!overflow && line) onLine(line);
      overflow = false;
    }
    if (pending.length > LINK_LINE_MAX) {
      pending = "";
      overflow = true;
    }
  };
}

// src/shared/pet-state.ts
var URGENCY = ["waiting", "error", "working", "thinking", "done", "idle"];
var PET_TIMING = {
  /** How long "done" / "error" stay before the pet calms down to idle. */
  resultMs: 3e4,
  /** An open turn without any event for this long is assumed over (ZCode quit mid-turn, a lost line). */
  staleMs: 10 * 6e4,
  /** A card nobody answered for this long is assumed gone. */
  promptStaleMs: 4 * 60 * 6e4,
  /** Minimum time a calm mood is shown before another calm mood replaces it. */
  holdMs: 1500
};
var PROMPT_SHOWN = "pet.prompt.shown";
var PERMISSION_PREFIX = "perm_";
var SETTLED_MS = 5 * 6e4;
var SUBAGENT_PREFIX = "sess_subagent_";
var isSubagent = (sessionId) => sessionId.startsWith(SUBAGENT_PREFIX);
var RELEVANT = /"event":"(?:turn\.(?:started|completed|failed)|model\.request\.started|tool\.call\.(?:started|completed|failed)|tool\.permission\.resolved|subagent\.(?:completed|failed|background\.(?:completed|stopped|failed)))"/;
var TURN_SOURCES = /* @__PURE__ */ new Set(["main_turn", "subagent"]);
var QUESTION_TOOL = "AskUserQuestion";
var text2 = (value) => typeof value === "string" && value ? value : void 0;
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
  const event = text2(entry.event);
  const sessionId = text2(entry.sessionId);
  if (!event || !sessionId) return null;
  const context = record(entry.context);
  return {
    event,
    sessionId,
    toolCallId: text2(entry.toolCallId),
    status: text2(entry.status),
    agentId: text2(context.agentId),
    querySource: text2(context.querySource),
    requestId: text2(context.requestId)
  };
}
function parseHookEvent(payload) {
  const hook = record(payload);
  const sessionId = text2(hook.session_id);
  const toolCallId = text2(hook.tool_use_id);
  if (!sessionId) return null;
  if (hook.hook_event_name === "PermissionRequest") {
    const requestId = text2(hook.requestId) ?? (toolCallId && `tool_${toolCallId}`);
    return requestId ? { event: PROMPT_SHOWN, sessionId, requestId, toolCallId } : null;
  }
  if (hook.hook_event_name === "PreToolUse" && hook.tool_name === QUESTION_TOOL && toolCallId) {
    return { event: PROMPT_SHOWN, sessionId, requestId: `ask_${toolCallId}`, toolCallId };
  }
  return null;
}
function createPetTracker(timing = PET_TIMING) {
  const sessions = /* @__PURE__ */ new Map();
  const prompts = /* @__PURE__ */ new Map();
  const settled = /* @__PURE__ */ new Map();
  function settle(key, now) {
    settled.set(key, now);
    prompts.delete(key);
    if (key.startsWith("tool:")) {
      for (const [requestId, prompt] of prompts) if (`tool:${prompt.toolCallId}` === key) prompts.delete(requestId);
    }
  }
  function opened(id, now) {
    const session = sessions.get(id) ?? { open: true, tools: /* @__PURE__ */ new Set(), result: null, at: now };
    session.open = true;
    session.result = null;
    session.at = now;
    sessions.set(id, session);
    return session;
  }
  function finish(id, result, now) {
    for (const [requestId, prompt] of prompts) if (prompt.sessionId === id) prompts.delete(requestId);
    if (result) sessions.set(id, { open: false, tools: /* @__PURE__ */ new Set(), result, at: now });
    else sessions.delete(id);
  }
  const opens = (event) => sessions.get(event.sessionId)?.open === true || TURN_SOURCES.has(event.querySource ?? "");
  function ingest(event, now) {
    if (event.event === PROMPT_SHOWN) {
      if (!event.requestId || prompts.has(event.requestId) || settled.has(event.requestId)) return;
      if (event.toolCallId && settled.has(`tool:${event.toolCallId}`)) return;
      prompts.set(event.requestId, { sessionId: event.sessionId, at: now, toolCallId: event.toolCallId });
      return;
    }
    for (const [requestId, prompt] of prompts) {
      if (prompt.sessionId === event.sessionId && !prompt.toolCallId && !requestId.startsWith(PERMISSION_PREFIX)) prompts.delete(requestId);
    }
    switch (event.event) {
      case "turn.started":
        opened(event.sessionId, now).tools.clear();
        break;
      case "model.request.started":
        if (opens(event)) opened(event.sessionId, now);
        break;
      case "tool.call.started":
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
        if (event.requestId) settle(event.requestId, now);
        break;
      // A subagent's own turn ending is not news for the user; its parent's turn reports the outcome.
      case "turn.completed":
        finish(event.sessionId, isSubagent(event.sessionId) ? null : "done", now);
        break;
      case "turn.failed":
        finish(event.sessionId, isSubagent(event.sessionId) || event.status === "cancelled" ? null : "error", now);
        break;
      default:
        if (event.event.startsWith("subagent.") && event.agentId) sessions.delete(`${SUBAGENT_PREFIX}${event.agentId}`);
    }
  }
  function sessionMood(session, now) {
    const age = now - session.at;
    if (!session.open) return session.result && age < timing.resultMs ? session.result : null;
    if (age > timing.staleMs) return null;
    return session.tools.size ? "working" : "thinking";
  }
  function mood(now) {
    for (const [requestId, prompt] of prompts) if (now - prompt.at > timing.promptStaleMs) prompts.delete(requestId);
    for (const [key, at] of settled) if (now - at > SETTLED_MS) settled.delete(key);
    let best = prompts.size ? 0 : URGENCY.length - 1;
    for (const [id, session] of sessions) {
      const own = sessionMood(session, now);
      if (own === null) sessions.delete(id);
      else best = Math.min(best, URGENCY.indexOf(own));
    }
    return URGENCY[best];
  }
  return { ingest, mood };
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
        const open = requestTurn(event, now);
        if (!open) return;
        open.at = now;
        if (event.event === "model.request.completed") open.dirty = true;
        else if (event.at !== void 0) open.firstTokens.push(event.at);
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
  function backup(read, otherwise) {
    if (!official) return read();
    try {
      return read();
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
  function only(now, usage, running) {
    if (running > 1) return null;
    const ordered = [...turns.values()].sort((a, b) => a.endedAt === null ? -1 : b.endedAt === null ? 1 : b.endedAt - a.endedAt);
    for (const turn of ordered) {
      const reading = measure(turn, usage, now);
      if (reading) return reading;
    }
    return null;
  }
  function readings(now, usage, viewers) {
    for (const turn of [...turns.values()]) {
      if (turn.endedAt === null ? now - turn.at > timing.staleMs : now - turn.endedAt >= timing.finalMs) drop(turn);
    }
    let running = 0;
    for (const turn of turns.values()) if (turn.endedAt === null) running++;
    const shown = /* @__PURE__ */ new Map();
    for (const viewer of viewers) {
      const known = viewer.viewing !== void 0;
      const own = typeof viewer.viewing === "string" ? turns.get(viewer.viewing) : void 0;
      const reading = known ? own ? measure(own, usage, now) : null : only(now, usage, running);
      shown.set(viewer.id, { reading, busy: reading ? 0 : running, last: null });
    }
    if (viewers.some((viewer) => typeof viewer.viewing === "string")) {
      for (const turn of [...turns.values()]) {
        if (turn.endedAt === null) continue;
        try {
          measure(turn, usage, now);
        } catch {
        }
      }
    }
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
  return a.turn === b.turn && a.phase === b.phase && tenth(a.value) === tenth(b.value) && hundred(a.wait) === hundred(b.wait) && !!a.buffered === !!b.buffered;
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
var CHANNEL_PET_FACING = "zcode-pet:facing";
var CHANNEL_PET_HOVER = "zcode-pet:hover";
var CHANNEL_PET_LOG = "zcode-pet:log";
var PROTOCOL_VERSION = 1;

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
    desktop: desktopAvailable2 && own.desktop === true
  };
}
function encodePet(pet2, mood, assets2, tps = null) {
  return { v: PROTOCOL_VERSION, pet: pet2, mood, assets: assets2, tps };
}

// src/app/home.ts
var import_node_fs = require("node:fs");
var import_node_os = require("node:os");
var import_node_path = require("node:path");
function petHome(env = process.env) {
  return env.ZCODE_PET_HOME || (0, import_node_path.join)((0, import_node_os.homedir)(), ".zcode-pet");
}
var paths = {
  config: (home2) => (0, import_node_path.join)(home2, "config.json"),
  log: (home2) => (0, import_node_path.join)(home2, "app.log"),
  position: (home2) => (0, import_node_path.join)(home2, "pet-position.json"),
  /** The repository's marketplace, copied here for ZCode to read while the plugin is worked on. */
  marketplace: (home2) => (0, import_node_path.join)(home2, "marketplace")
};
function readSpec(home2) {
  let text4;
  try {
    text4 = (0, import_node_fs.readFileSync)(paths.config(home2), "utf8");
  } catch {
    return {};
  }
  const raw = JSON.parse(text4);
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
}
function writeSpec(home2, patch) {
  const current = readSpec(home2);
  (0, import_node_fs.mkdirSync)(home2, { recursive: true });
  const file = paths.config(home2);
  const tmp = `${file}.tmp-${process.pid}`;
  (0, import_node_fs.writeFileSync)(tmp, `${JSON.stringify({ ...current, ...patch }, null, 2)}
`);
  (0, import_node_fs.renameSync)(tmp, file);
}
function resolveSettings(spec2, desktopAvailable2) {
  return resolvePet({ ...spec2, enabled: spec2.enabled !== false, desktop: true }, true, desktopAvailable2);
}

// src/app/inbox.ts
var import_node_fs2 = require("node:fs");
var import_node_path2 = require("node:path");
var MAX_FILES = 64;
var MAX_BYTES = 4 * 1024 * 1024;
function createInbox(home2, log2) {
  const dir = (0, import_node_path2.join)(home2, "inbox");
  const alive = (0, import_node_path2.join)(home2, "alive");
  function clear() {
    (0, import_node_fs2.rmSync)(dir, { recursive: true, force: true });
  }
  return {
    drain(onPayload) {
      let names;
      try {
        names = (0, import_node_fs2.readdirSync)(dir).filter((name) => name.endsWith(".json")).sort();
      } catch {
        return;
      }
      for (const [index, name] of names.entries()) {
        const file = (0, import_node_path2.join)(dir, name);
        let text4 = "";
        try {
          if (index < MAX_FILES) text4 = (0, import_node_fs2.readFileSync)(file, "utf8");
        } catch (error) {
          log2(`inbox read failed: ${String(error)}`);
        }
        try {
          (0, import_node_fs2.unlinkSync)(file);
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
      (0, import_node_fs2.mkdirSync)(dir, { recursive: true });
      (0, import_node_fs2.writeFileSync)(alive, String(pid));
    },
    close() {
      (0, import_node_fs2.rmSync)(alive, { force: true });
      clear();
    }
  };
}

// src/app/pet-desktop.ts
var import_node_fs3 = require("node:fs");
var import_node_path3 = require("node:path");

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
  const { cursor, window, report } = inputs;
  if (inputs.dragging && (!cursor || within(cursor, window, NEAR_EXIT))) return { mode: "interactive", near: true };
  if (!cursor) return { mode: "through", near: false };
  const body = report?.body ? { ...report.body, x: report.body.x + window.x, y: report.body.y + window.y } : window;
  const near = within(cursor, body, previous.near ? NEAR_EXIT : NEAR_ENTER);
  const onPet = !!report?.hit && within(cursor, window, 0) && Math.abs(cursor.x - window.x - report.x) <= SAME_POINT && Math.abs(cursor.y - window.y - report.y) <= SAME_POINT;
  return { mode: onPet ? "interactive" : near ? "forward" : "through", near: near || onPet };
}
function probePoint(inputs, state) {
  const { cursor, window, report } = inputs;
  if (inputs.dragging || !state.near || !cursor || !within(cursor, window, 0)) return null;
  const x = cursor.x - window.x, y = cursor.y - window.y;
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
function createDesktopPet({ electron, page, preload, positionFile, log: log2, platform = process.platform }) {
  const { BaseWindow: Window, WebContentsView: View, screen: screen2 } = electron;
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
      return parseDesktopPosition(JSON.parse((0, import_node_fs3.readFileSync)(positionFile, "utf8")));
    } catch {
      return parseDesktopPosition(null);
    }
  }
  function savePosition(position) {
    try {
      (0, import_node_fs3.mkdirSync)((0, import_node_path3.dirname)(positionFile), { recursive: true });
      const tmp = `${positionFile}.tmp-${process.pid}`;
      (0, import_node_fs3.writeFileSync)(tmp, `${JSON.stringify(position)}
`);
      (0, import_node_fs3.renameSync)(tmp, positionFile);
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
    const inputs = { cursor: screen2.getCursorScreenPoint(), window: target.win.getContentBounds(), report: target.report, dragging: !!target.drag };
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
  function create(scale) {
    const position = readPosition();
    const area = chooseArea(position, screen2.getAllDisplays().map((display) => display.workArea), screen2.getPrimaryDisplay().workArea);
    const size = Math.round(petBase(area.width, area.height, scale));
    const bounds = boundsFromPosition(position, area, size);
    const win = new Window({ ...desktopWindowOptions(platform), ...bounds });
    let contents = null;
    try {
      win.setBounds(bounds);
      win.setContentProtection(true);
      win.setIgnoreMouseEvents(true);
      const view = new View({
        webPreferences: { partition: DESKTOP_PET_PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true, preload }
      });
      contents = view.webContents;
      view.setBackgroundColor("#00000000");
      win.contentView.addChildView(view);
      const content = win.getContentBounds();
      view.setBounds({ x: 0, y: 0, width: content.width, height: content.height });
      const target = { win, contents, scale, size, report: null, pointer: { mode: "through", near: false }, applied: "through", hover: false, drag: null, timers: [] };
      const owned = contents;
      win.on("closed", guard("closed", () => {
        for (const timer of target.timers) clearInterval(timer);
        if (shown === target) shown = null;
        if (!owned.isDestroyed()) owned.close();
      }));
      owned.setWindowOpenHandler(() => ({ action: "deny" }));
      owned.on("will-navigate", (event) => event.preventDefault());
      owned.on("render-process-gone", guard("crash", (_event, details) => {
        log2(`desktop pet page gone (${details?.reason ?? "unknown"}); hidden until the next change`);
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
        log2(`desktop pet page failed to load: ${String(error)}; hidden until the next change`);
        if (!win.isDestroyed()) win.destroy();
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
    create(wanted.scale);
  }
  const fromPage = (event) => !!shown && !shown.contents.isDestroyed() && event.sender === shown.contents;
  function drag(kind) {
    const target = shown;
    if (!target || target.win.isDestroyed()) return;
    if (kind === "start") {
      target.drag = { cursor: screen2.getCursorScreenPoint(), bounds: target.win.getBounds(), at: Date.now() };
      evaluate(target);
    } else if (kind === "move" && target.drag) {
      const cursor = screen2.getCursorScreenPoint();
      const { bounds } = target.drag;
      target.drag.at = Date.now();
      target.win.setBounds({ x: bounds.x + cursor.x - target.drag.cursor.x, y: bounds.y + cursor.y - target.drag.cursor.y, width: target.size, height: target.size });
    } else if (kind === "end" && target.drag) {
      target.drag = null;
      const current = { ...target.win.getBounds(), width: target.size, height: target.size };
      const area = screen2.getDisplayMatching(current).workArea;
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
  screen2.on("display-metrics-changed", guard("display", recreate));
  screen2.on("display-added", guard("display", recreate));
  screen2.on("display-removed", guard("display", recreate));
  electron.powerMonitor.on("resume", guard("resume", () => reissue()));
  return {
    /**
     * Shows the pet while it is on, in desktop mode, and there is a page to show it on; otherwise
     * destroys it at once. This app has exactly one page, so main.ts passes 1; a caller with no
     * page keeps her gone rather than leaving an invisible window behind.
     */
    sync: guard("sync", (pet2, mainPages) => {
      wanted = pet2.enabled && pet2.desktop && mainPages > 0 ? { scale: pet2.scale } : null;
      if (!wanted) return destroy();
      if (shown && shown.scale !== wanted.scale) destroy();
      if (!shown) create(wanted.scale);
    }),
    /** The pet page, for pushing payloads; null while there is none. */
    contents: () => shown && !shown.contents.isDestroyed() ? shown.contents : null,
    /** Identity, not URL: only this exact webContents counts as the pet page. */
    isPage: (sender) => !!shown && !shown.contents.isDestroyed() && sender === shown.contents
  };
}

// src/app/pet-log.ts
var import_node_fs4 = require("node:fs");
var import_node_os2 = require("node:os");
var import_node_path4 = require("node:path");
function zcodeLogDir(env = process.env) {
  return env.ZCODE_LOG_DIR || (0, import_node_path4.join)((0, import_node_os2.homedir)(), ".zcode", "cli", "log");
}
function zcodeLogFile(dir, date) {
  const day = [date.getFullYear().toString().padStart(4, "0"), (date.getMonth() + 1).toString().padStart(2, "0"), date.getDate().toString().padStart(2, "0")].join("-");
  return (0, import_node_path4.join)(dir, `zcode-${day}.jsonl`);
}
var MAX_READ = 1024 * 1024;
var NEWLINE = 10;
function createLogTail(dir, onLine) {
  let file = null;
  let offset = 0;
  let rest = Buffer.alloc(0);
  let skipFirst = false;
  const size = (path) => (0, import_node_fs4.statSync)(path, { throwIfNoEntry: false })?.size ?? null;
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
  function drain(path) {
    const end = size(path);
    if (end === null) return;
    if (end < offset) restart(0, false);
    if (end - offset > MAX_READ) restart(end - MAX_READ, true);
    if (end === offset) return;
    const chunk = Buffer.alloc(end - offset);
    const fd = (0, import_node_fs4.openSync)(path, "r");
    try {
      const read = (0, import_node_fs4.readSync)(fd, chunk, 0, chunk.length, offset);
      offset += read;
      emit(chunk.subarray(0, read));
    } finally {
      (0, import_node_fs4.closeSync)(fd);
    }
  }
  return {
    poll(now = /* @__PURE__ */ new Date()) {
      const today = zcodeLogFile(dir, now);
      if (file === null) {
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

// src/app/pet-service.ts
function createPetService({ assets: assets2, logDir, usage, pages, send, log: log2, pollMs = 500, now = Date.now }) {
  let pet2 = resolvePet(void 0);
  let mood = "idle";
  const sent = /* @__PURE__ */ new Map();
  let running = null;
  const lastError = { mood: "", tps: "" };
  const payload = (page) => encodePet(pet2, mood, assets2, pet2.tps ? sent.get(page) ?? null : null);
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
    let nextMood = mood;
    try {
      running.poll();
      nextMood = running.stabilize(running.tracker.mood(now()), now());
      lastError.mood = "";
    } catch (error) {
      failed("mood", error);
    }
    const all = pages();
    let readings = /* @__PURE__ */ new Map();
    if (pet2.tps) {
      try {
        readings = running.speed.readings(now(), usage, all.filter((page) => page.shows));
        lastError.tps = "";
      } catch (error) {
        failed("tps", error);
      }
    }
    const moodChanged = nextMood !== mood;
    mood = nextMood;
    const present = /* @__PURE__ */ new Set();
    for (const page of all) {
      present.add(page.id);
      const view = readings.get(page.id);
      const next = view && (view.reading || view.busy || view.last) ? view : null;
      const changed = !sameView(next, sent.get(page.id) ?? null);
      sent.set(page.id, next);
      if (moodChanged || changed) deliver(page.id);
    }
    for (const page of sent.keys()) if (!present.has(page)) sent.delete(page);
  }
  function start() {
    const tracker = createPetTracker();
    const speed = createTpsTracker(void 0, {
      onCompare: (c) => log2(`tps compare session=${c.sessionId} turn=${c.turnId} official=${c.official.toFixed(1)} database=${c.database === null ? "none" : c.database.toFixed(1)}${c.databaseBuffered ? " (buffered)" : ""} requests=${c.requests} peak=${c.peak.toFixed(1)} calibration=${c.calibration === null ? "none" : c.calibration.toFixed(2)} live=${c.live === null ? "none" : `${c.live.value.toFixed(1)}(${c.live.from})`}`)
    });
    const tail = createLogTail(logDir, (line) => {
      const event = parseLogLine(line);
      if (event) tracker.ingest(event, now());
      const speedEvent = parseTpsLine(line);
      if (speedEvent) speed.ingest(speedEvent, now());
    });
    const timer = setInterval(tick, pollMs);
    timer.unref?.();
    running = { tracker, speed, stabilize: createMoodStabilizer(PET_TIMING.holdMs), poll: () => tail.poll(), timer };
    tick();
  }
  function stop() {
    if (running) clearInterval(running.timer);
    running = null;
    mood = "idle";
    sent.clear();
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
    /** One hook payload from the inbox; only the ones that mean a card is up count. */
    hook(raw) {
      if (!running) return;
      const event = parseHookEvent(raw);
      if (!event) return;
      running.tracker.ingest(event, now());
      tick();
    },
    /** ZCode's generation metrics, relayed by the extension; shown at the next poll. */
    generate(event) {
      running?.speed.generate(event, now());
    },
    /** ZCode focused another conversation: update at once. */
    refresh: tick,
    payload
  };
}

// src/app/pet-usage.ts
var import_node_os3 = require("node:os");
var import_node_path5 = require("node:path");
function zcodeUsageDb(env = process.env) {
  const configured = env.ZCODE_SESSION_DB_PATH || env.ZCODE_SESSION_DB;
  if (configured) return /^~(?=$|[\\/])/.test(configured) ? (0, import_node_path5.join)((0, import_node_os3.homedir)(), configured.slice(1)) : configured;
  return (0, import_node_path5.join)((0, import_node_os3.homedir)(), ".zcode", "cli", "db", "db.sqlite");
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
  function read(sql, ...params) {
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
  const query = (sql, ...params) => read(sql, ...params).flatMap((raw) => toRow(raw) ?? []);
  return {
    turn: (sessionId, turnId) => query(TURN, sessionId, turnId),
    recent(sessionId) {
      const own = query(SESSION_RECENT, sessionId);
      return own.length ? own : query(ANY_RECENT);
    }
  };
}

// src/app/main.ts
var home = petHome();
var logFile = paths.log(home);
var linked = process.argv.includes("--link");
var PAGE = "desktop";
function log(message) {
  try {
    if (((0, import_node_fs5.statSync)(logFile, { throwIfNoEntry: false })?.size ?? 0) > 256 * 1024) (0, import_node_fs5.renameSync)(logFile, `${logFile}.old`);
    (0, import_node_fs5.appendFileSync)(logFile, `${(/* @__PURE__ */ new Date()).toISOString()} ${message}
`);
  } catch {
  }
}
var desktopAvailable = desktopPetAvailability(process.platform, process.env) !== "unavailable";
var spec = {};
var switches = {};
var settings = resolveSettings(spec, desktopAvailable);
function resettle() {
  settings = resolveSettings({ ...spec, ...switches }, desktopAvailable);
}
function loadSettings() {
  try {
    spec = readSpec(home);
  } catch (error) {
    log(`config error, keeping previous settings: ${String(error)}`);
  }
  resettle();
}
var assets = (() => {
  const url = (name) => (0, import_node_url.pathToFileURL)((0, import_node_path6.join)(__dirname, "pets", "fox", name)).href;
  return { image: url("fox.png"), sounds: { duck: { press: url("Ya1.mp3"), release: url("Ya2.mp3") }, fx1: { press: url("D1.mp3"), release: url("D2.mp3") } } };
})();
var viewing;
var desktop = null;
var pet = createPetService({
  assets,
  logDir: zcodeLogDir(),
  usage: createUsageReader(zcodeUsageDb()),
  log,
  pages: () => desktop?.contents() ? [{ id: PAGE, shows: true, viewing }] : [],
  send(_page, payload) {
    const contents = desktop?.contents();
    if (contents && !contents.isDestroyed()) contents.send(CHANNEL_PET, payload);
  }
});
var inbox = createInbox(home, log);
function apply() {
  pet.configure(settings);
  desktop?.sync(settings, 1);
  rebuildTray();
}
function followLink() {
  const read = createLineReader((line) => {
    const message = parseLink(line);
    if (!message) return;
    if (message.type === "focus") {
      viewing = message.sessionId;
      pet.refresh();
    } else if (message.type === "generate") {
      pet.generate(message);
    }
  });
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    try {
      read(chunk);
    } catch (error) {
      log(`link: ${String(error)}`);
    }
  });
  process.stdin.on("end", () => import_electron.app.quit());
  process.stdin.on("error", () => import_electron.app.quit());
}
var tray = null;
var SIZES = [["\u5F88\u5C0F", 0.8], ["\u5C0F", 1.1], ["\u4E2D\uFF08\u9ED8\u8BA4\uFF09", 1.5], ["\u5927", 2], ["\u5F88\u5927", 2.5]];
function rebuildTray() {
  if (!tray) return;
  tray.setContextMenu(import_electron.Menu.buildFromTemplate([
    { label: settings.enabled ? "\u9690\u85CF\u684C\u5BA0" : "\u663E\u793A\u684C\u5BA0", click: () => toggle({ enabled: !settings.enabled }) },
    { label: "\u5927\u5C0F", submenu: SIZES.map(([label, scale]) => ({ label, type: "radio", checked: settings.scale === scale, click: () => resize(scale) })) },
    { label: "\u663E\u793A\u901F\u5EA6", type: "checkbox", checked: settings.tps, click: () => toggle({ tps: !settings.tps }) },
    { label: "\u8BF4\u8BDD", type: "checkbox", checked: settings.bubble, click: () => toggle({ bubble: !settings.bubble }) },
    { type: "separator" },
    { label: "\u6253\u5F00\u8BBE\u7F6E\u6587\u4EF6\u5939", click: () => void import_electron.shell.openPath(home) },
    { label: linked ? "\u9000\u51FA\uFF08\u968F ZCode \u4E0B\u6B21\u542F\u52A8\u518D\u51FA\u73B0\uFF09" : "\u9000\u51FA", click: () => import_electron.app.quit() }
  ]));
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
    const icon = import_electron.nativeImage.createFromPath((0, import_node_path6.join)(__dirname, "pets", "fox", "fox.png")).resize({ width: 18, height: 18 });
    tray = new import_electron.Tray(icon);
    tray.setToolTip("ZCode Pet");
    rebuildTray();
  } catch (error) {
    log(`tray unavailable: ${String(error)}`);
  }
}
import_electron.app.setName("zcode-pet");
import_electron.app.setPath("userData", (0, import_node_path6.join)(home, "electron"));
var locked = import_electron.app.requestSingleInstanceLock({ link: linked });
var HANDOVER_DELAY_MS = 500;
import_electron.app.on("second-instance", (_event, _argv, _cwd, data) => {
  const wantsLink = !!data && typeof data === "object" && data.link === true;
  if (wantsLink && !linked) {
    log("ZCode's extension started the pet; handing over");
    setTimeout(() => import_electron.app.quit(), HANDOVER_DELAY_MS).unref?.();
  }
});
if (!locked) import_electron.app.exit(linked ? TAKEOVER_EXIT : 0);
else run();
function run() {
  import_electron.app.on("window-all-closed", () => {
  });
  import_electron.app.on("will-quit", () => {
    try {
      inbox.close();
    } catch {
    }
  });
  import_electron.app.whenReady().then(() => {
    try {
      if (process.platform === "darwin") import_electron.app.dock?.hide();
      loadSettings();
      if (!desktopAvailable) log(`desktop pet is not supported on ${process.platform}; set ZCODE_PET_DESKTOP=force to try`);
      inbox.open(process.pid);
      desktop = createDesktopPet({
        electron: { BaseWindow: import_electron.BaseWindow, WebContentsView: import_electron.WebContentsView, screen: import_electron.screen, ipcMain: import_electron.ipcMain, powerMonitor: import_electron.powerMonitor },
        page: (0, import_node_path6.join)(__dirname, "pet-desktop.html"),
        preload: (0, import_node_path6.join)(__dirname, "pet-desktop-preload.cjs"),
        positionFile: paths.position(home),
        log
      });
      import_electron.ipcMain.handle(CHANNEL_PET_GET, (event) => {
        if (!desktop?.isPage(event.sender)) throw new Error("refused: not the pet page");
        return pet.payload(PAGE);
      });
      createTray();
      apply();
      const poll = setInterval(() => {
        try {
          inbox.drain((payload) => pet.hook(payload));
        } catch (error) {
          log(`inbox: ${String(error)}`);
        }
      }, 500);
      poll.unref?.();
      try {
        const watcher = (0, import_node_fs5.watch)(home, (_event, file) => {
          if (String(file) === "config.json") {
            loadSettings();
            apply();
          }
        });
        watcher.on("error", (error) => {
          log(`config watch stopped: ${String(error)}`);
          watcher.close();
        });
      } catch (error) {
        log(`config watch unavailable: ${String(error)}`);
      }
      if (linked) followLink();
      log(`started (${linked ? "linked to ZCode" : "standalone"}, electron ${process.versions.electron})`);
    } catch (error) {
      log(`start failed: ${String(error)}`);
      import_electron.app.quit();
    }
  }).catch((error) => log(`ready failed: ${String(error)}`));
}
