/**
 * Tests for the app driver seam that every phone platform shares: the tree helpers (`drivers/tree.mjs`), the in-app contract
 * (`drivers/contract.mjs`: marks, launch inputs, the address parser), the scripted fake driver and the loader
 * (`drivers/fake.mjs`, `drivers/index.mjs`). Pure: no device, no browser, no app.
 *
 *   node --test tool/tests/drivers-tree.test.mjs
 *
 * The trees under fixtures/device-records/trees/ are hand-made, in points on a 402x874 phone: a tab bar, a sheet, an alert over
 * the sheet, a form, a scrolling list.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { ACTIONS, DRIVER_METHODS, DRIVER_NAMES, checkDriver, driverNameOf, loadDriver, openDriver } from "../drivers/index.mjs";
import { LAUNCH, MARKS, launchInputs, markOfSelector, parseCanvasAddress } from "../drivers/contract.mjs";
import { createFakeDriver, fakeClock } from "../drivers/fake.mjs";
import { TAG, checkTree, findTarget, isTagTarget, openSurface, readTreeClaims, stateSignature, surfaceText, surfaceWords, treeOrigins } from "../drivers/tree.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const tree = (name) => JSON.parse(readFileSync(path.join(HERE, "fixtures", "device-records", "trees", `${name}.json`), "utf8"));
const FIXTURES = ["tab-bar", "sheet", "alert", "form", "list"];

/* ------------------------------------------------------------------ the tree's shape */

test("every hand-made tree has the shape a driver's tree() answers", () => {
  for (const name of FIXTURES) assert.deepEqual(checkTree(tree(name)), [], name);
});

test("checkTree names what is wrong with a tree, one line each", () => {
  assert.deepEqual(checkTree(null), ["the tree is not an object"]);
  const bad = tree("sheet");
  bad.nodes[3].surface = 4;
  delete bad.nodes[0].box;
  bad.nodes[1].actions = ["swipe"];
  bad.nodes.push({ ...bad.nodes[2] });
  const problems = checkTree(bad);
  assert.ok(problems.some((line) => /node h1 has no box/.test(line)), problems.join("\n"));
  assert.ok(problems.some((line) => /node s0 sits on surface 4, and only 1 surface is open/.test(line)), problems.join("\n"));
  assert.ok(problems.some((line) => /node t1 has an action "swipe"; actions are tap, setText, key, scroll, focus/.test(line)), problems.join("\n"));
  assert.ok(problems.some((line) => /node id b1 appears twice/.test(line)), problems.join("\n"));
});

/* ------------------------------------------------------------------ the open surface and its words */

test("the open surface is the screen when nothing is open, else the whole open stack", () => {
  assert.deepEqual(openSurface(tree("tab-bar")), { open: false, top: null, surfaces: [] });
  assert.deepEqual(openSurface(tree("alert")).top, { role: "alert", title: "Discard changes?" });
  assert.deepEqual(surfaceWords(tree("tab-bar")), ["Orders", "3 open orders", "New Order", "Home", "Orders", "Settings"]);
  /* A sheet's words, never the screen behind it (trap 24 on the web). */
  assert.deepEqual(surfaceWords(tree("sheet")), ["Filter", "Only open", "1", "Apply", "Close"]);
  /* An alert over a sheet: both are the open stack, as two open dialogs are on the web. */
  assert.deepEqual(surfaceWords(tree("alert")), ["Filter", "Apply", "Discard changes?", "Your filter will be lost.", "Discard", "Cancel"]);
  assert.equal(surfaceText(tree("sheet")), "Filter\nOnly open\n1\nApply\nClose");
});

test("a field's value is its words, its placeholder is not", () => {
  const words = surfaceWords(tree("form"));
  assert.ok(words.includes("Ada"));
  assert.ok(!words.includes("you@example.com"));
  assert.ok(!words.includes("Search settings"));
  /* A control of zero size is not on screen, so its words are not either. */
  assert.ok(!words.includes("Help"));
});

test("a state's signature is its open surfaces and its words, as the web explorer keys a state", () => {
  const home = stateSignature(tree("tab-bar"));
  assert.equal(home, "0|3 open orders\nHome\nNew Order\nOrders\nSettings");
  assert.equal(stateSignature(tree("sheet")), "1|1\nApply\nClose\nFilter\nOnly open");
  /* The same words in another order are the same state; a surface more is another. */
  const shuffled = tree("tab-bar");
  shuffled.nodes.reverse();
  assert.equal(stateSignature(shuffled), home);
  const opened = tree("tab-bar");
  opened.surfaces = [{ role: "menu", title: "" }];
  opened.nodes = opened.nodes.map((node) => ({ ...node, surface: 0 }));
  assert.notEqual(stateSignature(opened), home);
});

/* ------------------------------------------------------------------ finding a target */

test("a control is found by its exact name among the roles asked for, never a heading with the same words", () => {
  const found = findTarget(tree("tab-bar"), { name: "Orders", kind: "control" });
  assert.equal(found.node.id, "tab2");
  assert.equal(findTarget(tree("tab-bar"), { name: "Orders", kind: "control", roles: ["heading"] }).node.id, "h1");
  assert.equal(findTarget(tree("tab-bar"), { name: "orders", kind: "control" }).error.kind, "missing");
});

test("tag= finds a control by its test id, whatever its role", () => {
  assert.equal(TAG, "tag=");
  assert.equal(isTagTarget("tag=new-order"), true);
  assert.equal(isTagTarget("New Order"), false);
  assert.equal(findTarget(tree("tab-bar"), { name: "tag=new-order", kind: "control" }).node.id, "b1");
  assert.equal(findTarget(tree("list"), { name: "tag=orders-list", kind: "control" }).node.id, "l1");
});

test("several matches without nth is ambiguous, in the web's words; nth picks one and -1 is the last", () => {
  const twice = findTarget(tree("list"), { name: "Edit", kind: "control" });
  assert.equal(twice.error.kind, "ambiguous");
  assert.equal(twice.error.message, '2 visible controls are named "Edit": add nth (from 0) or within (the name or tag= of what holds it) to say which; nth -1 is the last');
  assert.equal(findTarget(tree("list"), { name: "Edit", kind: "control", nth: 0 }).node.id, "e1");
  assert.equal(findTarget(tree("list"), { name: "Edit", kind: "control", nth: -1 }).node.id, "e2");
  const past = findTarget(tree("list"), { name: "Edit", kind: "control", nth: 2 });
  assert.equal(past.error.kind, "missing");
  assert.equal(past.error.message, 'nth 2 asked for, and only 2 control(s) named "Edit" are showing');
  const byRole = findTarget(tree("list"), { name: "Edit", kind: "control", roles: ["button"], label: "button" });
  assert.match(byRole.error.message, /^2 visible buttons are named "Edit"/);
  const tagged = tree("list");
  tagged.nodes.find((node) => node.id === "e2").tag = "row-1001";
  assert.equal(findTarget(tagged, { name: "tag=row-1001", kind: "control" }).error.message, "2 visible elements match tag=row-1001: add nth (from 0) or within (the name or tag= of what holds it) to say which; nth -1 is the last");
});

test("within narrows to what lies inside a control's box, or to an open surface by its title", () => {
  assert.equal(findTarget(tree("list"), { name: "Edit", kind: "control", within: "tag=row-1002" }).node.id, "e2");
  assert.equal(findTarget(tree("list"), { name: "Edit", kind: "control", within: "Order 1001" }).node.id, "e1");
  assert.equal(findTarget(tree("alert"), { name: "Apply", kind: "control", within: "Filter" }).node.id, "s3");
  const nowhere = findTarget(tree("list"), { name: "Edit", kind: "control", within: "tag=row-9" });
  assert.equal(nowhere.error.kind, "missing");
  assert.match(nowhere.error.message, /^no visible control named "Edit" inside tag=row-9/);
});

test("a missing target says what is showing and how many matches the tree had, hidden ones and why", () => {
  const gone = findTarget(tree("sheet"), { name: "New Order", kind: "control" });
  assert.equal(gone.error.kind, "missing");
  assert.equal(gone.error.message, 'no visible control named "New Order". What is showing: "Apply", "Close". Matches: 1 in the tree, 1 hidden (under another surface)');
  const help = findTarget(tree("form"), { name: "Help", kind: "control" });
  assert.match(help.error.message, /Matches: 1 in the tree, 1 hidden \(zero size 0x0\)$/);
  const tag = findTarget(tree("form"), { name: "tag=nope", kind: "control" });
  assert.equal(tag.error.message, "no visible element matching tag=nope. Matches: 0 in the tree");
});

test("a field is found by its label, then by its placeholder, and by tag=", () => {
  assert.equal(findTarget(tree("form"), { name: "Email", kind: "field" }).node.id, "f1");
  assert.equal(findTarget(tree("form"), { name: "Search settings", kind: "field" }).node.id, "f3");
  assert.equal(findTarget(tree("form"), { name: "tag=email-field", kind: "field" }).node.id, "f1");
  /* A switch is a control, not a field. */
  assert.equal(findTarget(tree("form"), { name: "Notifications", kind: "field" }).error.kind, "missing");
});

/* ------------------------------------------------------------------ claims */

test("claims are read from the open surface; words under it are covered, by the surface on top", () => {
  const read = readTreeClaims(tree("sheet"), { claims: ["Only open", "3 open orders", "Nowhere"] });
  assert.deepEqual([...read.seen], ["Only open"]);
  assert.deepEqual([...read.covered], ["3 open orders"]);
  assert.deepEqual([...read.below], []);
  assert.equal(read.covers.get("3 open orders"), 'sheet "Filter"');
  assert.equal(read.met, false);
  assert.equal(read.text, "Filter\nOnly open\n1\nApply\nClose");
  assert.equal(read.selector, null);
  assert.equal(readTreeClaims(tree("tab-bar"), { claims: ["3 open orders", "New Order"] }).met, true);
  /* The alert's own words are on top; the sheet's are in the open stack too, as on the web. */
  assert.equal(readTreeClaims(tree("alert"), { claims: ["Discard changes?", "Filter"] }).met, true);
});

test("an expectSelector is read through the mark it names: present, with a box when it says :not(:empty)", () => {
  const list = tree("list");
  assert.equal(readTreeClaims(list, { selector: '[data-explore-state="shop/orders-row/2-cards:default"]:not(:empty)' }).selector, true);
  assert.equal(readTreeClaims(list, { selector: '[data-explore-state="shop/orders-row/3-empty:default"]' }).selector, true);
  assert.equal(readTreeClaims(list, { selector: '[data-explore-state="shop/orders-row/3-empty:default"]:not(:empty)' }).selector, false);
  assert.equal(readTreeClaims(list, { selector: '[data-explore-state="shop/orders-row/9-none:default"]' }).selector, false);
  assert.equal(readTreeClaims(list, { selector: "[data-testid=orders-list]" }).selector, true);
  /* Behind an open surface a mark keeps the plain presence test, as an element behind a dialog does on the web. */
  const sheet = readTreeClaims(tree("sheet"), { selector: '[data-testid="new-order"]' });
  assert.equal(sheet.selector, true);
  assert.equal(sheet.selectorCover, null);
  const unread = readTreeClaims(list, { selector: "div.card > span" });
  assert.equal(unread.selector, false);
  assert.match(unread.selectorWhy, /no mark a device tree carries/);
});

test("the marks are the words every runtime writes, and selectors map onto them", () => {
  assert.equal(MARKS.pinned, "canvas-pinned");
  assert.equal(MARKS.pinnedUnknown, "canvas-pinned:unknown");
  assert.equal(MARKS.systemReady, "canvas-system-ready");
  assert.equal(MARKS.exploreState("shop/q1/2-cards", "default"), "explore-state:shop/q1/2-cards:default");
  assert.equal(MARKS.cell("buttons", "primary", "pressed"), "canvas-cell:buttons/primary/pressed");
  assert.deepEqual(markOfSelector('[data-explore-state="shop/q1/2-cards:default"]:not(:empty)'), { tag: "explore-state:shop/q1/2-cards:default", box: true });
  assert.deepEqual(markOfSelector("[data-explore-state='a/b/c:d']"), { tag: "explore-state:a/b/c:d", box: false });
  assert.deepEqual(markOfSelector("[data-canvas-pinned]"), { tag: "canvas-pinned", box: false });
  assert.deepEqual(markOfSelector('[data-canvas-pinned="unknown"]'), { tag: "canvas-pinned:unknown", box: false });
  assert.deepEqual(markOfSelector("[data-system-ready]"), { tag: "canvas-system-ready", box: false });
  assert.deepEqual(markOfSelector("[data-testid=save]"), { tag: "save", box: false });
  assert.equal(markOfSelector("main .row"), null);
});

/* ------------------------------------------------------------------ press origins */

test("an origin is measured from the one node it names, in the frame's points, as the capture records it", () => {
  const { origins, misses } = treeOrigins(tree("tab-bar"), [
    { to: "new", origin: "New Order" },
    { to: "settings", origin: "tag=tab-settings" },
  ], { frame: { w: 402, h: 874 } });
  assert.deepEqual(misses, []);
  assert.deepEqual(origins, [
    { to: "new", origin: "New Order", x: 280, y: 56, w: 106, h: 36 },
    { to: "settings", origin: "tag=tab-settings", x: 268, y: 800, w: 134, h: 50 },
  ]);
});

test("an origin that names no node, or two, fails as a claim in the capture's words; one outside the picture too", () => {
  const { origins, misses } = treeOrigins(tree("list"), [
    { to: "edit", origin: "Edit" },
    { to: "gone", origin: "Archive" },
  ], { frame: { w: 402, h: 874 } });
  assert.deepEqual(origins, []);
  assert.deepEqual(misses, [
    { claim: 'origin "Edit" (edge to edit) resolves to exactly one visible place, and it resolved to 2', met: false },
    { claim: 'origin "Archive" (edge to gone) resolves to exactly one visible place, and it resolved to 0', met: false },
  ]);
  const far = treeOrigins(tree("tab-bar"), [{ to: "s", origin: "Settings" }], { frame: { w: 402, h: 700 } });
  assert.deepEqual(far.misses, [{ claim: 'origin "Settings" (edge to s) sits inside the captured picture, and it measured at 268,800 134x50 on a 402x700 shot', met: false }]);
  /* A few points of overhang is rounding at the edge, clamped in. */
  const edge = treeOrigins(tree("tab-bar"), [{ to: "s", origin: "Settings" }], { frame: { w: 400, h: 874 } });
  assert.deepEqual(edge.origins, [{ to: "s", origin: "Settings", x: 266, y: 800, w: 134, h: 50 }]);
});

test("the origin of a pressed row is the row itself, not the list around it", () => {
  const row = tree("list");
  row.nodes.find((node) => node.id === "l1").label = "Order 1001";
  const { origins } = treeOrigins(row, [{ to: "row", origin: "Order 1001" }], { frame: { w: 402, h: 874 } });
  assert.deepEqual(origins, [{ to: "row", origin: "Order 1001", x: 0, y: 100, w: 402, h: 60 }]);
});

/* ------------------------------------------------------------------ the address and the launch inputs */

test("a frame's address parses the same on every runtime: a screen, its pinned state, a slotted option", () => {
  assert.deepEqual(parseCanvasAddress("/orders"), { kind: "screen", route: "/orders", path: "/orders", query: {}, hash: "", state: null, explore: null, system: null });
  assert.deepEqual(parseCanvasAddress("/orders?canvas=empty"), { kind: "screen", route: "/orders", path: "/orders", query: {}, hash: "", state: "empty", explore: null, system: null });
  assert.deepEqual(parseCanvasAddress("/orders?tab=open&canvas=failed%20load"), { kind: "screen", route: "/orders?tab=open", path: "/orders", query: { tab: "open" }, hash: "", state: "failed load", explore: null, system: null });
  assert.deepEqual(parseCanvasAddress("/orders?tab=open&explore=shop/orders-row/2-cards&state=default"), {
    kind: "screen",
    route: "/orders?tab=open",
    path: "/orders",
    query: { tab: "open" },
    hash: "",
    state: null,
    explore: { slug: "shop", question: "orders-row", option: "2-cards", state: "default" },
    system: null,
  });
  /* `state` is the app's own parameter on an address that asks for no option. */
  assert.deepEqual(parseCanvasAddress("/search?state=CA").query, { state: "CA" });
  assert.equal(parseCanvasAddress("http://localhost:3000/orders?canvas=empty").route, "/orders");
  assert.equal(parseCanvasAddress("/orders?design-canvas-open=shop~orders-empty").route, "/orders");
});

test("an option page and the Design System specimen parse to their kinds", () => {
  assert.deepEqual(parseCanvasAddress("/design-canvas/explore/shop/orders-row/2-cards?state=default"), {
    kind: "option",
    route: "/",
    path: "/",
    query: {},
    hash: "",
    state: null,
    explore: { slug: "shop", question: "orders-row", option: "2-cards", state: "default" },
    system: null,
  });
  assert.equal(parseCanvasAddress("/app/design-canvas/explore/shop/q/1-a").route, "/app");
  assert.deepEqual(parseCanvasAddress("/design-canvas/system/buttons,fields?cell=primary%2Fpressed").system, { sets: ["buttons", "fields"], cell: "primary/pressed" });
  assert.equal(parseCanvasAddress("/design-canvas/system/buttons").kind, "system");
});

test("an address the canvas never writes is refused with the reason", () => {
  assert.throws(() => parseCanvasAddress(""), /an address is a route starting with \//);
  assert.throws(() => parseCanvasAddress("orders"), /an address is a route starting with \//);
  assert.throws(() => parseCanvasAddress("/orders?explore=shop/q"), /explore=shop\/q is not <canvas>\/<question>\/<option>/);
  assert.throws(() => parseCanvasAddress("/design-canvas/system/"), /names no set/);
});

test("each platform receives the address, the press and the network rules under its own names", () => {
  assert.deepEqual(LAUNCH.ios, { address: "-designCanvasAddress", press: "-designCanvasPress", network: "DESIGN_CANVAS_NETWORK" });
  assert.deepEqual(LAUNCH.android, { address: "designcanvas.address", press: "designcanvas.press", network: "designcanvas.network" });
  const rules = [{ op: "orders", kind: "fail" }];
  assert.deepEqual(launchInputs("ios", { address: "/orders?canvas=empty", press: "3", network: rules }), {
    args: ["-designCanvasAddress", "/orders?canvas=empty", "-designCanvasPress", "3"],
    env: { DESIGN_CANVAS_NETWORK: JSON.stringify(rules) },
  });
  assert.deepEqual(launchInputs("android", { address: "/orders", press: "3" }), { extras: { "designcanvas.address": "/orders", "designcanvas.press": "3" } });
  assert.deepEqual(launchInputs("flutter", { address: "/orders", network: rules }), { method: "ext.designCanvas.open", params: { address: "/orders", network: rules } });
  assert.deepEqual(launchInputs("react-native", { address: "/orders", press: "1" }), { command: "open", params: { address: "/orders", press: "1" } });
  assert.throws(() => launchInputs("web", { address: "/" }), /no launch inputs for web/);
});

/* ------------------------------------------------------------------ the fake driver and the loader */

test("the fake driver opens an address to its state, acts by transitions, and keeps a log", async () => {
  const clock = fakeClock();
  const driver = createFakeDriver({
    states: { orders: tree("tab-bar"), filter: tree("sheet") },
    routes: { "/orders": "orders" },
    on: [{ in: "orders", node: "tag=new-order", action: "tap", go: "filter" }],
    clock,
  });
  assert.deepEqual(checkDriver(driver, "fake"), driver);
  assert.deepEqual(await driver.open({ address: "/orders?canvas=empty" }), { ok: true });
  assert.equal((await driver.tree()).surfaces.length, 0);
  const button = (await driver.tree()).nodes.find((node) => node.tag === "new-order");
  assert.deepEqual(await driver.act({ node: button, action: "tap" }), { ok: true });
  assert.equal((await driver.tree()).surfaces[0].title, "Filter");
  assert.deepEqual(await driver.open({ address: "/nowhere" }), { ok: false, why: "the fake app has no screen at /nowhere" });
  assert.deepEqual(driver.calls.map((call) => call.op), ["open", "tree", "tree", "act", "tree", "open"]);
  assert.equal(driver.calls[0].parsed.state, "empty");
});

test("the fake driver can take a few reads to settle, and refuses an action the node does not offer", async () => {
  const driver = createFakeDriver({
    states: { loading: { route: "/orders", surfaces: [], nodes: [] }, orders: tree("tab-bar") },
    routes: { "/orders": "loading" },
    later: { loading: { reads: 2, go: "orders" } },
  });
  await driver.open({ address: "/orders" });
  assert.equal((await driver.tree()).nodes.length, 0);
  assert.equal((await driver.tree()).nodes.length, 0);
  assert.equal((await driver.tree()).nodes.length, 6);
  const heading = (await driver.tree()).nodes[0];
  assert.deepEqual(await driver.act({ node: heading, action: "tap" }), { ok: false, why: 'heading "Orders" offers no tap' });
});

test("the fake driver keeps typed text in the field it was typed into", async () => {
  const driver = createFakeDriver({ states: { form: tree("form") }, routes: { "/settings/profile": "form" } });
  await driver.open({ address: "/settings/profile" });
  const email = (await driver.tree()).nodes.find((node) => node.id === "f1");
  await driver.act({ node: email, action: "setText", text: "ada@example.com" });
  assert.equal((await driver.tree()).nodes.find((node) => node.id === "f1").value, "ada@example.com");
  /* A fresh open is a fresh app. */
  await driver.open({ address: "/settings/profile" });
  assert.equal((await driver.tree()).nodes.find((node) => node.id === "f1").value, "");
});

test("the fake clock moves only when something sleeps", async () => {
  const clock = fakeClock(1000);
  assert.equal(clock.now(), 1000);
  await clock.sleep(250);
  assert.equal(clock.now(), 1250);
});

test("the loader knows every driver by name, and a driver missing a method is refused by name", async () => {
  assert.deepEqual(DRIVER_NAMES, ["link", "xcuitest", "rn-probe", "uiautomator", "compose", "flutter", "fake"]);
  assert.deepEqual(DRIVER_METHODS, ["prepare", "open", "tree", "act", "idle", "close"]);
  assert.deepEqual(ACTIONS, ["tap", "setText", "key", "scroll", "focus"]);
  assert.throws(() => checkDriver({ open() {}, tree() {} }, "xcuitest"), /the xcuitest driver has no prepare, act, idle, close/);
  await assert.rejects(() => loadDriver("selenium"), /no driver named "selenium"\. The drivers are: link, xcuitest, rn-probe, uiautomator, compose, flutter, fake/);
  /* A driver whose file is not there yet (a folder with no drivers stands in for a checkout before its task lands). */
  const empty = path.join(HERE, "fixtures", "device-records", "trees");
  await assert.rejects(() => loadDriver("uiautomator", { dir: empty }), /the uiautomator driver is not built yet \(uiautomator\.mjs\)/);
  const driver = await openDriver({ driver: "fake", states: { a: tree("form") }, routes: { "/": "a" } });
  assert.equal(driver.name, "fake");
});

test("the driver for a platform comes from the device key in settings, else the platform's default", () => {
  assert.equal(driverNameOf({ platform: "react-native" }), "link");
  assert.equal(driverNameOf({ platform: "ios" }), "xcuitest");
  assert.equal(driverNameOf({ platform: "android" }), "uiautomator");
  assert.equal(driverNameOf({ platform: "flutter" }), "flutter");
  assert.equal(driverNameOf({ platform: "android", settings: { emulator: { driver: "compose" } } }), "compose");
  assert.equal(driverNameOf({ platform: "react-native", settings: { simulator: { driver: "rn-probe" } } }), "rn-probe");
  assert.equal(driverNameOf({ platform: "react-native", device: { kind: "android-emulator" }, settings: { simulator: { driver: "rn-probe" }, emulator: { driver: "uiautomator" } } }), "uiautomator");
  assert.equal(driverNameOf({ platform: "ios", driver: "fake" }), "fake");
  assert.throws(() => driverNameOf({ platform: "web" }), /a web app has no app driver: the browser is its driver/);
});

test("a target's words meet a node whose label adds an emoji or symbol around them, the exact label first; long names are cut in the failure line", () => {
  const node = (id, label) => ({ id, role: "button", label, box: { x: 0, y: 0, w: 100, h: 44 }, actions: ["tap"], enabled: true, surface: null });
  const rows = { route: "/", surfaces: [], nodes: [node("g", "🛒 Groceries and household"), node("s1", "💾 Save"), node("s2", "Save"), node("c", "Coffee ›"), node("i", "Incomes")] };
  assert.equal(findTarget(rows, { name: "Groceries and household", kind: "control" }).node.id, "g");
  assert.equal(findTarget(rows, { name: "Save", kind: "control" }).node.id, "s2", "the exact label is preferred");
  assert.equal(findTarget(rows, { name: "Coffee", kind: "control" }).node.id, "c", "a symbol after the words");
  assert.equal(findTarget(rows, { name: "Income", kind: "control" }).error.kind, "missing", "a longer word is another name");
  const long = { route: "/", surfaces: [], nodes: [node("l", "Groceries and household $10 $5 left this week of $300 this month")] };
  const missing = findTarget(long, { name: "Rent", kind: "control" });
  assert.equal(missing.error.message, 'no visible control named "Rent". What is showing: "Groceries and household $10 $5 left this week of $...". Matches: 0 in the tree', "a long name is cut, not dropped");
});
