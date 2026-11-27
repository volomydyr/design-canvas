/**
 * The device explorer and presses whose answer lands late (tool/explore-device.mjs `settleTree`), and the page's budget of states
 * shared among the doors found by pressing. On the scripted fake driver: no device, no app, no real wait.
 *
 * An app often answers a press in steps: a sheet leaves, and only after its exit motion does the next surface come up, or a
 * navigation is deferred by a timer. Read too soon, such a press looks like it changed nothing, its door is lost, and the next
 * press goes to a control that has already left the screen. The fake app's `later` states stand for that: the screen stays as it
 * was for a few reads, then turns into what the press opened.
 *
 *   node --test tool/tests/explore-device-late.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { createFakeDriver, fakeClock } from "../drivers/fake.mjs";
import * as explorer from "../explore-device.mjs";

const { exploreDevice, HOLD_MS, LATE_CHANGE_MS } = explorer;
const settleTree = (options) => explorer.settleTree(options);

const TAPPED = new Set(["button", "link", "tab", "switch", "cell", "checkbox"]);
/** One tree: `nodes` as [role, label, options], ids given in order, boxes laid out down the screen. */
function tree(route, surfaces, nodes) {
  return {
    route,
    surfaces,
    nodes: nodes.map(([role, label, { surface = null, y } = {}], at) => ({
      id: `n${at}`,
      tag: null,
      role,
      label,
      value: null,
      hint: null,
      box: { x: 16, y: y ?? 60 + at * 50, w: 120, h: 40 },
      actions: TAPPED.has(role) ? ["tap"] : [],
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
const stepsOf = (explored, id) => explored.flows.flatMap((flow) => flow.screens).find((one) => one.id === id)?.steps;

/* ------------------------------------------------------------------ settleTree on its own */

/** A reader that shows `trees[i]` from the `at[i]` millisecond on, by the clock. */
const timeline = (clock, frames) => async () => {
  let shown = frames[0][1];
  for (const [from, one] of frames) if (clock.now() >= from) shown = one;
  return shown;
};
const PAGE = tree("/item/7", [], [["heading", "Blue mug"], ["button", "Add"]]);
const SHEET = sheet("/item/7", "Name this part", [["button", "Save part"]]);
const NEXT = sheet("/item/7", "Part saved", [["button", "Done"]]);

test("settleTree: a press whose sheet comes up 700 ms later is read as that sheet, not as no change", async () => {
  const clock = fakeClock();
  const read = timeline(clock, [[0, PAGE], [700, SHEET]]);
  const { stateSignature } = await import("../drivers/tree.mjs");
  const got = await settleTree({ read, idle: async () => ({ ok: true }), clock, from: stateSignature(PAGE) });
  assert.equal(got.surfaces.length, 1, "the late sheet is the answer");
  assert.ok(clock.now() >= 700 + HOLD_MS, "it was held still before it was taken");
});

test("settleTree: an answer in two steps (the sheet leaves, a gap, the next sheet) is read at its last step", async () => {
  const clock = fakeClock();
  const read = timeline(clock, [[0, SHEET], [300, PAGE], [750, NEXT]]);
  const { stateSignature } = await import("../drivers/tree.mjs");
  const got = await settleTree({ read, idle: async () => ({ ok: true }), clock, from: stateSignature(SHEET) });
  assert.equal(got.surfaces[0]?.title, "Part saved");
});

test("settleTree: a press that changes nothing is given the late wait, then the unchanged screen is the answer", async () => {
  const clock = fakeClock();
  const { stateSignature } = await import("../drivers/tree.mjs");
  const got = await settleTree({ read: async () => PAGE, idle: async () => ({ ok: true }), clock, from: stateSignature(PAGE) });
  assert.equal(stateSignature(got), stateSignature(PAGE));
  assert.ok(clock.now() >= LATE_CHANGE_MS && clock.now() < LATE_CHANGE_MS + 1000, `waited ${clock.now()} ms`);
});

test("settleTree: a replay that reaches the state it wants is taken at once", async () => {
  const clock = fakeClock();
  const { stateSignature } = await import("../drivers/tree.mjs");
  await settleTree({ read: async () => SHEET, idle: async () => ({ ok: true }), clock, want: stateSignature(SHEET) });
  assert.ok(clock.now() < HOLD_MS, `took ${clock.now()} ms`);
});

/* ------------------------------------------------------------------ the explorer on a page whose doors answer late */

/**
 * The item page: a section action named only by its text ("Add"), a row that opens a sheet late ("Price"), and inside that sheet a
 * control ("Currency") that first lets the sheet go and then, after a gap, opens a second sheet. "Delete item" opens its confirm
 * late too. A press read too soon finds none of these.
 */
function lateApp() {
  const page = tree("/item/7", [], [
    ["heading", "Blue mug"],
    ["text", "Kitchen shelf"],
    ["button", "Add"],
    ["button", "Price"],
    ["button", "Delete item"],
  ]);
  const part = sheet("/item/7", "Name this part", [["button", "Cancel"], ["button", "Add part"]]);
  const price = sheet("/choose/price", "Edit price", [["text", "Amount 12"], ["button", "Currency"]]);
  /* A route pushed from a sheet route stacks a second sheet over the first. */
  const currency = tree("/choose/currency", [{ role: "sheet", title: "Edit price" }, { role: "sheet", title: "Currency" }], [
    ["text", "Currency", { surface: 1 }],
    ["text", "US dollar", { surface: 1 }],
    ["text", "Euro", { surface: 1 }],
  ]);
  const confirm = sheet("/item/7", "Delete this item?", [["button", "Keep it"]]);
  return createFakeDriver({
    states: { page, part, partSoon: page, price, priceSoon: page, leaving: page, currency, confirm, confirmSoon: page },
    routes: { "/item/7": "page" },
    on: [
      { in: "page", node: "Add", action: "tap", go: "partSoon" },
      { in: "page", node: "Price", action: "tap", go: "priceSoon" },
      { in: "page", node: "Delete item", action: "tap", go: "confirmSoon" },
      { in: "price", node: "Currency", action: "tap", go: "leaving" },
    ],
    later: { partSoon: { reads: 3, go: "part" }, priceSoon: { reads: 4, go: "price" }, leaving: { reads: 3, go: "currency" }, confirmSoon: { reads: 5, go: "confirm" } },
    clock: fakeClock(),
  });
}

test("explorer: doors whose surface comes up late are found, a text-only section action among them, and the second level behind them", async () => {
  const explored = await explore(lateApp());
  const found = ids(explored);
  for (const id of ["item-7-name-this-part", "item-7-edit-price", "item-7-delete-this-item", "item-7-currency"]) assert.ok(found.includes(id), `${id} is found (found: ${found.join(", ")})`);
  assert.deepEqual(stepsOf(explored, "item-7-currency"), [{ click: "Price", role: "button" }, { click: "Currency", role: "button" }]);
  assert.deepEqual(stepsOf(explored, "item-7-name-this-part"), [{ click: "Add", role: "button" }]);
});

/* ------------------------------------------------------------------ the page's budget, shared */

/** Two doors: the first opens a sheet of six rows, each its own sheet; the second a sheet of two rows. */
function wideApp() {
  const page = tree("/item/7", [], [["heading", "Blue mug"], ["button", "Details"], ["button", "Places"]]);
  const rows = (prefix, n) => Array.from({ length: n }, (_, i) => `${prefix} ${String.fromCharCode(65 + i)}`);
  const details = sheet("/item/7", "Details", rows("Field", 6).map((one) => ["button", one]));
  const places = sheet("/item/7", "Places", rows("Shelf", 2).map((one) => ["button", one]));
  const states = { page, details, places };
  const on = [
    { in: "page", node: "Details", action: "tap", go: "details" },
    { in: "page", node: "Places", action: "tap", go: "places" },
  ];
  for (const [parent, list] of [["details", rows("Field", 6)], ["places", rows("Shelf", 2)]])
    for (const one of list) {
      states[one] = sheet("/item/7", `Pick ${one.toLowerCase()}`, [["text", `Choices for ${one.toLowerCase()}`]]);
      on.push({ in: parent, node: one, action: "tap", go: one });
    }
  return createFakeDriver({ states, routes: { "/item/7": "page" }, on, clock: fakeClock() });
}

test("explorer: with a page's budget smaller than its doors, every door on the page still gets its state", async () => {
  const explored = await explore(wideApp(), { perPage: 8 });
  const found = ids(explored);
  assert.equal(found.length, 8);
  assert.ok(found.includes("item-7-places"), `the later door is found (found: ${found.join(", ")})`);
  assert.ok(found.filter((one) => one.startsWith("item-7-pick-field")).length >= 3, "the first door keeps the rest");
});

test("explorer: with room for every state, sharing the budget changes nothing that is found", async () => {
  const explored = await explore(wideApp(), { perPage: 40 });
  assert.equal(ids(explored).length, 11);
});

/* ------------------------------------------------------------------ doors that share a name */

test("whatOpened: rows of one list open the same lines with other numbers; a different sheet opens different lines", async () => {
  const { whatOpened } = await import("../explore-doors.mjs");
  const page = ["Blue mug", "Edit", "Order 1040", "Order 1041"];
  assert.equal(whatOpened(page, [...page, "Order 1040 notes", "Done"]), whatOpened(page, [...page, "Order 1041 notes", "Done"]));
  assert.notEqual(whatOpened(page, [...page, "Choose labels", "Done"]), whatOpened(page, [...page, "Places", "Done"]));
});

/** Two sections, each with an action named only "Edit", each opening a sheet with no title of its own. */
function twoEditsApp() {
  const page = tree("/item/7", [], [["heading", "Blue mug"], ["text", "Labels"], ["button", "Edit"], ["text", "Places"], ["button", "Edit"]]);
  const untitled = (lines, button) => tree("/item/7", [{ role: "sheet", title: null }], [...lines.map((one) => ["text", one, { surface: 0 }]), ["button", button, { surface: 0 }]]);
  return createFakeDriver({
    states: { page, labels: untitled(["Choose labels for this item"], "Mark as Fragile"), places: untitled(["Kitchen shelf"], "Also in the garage") },
    routes: { "/item/7": "page" },
    on: [
      { in: "page", node: "id=n2", action: "tap", go: "labels" },
      { in: "page", node: "id=n4", action: "tap", go: "places" },
    ],
    clock: fakeClock(),
  });
}

test("explorer: two section actions that share the name Edit and open different untitled sheets are two doors", async () => {
  const explored = await explore(twoEditsApp());
  const sheets = explored.flows.flatMap((flow) => flow.screens).filter((one) => one.stateKind === "dialog");
  assert.equal(sheets.length, 2, sheets.map((one) => `${one.id} ${JSON.stringify(one.steps)}`).join(", "));
  assert.deepEqual(sheets.map((one) => one.steps[0].nth).sort(), [0, 1]);
});

/* ------------------------------------------------------------------ a press that sends the person to another app */

test("explorer: a press after which the app stops answering (it opened another app) is said and not followed; the run goes on", async () => {
  const page = tree("/item/7", [], [["heading", "Receipt"], ["button", "View report"], ["button", "Store"]]);
  const store = sheet("/item/7", "Pick the store", [["text", "Market Hall"]]);
  const driver = createFakeDriver({
    states: { page, away: page, store },
    routes: { "/item/7": "page" },
    on: [
      { in: "page", node: "View report", action: "tap", go: "away" },
      { in: "page", node: "Store", action: "tap", go: "store" },
    ],
    clock: fakeClock(),
  });
  /* While the app is in the background its part in it does not answer. */
  const readTree = driver.tree.bind(driver);
  let state = "page";
  const act = driver.act.bind(driver);
  driver.act = async (args) => {
    const answer = await act(args);
    state = driver.calls.filter((one) => one.op === "act").length && args.node?.label === "View report" ? "away" : state;
    return answer;
  };
  const open = driver.open.bind(driver);
  driver.open = async (args) => {
    state = "page";
    return open(args);
  };
  driver.tree = async () => {
    if (state === "away") throw new Error('the app did not answer "tree" within 15000 ms');
    return readTree();
  };
  const explored = await explore(driver);
  assert.ok(ids(explored).includes("item-7-pick-the-store"), `the press after it still runs (found: ${ids(explored).join(", ")})`);
  assert.deepEqual((explored.outside ?? []).map((one) => one.label), ["View report"]);
});

/* ------------------------------------------------------------------ the way back */

test("explorer: a sheet is left by Back, confirmed by the tree, and its controls are pressed while it is open: no replay from the page's start", async () => {
  const page = tree("/item/7", [], [["heading", "Blue mug"], ["button", "Labels"], ["button", "Places"]]);
  const labels = sheet("/item/7", "Labels", [["button", "Mark as Fragile"], ["button", "Mark as Heavy"]]);
  const fragile = sheet("/item/7", "Labels", [["text", "Fragile is on"], ["button", "Mark as Heavy"]]);
  const heavy = sheet("/item/7", "Labels", [["text", "Heavy is on"], ["button", "Mark as Fragile"]]);
  const places = sheet("/item/7", "Places", [["button", "Also in the garage"]]);
  const garage = sheet("/item/7", "Places", [["text", "Kitchen and garage"]]);
  const driver = createFakeDriver({
    states: { page, labels, fragile, heavy, places, garage },
    routes: { "/item/7": "page" },
    on: [
      { in: "page", node: "Labels", action: "tap", go: "labels" },
      { in: "page", node: "Places", action: "tap", go: "places" },
      { in: "labels", node: "Mark as Fragile", action: "tap", go: "fragile" },
      { in: "labels", node: "Mark as Heavy", action: "tap", go: "heavy" },
      { in: "places", node: "Also in the garage", action: "tap", go: "garage" },
      /* Back closes the top sheet, as a person's swipe or the system back does. */
      ...["labels", "places"].map((one) => ({ in: one, action: "key", text: "Back", go: "page" })),
      ...["fragile", "heavy"].map((one) => ({ in: one, action: "key", text: "Back", go: "page" })),
      { in: "garage", action: "key", text: "Back", go: "page" },
    ],
    clock: fakeClock(),
  });
  const explored = await explore(driver);
  assert.deepEqual(ids(explored).sort(), ["item-7", "item-7-also-in-the-garage", "item-7-labels", "item-7-mark-as-fragile", "item-7-mark-as-heavy", "item-7-places"].sort());
  assert.deepEqual(stepsOf(explored, "item-7-mark-as-heavy"), [{ click: "Labels", role: "button" }, { click: "Mark as Heavy", role: "button" }]);
  /* The page's first open, then only the end's proof that the three deepest states replay. Every way back during the walk was
     Back to a state on the way (the page), confirmed by the tree, then the presses from there pressed again on the live app. */
  const opens = driver.calls.filter((call) => call.op === "open");
  assert.equal(opens.length, 1 + 3, `the page is opened ${opens.length} times`);
  assert.equal(driver.calls.filter((call) => call.op === "act" && call.action === "key" && call.text === "Back").length, 2);
});

/* ------------------------------------------------------------------ the walk's own rules */

test("settleTree: a tree that read alike across a wait after which the app says it is quiet is taken without the hold", async () => {
  const clock = fakeClock();
  const { stateSignature } = await import("../drivers/tree.mjs");
  const read = timeline(clock, [[0, PAGE], [150, SHEET]]);
  await settleTree({ read, idle: async () => ({ ok: true, idle: true }), clock, from: stateSignature(PAGE) });
  assert.ok(clock.now() < 150 + HOLD_MS, `took ${clock.now()} ms`);
});

test("inView: the other pages of a pager, wholly beside the screen, are not shown; rows below the screen are", () => {
  const read = tree("/item/7", [], [["button", "Rings"], ["button", "Bands"], ["button", "Far below", { y: 2000 }]]);
  read.nodes[1].box.x = 420;
  const seen = explorer.inView(read, { w: 402, h: 874 });
  assert.deepEqual(seen.nodes.map((one) => one.label), ["Rings", "Far below"]);
  assert.equal(explorer.inView(read, null), read);
});

/** A sheet that opens on a lower level of its list: its own Back leads to the upper level; a choice closes it. */
function levelsApp() {
  const page = tree("/item/7", [], [["heading", "Blue mug"], ["text", "Type: Cups"], ["button", "Type"]]);
  const lower = sheet("/choose/type", "Cups", [["button", "Back"], ["button", "Mugs"], ["button", "Saucers"]]);
  const upper = sheet("/choose/type", "Kinds", [["button", "Cups"], ["button", "Plates"]]);
  const chosen = tree("/item/7", [], [["heading", "Blue mug"], ["text", "Type: Mugs"], ["button", "Type"]]);
  const saucers = tree("/item/7", [], [["heading", "Blue mug"], ["text", "Type: Saucers"], ["button", "Type"]]);
  return createFakeDriver({
    states: { page, lower, upper, chosen, saucers },
    routes: { "/item/7": "page" },
    on: [
      { in: "page", node: "Type", action: "tap", go: "lower" },
      { in: "lower", node: "Back", action: "tap", go: "upper" },
      { in: "lower", node: "Mugs", action: "tap", go: "chosen" },
      { in: "lower", node: "Saucers", action: "tap", go: "saucers" },
      { in: "upper", node: "Cups", action: "tap", go: "lower" },
    ],
    clock: fakeClock(),
  });
}

test("explorer: a sheet's own Back that leads to its upper level is a door; a choice that closes the sheet is kept", async () => {
  const explored = await explore(levelsApp());
  const found = ids(explored);
  assert.ok(found.includes("item-7-kinds"), `the upper level is found (found: ${found.join(", ")})`);
  const chosen = explored.flows.flatMap((flow) => flow.screens).filter((one) => one.steps.length === 2 && /Mugs|Saucers/.test(one.steps[1].click));
  assert.ok(chosen.length >= 1, `a choice is kept (found: ${found.join(", ")})`);
});

test("explorer: a field that takes the focus is not read as a surface outside the app, though the keyboard's words are not the app's", async () => {
  const page = tree("/item/7", [], [["heading", "Blue mug"], ["button", "Note"]]);
  const typing = tree("/item/7", [], [["heading", "Blue mug"], ["button", "Note"]]);
  typing.nodes.push({ id: "n9", tag: null, role: "textbox", label: "", value: "", hint: "Add a note", box: { x: 16, y: 300, w: 300, h: 40 }, actions: ["tap", "setText"], enabled: true, selected: false, focused: true, surface: null });
  page.nodes.push({ ...typing.nodes.at(-1), focused: false });
  const driver = createFakeDriver({ states: { page, typing }, routes: { "/item/7": "page" }, on: [{ in: "page", node: "Note", action: "tap", go: "typing" }], clock: fakeClock() });
  let checks = 0;
  const covered = async (tree, options = {}) => {
    /* The page's first open checks its picture once; only the checks after a press count here. */
    if (options.lateMs === undefined) return null;
    checks += 1;
    return { why: "the picture shows words the app's tree does not hold (Q W E R T Y)" };
  };
  covered.baseline = async () => null;
  const explored = await explore(driver, { covered });
  assert.deepEqual(explored.outside ?? [], []);
  assert.equal(checks, 0, "no picture is read for a press that only focused a field");
});

test("explorer: a box ticked inside a sheet, which changes no words, is a state of its own", async () => {
  const page = tree("/item/7", [], [["heading", "Blue mug"], ["button", "Collections"]]);
  const list = sheet("/item/7", "Collections", [["checkbox", "Spring"], ["checkbox", "Bridal"]]);
  const ticked = sheet("/item/7", "Collections", [["checkbox", "Spring"], ["checkbox", "Bridal"]]);
  ticked.nodes[1].selected = true;
  const driver = createFakeDriver({
    states: { page, list, ticked },
    routes: { "/item/7": "page" },
    on: [
      { in: "page", node: "Collections", action: "tap", go: "list" },
      { in: "list", node: "Spring", action: "tap", go: "ticked" },
    ],
    clock: fakeClock(),
  });
  const explored = await explore(driver);
  const kept = explored.flows.flatMap((flow) => flow.screens).find((one) => one.steps.length === 2);
  assert.ok(kept, `found: ${ids(explored).join(", ")}`);
  assert.deepEqual(kept.steps.at(-1), { click: "Spring", role: "checkbox" });
});

/* ------------------------------------------------------------------ the remaining kinds of door */

test("explorer: a plain text field over a list is typed as a search when typing narrows the list; a form's field is not", async () => {
  const page = tree("/item/7", [], [["heading", "Blue mug"], ["button", "Change SKU"], ["button", "Notes"]]);
  const field = (hint) => ({ id: "f", tag: null, role: "textbox", label: "", value: "", hint, box: { x: 16, y: 40, w: 300, h: 40 }, actions: ["tap", "setText"], enabled: true, selected: false, focused: false, surface: 0 });
  const list = sheet("/choose/sku", "Choose SKU", [["button", "UN-0196"], ["button", "UN-0399"], ["button", "ER-0247"]]);
  list.nodes.push(field("Search by SKU or name"));
  const narrowed = sheet("/choose/sku", "Choose SKU", [["text", "No SKU matches"]]);
  narrowed.nodes.push({ ...field("Search by SKU or name"), value: "a" });
  const notes = sheet("/item/7", "Notes", [["button", "Save note"]]);
  notes.nodes.push(field("Write a note"));
  const driver = createFakeDriver({
    states: { page, list, narrowed, notes },
    routes: { "/item/7": "page" },
    on: [
      { in: "page", node: "Change SKU", action: "tap", go: "list" },
      { in: "page", node: "Notes", action: "tap", go: "notes" },
      { in: "list", node: "id=f", action: "setText", go: "narrowed" },
    ],
    clock: fakeClock(),
  });
  const explored = await explore(driver);
  const searched = explored.flows.flatMap((flow) => flow.screens).find((one) => one.stateKind === "search" || /No SKU matches/.test((one.expect ?? []).join(" ")));
  assert.ok(searched, `the search is a state (found: ${ids(explored).join(", ")})`);
  assert.deepEqual(searched.steps.at(-1), { fill: "Search by SKU or name", with: "a" });
  assert.ok(!driver.calls.some((call) => call.op === "act" && call.action === "setText" && call.state === "notes"), "a form's field (no list beside it) is not typed");
});

test("explorer: a choice that hands back a value and closes its sheet is kept when the page behind it changed, numbers included", async () => {
  const page = tree("/item/7", [], [["heading", "Blue mug"], ["text", "SKU UN-0196"], ["button", "Change SKU"]]);
  const list = sheet("/choose/sku", "Choose SKU", [["button", "Close"], ["button", "UN-0399"]]);
  const picked = tree("/item/7", [], [["heading", "Blue mug"], ["text", "SKU UN-0399"], ["button", "Change SKU"]]);
  const driver = createFakeDriver({
    states: { page, list, picked },
    routes: { "/item/7": "page" },
    on: [
      { in: "page", node: "Change SKU", action: "tap", go: "list" },
      { in: "list", node: "Close", action: "tap", go: "page" },
      { in: "list", node: "UN-0399", action: "tap", go: "picked" },
    ],
    clock: fakeClock(),
  });
  const explored = await explore(driver);
  const chosen = explored.flows.flatMap((flow) => flow.screens).find((one) => one.steps.length === 2 && one.steps[1].click === "UN-0399");
  assert.ok(chosen, `the choice is kept (found: ${ids(explored).join(", ")})`);
  assert.ok(!explored.flows.flatMap((flow) => flow.screens).some((one) => one.steps.at(-1)?.click === "Close"), "closing with nothing changed is no state");
});

test("explorer: under named routes, a page pushed from the page (navigation deeper after the press) is a state of it, explored with it, and left by Back", async () => {
  /* `stack`: how deep the app's navigation is (the canvas part says it); the scanner is pushed over the page. */
  const page = { ...tree("/item/7", [], [["heading", "Blue mug"], ["button", "Scan SKU"]]), stack: 1 };
  const scanner = { ...tree("/scanner", [], [["heading", "Scanner"], ["button", "Enter SKU manually"]]), stack: 2 };
  const manual = { ...tree("/scanner", [{ role: "sheet", title: "Enter SKU" }], [["text", "Enter SKU", { surface: 0 }], ["button", "Done", { surface: 0 }]]), stack: 3 };
  const driver = createFakeDriver({
    states: { page, scanner, manual },
    routes: { "/item/7": "page" },
    on: [
      { in: "page", node: "Scan SKU", action: "tap", go: "scanner" },
      { in: "scanner", node: "Enter SKU manually", action: "tap", go: "manual" },
      { in: "scanner", action: "key", text: "Back", go: "page" },
      { in: "manual", action: "key", text: "Back", go: "scanner" },
    ],
    clock: fakeClock(),
  });
  const explored = await explore(driver);
  assert.deepEqual(explored.notExplored ?? [], []);
  const inner = explored.flows.flatMap((flow) => flow.screens).find((one) => one.surface === "Enter SKU");
  assert.deepEqual(inner?.steps, [{ click: "Scan SKU", role: "button" }, { click: "Enter SKU manually", role: "button" }], ids(explored).join(", "));
});

test("explorer: past the depth, a change inside one surface that brings a Save is followed, so the Save is pressed", async () => {
  const page = tree("/item/7", [], [["heading", "Blue mug"], ["text", "No photo yet"], ["button", "Add media"]]);
  const picker = sheet("/media", "Choose media", [["button", "Photo one"]]);
  const chosen = sheet("/media", "Choose media", [["text", "One photo chosen"], ["button", "Photo one"], ["button", "Save"]]);
  const saved = tree("/item/7", [], [["heading", "Blue mug"], ["text", "One photo"], ["button", "Add media"]]);
  const driver = createFakeDriver({
    states: { page, picker, chosen, saved },
    routes: { "/item/7": "page" },
    on: [
      { in: "page", node: "Add media", action: "tap", go: "picker" },
      { in: "picker", node: "Photo one", action: "tap", go: "chosen" },
      { in: "chosen", node: "Save", action: "tap", go: "saved" },
    ],
    clock: fakeClock(),
  });
  const explored = await explore(driver);
  const after = explored.flows.flatMap((flow) => flow.screens).find((one) => one.steps.at(-1)?.click === "Save");
  assert.deepEqual(after?.steps.map((one) => one.click), ["Add media", "Photo one", "Save"], ids(explored).join(", "));
});

test("explorer: a menu item that closes its menu and hands over to the system is said and not followed, with no picture", async () => {
  const page = tree("/item/7", [], [["heading", "Blue mug"], ["button", "More options"]]);
  const menu = sheet("/item/7", "Options for this image", [["button", "Export image"], ["button", "Close"]]);
  const handed = { ...page, handedOver: "a share sheet" };
  const driver = createFakeDriver({
    states: { page, menu, handed },
    routes: { "/item/7": "page" },
    on: [
      { in: "page", node: "More options", action: "tap", go: "menu" },
      { in: "menu", node: "Export image", action: "tap", go: "handed" },
      { in: "menu", node: "Close", action: "tap", go: "page" },
    ],
    clock: fakeClock(),
  });
  let pictures = 0;
  const covered = async (tree, options = {}) => {
    /* Opens check the picture (the first one, and the one after the app is started again); a press's own check is counted. */
    if (options.lateMs !== undefined) pictures += 1;
    return null;
  };
  const explored = await explore(driver, { covered });
  assert.deepEqual((explored.outside ?? []).map((one) => one.label), ["Export image"]);
  assert.equal(pictures, 0, "no picture is read for the press that handed over");
});

test("settleTree: with a driver that says when the app is quiet, the wait is the app's own, not a fixed hold", async () => {
  const clock = fakeClock();
  const { stateSignature } = await import("../drivers/tree.mjs");
  const read = timeline(clock, [[0, PAGE], [200, SHEET]]);
  const asked = [];
  /* The app answers at 200 ms and is quiet 300 ms later; the driver's wait (which counts from the press, as the app's canvas part
     does) returns then, or when its time is up. */
  const idle = async ({ ms }) => {
    asked.push(ms);
    const quietAt = 500;
    const until = Math.min(clock.now() + ms, Math.max(clock.now(), quietAt));
    await clock.sleep(until - clock.now());
    return { ok: true, idle: clock.now() >= quietAt };
  };
  const got = await settleTree({ read, idle, clock, from: stateSignature(PAGE) });
  assert.equal(got.surfaces.length, 1);
  assert.ok(clock.now() <= 500 + 150, `taken at ${clock.now()} ms, as soon as the app was quiet`);
  assert.ok(asked.some((ms) => ms > 150), "the driver was asked to wait for quiet, not for a beat");
});
