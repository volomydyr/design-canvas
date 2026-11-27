/**
 * A frame taken from another app (`app`, a name in settings `apps`) is drawn by code this project does not hold, so its stamp
 * never moves: a picture of it that changed is what says it changed (`foreign` in `nextWaiting`).
 *
 *   node --test tool/tests/foreign-changed.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { classifyFrames, nextWaiting } from "../new-frames.mjs";

const GLOBALS = { "app/globals.css": "g1", "tailwind.config.ts": "t1" };
const shot = (screenId, hash, decl = "d") => ({ screenId, hash, stamp: { decl, sources: GLOBALS, product: GLOBALS } });
const run = (before, after, foreign) =>
  nextWaiting({ waiting: {}, frames: classifyFrames({ before, after }), before, after, declared: new Set(after.map((one) => one.screenId)), viewed: true, foreign });

test("a frame from another app whose picture changed waits as changed; one whose picture is the same does not", () => {
  const before = [shot("board-1", "a"), shot("board-2", "b"), shot("local", "c")];
  const after = [shot("board-1", "a2"), shot("board-2", "b"), shot("local", "c2")];
  assert.deepEqual(run(before, after, new Set(["board-1", "board-2"])), { "board-1": "changed" });
});

test("many frames from another app that changed are each marked: no shared code file ties them together", () => {
  const ids = Array.from({ length: 8 }, (_, at) => `board-${at + 1}`);
  const next = run(ids.map((id) => shot(id, `${id}-a`)), ids.map((id) => shot(id, `${id}-b`)), new Set(ids));
  assert.deepEqual(Object.keys(next).sort(), [...ids].sort());
});

test("a frame from another app redeclared (its declaration changed) is not marked", () => {
  assert.deepEqual(run([shot("board-1", "a", "d1")], [shot("board-1", "a2", "d2")], new Set(["board-1"])), {});
});
