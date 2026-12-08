/**
 * The device explorer on an app that opens on an intro carousel moving on by its own timer, whose Continue button shows only on
 * its last card, and on a tab bar the app draws itself (buttons in a row, nothing in the tree saying which is selected); and the
 * names phone pages and their canvases get. Trees shaped as a SwiftUI app's were recorded: a page count ("Page 1 of 3"), a title
 * printed over a list that repeats a tab's name. On the scripted fake driver: no device, no real wait.
 *
 *   node --test tool/tests/explore-device-carousel.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { createFakeDriver, fakeClock } from "../drivers/fake.mjs";
import { exploreDevice, pageNameOf, showsPager, stateWordsOf, tabTitleOf } from "../explore-device.mjs";
import { pageCanvases } from "../page-canvases.mjs";

const TAPPED = new Set(["button", "link", "tab", "cell"]);
function tree(route, nodes) {
  return {
    route,
    surfaces: [],
    nodes: nodes.map(([role, label, { x = 16, y, w = 120, h = 40 } = {}], at) => ({
      id: `n${at}`,
      tag: null,
      role,
      label,
      value: null,
      hint: null,
      box: { x, y: y ?? 80 + at * 50, w, h },
      actions: TAPPED.has(role) ? ["tap"] : [],
      enabled: true,
      selected: false,
      focused: false,
      surface: null,
    })),
  };
}

/* ------------------------------------------------------------------ a carousel on a timer */

const story = (n, extra = []) =>
  tree(null, [["text", "Managing health is hard..."], ["text", `Story ${n} of 3`], ["button", `Page ${n} of 3`, { y: 700 }], ...extra]);
const STATES = {
  story1: story(1),
  story2: story(2),
  story3: story(3, [["button", "Continue", { y: 780 }]]),
  signIn: tree(null, [["text", "Create your account"], ["button", "Continue with Apple"]]),
};
/* Each card holds for eight reads of the tree, as a timer of a few seconds holds against the explorer's reads. */
const LATER = { story1: { reads: 8, go: "story2" }, story2: { reads: 8, go: "story3" } };
const ON = [{ in: "story3", node: "Continue", action: "tap", go: "signIn" }];

const carouselApp = () => createFakeDriver({ states: STATES, routes: { "/": "story1" }, on: ON, later: LATER, clock: fakeClock() });
const explore = (driver, options = {}) =>
  exploreDevice({ driver, root: "/nowhere", adapter: { capabilities: { abortsWrites: true } }, settings: {}, routes: ["/"], clock: driver.clock, log: () => undefined, ...options });
const screensOf = (explored) => explored.flows.flatMap((flow) => flow.screens);

test("a page counting its pages shows a pager; a plain page does not", () => {
  assert.equal(showsPager(STATES.story1), true);
  assert.equal(showsPager(STATES.signIn), false);
  assert.equal(showsPager({ ...STATES.signIn, beside: 3 }), true, "content kept beside the screen is a pager's other pages");
});

test("a carousel that moves on by itself is watched until it rests, and its last card's button is pressed", async () => {
  const driver = carouselApp();
  const lines = [];
  const explored = await explore(driver, { log: (line) => lines.push(line) });
  const screens = screensOf(explored);
  const root = screens.find((one) => one.stateKind === "page");
  assert.deepEqual(root.steps, [{ waitFor: "Continue", role: "button", seconds: root.steps[0].seconds }], "the page as it rests, reached by waiting for its button");
  assert.ok(root.steps[0].seconds >= 10, "room for a slower timer than the one watched");
  const signIn = screens.find((one) => (one.expect ?? []).includes("Create your account"));
  assert.ok(signIn, "Continue was pressed and what it opens is a state");
  assert.deepEqual(signIn.steps, [...root.steps, { click: "Continue", role: "button" }]);
  assert.ok(lines.some((line) => /moves on by itself \(2 change\(s\)/.test(line)), lines.join("\n"));
});

test("a pager that never moves by itself is explored as it opens", async () => {
  const driver = createFakeDriver({ states: { story1: story(1, [["button", "Skip", { y: 780 }]]) }, routes: { "/": "story1" }, clock: fakeClock() });
  const explored = await explore(driver);
  const root = screensOf(explored).find((one) => one.stateKind === "page");
  assert.deepEqual(root.steps, []);
});

/* ------------------------------------------------------------------ names */

/* The Records tab as the app draws it: its title over the list, and a row of buttons along the bottom, the selected one unmarked. */
const records = tree("/", [
  ["text", "Records", { y: 70, h: 41 }],
  ["searchbox", "What records are you looking for?", { y: 140 }],
  ["text", "Lab results (0)", { y: 240 }],
  ["button", "Home", { x: 0, y: 800 }],
  ["button", "Records", { x: 80, y: 800 }],
  ["button", "Open actions", { x: 160, y: 800 }],
  ["button", "Reminders", { x: 240, y: 800 }],
  ["button", "Profile", { x: 320, y: 800 }],
]);

test("a tab bar the app draws: the selected tab is the one whose name the screen prints as its title", () => {
  assert.equal(tabTitleOf(records), "Records");
  assert.equal(pageNameOf(records, "/?canvas=signed-in"), "Records");
  /* A tab's name further down the page (a section) is no title. */
  const lower = tree("/", [["text", "Records", { y: 500 }], ["button", "Home", { y: 800 }], ["button", "Records", { x: 80, y: 800 }]]);
  assert.equal(tabTitleOf(lower), null);
});

test("a phone page at the app's start with no title is named by the state its address opens, never Home for all of them", () => {
  const plain = tree("/", [["text", "Hi"]]);
  assert.equal(stateWordsOf("/?canvas=signed-in-new"), "Signed in new");
  assert.equal(stateWordsOf("/settings"), null);
  assert.equal(pageNameOf(plain, "/?canvas=signed-in-new"), "Signed in new");
  assert.equal(pageNameOf(plain, "/"), "Home", "the app's first page with no state");
});

const page = (route, label, id) => ({
  id: `page-${id}`,
  title: label,
  screens: [{ id, label, route, kind: label, stateKind: "page", expect: [label], steps: [], device: "phone" }],
  edges: [],
});

test("phone canvases are named by the screen each shows, then told apart by the state their address opens", () => {
  const explored = {
    generatedAt: "2026-12-01T00:00:00.000Z",
    appUrl: null,
    pages: [],
    kinds: [],
    flows: [page("/?canvas=signed-in", "Records", "a"), page("/?canvas=signed-out", "Signed out", "b"), page("/?canvas=records", "Records", "c")],
  };
  const canvases = pageCanvases(explored);
  assert.deepEqual(
    canvases.map((one) => one.title),
    ["Records, signed in", "Signed out", "Records, records"],
  );
  assert.ok(!canvases.some((one) => one.title === "Home"));
  assert.equal(new Set(canvases.map((one) => one.slug)).size, 3);
});
