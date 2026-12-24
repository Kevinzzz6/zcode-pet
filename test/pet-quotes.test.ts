import assert from "node:assert/strict";
import { test } from "node:test";
import { RUNNING_LINES, runningWord } from "../src/app/pet-quotes.ts";

test("while conversations run she says a word for it: drawn when the work begins and kept until it ends", () => {
  assert.equal(runningWord(false, null), null, "nothing runs, nothing is said");
  const word = runningWord(true, null, () => 0);
  assert.equal(word?.text, RUNNING_LINES[0]);
  assert.equal(runningWord(true, word, () => 0.9), word, "the same word for as long as the work goes on, whatever would be drawn");
  assert.equal(runningWord(false, word), null, "the work over, the word goes");
  assert.notEqual(runningWord(true, null, () => 0.9), word, "a new stretch of work draws afresh");
});

test("every word for her work can be drawn, and each is short enough to stay on one row above the panel", () => {
  const drawn = RUNNING_LINES.map((_, index) => runningWord(true, null, () => (index + 0.5) / RUNNING_LINES.length)?.text);
  assert.deepEqual(drawn, [...RUNNING_LINES]);
  assert.equal(new Set(RUNNING_LINES).size, RUNNING_LINES.length, "no word twice");
  for (const word of RUNNING_LINES) {
    assert.ok(word.length <= 4, `${word} is longer than four characters`);
    assert.equal(word.trim(), word);
  }
});
