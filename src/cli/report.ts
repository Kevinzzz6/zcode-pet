// Pipe one JSON object into the reporter. Keep IDs out of file paths, and
// atomically publish a complete snapshot even if several agents write at once.
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseAgents, snapshot } from "../app/agent-config.ts";
import { petHome } from "../app/home.ts";

async function report() {
  const name = process.argv[2];
  if (!name) throw Error("请指定 Agent 名称");
  const home = petHome();
  const agent = parseAgents(JSON.parse(readFileSync(join(home, "agents.json"), "utf8"))).custom.get(name);
  if (!agent) throw Error("请先在 agents.json 中启用该 Agent");
  let input = "";
  for await (const chunk of process.stdin.setEncoding("utf8")) {
    input += chunk;
    if (Buffer.byteLength(input) > 16384) throw Error("消息过长");
  }
  const data = JSON.parse(input);
  const now = Date.now();
  const item = snapshot(agent, { ...data, at: data?.at ?? now }, now);
  if (!item) throw Error("请检查 id、status 和 at");
  const { id, status, at, actions, title } = item.row;
  const dir = join(home, "agents", name);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const key = createHash("sha256").update(id).digest("hex");
  const dest = join(dir, key + ".json");
  const tmp = dest + "." + randomUUID() + ".tmp";
  const output = JSON.stringify({ id, status: item.failed ? "failed" : status, at, actions, title, tps: item.speed }) + "\n";
  writeFileSync(tmp, output, { mode: 0o600, flag: "wx" });
  try {
    renameSync(tmp, dest);
  } catch (error) {
    unlinkSync(tmp);
    throw error;
  }
}
report().catch((error: unknown) => {
  console.error(
    error instanceof Error && !("code" in error) && !(error instanceof SyntaxError)
      ? error.message
      : "上报失败，请检查配置和输入格式",
  );
  process.exitCode = 1;
});
