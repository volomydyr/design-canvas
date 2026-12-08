/**
 * The exploration's time until the first result (explore-estimate.mjs): measured steps, and an offer that never promises a first
 * result past the limit.
 *
 *   node --test tool/tests/explore-estimate.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";

import { ROUND_LIMIT_MINUTES, STEP_MINUTES, estimateMinutes, estimateText, firstPartMinutes, laterPartMinutes, pagesPerPart, roundsChoice } from "../explore-estimate.mjs";

test("the first part of 4 pages in 3 directions comes to the measured run's time", () => {
  /* Measured 2026-11-30: planning every page 7, the main page's builders 5.5, side by side under 1, its round 1.3: 14.5 in all. */
  assert.equal(firstPartMinutes({ pages: 4, directions: 3 }), 13, "only the main page is planned before the first go");
  assert.equal(laterPartMinutes({ pages: 1, directions: 3 }), 8, "each later page's part measured 7 to 8");
});

test("past the limit, the reviewer is asked: in parts or everything at once, each with its time", () => {
  const choice = roundsChoice({ pages: 4, directions: 4 });
  assert.equal(choice.fits, false);
  assert.equal(choice.rounds, "parts");
  assert.equal(choice.answers.length, 2);
  assert.match(choice.answers[0], /^Everything at once \(about \d+ min, estimated, not measured yet\)$/);
  assert.equal(choice.answers[1], choice.line);
  assert.match(choice.line, /^In parts: the main page first \(about \d+ min(, estimated)?\), then /);
  assert.equal(choice.pagesPerRound, pagesPerPart({ pages: 4, directions: 4 }));
  const text = estimateText({ pages: 4, directions: 4 });
  assert.match(text, /Add one question to the one early question/);
  assert.match(text, /"pagesPerRound": \d/);
});

test("a later part holds the most pages that keep it within the limit, at least one", () => {
  const fast = { ...STEP_MINUTES };
  assert.equal(pagesPerPart({ pages: 9, directions: 3, limit: 1000, measuredOnly: false }), 8);
  assert.equal(pagesPerPart({ pages: 9, directions: 3, limit: 1000 }), 1, "only a measured part size is offered");
  assert.equal(pagesPerPart({ pages: 9, directions: 3, limit: 1 }), 1);
  for (let k = 1; k <= pagesPerPart({ pages: 9, directions: 3 }); k += 1) if (k > 1) assert.ok(laterPartMinutes({ pages: k, directions: 3 }) <= ROUND_LIMIT_MINUTES);
  assert.deepEqual(fast, STEP_MINUTES);
});

test("a first part past the limit is said with its honest time and what takes it", () => {
  const first = firstPartMinutes({ pages: 4, directions: 4 });
  const text = estimateText({ pages: 4, directions: 4 });
  if (first > ROUND_LIMIT_MINUTES) assert.match(text, new RegExp(`first part is past the limit too, about ${first} min`));
});

test("one page is never split and never called within the limit when it is not", () => {
  const text = estimateText({ pages: 1, directions: 3 });
  assert.match(text, /"rounds": "all"/);
  if (estimateMinutes({ pages: 1, directions: 3 }) > ROUND_LIMIT_MINUTES) assert.match(text, /past the 20-minute limit/);
  else assert.match(text, /within the 20-minute limit/);
});
