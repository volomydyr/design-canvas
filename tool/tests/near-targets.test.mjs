/**
 * A control with neither a name nor a test id, named by where it sits: `after=<name>` and `before=<name>` (drivers/tree.mjs
 * `isNearTarget`). The explorer writes such a step (`nearStepFor`), the device steps press it (the capture's own runner), and the
 * step still finds its control on a retake where the app's data changed: more photos, other words around it.
 *
 *   node --test tool/tests/near-targets.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { runDeviceSteps } from "../device-steps.mjs";
import { createFakeDriver, fakeClock } from "../drivers/fake.mjs";
import { findTarget } from "../drivers/tree.mjs";
import { exploreDevice, nearStepFor } from "../explore-device.mjs";
import { parseSteps } from "../steps.mjs";

const TAPPED = new Set(["button", "link"]);
function tree(route, surfaces, nodes) {
  return {
    route,
    surfaces,
    nodes: nodes.map(([role, label, { surface = null } = {}], at) => ({
      id: `n${at}`,
      tag: null,
      role,
      label,
      value: null,
      hint: null,
      box: { x: 16, y: 60 + at * 50, w: 120, h: 40 },
      actions: TAPPED.has(role) ? ["tap"] : [],
      enabled: true,
      selected: false,
      focused: false,
      surface,
    })),
  };
}

/** A product page: a big photo under its "More options" button, a row of photos after "Add media", a picker under its label. */
const page = (photos = 3) =>
  tree("/item/7", [], [
    ["button", ""],
    ["button", "More options"],
    ["button", "Add media"],
    ...Array.from({ length: photos }, () => ["button", ""]),
    ["heading", "Certificate"],
    ["text", "Lab"],
    ["button", ""],
    ["text", "Number"],
    ["button", "Delete"],
  ]);

test("after= and before= find the nameless control next to a named node, nearest first, and stop at the next name", () => {
  const read = page();
  assert.equal(findTarget(read, { name: "before=More options", nth: 0 }).node.id, "n0");
  assert.deepEqual(
    [0, 1, 2].map((nth) => findTarget(read, { name: "after=Add media", nth }).node.id),
    ["n3", "n4", "n5"],
  );
  assert.equal(findTarget(read, { name: "after=Lab" }).node.id, "n8");
  assert.equal(findTarget(read, { name: "after=Number" }).error.kind, "missing", "the run ends at the next name");
  assert.match(findTarget(read, { name: "after=Nothing" }).error.message, /"Nothing" does not show/);
});

test("the explorer's step for a nameless control is proven on its tree and holds when the app's data changes", () => {
  const read = page(3);
  assert.deepEqual(nearStepFor(read, read.nodes[0]), { click: "before=More options", role: "button", nth: 0 });
  assert.deepEqual(nearStepFor(read, read.nodes[3]), { click: "after=Add media", role: "button", nth: 0 });
  assert.deepEqual(nearStepFor(read, read.nodes[8]), { click: "after=Lab", role: "button", nth: 0 });
  /* A retake with six photos instead of three: the big photo, the first photo and the picker are the same controls. */
  const retake = page(6);
  assert.equal(findTarget(retake, { name: "before=More options", nth: 0 }).node.id, "n0");
  assert.equal(findTarget(retake, { name: "after=Add media", nth: 0 }).node.id, "n3");
  assert.equal(findTarget(retake, { name: "after=Lab", nth: 0 }).node.id, "n11");
});

test("a neighbor whose name holds live data is no anchor: the step is left out rather than broken on a retake", () => {
  const read = tree("/", [], [["text", "Synced 10:42"], ["button", ""]]);
  assert.equal(nearStepFor(read, read.nodes[1]), null);
});

test("parseSteps reads the form on a device and refuses it on the web", () => {
  assert.doesNotThrow(() => parseSteps([{ click: "after=Lab", role: "button", nth: 0 }], { backend: "device" }));
  assert.throws(() => parseSteps([{ click: "after=Lab" }], { backend: "web" }), /a web page does not have/);
});

test("the device steps (the capture's runner) press the control such a step names", async () => {
  const viewer = tree("/media/1", [{ role: "sheet", title: "Photo" }], [["text", "Photo", { surface: 0 }], ["button", "Close", { surface: 0 }]]);
  const driver = createFakeDriver({ states: { page: page(), viewer }, routes: { "/item/7": "page" }, on: [{ in: "page", node: "id=n0", action: "tap", go: "viewer" }], clock: fakeClock() });
  await driver.open({ address: "/item/7" });
  await runDeviceSteps(driver, [{ click: "before=More options", role: "button", nth: 0 }], { clock: driver.clock });
  assert.equal((await driver.tree()).surfaces[0]?.title, "Photo");
});

test("the explorer reaches what a nameless control opens and writes a step that replays it", async () => {
  const viewer = tree("/media/1", [{ role: "sheet", title: "Photo" }], [["text", "Photo", { surface: 0 }], ["button", "Adjust", { surface: 0 }]]);
  const lab = tree("/item/7", [{ role: "sheet", title: "Pick a lab" }], [["text", "Pick a lab", { surface: 0 }], ["text", "North Lab", { surface: 0 }]]);
  const driver = createFakeDriver({
    states: { page: page(), viewer, lab },
    routes: { "/item/7": "page" },
    on: [
      { in: "page", node: "id=n0", action: "tap", go: "viewer" },
      { in: "page", node: "id=n8", action: "tap", go: "lab" },
    ],
    clock: fakeClock(),
  });
  const explored = await exploreDevice({ driver, root: "/nowhere", adapter: { platform: "ios", capabilities: { abortsWrites: true }, routeFiles: null }, settings: {}, routes: ["/item/7"], clock: driver.clock, log: () => undefined });
  const screens = explored.flows.flatMap((flow) => flow.screens);
  const photo = screens.find((one) => one.surface === "Photo");
  const picker = screens.find((one) => one.surface === "Pick a lab");
  assert.deepEqual(photo?.steps, [{ click: "before=More options", role: "button", nth: 0 }], screens.map((one) => one.id).join(", "));
  assert.deepEqual(picker?.steps, [{ click: "after=Lab", role: "button", nth: 0 }]);
  for (const one of screens) assert.doesNotThrow(() => parseSteps(one.steps, { backend: "device", where: one.id }));
});
