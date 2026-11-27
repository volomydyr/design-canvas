/**
 * The device explorer's time on a page (tool/explore-device.mjs): fewer costly operations, with no door lost. On the scripted fake
 * driver: no device, no app, no real wait.
 *
 *   node --test tool/tests/explore-device-time.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { coveredBy } from "../device/screen-words.mjs";
import { createFakeDriver, fakeClock } from "../drivers/fake.mjs";
import { stateSignature } from "../drivers/tree.mjs";
import { closingLines, exploreDevice, LATE_CHANGE_MS, settleTree, STILL_MS } from "../explore-device.mjs";

const TAPPED = new Set(["button", "link", "tab", "switch", "cell", "checkbox"]);
function tree(route, surfaces, nodes, extra = {}) {
  return {
    route,
    surfaces,
    ...extra,
    nodes: nodes.map(([role, label, { surface = null } = {}], at) => ({
      id: `n${at}`,
      tag: null,
      role,
      label,
      value: role === "textbox" ? "" : null,
      hint: null,
      box: { x: 16, y: 60 + at * 50, w: 120, h: 40 },
      actions: TAPPED.has(role) ? ["tap"] : role === "textbox" ? ["tap", "setText"] : [],
      enabled: true,
      selected: false,
      focused: false,
      surface,
    })),
  };
}
const sheet = (route, title, nodes) => tree(route, [{ role: "sheet", title }], [["text", title, { surface: 0 }], ...nodes.map(([role, label]) => [role, label, { surface: 0 }])]);
const ADAPTER = { platform: "ios", capabilities: { abortsWrites: true }, routeFiles: null };
const explore = (driver, options = {}) => exploreDevice({ driver, root: "/nowhere", adapter: ADAPTER, settings: {}, routes: ["/item/7"], clock: driver.clock, log: () => undefined, ...options });
const ids = (explored) => explored.flows.flatMap((flow) => flow.screens.map((one) => one.id));
const PAGE = tree("/item/7", [], [["heading", "Blue mug"], ["button", "Add"]]);
const SHEET = sheet("/item/7", "Name this part", [["button", "Save part"]]);

/* ------------------------------------------------------------------ settling */

test("settleTree: a press that changed nothing, with the app quiet and nothing on its way, is watched STILL_MS, not the late wait", async () => {
  const clock = fakeClock();
  const got = await settleTree({ read: async () => PAGE, idle: async () => ({ ok: true, idle: true }), clock, from: stateSignature(PAGE) });
  assert.equal(stateSignature(got), stateSignature(PAGE));
  assert.ok(clock.now() >= STILL_MS && clock.now() < LATE_CHANGE_MS, `waited ${clock.now()} ms`);
  /* A driver that does not say when the app is quiet keeps the late wait. */
  const other = fakeClock();
  await settleTree({ read: async () => PAGE, idle: async () => ({ ok: true }), clock: other, from: stateSignature(PAGE) });
  assert.ok(other.now() >= LATE_CHANGE_MS, `waited ${other.now()} ms`);
});

test("settleTree: on the way back, a screen that reads as a state on the way is taken at once, whatever the app still has on its way", async () => {
  const clock = fakeClock();
  const asked = [];
  const got = await settleTree({
    read: async () => (clock.now() >= 150 ? PAGE : SHEET),
    idle: async ({ ms }) => (asked.push(ms), await clock.sleep(Math.min(ms, 150)), { ok: true, idle: false }),
    clock,
    from: stateSignature(SHEET),
    wantAny: new Set([stateSignature(PAGE)]),
    driverSays: { quiet: true },
  });
  assert.equal(stateSignature(got), stateSignature(PAGE));
  assert.ok(clock.now() <= 400, `taken at ${clock.now()} ms`);
  assert.ok(asked.every((ms) => ms <= 150), "looked at each beat, not waited on to be quiet");
});

/* ------------------------------------------------------------------ hand-overs held in the app */

test("explorer: a hand-over the app's canvas part held is listed as not followed, with no picture and no new start of the app", async () => {
  const page = tree("/item/7", [], [["heading", "Blue mug"], ["button", "Share"], ["button", "Edit"]]);
  const edit = sheet("/item/7", "Edit item", [["button", "Save"]]);
  const driver = createFakeDriver({
    states: { page, edit },
    routes: { "/item/7": "page" },
    on: [
      { in: "page", node: "Share", action: "tap", go: "page", handOver: "a share sheet" },
      { in: "page", node: "Edit", action: "tap", go: "edit" },
      { in: "edit", action: "key", go: "page" },
    ],
    clock: fakeClock(),
    quiet: true,
  });
  const terminated = [];
  let pictures = 0;
  const covered = async (seen) => ((pictures += seen?.handedOver ? 1 : 0), null);
  const explored = await explore(driver, { covered, device: { terminate: async (app) => terminated.push(app) }, appId: "app" });
  assert.deepEqual((explored.outside ?? []).map((one) => one.label), ["Share"]);
  assert.deepEqual(terminated, [], "the app was never stopped");
  assert.ok(ids(explored).includes("item-7-edit-item"), `the next door is found: ${ids(explored).join(", ")}`);
  assert.ok(["Share", "Edit"].every((name) => driver.calls.find((one) => one.op === "act" && one.node?.label === name)?.hold === true), "the explorer's presses ask to hold a hand-over");
  assert.equal(driver.calls.filter((one) => one.op === "open").length, 1 + 1, "the page's first open and the proof replay only");
  assert.equal(pictures, 0, "no picture read for the hand-over");
});

/* ------------------------------------------------------------------ typing that is no search is taken back */

test("explorer: what was typed into a form's field is put back before the next press, so no later press works on made-up data", async () => {
  const page = tree("/item/7", [], [["heading", "Certificate"], ["textbox", "Number"], ["button", "Lab"], ["button", "Stone"], ["button", "Analyze"]]);
  const analyze = sheet("/item/7", "Analyze report", [["button", "Apply"]]);
  const driver = createFakeDriver({
    states: { page, analyze },
    routes: { "/item/7": "page" },
    on: [
      { in: "page", node: "Analyze", action: "tap", go: "analyze" },
      { in: "analyze", action: "key", go: "page" },
    ],
    clock: fakeClock(),
    quiet: true,
  });
  await explore(driver);
  const typed = driver.calls.filter((one) => one.op === "act" && one.action === "setText").map((one) => one.text);
  assert.deepEqual(typed, ["a", ""], "typed, then put back as it was");
  const analyzeAt = driver.calls.findIndex((one) => one.op === "act" && one.node?.label === "Analyze");
  const putBackAt = driver.calls.findIndex((one) => one.op === "act" && one.action === "setText" && one.text === "");
  assert.ok(putBackAt !== -1 && putBackAt < analyzeAt, "put back before the next press");
});

/* ------------------------------------------------------------------ a state met first at the depth's end */

test("explorer: a state first met where the depth ended, then again nearer the page's start, has its controls pressed", async () => {
  const page = tree("/item/7", [], [["heading", "Blue mug"], ["button", "Photo"], ["button", "Studio"]]);
  const viewer = sheet("/item/7", "Photo viewer", [["button", "Open studio"]]);
  const studio = sheet("/item/7", "Studio", [["button", "Retouch"]]);
  const retouch = sheet("/item/7", "Retouching", [["button", "Stop"]]);
  const driver = createFakeDriver({
    states: { page, viewer, studio, retouch },
    routes: { "/item/7": "page" },
    on: [
      { in: "page", node: "Photo", action: "tap", go: "viewer" },
      { in: "page", node: "Studio", action: "tap", go: "studio" },
      { in: "viewer", node: "Open studio", action: "tap", go: "studio" },
      { in: "studio", node: "Retouch", action: "tap", go: "retouch" },
      { in: "viewer", action: "key", go: "page" },
      { in: "studio", action: "key", go: "page" },
      { in: "retouch", action: "key", go: "studio" },
    ],
    clock: fakeClock(),
    quiet: true,
  });
  const explored = await explore(driver);
  assert.ok(ids(explored).includes("item-7-retouching"), `the studio's own door is found: ${ids(explored).join(", ")}`);
});

/* ------------------------------------------------------------------ what was tried, said */

test("explorer: a press that showed nothing new is listed in the closing lines as pressed; a sheet's Close is not", async () => {
  const page = tree("/item/7", [], [["heading", "Blue mug"], ["button", "Type"], ["button", "Archive"]]);
  const types = sheet("/item/7", "Choose type", [["button", "Close"], ["button", "Rings"]]);
  const driver = createFakeDriver({
    states: { page, types },
    routes: { "/item/7": "page" },
    on: [
      { in: "page", node: "Type", action: "tap", go: "types" },
      { in: "types", node: "Close", action: "tap", go: "page" },
      { in: "types", node: "Rings", action: "tap", go: "page" },
      { in: "types", action: "key", go: "page" },
    ],
    clock: fakeClock(),
    quiet: true,
  });
  const explored = await explore(driver);
  const lines = closingLines(explored, { file: "x.json" }).join("\n");
  assert.match(lines, /pressed, nothing new: 2 control\(s\)/);
  assert.match(lines, /Rings on \/item\/7 \(after Presses "Type"|Rings on \/item\/7/);
  assert.match(lines, /Archive on \/item\/7: nothing on the screen changed/);
  assert.doesNotMatch(lines, /  Close on/);
  assert.equal(Object.keys(explored).includes("nothingNew"), false, "not written with the canvas");
});

/* ------------------------------------------------------------------ the picture, read only after a press that changed nothing */

test("coveredBy: with no picture from before, new lines the tree does not hold are a surface; words in the app's own pictures and a cut-short label are not", () => {
  const app = tree("/media/1", [], [["button", "AI Retouch"], ["button", "Adjust"]], { pictures: [{ x: 0, y: 100, w: 400, h: 400 }] });
  const word = (text, x, y) => ({ text, confidence: 0.9, x, y, w: 60, h: 30 });
  /* "New" and "Sale ends today" are printed inside the photo (points 100-500 down, picture pixels at scale 3); "Al Ret‹" is the
     app's "AI Retouch" cut short. */
  const clean = [word("New", 300, 600), word("Sale ends today", 300, 900), word("Al Ret‹", 900, 2200), word("Adjust", 100, 2200)];
  assert.equal(coveredBy({ words: clean, tree: app, still: true, scale: 3 }), null);
  const alert = [...clean, word("Allow access to photos?", 300, 1200), word("Not now", 300, 1300)];
  assert.ok(coveredBy({ words: alert.map((one) => ({ ...one, y: one.y + 2000 })), tree: app, still: true, scale: 3 })?.why, "an alert's lines outside the app's pictures");
});

/* ------------------------------------------------------------------ lists of rows alike, two pressed */

test("explorer: a list of boxes to tick is a list, two pressed; a few rows whose names differ only in their numbers are each pressed", async () => {
  const page = tree("/item/7", [], [["heading", "Blue mug"], ["button", "Photo 1 of 4"], ["button", "Photo 2 of 4"], ["button", "Photo 3 of 4"], ["button", "Photo 4 of 4"], ["button", "Collections"]]);
  const list = sheet("/item/7", "Collections", [["checkbox", "Spring"], ["checkbox", "Bridal"], ["checkbox", "Estate"], ["checkbox", "Pearls"], ["checkbox", "Studs"]]);
  const ticked = (at) => {
    const one = sheet("/item/7", "Collections", [["checkbox", "Spring"], ["checkbox", "Bridal"], ["checkbox", "Estate"], ["checkbox", "Pearls"], ["checkbox", "Studs"]]);
    one.nodes[at + 1].selected = true;
    return one;
  };
  const names = ["Spring", "Bridal", "Estate", "Pearls", "Studs"];
  const driver = createFakeDriver({
    states: { page, list, ...Object.fromEntries(names.map((name, at) => [`t${at}`, ticked(at)])) },
    routes: { "/item/7": "page" },
    on: [{ in: "page", node: "Collections", action: "tap", go: "list" }, ...names.map((name, at) => ({ in: "list", node: name, action: "tap", go: `t${at}` })), ...names.map((name, at) => ({ in: `t${at}`, action: "key", go: "page" })), { in: "list", action: "key", go: "page" }],
    clock: fakeClock(),
    quiet: true,
  });
  await explore(driver);
  const pressed = new Set(driver.calls.filter((one) => one.op === "act" && one.hold).map((one) => one.node?.label));
  assert.equal(["Photo 1 of 4", "Photo 2 of 4", "Photo 3 of 4", "Photo 4 of 4"].filter((name) => pressed.has(name)).length, 4);
  assert.equal(names.filter((name) => pressed.has(name)).length, 2);
});

test("explorer: a surface's own Close is pressed after its other controls, so no way back to the surface is paid for it", async () => {
  const page = tree("/item/7", [], [["heading", "Blue mug"], ["button", "Type"]]);
  const types = sheet("/item/7", "Choose type", [["button", "Close"], ["button", "Rings"], ["button", "Bands"]]);
  const rings = sheet("/item/7", "Rings", [["button", "Solitaire"]]);
  const driver = createFakeDriver({
    states: { page, types, rings },
    routes: { "/item/7": "page" },
    on: [
      { in: "page", node: "Type", action: "tap", go: "types" },
      { in: "types", node: "Close", action: "tap", go: "page" },
      { in: "types", node: "Rings", action: "tap", go: "rings" },
      { in: "types", node: "Bands", action: "tap", go: "types" },
      { in: "rings", action: "key", go: "types" },
      { in: "types", action: "key", go: "page" },
    ],
    clock: fakeClock(),
    quiet: true,
  });
  await explore(driver);
  const order = driver.calls.filter((one) => one.op === "act" && one.hold).map((one) => one.node?.label);
  assert.ok(order.indexOf("Close") > order.indexOf("Bands") && order.indexOf("Close") > order.indexOf("Rings"), `pressed in this order: ${order.join(", ")}`);
});

test("explorer: a control named in --skip is never pressed and is listed as not followed, with where it was met", async () => {
  const page = tree("/item/7", [], [["heading", "Blue mug"], ["button", "Scan"]]);
  const scanner = sheet("/item/7", "Scanner", [["button", "Enable Camera"], ["button", "Enter code"]]);
  const driver = createFakeDriver({ states: { page, scanner }, routes: { "/item/7": "page" }, on: [{ in: "page", node: "Scan", action: "tap", go: "scanner" }, { in: "scanner", action: "key", go: "page" }], clock: fakeClock(), quiet: true });
  const explored = await explore(driver, { skip: ["Enable Camera"] });
  assert.ok(!driver.calls.some((one) => one.op === "act" && one.node?.label === "Enable Camera"));
  assert.match(closingLines(explored, { file: "x.json" }).join("\n"), /named in --skip were not pressed[^]*Enable Camera on \/item\/7 \(after Presses "Scan"|Enable Camera on \/item\/7 \(after/);
});
