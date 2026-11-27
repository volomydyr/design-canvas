/**
 * What a capture must have done before the next one (tool/capture-gates.mjs): failed frames first, in the same run, and the
 * measured time left.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { gatesFor, owedFirst, paceLine, readRun, recordRun, takeOwedFirst } from "../capture-gates.mjs";

function project({ hooks = true } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "capture-gates-"));
  mkdirSync(path.join(root, "design-canvas"), { recursive: true });
  if (hooks) {
    mkdirSync(path.join(root, ".claude"), { recursive: true });
    writeFileSync(path.join(root, ".claude", "settings.local.json"), JSON.stringify({ hooks: { PostToolUse: [{ matcher: "Bash", hooks: [{ command: "node /skill/tool/hook.mjs" }] }] } }));
  }
  return { root, canvasDir: path.join(root, "design-canvas") };
}

const declared = new Set(["list", "detail", "empty"]);
const ON = { failed: true };

test("the rule holds only in an agent's session, in a project whose hooks the install wrote", () => {
  const { root } = project();
  assert.deepEqual(gatesFor(root, { CLAUDECODE: "1" }), ON);
  assert.deepEqual(gatesFor(root, {}), { failed: false }, "a person at a terminal is left to their own selection");
  assert.deepEqual(gatesFor(project({ hooks: false }).root, { CLAUDECODE: "1" }), { failed: false });
});

test("a failed frame stays owed until it passes, and while it is owed every capture takes it first, in the same run", () => {
  const { canvasDir } = project();
  recordRun(canvasDir, "tasks", { captured: ["list", "detail", "empty"], failed: ["detail", "empty"] });
  const owed = owedFirst({ run: readRun(canvasDir, "tasks"), gates: ON, declared });
  assert.deepEqual(owed, ["detail", "empty"]);
  const frames = [...declared].map((id) => ({ id }));
  const ids = (screens) => screens.map((one) => one.id);
  assert.deepEqual(ids(takeOwedFirst([{ id: "list" }], owed, frames)), ["detail", "empty", "list"], "a run of other frames takes the failed ones too, before them");
  assert.deepEqual(ids(takeOwedFirst([{ id: "list" }, { id: "empty" }, { id: "detail" }], owed, frames)), ["detail", "empty", "list"], "a whole run puts them at the front");
  assert.deepEqual(ids(takeOwedFirst([{ id: "detail" }], owed, frames)), ["detail", "empty"], "a run of one of them takes the other too");
  assert.deepEqual(ids(takeOwedFirst([{ id: "list" }], ["gone"], frames)), ["list"], "a frame missing from the frames given is not invented");
  recordRun(canvasDir, "tasks", { captured: ["detail", "empty", "list"], failed: ["empty"] });
  assert.deepEqual(readRun(canvasDir, "tasks").failed, ["empty"], "one that fails again stays on record, one that passed leaves it");
  recordRun(canvasDir, "tasks", { captured: ["list"], failed: [] });
  assert.deepEqual(readRun(canvasDir, "tasks").failed, ["empty"], "one not captured stays");
  assert.deepEqual(owedFirst({ run: readRun(canvasDir, "tasks"), gates: ON, declared: new Set(["list", "detail"]) }), [], "a frame taken out of the declaration is no longer owed");
  assert.deepEqual(owedFirst({ run: readRun(canvasDir, "tasks"), gates: { failed: false }, declared }), [], "a person's capture takes exactly what it names");
});

test("the time left is measured from the frames done so far", () => {
  assert.equal(paceLine(5, 40, 25_000), "progress: 5 of 40 frame(s) in 25 s, 5.0 s a frame, about 2 min 55 s left at this pace");
  assert.equal(paceLine(40, 40, 200_000), "progress: 40 of 40 frame(s) in 200 s, 5.0 s a frame, about 0 s left at this pace");
});
