/**
 * A phone frame scrolled under the app's own soft edge: rows pass under a floating top bar's blur and fading tint. The app's tree
 * marks such a layer (`role: "layer"`, `paint: "soft"`; a solid bar is `paint: "opaque"`), and the tools read it the way a person
 * sees it: words under a soft layer are shown (the picture check does not count them as hidden, the claims read them as seen);
 * words under an opaque layer are covered. No device: trees and the recognizer's words written here.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { OLDER_PART, coveredBy } from "../device/screen-words.mjs";
import { readTreeClaims, underLayers } from "../drivers/tree.mjs";

const node = (id, role, label, y, extra = {}) => ({ id, tag: null, role, label, value: null, hint: null, box: { x: 20, y, w: 360, h: 22 }, actions: [], enabled: true, selected: false, focused: false, surface: null, ...extra });
const ROWS = [node("a", "text", "Payment methods", 20), node("b", "text", "Shipping addresses", 46), node("c", "text", "Language and region", 72), node("d", "text", "Saved items", 98), node("e", "text", "Help center", 420), node("f", "text", "Send feedback", 470)];
const layer = (paint) => node("l", "layer", "", 0, { box: { x: 0, y: 0, w: 402, h: 190 }, paint });
const tree = (paint) => ({ route: "/profile", surfaces: [], nodes: [...ROWS, ...(paint ? [layer(paint)] : []), node("back", "button", "Back", 60, { actions: ["tap"], box: { x: 16, y: 60, w: 60, h: 30 } })] });
/* What the reader reads on the simulator: the two rows below the edge, and the floating Back button. */
const WORDS = [{ text: "Help center", confidence: 0.9 }, { text: "Send feedback", confidence: 0.9 }, { text: "Back", confidence: 0.9 }];
const SCREEN = { w: 402, h: 874 };

test("the rows under a soft layer are the app's design: the picture check does not call them covered", () => {
  assert.equal(coveredBy({ words: WORDS, tree: tree("soft"), screen: SCREEN }), null);
  assert.deepEqual(underLayers(tree("soft"), "soft").map((one) => one.id), ["a", "b", "c", "d"]);
});

test("the rows under an opaque layer, or with no layer marked, still read as hidden, as before", () => {
  assert.match(coveredBy({ words: WORDS, tree: tree("opaque"), screen: SCREEN }).why, /does not show 4 of the 6 lines.*: the app's own opaque layer at y 0-190 covers 4 of them/);
  assert.match(coveredBy({ words: WORDS, tree: tree(null), screen: SCREEN }).why, /does not show 4 of the 6 lines/);
});

test("claims: words under a soft layer are seen, under an opaque layer covered, named by the layer", () => {
  const soft = readTreeClaims(tree("soft"), { claims: ["Saved items", "Help center"] });
  assert.deepEqual([...soft.seen].sort(), ["Help center", "Saved items"]);
  const opaque = readTreeClaims(tree("opaque"), { claims: ["Saved items", "Help center"] });
  assert.deepEqual([...opaque.seen], ["Help center"]);
  assert.deepEqual([...opaque.covered], ["Saved items"]);
  assert.match(opaque.covers.get("Saved items"), /the app's opaque layer at y 0-190/);
  assert.equal(opaque.met, false);
});

test("an app on the older canvas part (no layer in its tree) is refused as before, with a line saying to run the install again", () => {
  const older = coveredBy({ words: WORDS, tree: tree(null), screen: SCREEN });
  assert.match(older.why, /does not show 4 of the 6 lines/);
  assert.ok(older.why.endsWith(OLDER_PART));
  assert.match(OLDER_PART, /run the install again/);
  /* A tree with layers says nothing of the kind, and a system prompt is never put down to an older part. */
  assert.ok(!coveredBy({ words: WORDS, tree: tree("opaque"), screen: SCREEN }).why.includes(OLDER_PART));
  const prompt = coveredBy({ words: [...WORDS, { text: "Allow", confidence: 0.9 }, { text: "Don't Allow", confidence: 0.9 }, { text: "\u201cApp\u201d Would Like to Access Your Photos", confidence: 0.9 }], tree: tree(null), screen: SCREEN });
  if (prompt) assert.ok(!prompt.why.includes(OLDER_PART));
});
