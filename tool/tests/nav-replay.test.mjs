/**
 * Walks that once broke a rule of nav-harness.mjs, replayed action by action on a fresh navigation lab (nav-lab.mjs); each must
 * now keep every rule. A walk found by nav-random.test.mjs comes here with its seed, canvas, window and action list.
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/nav-replay.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { browserSkip } from "./browser-port.mjs";
import { walkWith, withNavLab } from "./nav-harness.mjs";

const WALKS = [
  {
    /* A refresh of the Design System canvas left it on its loader for good: the first answer for its pictures (none) read as
       unchanged from "not loaded yet", so the kept place waited for pictures that never came (rule 9, then rule 12). Found by the
       Design System path of nav-person.test.mjs. */
    name: "a refresh of the Design System canvas opens it at the kept place",
    slug: "design-system",
    viewport: { width: 1280, height: 720 },
    actions: [{ type: "label" }, { type: "next" }, { type: "refresh" }, { type: "label" }, { type: "tab", name: "Cleanup" }, { type: "refresh" }, { type: "next" }],
  },
  {
    /* Seed 12 of nav-random.test.mjs: two notes on one rectangle (c2 approved, c28); the bar opened c2 (5) and the pin seen at its place was c28's, drawn over it, so pressing "the open pin" opened c28 (rule 14; rule 1 now also checks the open pin is the one seen). */
    name: "seed 12: the open comment's pin is the one seen at its place",
    seed: 12,
    slug: "sample",
    viewport: { width: 1440, height: 900 },
    actions: [{"type": "pin", "id": "c30"}, {"type": "escape"}, {"type": "prev"}, {"type": "next"}, {"type": "pin", "id": "c16"}, {"type": "pin", "id": "c3"}, {"type": "closeX"}, {"type": "tab", "name": "User Flows"}, {"type": "next"}, {"type": "escape"}, {"type": "label"}, {"type": "answer", "words": "Use the shorter one", "option": null}, {"type": "pin", "id": "c33"}, {"type": "pin", "id": "c33"}, {"type": "pinAgain"}, {"type": "device", "name": "tablet"}, {"type": "zoomOut"}, {"type": "prev"}, {"type": "prev"}, {"type": "escape"}, {"type": "label"}, {"type": "label"}, {"type": "prev"}, {"type": "next"}, {"type": "label"}, {"type": "next"}, {"type": "prev"}, {"type": "prev"}, {"type": "prev"}, {"type": "next"}, {"type": "pin", "id": "c14"}, {"type": "approve"}, {"type": "prev"}, {"type": "closeX"}, {"type": "prev"}, {"type": "prev"}, {"type": "approveNext"}, {"type": "pin", "id": "c31"}, {"type": "next"}, {"type": "next"}, {"type": "closeX"}, {"type": "switchKind", "kind": "new"}, {"type": "next"}, {"type": "next"}, {"type": "pin", "id": "c16"}, {"type": "label"}, {"type": "next"}, {"type": "label"}, {"type": "label"}, {"type": "device", "name": "phone"}, {"type": "next"}, {"type": "pin", "id": "c36"}, {"type": "label"}, {"type": "prev"}, {"type": "label"}, {"type": "next"}, {"type": "pin", "id": "c36"}, {"type": "next"}, {"type": "next"}, {"type": "pinAgain"}],
  },
  {
    /* Seed 13 of nav-random.test.mjs: c5 and c31 on one rectangle; the bar opened c5 (7) under the pin of c31, and pressing it opened c31 (rules 1 and 14). */
    name: "seed 13: the open comment's pin is the one seen at its place",
    seed: 13,
    slug: "sample",
    viewport: { width: 1280, height: 720 },
    actions: [{"type": "next"}, {"type": "next"}, {"type": "next"}, {"type": "next"}, {"type": "next"}, {"type": "approveNext"}, {"type": "pinAgain"}, {"type": "device", "name": "phone"}, {"type": "pin", "id": "c21"}, {"type": "tab", "name": "User Flows"}, {"type": "prev"}, {"type": "next"}, {"type": "pinAgain"}],
  },
  {
    /* A review left with only notes the agent has again: after Approve All, every question and every pick of options answered in
       its box. The last answer ended the review before the page had the answer's own record, so that note kept its place in the
       walk, and the row offered it alone, one comment to review, with Approve All (rule 17). Reported from a real canvas. */
    name: "answering the last question in the row ends the review: no row of the agent's notes alone",
    slug: "sample",
    viewport: { width: 1440, height: 900 },
    loose: true,
    actions: [
      { type: "approveAll" },
      { type: "wait", ms: 3800 },
      { type: "label" },
      ...Array.from({ length: 12 }, () => [{ type: "answer", words: "The first one", option: 1 }, { type: "next" }]).flat(),
    ],
  },
  {
    /* Seed 47 of nav-random.test.mjs: a comment opened while the undo bar stood in the review row's place after Approve All. The
       free rectangle left only the review row out, not the undo bar, so the box was placed under it (rule 7). */
    name: "seed 47: a box opened during the undo window after Approve All stays clear of the undo bar",
    seed: 47,
    slug: "sample",
    viewport: { width: 1440, height: 900 },
    actions: [{"type": "pin", "id": "c14"}, {"type": "approve"}, {"type": "pin", "id": "c27"}, {"type": "pin", "id": "c27"}, {"type": "pin", "id": "c27"}, {"type": "next"}, {"type": "pin", "id": "c15"}, {"type": "next"}, {"type": "next"}, {"type": "approveNext"}, {"type": "prev"}, {"type": "pinAgain"}, {"type": "pin", "id": "c31"}, {"type": "tab", "name": "User Flows"}, {"type": "prev"}, {"type": "pin", "id": "c16"}, {"type": "pin", "id": "c16"}, {"type": "next"}, {"type": "pinAgain"}, {"type": "refresh"}, {"type": "tab", "name": "Grouped Screens"}, {"type": "pin", "id": "c20"}, {"type": "pin", "id": "c20"}, {"type": "next"}, {"type": "zoomOut"}, {"type": "prev"}, {"type": "next"}, {"type": "approveNext"}, {"type": "prev"}, {"type": "next"}, {"type": "approveNext"}, {"type": "pin", "id": "c16"}, {"type": "prev"}, {"type": "label"}, {"type": "pin", "id": "c15"}, {"type": "pin", "id": "c15"}, {"type": "next"}, {"type": "label"}, {"type": "prev"}, {"type": "refresh"}, {"type": "label"}, {"type": "label"}, {"type": "label"}, {"type": "device", "name": "tablet"}, {"type": "next"}, {"type": "pin", "id": "c33"}, {"type": "approveAll"}, {"type": "pin", "id": "c33"}],
  },
  {
    /* Seed 63 of nav-random.test.mjs: an answer typed in a box, another comment opened read-only beside it, then the device
       switched. The answer's box went with the device, and the read-only comment became the open note though its frame was not
       drawn on the new device: nothing showed open, and the bar jumped to it (rule 16). Shortened to the steps that make it: the
       full random walk passed through pins a later camera placement leaves off screen, so it no longer reached the scene. */
    name: "seed 63: a draft left by switching the device takes its read-only box with it",
    seed: 63,
    slug: "sample",
    viewport: { width: 1440, height: 900 },
    actions: [{"type": "label"}, {"type": "next"}, {"type": "next"}, {"type": "next"}, {"type": "pin", "id": "c26"}, {"type": "typeAnswer", "words": "The shorter one, I think"}, {"type": "pin", "id": "c13"}, {"type": "device", "name": "phone"}],
  },
];

for (const walk of WALKS)
  test(walk.name, { skip: browserSkip, timeout: 10 * 60_000 }, async () => {
    await withNavLab(async ({ browser, fresh }) => {
      const record = await fresh(({ base, labOut }) => walkWith({ browser, base, labOut, slug: walk.slug, viewport: walk.viewport, seed: walk.seed ?? null, actions: walk.actions }));
      /* A pin the fixed page now covers (the open one drawn over it) cannot be pressed; every other action is done. */
      const pins = walk.actions.filter((one) => one.type === "pin").length;
      if (!walk.loose) assert.ok(record.actions.length >= walk.actions.length - pins, `the walk was done (${record.actions.length} of ${walk.actions.length})`);
      assert.deepEqual(
        record.violations.map((one) => `step ${one.step} (${one.action.type}): rule ${one.rule}, ${one.words}`),
        [],
      );
    });
  });
