import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../plugins/zcode-pet/hooks/note.sh", import.meta.url));
/** The hook is a POSIX shell script, run with sh: the pet runs on macOS, which has it. */
const needsSh = { skip: process.platform === "win32" ? "needs sh" : false };
/** Above any real pid, so kill -0 has nothing to find. */
const DEAD_PID = 999_999_999;
const PAYLOAD = '{"hook_event_name":"PermissionRequest","session_id":"sess_1","tool_name":"Bash","tool_use_id":"toolu_1","requestId":"perm_1"}\n';

const home = () => mkdtempSync(join(tmpdir(), "zc-pet-note-"));
const inbox = (dir: string) => (existsSync(join(dir, "inbox")) ? readdirSync(join(dir, "inbox")) : []);
const note = (dir: string, input: string) => spawnSync("sh", [script], { input, encoding: "utf8", env: { ...process.env, ZCODE_PET_HOME: dir } });

test("without a live app the hook reads its input, writes nothing and exits 0", needsSh, () => {
  const dir = home();
  const missing = note(dir, PAYLOAD);
  assert.equal(missing.status, 0);
  assert.equal(missing.stdout, "");
  assert.deepEqual(inbox(dir), [], "no alive file: nothing is written");

  writeFileSync(join(dir, "alive"), String(DEAD_PID));
  const dead = note(dir, PAYLOAD);
  assert.equal(dead.status, 0);
  assert.equal(dead.stdout, "");
  assert.deepEqual(inbox(dir), [], "a pid that is not alive is not the app");

  mkdirSync(join(dir, "inbox"));
  writeFileSync(join(dir, "inbox", "old.json"), "{}");
  const gone = note(dir, PAYLOAD);
  assert.equal(gone.status, 0);
  assert.deepEqual(inbox(dir), ["old.json"], "a stale inbox is left alone");
});

test("with the app alive the hook writes the stdin payload as one complete .json", needsSh, () => {
  const dir = home();
  mkdirSync(join(dir, "inbox"));
  writeFileSync(join(dir, "alive"), String(process.pid));
  const result = note(dir, PAYLOAD);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, "");
  const files = inbox(dir);
  assert.equal(files.length, 1);
  assert.match(files[0]!, /^\d+-\d+\.json$/, "named for the second and the hook process; written as .json only when complete");
  assert.equal(readFileSync(join(dir, "inbox", files[0]!), "utf8"), PAYLOAD, "the bytes ZCode wrote, unchanged");
  assert.ok(!files.some((name) => name.endsWith(".tmp")), "no partial file is left behind");
});
