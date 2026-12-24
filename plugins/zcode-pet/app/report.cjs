"use strict";

// src/cli/report.ts
var import_node_crypto = require("node:crypto");
var import_node_fs = require("node:fs");
var import_node_path2 = require("node:path");

// src/shared/pet-state.ts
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
var WAITING_KINDS = ["bash", "edit", "plan", "question", "command", "network", "permission", "mcp", "other"];
var SETTLED_MS = 5 * 6e4;

// src/shared/pet-tps.ts
var TPS_TIMING = {
  /** How long a finished turn's exact figure is shown before the readout moves on or goes away. */
  finalMs: 12e3,
  /** ZCode pushes its streaming estimate at most every 500 ms while chunks arrive; older is over. */
  streamingMs: 2e3,
  /** A turn without any event for this long is assumed over, as in pet-state.ts. */
  staleMs: 10 * 6e4
};

// src/shared/session.ts
var agents = ["Codex", "ZCode", "Claude Code", "DSH"];
function validName(value) {
  return typeof value === "string" && /^[\p{L}][\p{L}\p{N} ._+-]{0,31}$/u.test(value) && !/[. ]$/.test(value) && !Object.hasOwn(Object.prototype, value) && value !== "\u5168\u90E8";
}
function validBadge(value) {
  const b = value;
  return !!b && typeof b.color === "string" && /^#[a-f0-9]{6}$/i.test(b.color) && (b.path === void 0 || typeof b.path === "string" && b.path.length <= 16e3 && /^[Mm][MLHVCSQTAZmlhvcsqtaz0-9eE+.,\s-]+$/.test(b.path));
}

// src/app/agent-config.ts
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
function fresh(row, now) {
  const ttl = row.status === "done" ? PET_TIMING.doneMs : row.status === "waiting" ? PET_TIMING.promptStaleMs : PET_TIMING.staleMs;
  return now - row.at < ttl;
}
function snapshot(agent, data, now) {
  const result = parseSnapshot(agent, data, now);
  return result && fresh(result.row, now) ? result : void 0;
}
function parseSnapshot(agent, data, now) {
  if (!data || typeof data !== "object") return;
  const { id, status, at, title, actions, tps } = data;
  if (!validId(id) || typeof at !== "number" || !Number.isSafeInteger(at) || at > now + 5e3 || status !== "active" && status !== "waiting" && status !== "done" && status !== "failed")
    return;
  const row = { agent: agent.name, badge: agent.badge, id, status: status === "failed" ? "done" : status, at, actions: [] };
  if (typeof title === "string" && title.trim() && !/[\x00-\x1f/\\]/.test(title))
    row.title = title.trim().slice(0, 100);
  if (status === "waiting") {
    row.actions = Array.isArray(actions) ? actions.slice(0, 64).filter((a) => WAITING_KINDS.includes(a)) : [];
    if (!row.actions.length) row.actions.push("other");
  }
  const speed = typeof tps === "number" && Number.isFinite(tps) && tps > 0 && tps <= 1e6 ? tps : void 0;
  return { row, speed, failed: status === "failed" };
}

// src/app/home.ts
var import_node_os = require("node:os");
var import_node_path = require("node:path");
function petHome(env = process.env) {
  return env.ZCODE_PET_HOME || (0, import_node_path.join)((0, import_node_os.homedir)(), ".zcode-pet");
}

// src/cli/report.ts
async function report() {
  const name = process.argv[2];
  if (!name) throw Error("\u8BF7\u6307\u5B9A Agent \u540D\u79F0");
  const home = petHome();
  const agent = parseAgents(JSON.parse((0, import_node_fs.readFileSync)((0, import_node_path2.join)(home, "agents.json"), "utf8"))).custom.get(name);
  if (!agent) throw Error("\u8BF7\u5148\u5728 agents.json \u4E2D\u542F\u7528\u8BE5 Agent");
  let input = "";
  for await (const chunk of process.stdin.setEncoding("utf8")) {
    input += chunk;
    if (Buffer.byteLength(input) > 16384) throw Error("\u6D88\u606F\u8FC7\u957F");
  }
  const data = JSON.parse(input);
  const now = Date.now();
  const item = snapshot(agent, { ...data, at: data?.at ?? now }, now);
  if (!item) throw Error("\u8BF7\u68C0\u67E5 id\u3001status \u548C at");
  const { id, status, at, actions, title } = item.row;
  const dir = (0, import_node_path2.join)(home, "agents", name);
  (0, import_node_fs.mkdirSync)(dir, { recursive: true, mode: 448 });
  const key = (0, import_node_crypto.createHash)("sha256").update(id).digest("hex");
  const dest = (0, import_node_path2.join)(dir, key + ".json");
  const tmp = dest + "." + (0, import_node_crypto.randomUUID)() + ".tmp";
  const output = JSON.stringify({ id, status: item.failed ? "failed" : status, at, actions, title, tps: item.speed }) + "\n";
  (0, import_node_fs.writeFileSync)(tmp, output, { mode: 384, flag: "wx" });
  try {
    (0, import_node_fs.renameSync)(tmp, dest);
  } catch (error) {
    (0, import_node_fs.unlinkSync)(tmp);
    throw error;
  }
}
report().catch((error) => {
  console.error(
    error instanceof Error && !("code" in error) && !(error instanceof SyntaxError) ? error.message : "\u4E0A\u62A5\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u914D\u7F6E\u548C\u8F93\u5165\u683C\u5F0F"
  );
  process.exitCode = 1;
});
