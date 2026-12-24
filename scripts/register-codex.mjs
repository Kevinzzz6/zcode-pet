// Install a user hook without overwriting existing configuration or granting trust.
import { copyFileSync, mkdirSync, writeFileSync, constants, existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
const home = process.env.CODEX_HOME || join(homedir(), ".codex");
const config = join(home, "hooks.json");
if (existsSync(config)) throw Error("hooks.json already exists; merge manually");
const dir = join(home, "agent-pet");
mkdirSync(dir, { mode: 0o700, recursive: true });
const script = join(dir, "observer.cjs");
copyFileSync(fileURLToPath(new URL("../src/plugin/codex-hook.cjs", import.meta.url)), script, constants.COPYFILE_EXCL);
const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'";
const command =
  quote(existsSync("/opt/homebrew/bin/node") ? "/opt/homebrew/bin/node" : process.execPath) + " " + quote(script);
const hooks = {};
for (const [event, matcher] of Object.entries({
  PermissionRequest: null,
  PreToolUse: "^(Bash|apply_patch|Edit|Write|request_permissions|mcp__.*)$",
  PostToolUse: "^(Bash|apply_patch|Edit|Write|request_permissions|mcp__.*|exit_plan_mode|ExitPlanMode)$",
  Interrupt: null,
  Stop: null,
})) {
  hooks[event] = [{ ...(matcher ? { matcher } : {}), hooks: [{ type: "command", command, timeout: 1 }] }];
}
writeFileSync(config, JSON.stringify({ hooks }, null, 2) + "\n", { flag: "wx", mode: 0o600 });
