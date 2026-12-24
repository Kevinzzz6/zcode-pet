import { lstatSync, readFileSync, writeFileSync, renameSync, unlinkSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { parseAgents } from "./agent-config.ts";
import type { AgentDocument } from "../shared/preferences.ts";
import { parsePetPatch, type PetSpec } from "../shared/pet.ts";
import { paths, writeSpec } from "./home.ts";

const revision = (text: string) => createHash("sha256").update(text).digest("hex");
function read(file: string) {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > 524288) throw Error("配置文件类型或大小有误");
  const text = readFileSync(file, "utf8");
  const value = JSON.parse(text);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("请检查配置文件");
  return { value, revision: revision(text) };
}
export function readDocument(file: string) {
  const { value, revision } = read(file);
  parseAgents(value);
  return { agents: value as AgentDocument, revision };
}
export function saveDocument(file: string, expected: string, doc: unknown) {
  const previous = read(file);
  if (expected !== previous.revision) throw Error("配置已在外部修改，请重新载入后再保存");
  parseAgents(doc);
  const body = JSON.stringify({ ...previous.value, ...(doc as object) }, null, 2) + "\n";
  if (Buffer.byteLength(body) > 524288) throw Error("配置文件过大");
  const tmp = file + "." + randomUUID() + ".tmp";
  try {
    writeFileSync(tmp, body, { flag: "wx", mode: 0o600 });
    if (read(file).revision !== expected) throw Error("配置已在外部修改，请重新载入后再保存");
    renameSync(tmp, file);
  } finally {
    try {
      unlinkSync(tmp);
    } catch {
      /* already renamed */
    }
  }
}
export function saveGeneral(home: string, raw: unknown, rules = false) {
  const file = paths.config(home);
  if (lstatSync(file, { throwIfNoEntry: false })) read(file);
  const patch = rules ? ({ reminders: raw } as PetSpec) : parsePetPatch(raw);
  if ("desktop" in patch) throw Error("独立版仅支持桌面模式");
  writeSpec(home, patch);
  return patch;
}
