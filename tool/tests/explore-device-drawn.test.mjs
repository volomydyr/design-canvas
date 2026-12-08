/**
 * A tab bar the app draws itself that keeps every tab mounted and hides all but one at opacity 0 (a SwiftUI ZStack): the app's
 * tree lists every tab's content whichever tab shows, so the trees of the tabs are identical, and only the phone's picture tells
 * them apart. The tree and the picture's words are shaped as a SwiftUI app's were recorded: a "coming soon" placeholder read as
 * one combined line, a title over a list, the bar's buttons with nothing marked selected. On the scripted fake driver, with a
 * fake picture reader: no device, no real wait.
 *
 *   node --test tool/tests/explore-device-drawn.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { createFakeDriver, fakeClock } from "../drivers/fake.mjs";
import { drawnChange, drawnExpect, exploreDevice, lineShown, samePicture } from "../explore-device.mjs";

const TAPPED = new Set(["button", "link", "tab", "cell"]);
const node = ([role, label, { x = 16, y, w = 370, h = 40 } = {}], at) => ({
  id: `n${at}`,
  tag: null,
  role,
  label,
  value: null,
  hint: null,
  box: { x, y: y ?? 100 + at * 50, w, h },
  actions: TAPPED.has(role) ? ["tap"] : [],
  enabled: true,
  selected: false,
  focused: false,
  surface: null,
});

const HOME_WIP = "Home work in progress. This feature is coming soon.";
const REMINDERS_WIP = "Reminders work in progress. This feature is coming soon.";
/* Every tab's content is in the tree, the hidden ones too, in the order the app stacks them; the bar's buttons along the bottom. */
const NODES = [
  ["text", HOME_WIP, { y: 60, h: 760 }],
  ["text", "Records", { y: 70 }],
  ["text", "Lab results (0)", { y: 240 }],
  ["image", "icon-tabler_clock", { y: 300 }],
  ["text", REMINDERS_WIP, { y: 60, h: 760 }],
  ["button", "Home", { x: 0, y: 800, w: 80 }],
  ["button", "Records", { x: 80, y: 800, w: 80 }],
  ["button", "Reminders", { x: 240, y: 800, w: 80 }],
].map(node);
/* What the phone's picture prints on each tab, top to bottom, the bar's names last. */
const BAR = ["Home", "Records", "Reminders"];
const SHOWS = {
  records: ["Records", "What records are you looking for?", "Lab results (0)", ...BAR],
  home: ["Home - Work in progress", "This feature is coming soon", ...BAR],
  reminders: ["Reminders - Work in progress", "This feature is coming soon", ...BAR],
};
const tabTree = (shows) => ({ route: null, surfaces: [], nodes: NODES, shows });
const STATES = { records: tabTree(SHOWS.records), home: tabTree(SHOWS.home), reminders: tabTree(SHOWS.reminders) };
const ON = ["records", "home", "reminders"].flatMap((from) =>
  [
    ["Home", "home"],
    ["Records", "records"],
    ["Reminders", "reminders"],
  ].map(([label, go]) => ({ in: from, node: label, action: "tap", go })),
);

/** The picture reader's words for a list of lines, as the recognizer gives them: a line each, its place on the screen. */
const wordsOf = (lines) => lines.map((text, at) => ({ text, confidence: 1, x: 20, y: 100 + at * 60, w: 200, h: 30 }));

/**
 * The picture check as the explorer uses it on iOS: called after a press that changed nothing in the tree, with the state's own
 * picture as `before` (read lazily, as the real one reads it in the same call); `baseline` keeps the screen unread; `readWords`
 * reads kept pictures in one call.
 */
function fakePictures(driver) {
  const read = { count: 0 };
  let kept = 0;
  const bytesOf = (lines) => Buffer.from(lines.join("\n"));
  const linesOf = (bytes) => Buffer.from(bytes).toString().split("\n").filter(Boolean);
  const check = async (tree, { before = null } = {}) => {
    if (before?.bytes && !before.words) {
      read.count += 1;
      before.words = wordsOf(linesOf(before.bytes));
    }
    read.count += 1;
    return { words: wordsOf(tree.shows), bytes: bytesOf(tree.shows) };
  };
  check.baseline = async () => {
    kept += 1;
    const tree = await driver.tree();
    return { file: `state-${kept}.png`, bytes: bytesOf(tree.shows) };
  };
  check.readWords = async (list) => {
    read.count += 1;
    for (const one of list) one.words = wordsOf(linesOf(one.bytes));
  };
  return { check, read };
}

const explore = (driver, covered) =>
  exploreDevice({ driver, root: "/nowhere", adapter: { capabilities: { abortsWrites: true } }, settings: {}, routes: ["/?canvas=signed-in"], covered, clock: driver.clock, log: () => undefined });

/* ------------------------------------------------------------------ the reading rules */

const words = (lines) => wordsOf(lines);

test("a tree line is printed when its words follow one another in the picture, never when they are scattered over the screen", () => {
  assert.equal(lineShown(HOME_WIP, words(SHOWS.home)), true, "the placeholder's title and line, read as two lines");
  assert.equal(lineShown(HOME_WIP, words(SHOWS.reminders)), false, "the bar's Home and another tab's title are not this line");
  assert.equal(lineShown(HOME_WIP, words(SHOWS.records)), false);
  assert.equal(lineShown("Lab results (0)", words(SHOWS.records)), true);
  assert.equal(lineShown("icon-tabler_clock", words(SHOWS.home)), false, "an image's name is never printed");
  assert.equal(lineShown("(0)", words(SHOWS.records)), null, "nothing to look for");
});

test("a press drew another screen when the picture lost a line and gained one the tree holds", () => {
  const tree = tabTree(SHOWS.records);
  assert.equal(drawnChange(words(SHOWS.records), words(SHOWS.home), tree), true);
  assert.equal(drawnChange(words(SHOWS.records), words(SHOWS.records), tree), false, "the same picture");
  assert.equal(drawnChange(words(SHOWS.records), words([...SHOWS.records.slice(0, -1), "Allow access to Photos?"]), tree), false, "a line the tree does not hold is a surface over the app");
  assert.ok(samePicture({ words: words(SHOWS.home) }, { words: words(SHOWS.home) }));
  assert.ok(!samePicture({ words: words(SHOWS.home) }, { words: words(SHOWS.reminders) }));
});

test("a state's claims are only words its picture prints: the tab that opens on Records never claims the hidden Home text", () => {
  const lines = new Set([HOME_WIP, "Records", "Lab results (0)", "icon-tabler_clock", REMINDERS_WIP]);
  assert.deepEqual(drawnExpect([HOME_WIP, "icon-tabler_clock"], lines, words(SHOWS.records)), ["Records", "Lab results (0)"]);
  assert.deepEqual(drawnExpect([HOME_WIP, "Records"], lines, words(SHOWS.records)), ["Records", "Lab results (0)"], "kept, topped up with a printed line");
  assert.deepEqual(drawnExpect([], lines, words(SHOWS.reminders), { before: words(SHOWS.home) }), [REMINDERS_WIP]);
  assert.deepEqual(drawnExpect([HOME_WIP], lines, []), [HOME_WIP], "no words read: the claims stay as they were");
});

/* ------------------------------------------------------------------ the walk */

test("tabs whose trees are identical are told apart by the picture: each is its own state, claimed by what it shows", async () => {
  const driver = createFakeDriver({ states: STATES, routes: { "/": "records" }, on: ON, clock: fakeClock() });
  const { check } = fakePictures(driver);
  const explored = await explore(driver, check);
  const screens = explored.flows.flatMap((flow) => flow.screens);
  const root = screens.find((one) => one.stateKind === "page" && one.steps.length === 0);
  assert.equal(root.label, "Records", "named by the tab it shows");
  assert.deepEqual(root.expect, ["Records", "Lab results (0)"], "never the hidden Home layer's words");
  const home = screens.find((one) => one.label === "Home");
  const reminders = screens.find((one) => one.label === "Reminders");
  assert.ok(home && reminders, screens.map((one) => one.label).join(", "));
  assert.deepEqual(home.expect, [HOME_WIP]);
  assert.deepEqual(reminders.expect, [REMINDERS_WIP]);
  /* Each tab once, by its shortest way: Records from another tab is the page's start again, never a second Records state. */
  assert.equal(screens.length, 3, screens.map((one) => `${one.label} ${JSON.stringify(one.steps)}`).join("\n"));
  assert.deepEqual(home.steps, [{ click: "Home", role: "button" }]);
  assert.deepEqual(reminders.steps, [{ click: "Reminders", role: "button" }]);
  /* Only the tab already showing reads as nothing new. */
  assert.deepEqual(explored.nothingNew.map((one) => one.label), ["Records"]);
});

test("replay of a state whose tree another shares: its presses are pressed again from a fresh open and the tree confirms them", async () => {
  const driver = createFakeDriver({ states: STATES, routes: { "/": "records" }, on: ON, clock: fakeClock() });
  const { check } = fakePictures(driver);
  const explored = await explore(driver, check);
  const screens = explored.flows.flatMap((flow) => flow.screens);
  /* Each tab state was reached from a fresh open by its own press at least once more after it was found (the walk's way back
     and the end-of-page replay): an open, then that press as the next act. */
  const pressedAfterOpen = new Set();
  driver.calls.forEach((one, at) => {
    if (one.op !== "open") return;
    const next = driver.calls.slice(at + 1).find((call) => call.op === "act" || call.op === "open");
    if (next?.op === "act") pressedAfterOpen.add(next.node?.label);
  });
  assert.ok(pressedAfterOpen.has("Home") && pressedAfterOpen.has("Reminders"), [...pressedAfterOpen].join(", "));
  /* The replay compares trees, which the tabs share, so both stay: what the picture shows is proved by the capture's pictures. */
  assert.ok(screens.some((one) => one.label === "Home") && screens.some((one) => one.label === "Reminders"));
});

test("without the phone's picture, the walk is as before: identical trees are one state", async () => {
  const driver = createFakeDriver({ states: STATES, routes: { "/": "records" }, on: ON, clock: fakeClock() });
  const explored = await explore(driver, null);
  const screens = explored.flows.flatMap((flow) => flow.screens);
  assert.equal(screens.length, 1);
});
