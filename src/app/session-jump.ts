import { execFile } from "node:child_process";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import type { JumpResult, SessionRow } from "../shared/session.ts";
import { linkFor, type AgentConfig } from "./agent-config.ts";
import { claudePids } from "./claude.ts";

const exec = promisify(execFile);
async function run(file: string, args: string[], timeout = 3000) {
  const { stdout } = await exec(file, args, { timeout, maxBuffer: 128 * 1024, encoding: "utf8" });
  return stdout.trim();
}
const success: JumpResult = { ok: true };
const missing = (message = "无法定位该会话") => ({ ok: false, message });
const terminalMissing = () => missing("无法定位原终端窗口");
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Terminal = "iTerm" | "Terminal";
// Only the matching TTY is passed to AppleScript. No prompt, title, or
// command from a conversation is ever part of an executable script.
const scripts: Record<Terminal, string> = {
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
    "end run",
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
    "end run",
  ].join("\n"),
};

const locator = join(dirname(process.execPath), "AgentPetLocate");
const tern = "/Applications/Tern.app/Contents/MacOS/tern";
type Run = typeof run;
interface TernWindow {
  clients: { kind: string; window: string }[];
  sessions: { tabs: { blocks: { id: number; live: boolean; exited: unknown }[] }[] }[];
}
async function focusTern(pid: number, execute: Run) {
  const pane = await execute(locator, ["tern", String(pid)]);
  if (!/^\d+$/.test(pane) || !Number.isSafeInteger(Number(pane))) return terminalMissing();
  const inspect = async (key: string): Promise<TernWindow> =>
    JSON.parse(await execute(tern, ["inspect", "--json", "--window", key]));
  const first = await inspect("");
  const windows = new Set(first.clients.filter((c) => c.kind === "window").map((c) => c.window));
  if (windows.size > 16) return terminalMissing();
  const matches: string[] = [];
  for (const key of windows) {
    if (typeof key !== "string" || key.startsWith("-")) continue;
    const data = key === "" ? first : await inspect(key);
    for (const session of data.sessions)
      for (const tab of session.tabs)
        for (const b of tab.blocks) {
          if (String(b.id) === pane && b.live === true && b.exited == null) matches.push(key);
        }
  }
  if (matches.length !== 1 || (await execute(locator, ["tern", String(pid)])) !== pane) return terminalMissing();
  await execute(tern, ["focus", pane, "--window", matches[0]!]);
  return (await execute(locator, ["Tern", "activate"])) === "ok" ? success : terminalMissing();
}

async function terminalOwner(pid: number, agent: string, execute: Run) {
  let tty = "";
  for (let i = 0; i < 16 && pid > 1; i++) {
    const info = await execute("/bin/ps", ["-p", String(pid), "-o", "ppid=,tty=,comm="]);
    const match = /^\s*(\d+)\s+(\S+)\s+(.+)$/.exec(info);
    if (!match) return;
    const name = basename(match[3]!);
    if (i === 0) {
      if (
        agent === "Codex" ? !/^codex(?:-[\w-]+)?$/i.test(name) : !/^(?:claude|claude-code|\d+\.\d+\.\d+)$/i.test(name)
      )
        return;
      if (!/^ttys\d+$/.test(match[2]!)) return;
      tty = "/dev/" + match[2];
    }
    if (match[3] === tern) return { tty, app: "Tern" as const };
    if (name === "iTermServer" && match[3]?.startsWith("/Applications/iTerm.app/"))
      return { tty, app: "iTerm" as const };
    if (name === "iTerm2" || name === "Terminal")
      return { tty, app: name === "iTerm2" ? ("iTerm" as const) : ("Terminal" as const) };
    if (/^(?:tmux|screen|sshd)/i.test(name)) return;
    pid = Number(match[1]);
  }
}

interface JumpContext {
  config: AgentConfig;
  viewing?: string | null;
  codexFile(id: string): string | undefined;
  claudeHome: string;
  openExternal(url: string): Promise<void>;
  execute?: Run;
}
async function terminal(row: SessionRow, context: JumpContext, execute: Run): Promise<JumpResult> {
  try {
    let pids: number[];
    if (row.agent === "Codex") {
      const path = context.codexFile(row.id);
      if (!path) return terminalMissing();
      const output = await execute("/usr/sbin/lsof", ["-nP", "-a", "-c", "codex", "-Fp", "--", path]);
      pids = [...new Set([...output.matchAll(/^p(\d+)$/gm)].map((match) => Number(match[1])))];
    } else {
      pids = await claudePids(context.claudeHome, row.id);
    }
    if (pids.length !== 1) return terminalMissing();
    const target = await terminalOwner(pids[0]!, row.agent, execute);
    if (!target) return terminalMissing();
    if (target.app === "Tern") return await focusTern(pids[0]!, execute);
    const result = await execute("/usr/bin/osascript", ["-e", scripts[target.app], target.tty], 15000);
    return result === "ok" ? success : terminalMissing();
  } catch {
    return terminalMissing();
  }
}

// Resolve the target exclusively from main-process state. The renderer may
// select a current row but cannot choose its URL, process, title or program.
export async function jumpSession(
  rows: SessionRow[],
  agent: unknown,
  id: unknown,
  context: JumpContext,
): Promise<JumpResult> {
  const row = rows.find((r) => r.agent === agent && r.id === id);
  if (!row || context.config.hidden.has(row.agent)) return missing("会话已更新，无法定位");
  const execute = context.execute ?? run;
  try {
    if (row.agent === "Claude Code" || (row.agent === "Codex" && (row.source === "cli" || row.source === "exec")))
      return await terminal(row, context, execute);
    if (row.agent === "Codex") {
      if (row.source !== "desktop" || !uuid.test(row.id)) return missing();
      await execute("/usr/bin/open", ["-b", "com.openai.codex", "codex://threads/" + row.id]);
      return success;
    }
    if (row.agent === "ZCode" || row.agent === "DSH") {
      if (row.agent === "ZCode" && context.viewing && context.viewing === row.id) {
        return (await execute(locator, ["ZCode", ""])) === "ok" ? success : missing();
      }
      if (!row.title || rows.some((r) => r.agent === row.agent && r.id !== row.id && r.title === row.title))
        return missing("会话标题缺失或重名，无法定位");
      const result = await execute(locator, [row.agent, row.title], 5500);
      if (result === "permission") return missing("无法定位，请检查 Agent Pet 的辅助功能权限");
      return result === "ok" ? success : missing("无法定位，请检查侧栏中是否有唯一同名会话");
    }
    const template = context.config.custom.get(row.agent)?.openUrl;
    if (!template) return missing("该 Agent 未配置跳转地址");
    await context.openExternal(linkFor(template, row.id));
    return success;
  } catch {
    return missing();
  }
}
