/**
 * The declaration lint and the explorer's own output: frames the explorer writes must pass the round's preflight.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { lintDeclaration } from "../preflight-rules.mjs";

const frame = (id, extra = {}) => ({ id, flowId: "tour", label: id, note: `${id}.`, url: "/", device: "phone", ...extra });
const decl = (screens) => ({ groups: [{ id: "tour", title: "Tour", screens: screens.map((one) => one.id), edges: [] }], screens });
const twice = (problems) => problems.filter((line) => /one picture twice/.test(line));

const STEPS = [{ click: "Open list" }, { click: "History", role: "button" }, { click: "Export", role: "button" }];

test("two frames that repeat the same original are a deliberate pair, in any order", () => {
  const before = [frame("export-in-a", { steps: STEPS, repeats: "export" }), frame("export-in-b", { steps: STEPS, repeats: "export" }), frame("export", { steps: STEPS })];
  assert.deepEqual(twice(lintDeclaration(decl(before))), [], "repeats listed before their original");
  const after = [frame("export", { steps: STEPS }), frame("export-in-a", { steps: STEPS, repeats: "export" }), frame("export-in-b", { steps: STEPS, repeats: "export" })];
  assert.deepEqual(twice(lintDeclaration(decl(after))), [], "repeats listed after their original");
  const chained = [frame("export-in-a", { steps: STEPS, repeats: "export-in-b" }), frame("export-in-b", { steps: STEPS, repeats: "export" }), frame("export", { steps: STEPS })];
  assert.deepEqual(twice(lintDeclaration(decl(chained))), [], "a repeat of a repeat shows the same original");
});

test("a repeat of one frame beside an unrelated frame of the same picture is still a duplicate", () => {
  const screens = [frame("export", { steps: STEPS }), frame("export-in-a", { steps: STEPS, repeats: "export" }), frame("stray", { steps: STEPS })];
  assert.equal(twice(lintDeclaration(decl(screens))).length, 1);
  const unrelated = [frame("x", { url: "/x" }), frame("a", { steps: STEPS, repeats: "x" }), frame("b", { steps: STEPS })];
  assert.equal(twice(lintDeclaration(decl(unrelated))).length, 1, "repeating another frame does not excuse a real duplicate");
});

test("a step that picks another match (nth) or looks inside another element (within) is another picture", () => {
  const screens = [
    frame("new", { steps: [{ click: "Edit" }, { click: "Add", role: "button", within: "#sheet", nth: 0 }] }),
    frame("new-2", { steps: [{ click: "Edit" }, { click: "Add", role: "button", within: "#sheet", nth: 4 }] }),
    frame("new-3", { steps: [{ click: "Edit" }, { click: "Add", role: "button", within: "#panel", nth: 0 }] }),
  ];
  assert.deepEqual(twice(lintDeclaration(decl(screens))), []);
  const same = [frame("new", { steps: [{ click: "Add", nth: 1 }] }), frame("new-again", { steps: [{ nth: 1, click: "Add" }] })];
  assert.equal(twice(lintDeclaration(decl(same))).length, 1, "the same step written in another key order is the same picture");
});
