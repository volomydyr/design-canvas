/**
 * The record of failed captures (`capture-gates.mjs`): each failed frame's reason is kept until the frame passes, and a frame on
 * the record is said in one line, with the command that retakes exactly the frames on it, by every entry that would call the
 * canvas ready (`oldPictureLine`).
 *
 *   node --test tool/tests/old-picture-record.test.mjs
 *
 * A scratch folder: no app, no browser.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { oldPictureLine, readRun, recordRun } from "../capture-gates.mjs";

const made = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const scratch = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "canvas-old-picture-"));
  made.push(dir);
  return dir;
};

test("readRun: no record is no failed frame and no reason; a record written before reasons existed reads with none", () => {
  const dir = scratch();
  assert.deepEqual(readRun(dir, "main"), { failed: [], why: {} });
  recordRun(dir, "main", { captured: ["a"], failed: ["a"] });
  assert.deepEqual(readRun(dir, "main").why, {});
  assert.deepEqual(readRun(dir, "main").failed, ["a"]);
});

test("recordRun: a reason is kept while its frame stays owed, replaced when it fails again, dropped once it passes", () => {
  const dir = scratch();
  recordRun(dir, "main", { captured: ["a", "b", "c"], failed: ["a", "b"], why: { a: "claim \"Saved\" not found", b: "the step could not press Save", c: "never failed" } });
  assert.deepEqual(readRun(dir, "main").why, { a: "claim \"Saved\" not found", b: "the step could not press Save" }, "only frames that failed carry a reason");
  /* A run that does not take a frame leaves its reason; one that fails it again with a new reason replaces it; one with none keeps it. */
  recordRun(dir, "main", { captured: ["b"], failed: ["b"], why: { b: "the page answered 500" } });
  assert.deepEqual(readRun(dir, "main").why, { a: "claim \"Saved\" not found", b: "the page answered 500" });
  recordRun(dir, "main", { captured: ["a"], failed: ["a"] });
  assert.equal(readRun(dir, "main").why.a, "claim \"Saved\" not found");
  /* Passing takes the frame and its reason off the record. */
  recordRun(dir, "main", { captured: ["a"], failed: [] });
  assert.deepEqual(readRun(dir, "main"), { ...readRun(dir, "main"), failed: ["b"], why: { b: "the page answered 500" } });
});

test("oldPictureLine: the declared frames on the record, with their reasons and the command that retakes exactly them; none is null", () => {
  const run = { failed: ["list", "gone", "detail"], why: { list: "claim \"Saved\" not found" } };
  const line = oldPictureLine({ run, declared: new Set(["home", "list", "detail"]), slug: "tasks" });
  assert.match(
    line,
    /^2 frame\(s\) failed their last capture and still show the picture from before it, so the canvas is not ready: list \(claim "Saved" not found\), detail\. Fix what failed, then retake exactly them: node \S*tool\/round\.mjs --canvas tasks --only list,detail$/,
  );
  assert.doesNotMatch(line, /\n/);
  assert.doesNotMatch(line, /gone/, "a frame no longer declared is not owed");
  assert.equal(oldPictureLine({ run: { failed: ["gone"], why: {} }, declared: new Set(["home"]), slug: "tasks" }), null);
  const many = oldPictureLine({ run: { failed: Array.from({ length: 12 }, (_, at) => `f${at}`), why: {} }, declared: new Set(Array.from({ length: 12 }, (_, at) => `f${at}`)), slug: "x" });
  assert.match(many, /f9, and 2 more\. .*--only f0,f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11$/, "the names are capped, the command takes every one");
});
