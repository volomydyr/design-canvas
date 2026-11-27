/**
 * An earlier picture is only ever one the reviewer saw (previous-pictures.mjs `keepPrevious`, its `viewedAt`).
 *
 *   node --test tool/tests/previous-first-visit.test.mjs
 *
 * What these tests prove:
 *   - Before the reviewer's first visit (`viewedAt` null), a retaken frame keeps no earlier picture, and a record left from that
 *     time is dropped with its file.
 *   - After the first visit, a changed frame keeps the picture it replaced; a record kept before the visit is dropped.
 *   - Left out, the visit is not judged (the record behaves as before).
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { keepPrevious, previousDir, readPrevious } from "../previous-pictures.mjs";

const made = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const canvas = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "previous-first-visit-"));
  made.push(dir);
  return path.join(dir, "design-canvas");
};
const bytes = (text) => Buffer.from(text);
const run = (canvasDir, extra = {}, now = new Date("2026-11-20T10:00:00Z")) =>
  keepPrevious({
    canvasDir,
    slug: "main",
    inputs: new Map([["home", { before: bytes("an early failed picture"), after: bytes("the picture the reviewer will see"), size: { w: 402, h: 874 } }]]),
    measured: [{ id: "home", status: "changed", areas: [{ x: 0, y: 0, w: 10, h: 10 }] }],
    ...extra,
    now,
  });

test("before the first visit a retaken frame keeps no earlier picture, and an old record is dropped", () => {
  const canvasDir = canvas();
  const out = run(canvasDir, { viewedAt: null });
  assert.deepEqual(out.set, []);
  assert.deepEqual(readPrevious(canvasDir, "main").frames, {});
  assert.equal(existsSync(path.join(previousDir(canvasDir, "main"), "home.webp")), false);

  /* A record written before this rule, while the canvas was still being built. */
  mkdirSync(previousDir(canvasDir, "main"), { recursive: true });
  writeFileSync(path.join(previousDir(canvasDir, "main"), "index.json"), JSON.stringify({ frames: { home: { hash: "a", current: "b", w: 1, h: 1, at: "2026-11-20T09:00:00Z" } } }));
  writeFileSync(path.join(previousDir(canvasDir, "main"), "home.webp"), "x");
  const dropped = run(canvasDir, { viewedAt: null, inputs: new Map() });
  assert.deepEqual(dropped.removed, ["home"]);
  assert.deepEqual(readPrevious(canvasDir, "main").frames, {});
  assert.equal(existsSync(path.join(previousDir(canvasDir, "main"), "home.webp")), false, "its file goes with it");
});

test("after the first visit a changed frame keeps the picture it replaced; a record from before the visit is dropped", () => {
  const canvasDir = canvas();
  mkdirSync(previousDir(canvasDir, "main"), { recursive: true });
  writeFileSync(path.join(previousDir(canvasDir, "main"), "index.json"), JSON.stringify({ frames: { other: { hash: "a", current: "b", w: 1, h: 1, at: "2026-11-20T08:00:00Z" } } }));
  const out = run(canvasDir, { viewedAt: "2026-11-20T09:00:00Z" });
  assert.deepEqual(out.set, ["home"]);
  assert.deepEqual(out.removed, ["other"], "kept while the canvas was being built, before the reviewer saw anything");
  assert.deepEqual(Object.keys(readPrevious(canvasDir, "main").frames), ["home"]);
});

test("left out, the visit is not judged", () => {
  const canvasDir = canvas();
  assert.deepEqual(run(canvasDir).set, ["home"]);
});
