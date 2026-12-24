// Codex observer. No decisions, output, files, or remote connections.
const { createConnection } = require("node:net");
const { homedir } = require("node:os");
const { join } = require("node:path");
const { createHash } = require("node:crypto");
function finish() {
  process.exit(0);
}
process.on("uncaughtException", finish);
process.on("unhandledRejection", finish);
setTimeout(finish, 900).unref();
let raw = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (part) => {
  raw += part;
  if (raw.length > 8 * 1024 * 1024) finish();
});
process.stdin.on("end", () => {
  const data = JSON.parse(raw);
  const { session_id: session, turn_id: turn, hook_event_name: event, tool_name: name, tool_input: input } = data;
  if (!session || !turn || data.agent_id || data.subagent_id) return;
  const action = {
    PermissionRequest: "ask",
    PreToolUse: name === "request_permissions" ? "ask" : "bind",
    PostToolUse: "clear",
    Interrupt: "reset",
    Stop: "reset",
  }[event];
  if (!action || (action === "bind" && !data.tool_use_id)) return;
  if (action === "ask" && (data.auto_review === true || data.approval_reviewer === "auto_review")) return;
  let kind = "permission";
  const network =
    data.network_approval_context ||
    input?.network_approval_context ||
    /network access|network request|connect to (?:host|domain)|访问域名|网络访问|允许联网/i.test(
      input?.description ?? "",
    );
  if (name === "Bash") kind = network ? "network" : "command";
  else if (["apply_patch", "Edit", "Write"].includes(name)) kind = "edit";
  else if (name?.startsWith("mcp__")) kind = "mcp";
  else if (name === "request_permissions" && input?.permissions?.network?.enabled && !input?.permissions?.file_system)
    kind = "network";
  else if (name === "exit_plan_mode" || name === "ExitPlanMode") kind = "plan";
  const key = createHash("sha256")
    .update(JSON.stringify([name, input?.command ?? input]))
    .digest("hex");
  const tool = createHash("sha256")
    .update(name || "")
    .digest("hex");
  const message = { session, turn, action, kind, key, tool, call: data.tool_use_id || data.call_id, at: Date.now() };
  const socket = createConnection(
    join(process.env.ZCODE_PET_HOME || join(homedir(), ".zcode-pet"), "bridge", "codex.sock"),
  );
  socket.on("error", finish);
  socket.on("connect", () => socket.end(JSON.stringify(message) + "\n"));
  socket.on("close", finish);
});
