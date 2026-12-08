/**
 * The link an exploration round hands over (`explore-round.mjs`): the canvas on its Exploration tab, at the anchor of the round's
 * first question section, the very anchor the canvas resolves from the address (`canvasSectionAnchors` in core/anchors.ts).
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { importCore } from "../declarations.mjs";
import { canvasAt, roundLinkFile, roundSection } from "../explore-map.mjs";

const made = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const scratch = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "round-link-"));
  made.push(dir);
  return dir;
};

const screen = (id, label) => ({ id, label, route: `/${id}` });
const declaration = {
  title: "Budget",
  note: "Budget",
  viewport: { w: 1440, h: 900 },
  frameScale: 1,
  flows: [{ id: "budget", title: "Budget", note: "n", screens: [screen("home", "Home")], edges: [] }],
  explorations: [
    { id: "budget", surface: "Budget page", title: "How should the budget read?", note: "n", screens: [screen("budget-a", "Ledger"), screen("budget-b", "Cards")] },
    { id: "keypad", surface: "Keypad", title: "How should amounts be typed?", note: "n", screens: [screen("keypad-a", "Big keys")] },
  ],
};

test("the link names the round's first section on the Exploration tab, with the anchor the canvas itself resolves", async () => {
  const dir = scratch();
  const core = await importCore("anchors.ts", dir);
  const anchors = core.canvasSectionAnchors(declaration);
  const groups = (await importCore("graph-layout.ts", dir)).layoutExplorations(declaration).groups;
  const budget = roundSection({ anchors, groups, screenIds: ["budget-a", "budget-b"] });
  const keypad = roundSection({ anchors, groups, screenIds: ["keypad-a"] });
  /* The address read back as the canvas reads it (`anchorFromHash`, then the anchor's own section) is the round's Exploration section. */
  const landsOn = (url) => anchors.find((one) => one.anchor === core.anchorFromHash(new URL(url).hash));
  assert.deepEqual(landsOn(canvasAt("http://localhost:4107/design-canvas", "budget", budget)), { view: "explore", group: "explore-budget", anchor: budget });
  assert.deepEqual(landsOn(canvasAt("http://localhost:4107/design-canvas", "budget", keypad)), { view: "explore", group: "explore-keypad", anchor: keypad });
  /* A round of two questions lands on the first the tab lays out. */
  assert.equal(roundSection({ anchors, groups, screenIds: ["keypad-a", "budget-b"] }), budget);
  assert.equal(roundSection({ anchors, groups, screenIds: ["nowhere"] }), null);
  assert.equal(canvasAt("http://localhost:4107/design-canvas/", "budget", budget), `http://localhost:4107/design-canvas/budget#${budget}`);
  assert.equal(canvasAt("http://localhost:4107/design-canvas", "budget", null), "http://localhost:4107/design-canvas/budget");
  assert.equal(roundLinkFile("/p/design-canvas", "budget"), "/p/design-canvas/rounds/budget/round-link.json");
});

test("a round finished by looking at its sheets writes the link too, with its part when built in parts", async () => {
  const { acceptSeen } = await import("../explore-map.mjs");
  const { readFileSync } = await import("node:fs");
  const canvasDir = path.join(scratch(), "design-canvas");
  const map = { rounds: "parts", pagesPerRound: 1, questions: [{ id: "budget" }], later: [{ id: "history" }, { id: "trends" }] };
  acceptSeen({ canvasDir, slug: "home", state: { passed: true, hash: "explore-budget", options: [] }, map });
  const link = JSON.parse(readFileSync(roundLinkFile(canvasDir, "home"), "utf8"));
  assert.equal(link.hash, "explore-budget");
  assert.equal(link.part, 1);
  assert.equal(link.of, 3);
  assert.deepEqual(link.pages, ["budget"]);
  const other = path.join(scratch(), "design-canvas");
  acceptSeen({ canvasDir: other, slug: "home", state: { passed: false, options: [] }, map });
  assert.throws(() => readFileSync(roundLinkFile(other, "home"), "utf8"), "a round not ready writes no link");
});
