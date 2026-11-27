/**
 * Tests for the shared-change rule in `nextWaiting`: one code change that reaches many frames marks one example frame as
 * changed, and the capture is told how many frames the change reaches.
 *
 *   node --test tool/tests/shared-change.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import * as newFrames from "../new-frames.mjs";

const { classifyFrames, nextWaiting } = newFrames;
const sayShared = (groups) => newFrames.sayShared(groups);

/* A shot whose stamp lists the given files with their hashes; the picture hash follows the files, so moved code means a new picture. */
const shot = (screenId, files) => ({
  screenId,
  hash: Object.values(files).join("+"),
  stamp: { decl: "d", sources: files, product: files },
});

/* `count` frame ids, in declaration order. */
const tasks = (count) => Array.from({ length: count }, (_, at) => `task-${at + 1}`);

/* The waiting map and the shared groups after one capture from `before` to `after`, every id in `after` declared in that order. */
const run = ({ before, after, waiting = {} }) => {
  const shared = [];
  const next = nextWaiting({
    waiting,
    frames: classifyFrames({ before, after }),
    before,
    after,
    declared: new Set(after.map((one) => one.screenId)),
    viewed: true,
    shared,
  });
  return { next, shared };
};

test("eight frames whose only moved file is one common file: the first declared waits as changed, the report names the file and 8", () => {
  const ids = tasks(8);
  const before = ids.map((id) => shot(id, { "components/project/header.tsx": "h1", [`app/${id}.tsx`]: "own1" }));
  const after = ids.map((id) => shot(id, { "components/project/header.tsx": "h2", [`app/${id}.tsx`]: "own1" }));
  const { next, shared } = run({ before, after });
  assert.deepEqual(next, { "task-1": "changed" });
  /* `members`: every frame of the change, which keeps its earlier picture for hold to see before (previous-pictures.mjs). */
  assert.deepEqual(shared, [{ files: ["components/project/header.tsx"], frames: 8, example: "task-1", members: ids }]);
  assert.equal(sayShared(shared)[0], "one change (components/project/header.tsx) reaches 8 screens: marked once, on task-1");
});

test("a frame that also moved a file of its own waits as changed beside the one example", () => {
  const ids = tasks(8);
  const before = ids.map((id) => shot(id, { "components/project/header.tsx": "h1", [`app/${id}.tsx`]: "own1" }));
  const after = ids.map((id) => shot(id, { "components/project/header.tsx": "h2", [`app/${id}.tsx`]: id === "task-5" ? "own2" : "own1" }));
  const { next, shared } = run({ before, after });
  assert.deepEqual(next, { "task-1": "changed", "task-5": "changed" });
  assert.deepEqual(shared, [{ files: ["components/project/header.tsx"], frames: 7, example: "task-1", members: ids.filter((id) => id !== "task-5") }]);
});

test("three frames sharing a moved file stay under the threshold and all wait as changed", () => {
  const ids = tasks(3);
  const before = ids.map((id) => shot(id, { "components/project/header.tsx": "h1", [`app/${id}.tsx`]: "own1" }));
  const after = ids.map((id) => shot(id, { "components/project/header.tsx": "h2", [`app/${id}.tsx`]: "own1" }));
  const { next, shared } = run({ before, after });
  assert.deepEqual(next, { "task-1": "changed", "task-2": "changed", "task-3": "changed" });
  assert.deepEqual(shared, []);
});

test("a group in which a frame already waits as new gets no extra changed mark", () => {
  const ids = tasks(8);
  const before = ids.map((id) => shot(id, { "components/project/header.tsx": "h1", [`app/${id}.tsx`]: "own1" }));
  const after = ids.map((id) => shot(id, { "components/project/header.tsx": "h2", [`app/${id}.tsx`]: "own1" }));
  const { next, shared } = run({ before, after, waiting: { "task-3": "new" } });
  assert.deepEqual(next, { "task-3": "new" });
  assert.deepEqual(shared, [{ files: ["components/project/header.tsx"], frames: 8, example: "task-3", members: ids }]);
});
