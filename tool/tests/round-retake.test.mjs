/**
 * The frames an exploration round takes again by name (`round-retake.mjs`): the ones the last round refused, found in its refusal
 * lines by id, by craft label or by their own option file, never through a file every frame reads; recorded and cleared; said in
 * one line.
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { isToolFault, leftOutLine, onlyToolFaults, readRefused, refusedFile, refusedFrames, retakeLine, toolFaultFrames, writeRefused } from "../round-retake.mjs";

const frames = [
  { id: "history-today", label: "Today: History", source: ["seed.json", "src/app.html"] },
  { id: "history-3-aave", label: "Centered amount, after Aave: History", source: ["design-canvas/project/explore/home/history/3-aave.js", "seed.json", "src/app.html"] },
  { id: "trends-1-phantom", label: "Pill tabs, after Phantom: Trends", source: ["design-canvas/project/explore/home/trends/1-phantom.js", "seed.json", "src/app.html"] },
  { id: "trends-1-phantom-empty", label: "Pill tabs, after Phantom: Trends, empty", source: ["design-canvas/project/explore/home/trends/1-phantom.js", "seed.json", "src/app.html"] },
];

test("a refusal line names its frame by id, by craft label or by its own option file", () => {
  assert.deepEqual(refusedFrames(["from the check: history-3-aave: failed frame"], frames), ["history-3-aave"]);
  assert.deepEqual(refusedFrames(["craft: Centered amount, after Aave: History: text is 3.9 to 1"], frames), ["history-3-aave"]);
  assert.deepEqual(
    refusedFrames(['design-canvas/project/explore/home/trends/1-phantom.js: state "default": a drawn <svg> picture'], frames),
    ["trends-1-phantom", "trends-1-phantom-empty"],
    "an option file's refusal is about every frame drawn from it",
  );
});

test("an id is matched whole, and a file every frame reads names none of them", () => {
  assert.deepEqual(refusedFrames(["FAIL trends-1-phantom-empty never finished loading"], frames), ["trends-1-phantom-empty"], "a longer id holding a shorter one is not the shorter one");
  assert.deepEqual(refusedFrames(["src/app.html held \"}\" when the map last passed"], frames), [], "the app's own source is every frame's");
  assert.deepEqual(refusedFrames(["the craft check could not run: exit 1"], frames), []);
});

test("the record of refused frames is written, read back and cleared by a round that refuses none", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "retake-"));
  try {
    assert.deepEqual(readRefused(dir, "home"), []);
    writeRefused(dir, "home", ["history-3-aave"]);
    assert.deepEqual(readRefused(dir, "home"), ["history-3-aave"]);
    writeRefused(dir, "home", []);
    assert.equal(existsSync(refusedFile(dir, "home")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("one line says which frames are taken again and why, and none when there are none", () => {
  assert.equal(retakeLine({}), null);
  const line = retakeLine({ refused: ["history-3-aave", "trends-1-phantom"], failed: ["trends-1-phantom"], named: [] });
  assert.match(line, /^retaking 2 frame\(s\) by name \(failed last time: trends-1-phantom; refused last round: history-3-aave\); every other frame keeps its picture unless its files changed/);
  assert.equal(line.split("\n").length, 1);
});

const capture = [
  "FAIL trends-3-aave                not photographed, and not because of the option's code: the option check could not open today's screen beside this frame: step 1 (click \"Trends\")",
  "ok   history-3-aave                 78kb 2606px*",
].join("\n");

test("a refusal that is not the option's code is a tool fault, and only then may a round go on without its frames", () => {
  assert.equal(isToolFault("design-canvas/project/explore/home/trends/1-phantom.js: the check could not reach today's screen (/) to see where the option goes"), true);
  assert.equal(isToolFault("the option's own code is refused, so it is not photographed (fix the option file, not the canvas): a drawn <svg>"), false);
  assert.deepEqual([...toolFaultFrames(capture).keys()], ["trends-3-aave"]);
  assert.equal(onlyToolFaults(capture), true);
  const ownCode = `${capture}\nFAIL trends-1-phantom             the option's own code is refused, so it is not photographed (fix the option file, not the canvas): a drawn <svg>`;
  assert.equal(onlyToolFaults(ownCode), false, "an option refused for its own code still fails the round");
  assert.equal(onlyToolFaults(`${capture}\nCAUSE: the server stopped`, ["CAUSE:"]), false, "a capture stopped on one cause is not a frame's tool fault");
  assert.equal(onlyToolFaults("ok   history-3-aave"), false, "nothing failed: nothing to go on without");
});

test("one line names the frames a round goes on without, with the refusal's own words", () => {
  assert.equal(leftOutLine(new Map()), null);
  const line = leftOutLine(toolFaultFrames(capture));
  assert.match(line, /^left out of this round, a fault of the canvas's tools and not of the options' code: trends-3-aave \(not photographed, and not because of the option's code/);
  assert.equal(line.split("\n").length, 1);
});
