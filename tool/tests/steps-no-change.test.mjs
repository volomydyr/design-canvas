/**
 * A phone frame whose steps changed nothing is no proof of its state. A frame with steps and no claim (`expect`,
 * `expectMissing`, `expectSelector`) whose screen is the same right before its first press and after its last step fails with
 * the kind `steps-no-change`; a step that picked one of several same-named controls by `nth` is named, since a target matching
 * two controls is the usual cause. Steps that only wait or scroll press nothing and are never held to it, and a frame with a
 * claim keeps today's rule (its claims prove the state).
 *
 * The fake driver and a fake clock: no device, no app.
 *
 *   node --test tool/tests/steps-no-change.test.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { runDeviceSteps } from "../device-steps.mjs";
import { createFakeDriver, fakeClock } from "../drivers/fake.mjs";
import { StepError } from "../steps.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const tree = (name) => JSON.parse(readFileSync(path.join(HERE, "fixtures", "device-records", "trees", `${name}.json`), "utf8"));
const scratch = mkdtempSync(path.join(tmpdir(), "canvas-steps-no-change-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const detail = { route: "/orders/1002", surfaces: [], nodes: [{ id: "d1", tag: null, role: "heading", label: "Order 1002", value: null, hint: null, box: { x: 16, y: 60, w: 200, h: 34 }, actions: [], enabled: true, selected: false, focused: false, surface: null }] };

/** The list of two rows: only the second row's Edit opens its page; the first does nothing. */
function app({ states = {}, later = {}, on = [] } = {}) {
  const clock = fakeClock();
  const driver = createFakeDriver({
    states: { list: tree("list"), detail, profile: tree("form"), ...states },
    routes: { "/list": "list", "/settings/profile": "profile" },
    on: [{ in: "list", node: "id=e2", action: "tap", go: "detail" }, ...on],
    later,
    clock,
  });
  return { driver, clock };
}

async function failure(run) {
  try {
    await run();
  } catch (error) {
    assert.ok(error instanceof StepError, `a StepError, got ${error}`);
    return error;
  }
  assert.fail("the steps ran without an error");
}

test("a press that leaves the screen as it was fails as steps-no-change, naming the nth that picked one of two controls", async () => {
  const { driver, clock } = app();
  await driver.open({ address: "/list" });
  const error = await failure(() => runDeviceSteps(driver, [{ click: "Edit", nth: 0 }], { clock, requireChange: true }));
  assert.equal(error.kind, "steps-no-change");
  assert.equal(
    error.message,
    'the screen did not change after its steps, so the frame would show the screen it started on: check the step targets. Step 1 pressed one of 2 controls named "Edit" (nth 0), and a target that matches two controls is the usual cause',
  );
});

test("without nth the line still says to check the targets, and offers expect", async () => {
  const { driver, clock } = app({ on: [] });
  await driver.open({ address: "/list" });
  const error = await failure(() => runDeviceSteps(driver, [{ click: "Edit", within: "tag=row-1001" }], { clock, requireChange: true }));
  assert.equal(error.kind, "steps-no-change");
  assert.equal(
    error.message,
    "the screen did not change after its steps, so the frame would show the screen it started on: check the step targets (each must be the control that leads to this state), or add expect with words this state shows",
  );
});

test("the press that opens the page passes, and so does a page that arrives a moment later", async () => {
  const { driver, clock } = app();
  await driver.open({ address: "/list" });
  await runDeviceSteps(driver, [{ click: "Edit", nth: -1 }], { clock, requireChange: true });

  const slow = app({ states: { loading: tree("list") }, later: { loading: { reads: 4, go: "detail" } }, on: [{ in: "list", node: "id=e1", action: "tap", go: "loading" }] });
  await slow.driver.open({ address: "/list" });
  await runDeviceSteps(slow.driver, [{ click: "Edit", nth: 0 }], { clock: slow.clock, requireChange: true });
});

test("typing into a field is a change: its value is part of the screen", async () => {
  const { driver, clock } = app();
  await driver.open({ address: "/settings/profile" });
  await runDeviceSteps(driver, [{ fill: "Email", with: "someone@example.com" }], { clock, requireChange: true });
});

test("steps that only wait or scroll press nothing, so nothing is required of them", async () => {
  /* The scroll reaches a row below the fold (a scroll to a row already on the screen fails on its own: scroll-no-move). */
  const further = tree("list");
  further.nodes.push({ id: "r40", tag: "row-1040", role: "cell", label: "Order 1040", value: null, hint: null, box: { x: 0, y: 600, w: 402, h: 60 }, actions: ["tap"], enabled: true, selected: false, focused: false, surface: null });
  const { driver, clock } = app({ states: { further }, on: [{ in: "list", node: "tag=orders-list", action: "scroll", go: "further" }] });
  await driver.open({ address: "/list" });
  /* Waits alone leave the screen as it was and pass. */
  await runDeviceSteps(driver, [{ waitText: "Order 1001" }, { waitFor: "tag=orders-list" }], { clock, requireChange: true });
  await runDeviceSteps(driver, [{ waitText: "Order 1001" }, { scroll: "tag=row-1040" }, { waitFor: "tag=orders-list" }], { clock, requireChange: true });
});

test("without requireChange (the explorer, Open) a press that changes nothing is not a failure, as before", async () => {
  const { driver, clock } = app();
  await driver.open({ address: "/list" });
  await runDeviceSteps(driver, [{ click: "Edit", nth: 0 }], { clock });
});

/* ------------------------------------------------------------------ the device capture */

const write = (root, rel, text) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), typeof text === "string" ? text : JSON.stringify(text));
};
const png = (w, h, tag) => {
  const head = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(head, 0);
  head.writeUInt32BE(13, 8);
  head.write("IHDR", 12, "ascii");
  head.writeUInt32BE(w, 16);
  head.writeUInt32BE(h, 20);
  return Buffer.concat([head, Buffer.from(tag)]);
};
const stillPhone = () => ({
  platform: "ios",
  label: "the iOS Simulator",
  ready: async () => ({ ok: true, device: { id: "PHONE-1", name: "iPhone 17 Pro", booted: true } }),
  quietStatusBar: async () => ({ ok: true }),
  restoreStatusBar: async () => ({ ok: true }),
  scale: async () => ({ ok: true, scale: 3 }),
  async screenshot(file) {
    writeFileSync(file, png(1206, 2622, "a"));
    return { ok: true, file, w: 1206, h: 2622 };
  },
});
const copyPictures = async (from, to, small) => {
  writeFileSync(to, readFileSync(from));
  writeFileSync(small, readFileSync(from));
};

test("capture-device: a frame with steps and no claim whose steps changed nothing is not written; one with a claim is held to its claim", async () => {
  const { captureDevice } = await import("../capture-device.mjs");
  const root = path.join(scratch, "capture");
  write(root, "package.json", { name: "shop", private: true });
  write(root, "design-canvas/settings.json", {});
  write(
    root,
    "design-canvas/project/flows.ts",
    `export const MAIN = { title: "Shop", viewport: { w: 402, h: 874 }, flows: [{ id: "f", title: "F", screens: [
  { id: "wrong-edit", label: "Edit", route: "/list", steps: [{ click: "Edit", nth: 0 }] },
  { id: "right-edit", label: "Edit", route: "/list", steps: [{ click: "Edit", nth: 1 }] },
  { id: "claimed", label: "Orders", route: "/list", steps: [{ click: "Edit", nth: 0 }], expect: ["Order 1001"] },
], edges: [] }] };\n`,
  );
  const { driver, clock } = app();
  const lines = [];
  const result = await captureDevice({ root, canvasDir: path.join(root, "design-canvas"), slug: "main", device: stillPhone(), driver, clock, log: (line = "") => lines.push(String(line)), writePictures: copyPictures, platform: "ios", screenCheck: null });
  assert.deepEqual(result.written, ["right-edit", "claimed"]);
  assert.equal(result.failures.length, 1);
  assert.match(result.failures[0], /^wrong-edit: the screen did not change after its steps, .*Step 1 pressed one of 2 controls named "Edit" \(nth 0\)/);
});
