import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { activate, deactivate } from "../src/plugin/extension.ts";
import { listenForZCode } from "../src/shared/bridge.ts";
import type { LinkMessage } from "../src/shared/link.ts";

async function until(check: () => boolean) {
  for (let n = 0; n < 250; n++) {
    if (check()) return;
    await delay(25);
  }
  assert.fail("bridge timeout");
}
test("ZCode can start first, replay focus after restart, relay only metrics and detach", async t => {
  const home = mkdtempSync("/tmp/ap-");
  const previous = process.env.ZCODE_PET_HOME;
  process.env.ZCODE_PET_HOME = home;
  let close: (() => void) | undefined;
  t.after(() => {
    deactivate();
    close?.();
    if (previous === undefined) delete process.env.ZCODE_PET_HOME;
    else process.env.ZCODE_PET_HOME = previous;
    rmSync(home, { recursive: true, force: true });
  });
  const seen: (LinkMessage | undefined)[] = [];
  const start = () => listenForZCode(home, m => seen.push(m), () => {});
  type Context = Parameters<typeof activate>[0];
  let focus!: Parameters<Context["workbench"]["onDidChange"]>[0];
  let generate!: Parameters<Context["models"]["onDidGenerate"]>[0];
  let disposed = 0;
  const handle = { dispose() { disposed++; } };
  const ctx: Context = { log: console,
    workbench: { onDidChange(fn) { focus = fn; return handle; } },
    models: { onDidGenerate(fn) { generate = fn; return handle; } } };
  activate(ctx);
  focus({sessions:[{sessionId:"s", focused:true, isDraft:false}]});
  await delay(60);
  close = start();
  await until(() => seen.length > 0);
  assert.equal(statSync(home + "/bridge").mode & 0o777, 0o700);
  assert.deepEqual(seen[0], {type:"focus",sessionId:"s"});
  const event = {sessionId:"s", requestId:"r", phase:"final" as const, outputTokensPerSecond:42};
  generate({...event});
  await until(() => seen.length === 2);
  assert.deepEqual(seen[1], {type:"generate", ...event});
  close();
  await until(() => seen.length === 3);
  assert.equal(seen[2], undefined);
  close = start();
  await until(() => seen.length === 4);
  assert.deepEqual(seen[3], seen[0]);
  focus({sessions:[]});
  await until(() => seen.length === 5);
  assert.deepEqual(seen[4], {type:"focus",sessionId:null});
  deactivate();
  await until(() => seen.length === 6);
  assert.equal(disposed, 2);
  activate(ctx);
  focus({sessions:[{sessionId:"draft", focused:true, isDraft:true}]});
  await until(() => seen.length === 7);
  assert.deepEqual(seen[6], {type:"focus", sessionId:null});
});
