/**
 * A question in a note's current words is answered before the note is marked worked, like a question in an earlier round
 * (`unansweredQuestions`).
 *
 *   node --test tool/tests/current-question.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";

test("a question in the current words waits for an answer; a plain change request and an answered one do not", async () => {
  const { unansweredQuestions } = await import("../comment-integrity.mjs");
  assert.deepEqual(unansweredQuestions({ id: "c1", note: "Why is the list empty? Make it show the last task." }), [
    { round: 1, question: "Why is the list empty?" },
  ]);
  assert.deepEqual(unansweredQuestions({ id: "c2", note: "Make the button teal." }), []);
  assert.deepEqual(unansweredQuestions({ id: "c3", note: "Why is the list empty?", answer: "The filter hides done tasks." }), []);
  assert.deepEqual(
    unansweredQuestions({ id: "c4", note: "Still empty?", history: [{ note: "Why is the list empty?", answer: "The filter." }] }),
    [{ round: 2, question: "Still empty?" }],
  );
});
