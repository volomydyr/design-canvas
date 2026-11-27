/**
 * The line a phone frame is refused with when its picture does not show the text its tree draws (`coveredBy` in
 * device/screen-words.mjs): the picture cannot tell a surface drawn over the app from text the app's tree lists without drawing it,
 * so the line names both; iOS's own prompt in the picture is certain, and its line says so alone. The detection is unchanged.
 *
 *   node --test tool/tests/covered-line.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { coveredBy } from "../device/screen-words.mjs";

const node = (label, y) => ({ id: label, tag: null, role: "text", label, value: null, hint: null, box: { x: 16, y, w: 300, h: 20 }, actions: [], enabled: true, selected: false, focused: false, surface: null });
/* A page whose tree also lists a closed panel's five lines, kept in the tree while nothing of it is drawn. */
const TREE = { route: "/inspector", surfaces: [], nodes: ["Inspector", "Exposure", "Contrast", "Warmth", "Shadows"].map((label, at) => node(label, 80 + at * 40)) };
const words = (...texts) => texts.map((text) => ({ text, confidence: 1 }));

test("text the tree lists and the picture lacks: the line names a surface over the app and content the tree lists that is not visible", () => {
  const verdict = coveredBy({ words: words("Inspector", "9:41"), tree: TREE });
  assert.ok(verdict, "the frame is still refused");
  assert.deepEqual(verdict.hidden.sort(), ["Contrast", "Exposure", "Shadows", "Warmth"]);
  assert.match(verdict.why, /^the picture does not show 4 of the 5 lines the app's tree draws \("Exposure", "Contrast", "Warmth", \.\.\.\): either a surface outside the app/);
  assert.match(verdict.why, /or the app's tree lists content that is not visible, such as a closed panel kept in the tree at zero opacity \(take such content out of the tree while it is hidden\)\. This app's canvas part is older than the skill.*run the install again/);
});

test("iOS's own prompt in the picture is certain: its line names the surface alone", () => {
  const verdict = coveredBy({ words: words("Inspector", "Exposure", "Contrast", "Warmth", "Shadows", "Open in “Expo Go”?"), tree: TREE });
  assert.match(verdict.why, /: a surface outside the app \(a system sheet, picker or alert\) covers it$/);
  assert.doesNotMatch(verdict.why, /either|not visible/);
});

test("the detection is unchanged: a picture showing the tree's text is not refused, and fewer than four missing lines are not either", () => {
  assert.equal(coveredBy({ words: words("Inspector", "Exposure", "Contrast", "Warmth", "Shadows"), tree: TREE }), null);
  assert.equal(coveredBy({ words: words("Inspector", "Exposure", "Contrast"), tree: TREE }), null);
});
