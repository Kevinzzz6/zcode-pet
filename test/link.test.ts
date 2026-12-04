import assert from "node:assert/strict";
import { test } from "node:test";
import { createLineReader, encodeLink, LINK_LINE_MAX, parseLink, TAKEOVER_DELAY_MS, TAKEOVER_EXIT, TAKEOVER_TRIES } from "../src/shared/link.ts";

const MAIN = "sess_143ad587-8312-4016-b752-befbcc65d8df";

test("link messages are one JSON line each and round-trip", () => {
  assert.equal(encodeLink({ type: "hello", v: 1 }), '{"type":"hello","v":1}\n');
  const messages = [
    { type: "hello", v: 3 },
    { type: "focus", sessionId: null },
    { type: "focus", sessionId: MAIN },
    { type: "generate", sessionId: MAIN, phase: "streaming", outputTokensPerSecond: 48.3 },
    { type: "generate", sessionId: MAIN, phase: "final", outputTokensPerSecond: 0 },
  ] as const;
  for (const message of messages) assert.deepEqual(parseLink(encodeLink(message).trimEnd()), message);
});

test("only messages this version knows are read", () => {
  assert.deepEqual(parseLink('{"type":"hello","v":1,"extra":true}'), { type: "hello", v: 1 }, "extra fields are dropped");
  assert.deepEqual(parseLink('{"type":"focus","sessionId":null}'), { type: "focus", sessionId: null });
  for (const bad of [
    null, [], 42,
    {}, { type: "hello" }, { type: "hello", v: "1" },
    { type: "focus" }, { type: "focus", sessionId: "" }, { type: "focus", sessionId: 7 }, { type: "focus", sessionId: "x".repeat(201) },
    { type: "generate", sessionId: MAIN, phase: "streaming" },
    { type: "generate", sessionId: MAIN, phase: "racing", outputTokensPerSecond: 1 },
    { type: "generate", sessionId: "", phase: "streaming", outputTokensPerSecond: 1 },
    { type: "generate", sessionId: MAIN, phase: "streaming", outputTokensPerSecond: -1 },
    { type: "generate", sessionId: MAIN, phase: "streaming", outputTokensPerSecond: "48" },
    { type: "generate", sessionId: MAIN, phase: "streaming", outputTokensPerSecond: Number.NaN },
    { type: "generate", sessionId: MAIN, phase: "streaming", outputTokensPerSecond: Number.POSITIVE_INFINITY },
    { type: "other" },
  ]) {
    const text = JSON.stringify(bad);
    assert.equal(parseLink(text), null, text);
  }
  assert.equal(parseLink("hello"), null, "not JSON at all");
  assert.equal(parseLink('{"type":"hello"'), null);
  assert.equal(parseLink(`{"type":"focus","sessionId":"${"x".repeat(LINK_LINE_MAX)}"}`), null, "a line past the limit is not read");
});

test("a generate message carries final fields when they are plausible, and drops the rest", () => {
  const full = {
    type: "generate", sessionId: MAIN, phase: "final", outputTokensPerSecond: 48.3,
    requestId: "req_1", outputTokens: 400, timeToFirstTokenMs: 900,
  };
  assert.deepEqual(parseLink(JSON.stringify(full)), full);
  assert.deepEqual(parseLink(JSON.stringify({ ...full, workspace: "/Users/dev/zcode-pet", model: "provider/model-x" })), full, "an older extension's workspace and model are not kept");
  const generate = (fields: Record<string, unknown>) => {
    const parsed = parseLink(JSON.stringify(fields));
    assert.ok(parsed && parsed.type === "generate", JSON.stringify(fields));
    return parsed;
  };
  assert.deepEqual(generate({ ...full, requestId: "", outputTokens: -1, timeToFirstTokenMs: "900" }), {
    type: "generate", sessionId: MAIN, phase: "final", outputTokensPerSecond: 48.3,
  }, "empty and wrongly typed optional fields are left out");
  assert.equal(generate({ ...full, requestId: "r".repeat(201) }).requestId, undefined, "ids keep their 200 character limit");
  assert.equal(generate({ ...full, outputTokens: 0 }).outputTokens, 0, "zero tokens is a number the reader may need");
});

test("the takeover exit and its retry outlast a standalone holder's handover", () => {
  assert.equal(TAKEOVER_EXIT, 75);
  assert.equal(TAKEOVER_TRIES, 5);
  assert.ok(TAKEOVER_DELAY_MS > 500, "the extension waits longer than main.ts's 500 ms handover");
});

test("a line split over chunks is joined; empty lines are skipped", () => {
  const lines: string[] = [];
  const read = createLineReader((line) => lines.push(line));
  read("hel");
  read("lo\n\nwor");
  assert.deepEqual(lines, ["hello"]);
  read("ld\npart");
  assert.deepEqual(lines, ["hello", "world"], "a trailing fragment waits for its newline");
  read("ial\n");
  assert.deepEqual(lines, ["hello", "world", "partial"]);
  read("one\ntwo\nthree\n");
  assert.deepEqual(lines.slice(3), ["one", "two", "three"]);
});

test("a line longer than the limit is dropped whole, not delivered in pieces", () => {
  const lines: string[] = [];
  const read = createLineReader((line) => lines.push(line));
  read("x".repeat(LINK_LINE_MAX + 1));
  read("tail\nnext\n");
  assert.deepEqual(lines, ["next"], "the overlong line and its tail are dropped; the line after it is read");
  read("y".repeat(LINK_LINE_MAX));
  read("\nshort\n");
  assert.deepEqual(lines, ["next", "y".repeat(LINK_LINE_MAX), "short"], "a line exactly at the limit is still read");
});
