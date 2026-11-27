/**
 * The wait for an option drawn into a plain app's screen before its frame is judged (option-mark.mjs).
 *
 *   node --test tool/tests/option-mark.test.mjs
 *
 * What these tests prove:
 *   - The check waits for the option's own mark before it runs.
 *   - A frame whose option came out empty is checked once more after a short wait, and passes when the option arrived late.
 *   - Any other finding fails at once, with no second check.
 *   - A frame that names no option mark is not waited for.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { checkWhenDrawn, waitForOptionMark } from "../option-mark.mjs";

const SCREEN = { expectSelector: '[data-explore-state="main/budget/1-ledger:default"]:not(:empty)' };
const EMPTY = 'design-canvas/project/explore/main/budget/1-ledger.js: state "default": the canvas runtime put nothing where the map\'s "at" points, so the option drew nothing on this frame';

/** A page stand-in: the mark arrives after `markAfter` waits; every wait is recorded. */
function fakePage({ markAfter = 0 } = {}) {
  const seen = [];
  let waits = 0;
  return {
    seen,
    waitForSelector: async (selector, options) => {
      seen.push(["mark", selector, options.timeout]);
      waits += 1;
      if (waits <= markAfter) throw new Error("timeout");
    },
    waitForTimeout: async (ms) => seen.push(["pause", ms]),
  };
}

test("the check waits for the option's mark before it runs", async () => {
  const page = fakePage();
  const order = [];
  const result = await checkWhenDrawn(page, SCREEN, async () => {
    order.push(page.seen.length);
    return [];
  });
  assert.deepEqual(result, []);
  assert.equal(page.seen[0][0], "mark");
  assert.equal(page.seen[0][1], SCREEN.expectSelector);
  assert.deepEqual(order, [1], "one check, after the wait for the mark");
});

test("an option drawn late is checked once more and passes", async () => {
  const page = fakePage({ markAfter: 1 });
  let calls = 0;
  const result = await checkWhenDrawn(page, SCREEN, async () => (++calls === 1 ? [EMPTY] : []), { retryMs: 5, timeout: 10 });
  assert.deepEqual(result, []);
  assert.equal(calls, 2);
  assert.deepEqual(page.seen.map((one) => one[0]), ["mark", "pause", "mark"]);
});

test("an option still empty on its second check fails with the check's own line", async () => {
  const page = fakePage();
  let calls = 0;
  const result = await checkWhenDrawn(page, SCREEN, async () => {
    calls += 1;
    return [EMPTY];
  }, { retryMs: 5, timeout: 10 });
  assert.deepEqual(result, [EMPTY]);
  assert.equal(calls, 2, "checked twice, never more");
});

test("another finding fails at once, and a frame with no option mark is not waited for", async () => {
  const page = fakePage();
  let calls = 0;
  const other = "design-canvas/project/explore/main/budget/1-ledger.js: draws over the whole screen instead of inside it";
  assert.deepEqual(await checkWhenDrawn(page, SCREEN, async () => (calls++, [other])), [other]);
  assert.equal(calls, 1);
  const bare = fakePage();
  assert.equal(await waitForOptionMark(bare, { expectSelector: ".budget" }), false);
  assert.equal(await waitForOptionMark(bare, {}), false);
  assert.equal(bare.seen.length, 0);
});
