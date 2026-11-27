/**
 * Tests for the round's line about frames taken from another app (`app`, an app in settings `apps`).
 *
 * Such a frame is stamped by its declaration alone (`fromOtherApp` in recapture.mjs): this project holds none of that app's files,
 * so an edit there never makes the frame due, and the capture counts it among the frames left alone. After the capture the round
 * names the ones it did not retake, per app, with the command that retakes exactly them (`otherAppLines` in round-prints.mjs).
 *
 *   node --test tool/tests/round-other-app.test.mjs
 *
 * What these tests prove:
 *   - One line per app names every frame of it the round did not retake, says this canvas cannot see that app's code, and gives
 *     `round.mjs --canvas <slug> --only <those frames>`.
 *   - A frame of another app the round retook, a frame of the project's own app, a frame with no picture of its own (`explain`)
 *     and one kept as history (`frozen`) are never named; with none left there is no line.
 *   - round.mjs computes the lines after the capture from the frames it retook, and prints them in its last lines.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { otherAppLines } from "../round-prints.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

const SCREENS = [
  { id: "editor-home" },
  { id: "editor-look-1", app: "studio", view: "exploration" },
  { id: "editor-look-2", app: "studio", view: "exploration" },
  { id: "editor-today", app: "studio", view: "reference" },
  { id: "editor-old", app: "studio", frozen: true },
  { id: "editor-why", app: "studio", explain: "a note" },
  { id: "shop-cart", app: "shop" },
];

test("one line per other app names the frames the round did not retake and the command that retakes exactly them", () => {
  const lines = otherAppLines({ screens: SCREENS, retaken: ["editor-look-2", "editor-home"], slug: "editor" });
  assert.equal(lines.length, 2);
  const [studio, shop] = lines;
  assert.match(studio, /^2 frame\(s\) come from the app "studio", whose code this canvas cannot see, so this round could not tell whether they changed and kept their pictures: editor-look-1, editor-today\./);
  assert.match(studio, /round\.mjs --canvas editor --only editor-look-1,editor-today$/);
  assert.match(shop, /^1 frame\(s\) come from the app "shop".*--only shop-cart$/);
  for (const line of lines) {
    assert.doesNotMatch(line, /editor-home|editor-look-2|editor-old|editor-why/);
    assert.doesNotMatch(line, /[–—]/);
  }
});

test("no line when every frame of another app was retaken, or the canvas has none", () => {
  assert.deepEqual(otherAppLines({ screens: SCREENS, retaken: ["editor-look-1", "editor-look-2", "editor-today", "shop-cart"], slug: "editor" }), []);
  assert.deepEqual(otherAppLines({ screens: [{ id: "a" }, { id: "b" }], retaken: [], slug: "main" }), []);
  assert.deepEqual(otherAppLines({ screens: undefined, slug: "main" }), []);
});

test("round.mjs says the lines after the capture, from the frames it retook, in its last lines", () => {
  const round = readFileSync(path.join(TOOL, "round.mjs"), "utf8");
  const capture = round.indexOf('const captureCode = await phase("capture"');
  const computed = round.indexOf("otherApp = otherAppLines({ screens: dumped.screens, retaken: retake, slug: canvasSlug });");
  assert.ok(capture > 0 && computed > capture, "computed once the capture has run");
  const report = round.slice(round.indexOf("function report("));
  const printed = report.indexOf('if (otherApp.length > 0) console.log(`\\n${otherApp.join("\\n")}`);');
  assert.ok(printed > 0 && printed < report.indexOf("console.log(`\\n${finalLine()}`);"), "printed before the round's verdict");
});
