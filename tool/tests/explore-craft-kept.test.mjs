/**
 * The round's craft check measures a frame again only when its picture changed (explore-craft-kept.mjs).
 *
 *   node --test tool/tests/explore-craft-kept.test.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { craftKey, readKept, splitKept, writeKept } from "../explore-craft-kept.mjs";

const dir = mkdtempSync(path.join(tmpdir(), "canvas-craft-kept-"));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test("an unchanged picture keeps its result; a changed picture, a new frame, a failed one or new directions are measured", () => {
  const explore = path.join(dir, "explore");
  mkdirSync(explore, { recursive: true });
  writeFileSync(path.join(explore, "directions.json"), "{}");
  const key = craftKey(explore);
  const frames = ["a", "b", "c", "d"].map((id) => ({ id }));
  const shots = [
    { screenId: "a", hash: "1" },
    { screenId: "b", hash: "2" },
    { screenId: "d", hash: "4" },
  ];
  writeKept(dir, { key, shots, results: { a: { refusals: [] }, b: { refusals: [] }, d: { problem: "could not open" } } });
  const now = [
    { screenId: "a", hash: "1" },
    { screenId: "b", hash: "2b" },
    { screenId: "c", hash: "3" },
    { screenId: "d", hash: "4" },
  ];
  const { measure, reused } = splitKept({ frames, shots: now, kept: readKept(dir), key });
  assert.deepEqual(Object.keys(reused), ["a"]);
  assert.deepEqual(measure.map((one) => one.id), ["b", "c", "d"]);

  writeFileSync(path.join(explore, "directions.json"), '{"changed":true}');
  const after = splitKept({ frames, shots: now, kept: readKept(dir), key: craftKey(explore) });
  assert.equal(after.measure.length, 4, "a change of the directions measures every frame again");
});
