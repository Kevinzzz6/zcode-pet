import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createInbox } from "../src/app/inbox.ts";

const home = () => mkdtempSync(join(tmpdir(), "zc-pet-inbox-"));

test("open marks the app alive and starts from an empty inbox", () => {
  const dir = home();
  mkdirSync(join(dir, "inbox"), { recursive: true });
  writeFileSync(join(dir, "inbox", "stale.json"), '{"old":true}');
  const inbox = createInbox(dir, () => {});
  inbox.open(4321);
  assert.equal(readFileSync(join(dir, "alive"), "utf8"), "4321");
  assert.deepEqual(readdirSync(join(dir, "inbox")), [], "a payload from a previous run is gone");
});

test("drain hands over complete payloads in file-name order and deletes them", () => {
  const dir = home();
  const inbox = createInbox(dir, () => {});
  inbox.open(1);
  const box = join(dir, "inbox");
  writeFileSync(join(box, "b.json"), '{"n":2}');
  writeFileSync(join(box, "a.json"), '{"n":1}');
  writeFileSync(join(box, "c.json"), '{"n":3}');
  writeFileSync(join(box, "d.tmp"), '{"n":4}');
  const got: unknown[] = [];
  inbox.drain((payload) => got.push(payload));
  assert.deepEqual(got, [{ n: 1 }, { n: 2 }, { n: 3 }], "oldest first; a .tmp is not complete yet");
  assert.deepEqual(readdirSync(box), ["d.tmp"], "read payloads are deleted");
  const again: unknown[] = [];
  inbox.drain((payload) => again.push(payload));
  assert.deepEqual(again, [], "nothing is handed over twice");
});

test("a payload that is not JSON is dropped, and the next one still arrives", () => {
  const dir = home();
  const inbox = createInbox(dir, () => {});
  inbox.open(1);
  const box = join(dir, "inbox");
  writeFileSync(join(box, "a.json"), "{ not json");
  writeFileSync(join(box, "b.json"), "");
  writeFileSync(join(box, "c.json"), '{"ok":true}');
  const got: unknown[] = [];
  inbox.drain((payload) => got.push(payload));
  assert.deepEqual(got, [{ ok: true }]);
  assert.deepEqual(readdirSync(box), [], "bad and empty files are deleted too");
});

test("a backlog is read up to the limit and cleared", () => {
  const dir = home();
  const inbox = createInbox(dir, () => {});
  inbox.open(1);
  const box = join(dir, "inbox");
  for (let i = 0; i < 70; i++) writeFileSync(join(box, `${String(i).padStart(2, "0")}.json`), JSON.stringify({ i }));
  let count = 0;
  inbox.drain(() => count++);
  assert.equal(count, 64, "only the oldest 64 are read: more is a stale backlog");
  assert.deepEqual(readdirSync(box), [], "the whole backlog is dropped, not kept for the next poll");
});

test("draining a home without an inbox is not an error", () => {
  const dir = home();
  const inbox = createInbox(dir, () => assert.fail("nothing to log"));
  inbox.drain(() => assert.fail("no payloads"));
});

test("close stops the hook script writing and empties the inbox", () => {
  const dir = home();
  const inbox = createInbox(dir, () => {});
  inbox.open(7);
  writeFileSync(join(dir, "inbox", "a.json"), "{}");
  inbox.close();
  assert.equal(existsSync(join(dir, "alive")), false);
  assert.equal(existsSync(join(dir, "inbox")), false, "the inbox goes with the marker");
});
