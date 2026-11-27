/**
 * Tests for the line a round prints before its live pass and its capture: how many frames it will retake, how long that takes
 * by the times this canvas has measured, which changed files reach the most frames, and the line a long retake adds for the
 * reviewer while the round goes on (`round-prints.mjs`, `filesByReach` in recapture.mjs).
 *
 *   node --test tool/tests/retake-count.test.mjs
 *
 * Pure functions and a scratch folder: no app, no browser.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { codeHash } from "../live-pass.mjs";
import { fileStamp, filesByReach, staleFrames } from "../recapture.mjs";
import {
  durationWords,
  FIRST_ESTIMATE,
  KEPT_TIMES,
  liveToOpen,
  LONG_RETAKE_SECONDS,
  longRetakeLine,
  perFrame,
  readRoundTimes,
  recordRoundTimes,
  retakeEstimate,
  retakeLine,
  retakeReasons,
  roundTimesFile,
} from "../round-prints.mjs";

const made = [];
const scratch = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "canvas-retake-count-"));
  made.push(dir);
  return dir;
};
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const write = (root, rel, text) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), text);
};

/* ------------------------------------------------------------------ which changed files reach which frames */

test("filesByReach: each changed file with the frames it reaches, the widest first, ties by name", () => {
  const stale = [
    { id: "a", files: ["app/globals.css", "components/hero.tsx"], why: "edited" },
    { id: "b", files: ["app/globals.css"], why: "edited" },
    { id: "c", files: ["app/globals.css", "components/badge.tsx"], why: "edited" },
    { id: "d", files: [], why: "declaration" },
    { id: "e", files: [], why: "no picture" },
  ];
  assert.deepEqual(filesByReach(stale), [
    { file: "app/globals.css", frames: ["a", "b", "c"] },
    { file: "components/badge.tsx", frames: ["c"] },
    { file: "components/hero.tsx", frames: ["a"] },
  ]);
  /* Limited to the frames a round retakes: a frame it does not take reaches nothing here. */
  assert.deepEqual(filesByReach(stale, ["a", "b"]), [
    { file: "app/globals.css", frames: ["a", "b"] },
    { file: "components/hero.tsx", frames: ["a"] },
  ]);
});

test("a changed global stylesheet reaches every frame stamped with it, so it heads the list", () => {
  const root = scratch();
  write(root, "app/globals.css", "body { color: black; }\n");
  write(root, "components/hero.tsx", "export const Hero = () => null;\n");
  const ids = ["one", "two", "three", "four"];
  const shots = ids.map((id) => ({
    screenId: id,
    stamp: {
      decl: "d",
      sources: Object.fromEntries(
        ["app/globals.css", ...(id === "one" ? ["components/hero.tsx"] : [])].map((rel) => [rel, fileStamp(root, rel)]),
      ),
    },
  }));
  write(root, "app/globals.css", "body { color: navy; }\n");
  write(root, "components/hero.tsx", "export const Hero = () => 1;\n");
  const { stale } = staleFrames({ frames: ids.map((id) => ({ id })), shots, hashOf: (rel) => fileStamp(root, rel), root });
  const reach = filesByReach(stale);
  assert.equal(reach[0].file, "app/globals.css");
  assert.deepEqual(reach[0].frames, ids);
  assert.deepEqual(reach[1], { file: "components/hero.tsx", frames: ["one"] });
});

test("retakeReasons: the files by reach, then the frames retaken for their declaration, for having no picture, and for anything else", () => {
  const stale = [
    { id: "a", files: ["app/globals.css"], why: "edited" },
    { id: "b", files: [], why: "declaration" },
    { id: "c", files: [], why: "no picture" },
    { id: "z", files: ["app/globals.css"], why: "edited" },
  ];
  /* "f" is in the plan but not out of date by its stamp: a frame that failed last time, or one brought along with another. */
  assert.deepEqual(retakeReasons({ planned: ["a", "b", "c", "f"], stale }), {
    reach: [{ file: "app/globals.css", frames: ["a"] }],
    declaration: 1,
    noPicture: 1,
    other: 1,
  });
});

/* ------------------------------------------------------------------ which frames the live pass will open */

test("liveToOpen: a planned frame whose proven files are unchanged is left alone; a changed file, no proof, or no file list opens it", () => {
  const hashes = { "app/globals.css": "aaaa", "components/hero.tsx": "bbbb" };
  const hashOf = (rel) => hashes[rel] ?? "missing";
  const files = ["app/globals.css", "components/hero.tsx"];
  const memory = {
    frames: {
      kept: { inputs: "i", code: codeHash(files, hashOf), closure: "k1" },
      gone: { inputs: "i", code: codeHash(files, hashOf), closure: "nowhere" },
    },
    closures: { k1: files },
  };
  assert.deepEqual(liveToOpen({ planned: ["kept", "never", "gone"], memory, hashOf }), ["never", "gone"]);
  /* The global stylesheet changes: every proof that listed it is spent. */
  hashes["app/globals.css"] = "cccc";
  assert.deepEqual(liveToOpen({ planned: ["kept", "never", "gone"], memory, hashOf }), ["kept", "never", "gone"]);
});

/* ------------------------------------------------------------------ the measured times */

test("round times are kept per canvas, newest last, at most KEPT_TIMES of them; a round that measured nothing writes nothing", () => {
  const canvasDir = path.join(scratch(), "design-canvas");
  recordRoundTimes(canvasDir, "pd", { at: "2026-11-01T10:00:00.000Z" });
  assert.equal(readRoundTimes(canvasDir, "pd").records.length, 0);
  for (let index = 0; index < KEPT_TIMES + 3; index += 1)
    recordRoundTimes(canvasDir, "pd", { at: new Date(Date.UTC(2026, 10, 1, 10, index)).toISOString(), capture: { frames: 10, seconds: 50 + index } });
  const { records, from } = readRoundTimes(canvasDir, "pd");
  assert.equal(from, "this canvas");
  assert.equal(records.length, KEPT_TIMES);
  assert.equal(records.at(-1).capture.seconds, 50 + KEPT_TIMES + 2);
  assert.ok(roundTimesFile(canvasDir, "pd").endsWith(path.join("rounds", "pd", "round-times.json")));
  assert.equal(JSON.parse(readFileSync(roundTimesFile(canvasDir, "pd"), "utf8")).rounds.length, KEPT_TIMES);
});

test("a canvas with no measured round borrows the project's other canvases, and says so; none at all is null", () => {
  const canvasDir = path.join(scratch(), "design-canvas");
  assert.deepEqual(readRoundTimes(canvasDir, "new"), { records: [], from: null });
  recordRoundTimes(canvasDir, "older", { at: "2026-11-01T10:00:00.000Z", live: { frames: 20, seconds: 100 } });
  const borrowed = readRoundTimes(canvasDir, "new");
  assert.equal(borrowed.from, "other canvases");
  assert.equal(borrowed.records.length, 1);
});

test("perFrame: seconds a frame over the newest rounds of at least five frames; small rounds are mostly start-up and are not used", () => {
  const records = [
    { at: "2026-11-01T10:00:00Z", capture: { frames: 1, seconds: 50 }, live: { frames: 2, seconds: 30 } },
    { at: "2026-11-01T11:00:00Z", capture: { frames: 100, seconds: 500 } },
    { at: "2026-11-01T12:00:00Z", capture: { frames: 20, seconds: 120 }, live: { frames: 20, seconds: 80 } },
  ];
  /* (500 + 120) / (100 + 20) */
  assert.deepEqual(perFrame(records, "capture"), { seconds: 620 / 120, rounds: 2 });
  assert.deepEqual(perFrame(records, "live"), { seconds: 4, rounds: 1 });
  assert.equal(perFrame([{ at: "x", live: { frames: 3, seconds: 60 } }], "live"), null);
  assert.equal(perFrame([], "capture"), null);
  /* Only the newest ten count, so the estimate follows the machine and the app as they are now. */
  const many = Array.from({ length: 14 }, (_, index) => ({ at: new Date(Date.UTC(2026, 10, 1, index)).toISOString(), capture: { frames: 10, seconds: index < 4 ? 1000 : 50 } }));
  assert.deepEqual(perFrame(many, "capture"), { seconds: 5, rounds: 10 });
});

test("retakeEstimate: the live pass and the capture, each by its measured seconds a frame, else the first estimate", () => {
  const records = [{ at: "2026-11-01T12:00:00Z", capture: { frames: 100, seconds: 480 }, live: { frames: 100, seconds: 520 } }];
  const measured = retakeEstimate({ live: 622, capture: 622, records, from: "this canvas" });
  assert.equal(measured.live.seconds, 622 * 5.2);
  assert.equal(measured.capture.seconds, 622 * 4.8);
  assert.equal(measured.seconds, 622 * 10);
  assert.equal(measured.live.measured, true);
  assert.equal(measured.capture.measured, true);

  const first = retakeEstimate({ live: 10, capture: 10, records: [], from: null });
  assert.equal(first.live.each, FIRST_ESTIMATE.live);
  assert.equal(first.capture.each, FIRST_ESTIMATE.capture);
  assert.equal(first.live.measured, false);
  assert.equal(first.seconds, 10 * (FIRST_ESTIMATE.live + FIRST_ESTIMATE.capture));

  /* No live pass (all proved before, or --no-live): only the capture costs time. */
  assert.equal(retakeEstimate({ live: 0, capture: 622, records, from: "this canvas" }).seconds, 622 * 4.8);
});

test("durationWords: seconds under a minute, whole minutes, then hours and minutes", () => {
  assert.equal(durationWords(40), "40 s");
  assert.equal(durationWords(90), "2 min");
  assert.equal(durationWords(300), "5 min");
  assert.equal(durationWords(6220), "1 h 44 min");
  assert.equal(durationWords(7200), "2 h");
});

/* ------------------------------------------------------------------ the line and the stop */

const globalReach = { reach: [{ file: "app/globals.css", frames: Array.from({ length: 622 }, (_, index) => `f${index}`) }], declaration: 0, noPicture: 0, other: 0 };
const measured622 = retakeEstimate({
  live: 622,
  capture: 622,
  records: [{ at: "2026-11-01T12:00:00Z", capture: { frames: 622, seconds: 2880 }, live: { frames: 337, seconds: 1988 } }],
  from: "this canvas",
});

test("longRetakeLine: a retake estimated at more than LONG_RETAKE_SECONDS adds one line with the count and the time, and nothing waits", () => {
  assert.equal(LONG_RETAKE_SECONDS, 300);
  assert.equal(longRetakeLine({ count: 3, estimate: { seconds: LONG_RETAKE_SECONDS } }), null);
  assert.equal(
    longRetakeLine({ count: 622, estimate: measured622 }).replace(/about [^;]+;/, "about T;"),
    "a long retake: 622 frames to photograph again, about T; tell the reviewer the count and the time, the round goes on",
  );
  assert.match(longRetakeLine({ count: 622, estimate: measured622 }), /about 1 h \d+ min;/);
  assert.match(longRetakeLine({ count: 1, estimate: { seconds: 400 } }), /^a long retake: 1 frame to photograph again, about 7 min;/);
});

test("the line says how many of how many, the time with its two parts and where they come from, and the files that reach the most", () => {
  const line = retakeLine({ count: 622, total: 626, estimate: measured622, reasons: globalReach });
  assert.match(line, /^retake: 622 of 626 frames, about 1 h \d+ min /);
  assert.match(line, /live pass 1 h 1 min, capture 48 min/);
  assert.match(line, /measured on this canvas/);
  assert.match(line, /app\/globals\.css \(622 frames\)/);
  assert.doesNotMatch(line, /\n/);
});

test("a first estimate says it is one, with the seconds a frame it assumed", () => {
  const estimate = retakeEstimate({ live: 3, capture: 3, records: [], from: null });
  const line = retakeLine({ count: 3, total: 40, estimate, reasons: { reach: [{ file: "components/hero.tsx", frames: ["a", "b", "c"] }], declaration: 0, noPicture: 0, other: 0 } });
  assert.match(line, /^retake: 3 of 40 frames, about 30 s /);
  assert.match(line, /a first estimate/);
  assert.match(line, new RegExp(`${FIRST_ESTIMATE.live} s a frame`));
});

test("the line names the other reasons a frame is retaken, and only the three widest files", () => {
  const reasons = {
    reach: [
      { file: "a.tsx", frames: ["1", "2", "3", "4"] },
      { file: "b.tsx", frames: ["1", "2"] },
      { file: "c.tsx", frames: ["3"] },
      { file: "d.tsx", frames: ["4"] },
    ],
    declaration: 2,
    noPicture: 1,
    other: 3,
  };
  const line = retakeLine({ count: 10, total: 50, estimate: retakeEstimate({ live: 0, capture: 10, records: [], from: null }), reasons });
  assert.match(line, /a\.tsx \(4 frames\), b\.tsx \(2 frames\), c\.tsx \(1 frame\)/);
  assert.doesNotMatch(line, /d\.tsx/);
  assert.match(line, /2 by their declaration/);
  assert.match(line, /1 with no picture yet/);
  assert.match(line, /3 failed last time or brought along/);
});

test("the retake line carries no cheaper path, no flag and no waiting: the round takes every changed frame", () => {
  const line = retakeLine({ count: 622, total: 626, estimate: measured622, reasons: globalReach });
  assert.doesNotMatch(line, /cheaper|--only|--retake-ok|going ahead|WAITING/);
});
