/**
 * The device explorer's controls that save data, pressed where it is safe: a save that stays on the phone (a favorite, "Don't
 * remind me again") is pressed when the run can put the app's data back, and the data is put back once that press's branch is
 * walked; an outward action (Generate) is pressed only when named in `--press`. Every control left unpressed is one line in snap's
 * list of what needs judgment. No simulator: fake drivers and a scripted phone.
 *
 *   node --test tool/tests/explore-device-r27-press.test.mjs
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { createFakeDriver, fakeClock } from "../drivers/fake.mjs";
import { closingLines, exploreDevice, keepUnpressed, savesKind, unpressedFile, unpressedJudgment, unpressedLines } from "../explore-device.mjs";
import { explorerFlags } from "../snap.mjs";
import { TOOL } from "./skill-tools.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "explore-r27-"));
  made.push(dir);
  return dir;
};

const TAPPED = new Set(["button", "link", "tab", "switch", "cell"]);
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
      box: { x: 16, y: 60 + at * 50, w: 300, h: 40 },
      actions: TAPPED.has(role) ? ["tap"] : [],
      enabled: true,
      selected: false,
      focused: false,
      surface,
    })),
  };
}
const ADAPTER = { platform: "react-native", appDir: ".", capabilities: { explorer: "device", abortsWrites: true }, routeFiles: () => [] };

/** A background picker: a favorite, a reminder sheet behind Tips, and Generate, which opens the result. */
function studioApp() {
  const page = tree("/studio", [], [["heading", "Lifestyle Image"], ["text", "Walnut Tabletop"], ["button", "Add Walnut to Favorites"], ["button", "Generate"], ["button", "Tips"]]);
  const favored = tree("/studio", [], [["heading", "Lifestyle Image"], ["text", "Walnut Tabletop"], ["text", "Saved to your favorites"], ["button", "Details"], ["button", "Generate"], ["button", "Tips"]]);
  const tips = tree("/studio", [{ role: "sheet", title: "Before you generate" }], [["text", "Before you generate", { surface: 0 }], ["button", "Don't remind me again", { surface: 0 }], ["button", "Continue", { surface: 0 }]]);
  const result = tree("/studio", [], [["heading", "Your image"], ["text", "Ready to download"], ["button", "Download"]]);
  return createFakeDriver({
    states: { page, favored, tips, result },
    routes: { "/studio": "page" },
    on: [
      { in: "page", node: "Add Walnut to Favorites", action: "tap", go: "favored" },
      { in: "page", node: "Generate", action: "tap", go: "result" },
      { in: "page", node: "Tips", action: "tap", go: "tips" },
      { in: "tips", node: "Continue", action: "tap", go: "page" },
      { in: "tips", node: "Don't remind me again", action: "tap", go: "page" },
    ],
    clock: fakeClock(),
  });
}
const explore = (driver, options = {}) =>
  exploreDevice({ driver, root: "/nowhere", adapter: ADAPTER, settings: {}, routes: ["/studio"], clock: driver.clock, log: () => undefined, ...options });
const pressed = (driver) => driver.calls.filter((one) => one.op === "act" && one.node).map((one) => one.node.label);
/** A put back the device layer offers: each call noted with the driver's call count at that moment. */
const putBackStub = (driver) => {
  const at = [];
  const putBack = async () => {
    at.push(driver.calls.length);
    return { ok: true };
  };
  return { at, putBack };
};
const surfacesOf = (explored) => explored.flows.flatMap((flow) => flow.screens);

test("savesKind: a favorite and a remembered choice stay on the phone; Generate, a payment and an invite reach outward", () => {
  const node = (label, more = {}) => ({ role: "button", label, tag: null, surface: null, ...more });
  for (const label of ["Add Walnut to Favorites", "Favorite", "Don't remind me again", "Don’t show this again"]) assert.equal(savesKind(node(label))?.kind, "local", label);
  for (const label of ["Generate", "Generate · 1 credit", "Submit for Review", "Send invoice", "Pay $20", "Invite teammates", "Email receipt", "Use 2 credits"])
    assert.equal(savesKind(node(label))?.kind, "outward", label);
  assert.equal(savesKind(node("Email", { role: "textbox" })), null, "a field labeled Email is typed into, never sent");
  for (const label of ["Payment methods", "Posts", "Sent", "Favorites"]) assert.equal(savesKind(node(label)), null, label);
  assert.equal(savesKind(node("Delete", { surface: 0 }), { surfaces: [{ role: "alert", title: "Delete?" }] })?.kind, "deletion");
});

test("explorer: a favorite is pressed when the app's data can be put back, and put back once its branch is walked", async () => {
  const driver = studioApp();
  const { at, putBack } = putBackStub(driver);
  const explored = await explore(driver, { putBack });
  const done = pressed(driver);
  assert.ok(done.includes("Add Walnut to Favorites"), done.join(", "));
  assert.ok(done.includes("Don't remind me again"), done.join(", "));
  assert.ok(!done.includes("Generate"), "an outward action stays unpressed by default");
  assert.ok(surfacesOf(explored).some((one) => (one.expect ?? []).includes("Saved to your favorites")), "what the favorite leads to is on the canvas");
  /* The put back follows the favorite's branch (its Details pressed first) and comes before the next control of the page. */
  const favoriteAt = driver.calls.findIndex((one) => one.op === "act" && one.node?.label === "Add Walnut to Favorites");
  const tipsAt = driver.calls.findIndex((one) => one.op === "act" && one.node?.label === "Tips");
  const detailsAt = driver.calls.findIndex((one) => one.op === "act" && one.node?.label === "Details");
  assert.ok(at.length >= 2, `one put back per save pressed (${at.length})`);
  assert.ok(at.some((one) => one > Math.max(favoriteAt, detailsAt) && one <= tipsAt), `put back at ${at.join(", ")}, favorite ${favoriteAt}, details ${detailsAt}, tips ${tipsAt}`);
  /* After a put back the app is started fresh. */
  const nextOpen = driver.calls.slice(at[0]).find((one) => one.op === "open");
  assert.equal(nextOpen?.fresh, true);
  assert.deepEqual(explored.saving.map((one) => [one.label, one.kind]), [["Generate", "outward"]]);
  const lines = closingLines(explored, { file: "x.json" }).join("\n");
  assert.match(lines, /pressed, though they save data: 2 control\(s\), the app's data put back after each/);
});

test("explorer: with no way to put the data back, a favorite is left unpressed and said so", async () => {
  const driver = studioApp();
  const explored = await explore(driver);
  const done = pressed(driver);
  assert.ok(!done.includes("Add Walnut to Favorites") && !done.includes("Don't remind me again") && !done.includes("Generate"), done.join(", "));
  const kinds = Object.fromEntries(explored.saving.map((one) => [one.label, one.kind]));
  assert.deepEqual(kinds, { "Add Walnut to Favorites": "local", Generate: "outward", "Don't remind me again": "local" });
  assert.match(unpressedLines(explored).join("\n"), /"Add Walnut to Favorites" on Lifestyle Image \(\/studio\): it marks a favorite, and what it saves could not be put back on this device; to include it, run again with --press "Add Walnut to Favorites"/);
});

test("explorer: Generate is pressed only when named in --press, and its result is on the canvas", async () => {
  const plain = studioApp();
  const without = await explore(plain);
  assert.ok(!pressed(plain).includes("Generate"));
  assert.ok(!surfacesOf(without).some((one) => one.label === "Your image"));

  const driver = studioApp();
  const { at, putBack } = putBackStub(driver);
  const explored = await explore(driver, { press: ["generate"], putBack });
  assert.ok(pressed(driver).includes("Generate"), pressed(driver).join(", "));
  assert.ok(surfacesOf(explored).some((one) => (one.expect ?? []).includes("Ready to download")), "the result screen is on the canvas");
  const generateAt = driver.calls.findIndex((one) => one.op === "act" && one.node?.label === "Generate");
  assert.ok(at.some((one) => one > generateAt), "the data is put back after the press named in --press");
  assert.deepEqual(explored.saving, []);
  assert.ok(explored.pressedSaving.some((one) => one.label === "Generate" && one.asked));
  /* Exact names, as --skip matches them: a name that only starts the control's does not press it. */
  const prefix = studioApp();
  await explore(prefix, { press: ["Gen"] });
  assert.ok(!pressed(prefix).includes("Generate"));
});

test("an unpressed control reaches snap's list of what needs judgment, one line naming the screen, why and --press", async () => {
  const driver = studioApp();
  const explored = await explore(driver, { putBack: async () => ({ ok: true }) });
  const canvasDir = scratch();
  assert.equal(keepUnpressed(canvasDir, "studio", explored), true);
  const lines = unpressedJudgment(canvasDir, "studio");
  assert.deepEqual(lines, [
    'a control not pressed, so no frame shows what it leads to: "Generate" on Lifestyle Image (/studio): it submits, generates, publishes or sends, and it can spend credits or reach other people; to include it, run again with --press "Generate"',
  ]);
  assert.match(readFileSync(unpressedFile(canvasDir, "studio"), "utf8"), /"lines"/);
  assert.deepEqual(unpressedJudgment(canvasDir, "never-run"), []);
  /* snap's list of what needs judgment takes these lines for a device run. */
  const snap = readFileSync(path.join(TOOL, "snap.mjs"), "utf8");
  const list = snap.slice(snap.indexOf("const judgment = ["), snap.indexOf("];", snap.indexOf("const judgment = [")));
  assert.match(list, /plan\.explorer === "explore-device\.mjs" \? unpressedKept\(slug\)/);
  /* snap reads the same record the explorer keeps, without loading the explorer. */
  assert.match(snap, /function unpressedKept\(slug\)[\s\S]{0,300}"explorer-unpressed\.json"/);
  assert.equal(path.basename(unpressedFile(canvasDir, "studio")), "explorer-unpressed.json");
});

test("snap passes --press to the device explorer and refuses it for the browser explorer", () => {
  assert.deepEqual(explorerFlags(["--press", "Generate,Submit for Review"], { device: true }).flags, ["--press", "Generate,Submit for Review"]);
  assert.match(explorerFlags(["--press", "Generate"]).error, /^--press is read only on a phone or tablet app/);
  assert.match(readFileSync(path.join(TOOL, "explore-device.mjs"), "utf8"), /argOf\("press"\)/);
});
