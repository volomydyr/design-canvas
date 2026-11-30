/**
 * The device explorer (tool/explore-device.mjs) and the route files an adapter gives (tool/explore-pages.mjs), on the scripted fake
 * driver: no device, no app, no real wait. The fake app has a Home, an Orders and a Settings page behind a tab bar, a sheet on Home,
 * an alert on Settings, two orders whose pages are one template, and two Edit buttons that open the same sheet for other data.
 *
 *   node --test tool/tests/explore-device.test.mjs
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { createFakeDriver, fakeClock } from "../drivers/fake.mjs";
import { exploreDevice, writesGate } from "../explore-device.mjs";
import { routeFiles, routeTable, sourceOf } from "../explore-pages.mjs";
import { pageCanvases } from "../page-canvases.mjs";
import { parseSteps } from "../steps.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.join(HERE, "..", "explore-device.mjs");

/* ------------------------------------------------------------------ a tiny tree builder */

const TAPPED = new Set(["button", "link", "tab", "switch", "cell"]);
/** One tree: `nodes` as [role, label, options], ids given in order, boxes laid out down the screen. */
function tree(route, surfaces, nodes) {
  return {
    route,
    surfaces,
    nodes: nodes.map(([role, label, { tag = null, value = null, surface = null, x = 16, y, selected = false } = {}], at) => ({
      id: `n${at}`,
      tag,
      role,
      label,
      value,
      hint: null,
      box: { x, y: y ?? 60 + at * 50, w: 120, h: 40 },
      actions: TAPPED.has(role) ? ["tap"] : [],
      enabled: true,
      selected,
      focused: false,
      surface,
    })),
  };
}
const tabBar = (selected, names = ["Home", "Orders", "Settings"]) =>
  names.map((label, at) => ["tab", label, { tag: `tab-${label.toLowerCase()}`, x: at * 134, y: 800, selected: label === selected }]);

const home = [["heading", "Home"], ["text", "Welcome back"], ["button", "New Order", { tag: "new-order" }], ...tabBar("Home")];
const orders = [
  ["heading", "Orders"],
  ["text", "2 open orders"],
  ["link", "Order 1040"],
  ["link", "Order 1041"],
  ["button", "Edit", { tag: "edit-1040" }],
  ["button", "Edit", { tag: "edit-1041" }],
  ...tabBar("Orders"),
];
const settingsWith = (dark) => [
  ["heading", "Settings"],
  ["switch", "Dark mode", { tag: "dark", value: dark }],
  ["button", "Reset data"],
  ["button", "Sign out"],
  ["button", "Delete everything"],
  ...tabBar("Settings"),
];
const order = (id) => tree(`/orders/${id}`, [], [["heading", `Order ${id}`], ["text", "Ring, size 7"], ...tabBar("Orders")]);
const editSheet = (id) =>
  tree("/orders", [{ role: "sheet", title: `Edit order ${id}` }], [
    ...orders,
    ["heading", `Edit order ${id}`, { surface: 0 }],
    ["text", "Change the ring size", { surface: 0 }],
    ["button", "Done", { surface: 0 }],
  ]);

const STATES = {
  home: tree("/", [], home),
  newOrder: tree("/", [{ role: "sheet", title: "New order" }], [...home, ["heading", "New order", { surface: 0 }], ["text", "Pick a customer", { surface: 0 }], ["button", "Cancel", { surface: 0 }]]),
  orders: tree("/orders", [], orders),
  order1040: order(1040),
  order1041: order(1041),
  edit1040: editSheet(1040),
  edit1041: editSheet(1041),
  settings: tree("/settings", [], settingsWith("Off")),
  settingsDark: tree("/settings", [], settingsWith("On")),
  resetAlert: tree("/settings", [{ role: "alert", title: "Reset all data?" }], [
    ...settingsWith("Off"),
    ["text", "Reset all data?", { surface: 0 }],
    ["text", "This cannot be undone.", { surface: 0 }],
    ["button", "Reset", { surface: 0 }],
    ["button", "Cancel", { surface: 0 }],
  ]),
  signOutAlert: tree("/settings", [{ role: "alert", title: "Sign out?" }], [...settingsWith("Off"), ["button", "Sign out now", { surface: 0 }]]),
  wiped: tree("/settings", [], [["heading", "Settings"], ["text", "Everything is gone"]]),
};
const tabsFrom = (state) => [
  { in: state, node: "tag=tab-home", action: "tap", go: "home" },
  { in: state, node: "tag=tab-orders", action: "tap", go: "orders" },
  { in: state, node: "tag=tab-settings", action: "tap", go: "settings" },
];
const ON = [
  ...["home", "orders", "settings", "settingsDark", "order1040", "order1041"].flatMap(tabsFrom),
  { in: "home", node: "tag=new-order", action: "tap", go: "newOrder" },
  { in: "newOrder", node: "Cancel", action: "tap", go: "home" },
  { in: "orders", node: "Order 1040", action: "tap", go: "order1040" },
  { in: "orders", node: "Order 1041", action: "tap", go: "order1041" },
  { in: "orders", node: "tag=edit-1040", action: "tap", go: "edit1040" },
  { in: "orders", node: "tag=edit-1041", action: "tap", go: "edit1041" },
  { in: "edit1040", node: "Done", action: "tap", go: "orders" },
  { in: "edit1041", node: "Done", action: "tap", go: "orders" },
  { in: "settings", node: "tag=dark", action: "tap", go: "settingsDark" },
  { in: "settingsDark", node: "tag=dark", action: "tap", go: "settings" },
  { in: "settings", node: "Reset data", action: "tap", go: "resetAlert" },
  { in: "settings", node: "Sign out", action: "tap", go: "signOutAlert" },
  { in: "settings", node: "Delete everything", action: "tap", go: "wiped" },
  { in: "resetAlert", node: "Reset", action: "tap", go: "settings" },
  { in: "resetAlert", node: "Cancel", action: "tap", go: "settings" },
];
const ROUTES = { "/": "home", "/orders": "orders", "/settings": "settings", "/orders/1040": "order1040", "/orders/1041": "order1041" };

/** An iPhone app's adapter as the explorer reads it: its route files, and saves stopped by the in-app part. */
const ADAPTER = {
  platform: "ios",
  appDir: ".",
  capabilities: { explorer: "device", abortsWrites: true },
  routeFiles: () => [
    { route: "/settings", file: "Shop/SettingsView.swift", dynamic: false },
    { route: "/", file: "Shop/HomeView.swift", dynamic: false },
    { route: "/orders", file: "Shop/OrdersView.swift", dynamic: false },
    { route: "/orders/[id]", file: "Shop/OrderView.swift", dynamic: true },
  ],
};

const shopApp = () => createFakeDriver({ states: STATES, routes: ROUTES, on: ON, clock: fakeClock() });
const explore = (driver, options = {}) =>
  exploreDevice({ driver, root: "/nowhere", adapter: ADAPTER, settings: {}, skip: ["Delete everything"], clock: driver.clock, log: () => undefined, ...options });
const screensOf = (explored) => explored.flows.flatMap((flow) => flow.screens);

/* ------------------------------------------------------------------ route files from the adapter */

test("an adapter's route files are the pages to start from: static ones only, a dynamic one waits for a record", () => {
  assert.deepEqual(routeFiles("/nowhere", { adapter: ADAPTER }), ["/", "/orders", "/settings"]);
});

test("an adapter's route files name the file that draws each address, a static one before a dynamic one", () => {
  const table = routeTable("/nowhere", { adapter: ADAPTER });
  assert.equal(sourceOf(table, "/"), "Shop/HomeView.swift");
  assert.equal(sourceOf(table, "/orders"), "Shop/OrdersView.swift");
  assert.equal(sourceOf(table, "/orders/1040"), "Shop/OrderView.swift");
  assert.equal(sourceOf(table, "/nowhere"), null);
  /* Other dynamic forms the platforms write: `:id` (navigation graphs, go_router) and `{id}` (Compose Navigation). */
  const other = routeTable("/nowhere", { adapter: { routeFiles: () => [{ route: "/trips/:id", file: "a.dart" }, { route: "/days/{day}", file: "b.kt" }] } });
  assert.equal(sourceOf(other, "/trips/7"), "a.dart");
  assert.equal(sourceOf(other, "/days/3"), "b.kt");
});

test("without an adapter's route files, the Next route files are read as today", () => {
  const root = mkdtempSync(path.join(tmpdir(), "explore-device-next-"));
  for (const file of ["app/page.tsx", "app/trips/page.tsx", "app/trips/[id]/page.tsx"]) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), "export default function Page() { return null; }\n");
  }
  assert.deepEqual(routeFiles(root), ["/", "/trips"]);
  assert.deepEqual(routeFiles(root, { adapter: { routeFiles: null } }), routeFiles(root));
  assert.deepEqual(routeFiles(root, {}), routeFiles(root));
  assert.equal(sourceOf(routeTable(root, { adapter: {} }), "/trips/9"), "app/trips/[id]/page.tsx");
});

/* ------------------------------------------------------------------ the explorer */

test("three pages, a sheet and an alert: tabs and pushes are pages, the sheet and the alert are states of their page", async () => {
  const driver = shopApp();
  const explored = await explore(driver);
  assert.deepEqual(explored.pages, ["/", "/orders", "/settings", "/orders/1040"]);
  const screens = screensOf(explored);
  const ids = screens.map((one) => one.id);
  assert.equal(new Set(ids).size, ids.length, "every id once");

  const sheet = screens.find((one) => one.surface === "New order");
  assert.ok(sheet, "the sheet is kept");
  assert.equal(sheet.route, "/");
  assert.equal(sheet.stateKind, "dialog");
  assert.deepEqual(sheet.steps, [{ click: "New Order", role: "button" }]);
  assert.ok(sheet.expect.includes("Pick a customer"), sheet.expect.join(" | "));

  const alert = screens.find((one) => one.surface === "Reset all data?");
  assert.ok(alert, "the alert is kept");
  assert.equal(alert.route, "/settings");
  assert.equal(alert.stateKind, "dialog");
  assert.deepEqual(alert.steps, [{ click: "Reset data", role: "button" }]);

  const dark = screens.find((one) => one.route === "/settings" && one.label === "Dark mode");
  assert.ok(dark, "a switch turned on is a state of its page");
  assert.equal(dark.stateKind, "selection");

  /* A tab is a page of its own, never a state reached by pressing it. */
  assert.ok(!screens.some((one) => one.steps.some((step) => /^tab-|^(Home|Orders|Settings)$/.test(String(step.click ?? "").replace(/^tag=/, "")))), "no state is reached by a tab");
  /* The page found by pressing a row is opened by its address, with no steps. */
  const order1040 = screens.find((one) => one.route === "/orders/1040");
  assert.deepEqual(order1040.steps, []);
  assert.equal(order1040.label, "Order 1040");
});

test("the second record of a page and the same sheet for another row are not explored again", async () => {
  const explored = await explore(shopApp());
  const screens = screensOf(explored);
  assert.ok(!screens.some((one) => one.route === "/orders/1041"), "/orders/1041 is the same page as /orders/1040");
  const edits = screens.filter((one) => /^Edit order/.test(one.surface ?? ""));
  assert.equal(edits.length, 1, edits.map((one) => one.surface).join(", "));
  /* Two controls named Edit: the press is written by its test id, and its arrow starts there. */
  assert.deepEqual(edits[0].steps, [{ click: "tag=edit-1040" }]);
  const edge = explored.flows.flatMap((flow) => flow.edges).find((one) => one.to === edits[0].id);
  assert.equal(edge.origin, "tag=edit-1040");
  assert.equal(edge.label, "Presses Edit");
});

test("sign out and the skip list are never pressed", async () => {
  const driver = shopApp();
  await explore(driver);
  const pressed = driver.calls.filter((call) => call.op === "act").map((call) => call.node?.label);
  assert.ok(!pressed.includes("Sign out"), "sign out");
  assert.ok(!pressed.includes("Delete everything"), "skip list");
});

test("the way back: a page's first open reloads the app; Back is tried where a surface is open, and when the tree does not confirm it, a fresh navigation stack", async () => {
  const driver = shopApp();
  await explore(driver);
  const opens = driver.calls.filter((call) => call.op === "open");
  assert.ok(opens.length > 3);
  const firsts = new Set();
  for (const call of opens) {
    if (firsts.has(call.address)) continue;
    firsts.add(call.address);
    assert.equal(call.fresh, true, `the first open of ${call.address} reloads the app`);
  }
  assert.ok(opens.some((call) => call.fresh === false), "a way back to a known state is the capture's: a fresh navigation stack, no reload");
  /* Back is pressed only to leave a surface; this app's Back does nothing, so the tree never confirms it. */
  assert.ok(driver.calls.some((call) => call.op === "act" && call.action === "key" && call.text === "Back"), "Back is tried to leave the sheet");
  /* Where Back left the app on the sheet, the way back to Home is a fresh navigation stack. */
  assert.ok(opens.filter((call) => call.address === "/" && call.fresh === false).length > 0, "reopened from a fresh navigation stack after Back did nothing");
});

test("the output is the web explorer's shape: page canvases read it, steps parse for a device, sources come from the route files", async () => {
  const explored = await explore(shopApp());
  assert.deepEqual(Object.keys(explored), ["generatedAt", "appUrl", "pages", "kinds", "flows"]);
  for (const flow of explored.flows) {
    assert.ok(flow.id && flow.title && Array.isArray(flow.screens) && Array.isArray(flow.edges), flow.id);
    for (const screen of flow.screens) {
      assert.doesNotThrow(() => parseSteps(screen.steps, { backend: "device", where: screen.id }), screen.id);
      assert.ok(Array.isArray(screen.expect) && screen.expect.length > 0, `${screen.id} claims something`);
      assert.ok(explored.kinds.some((kind) => kind.id === screen.kind), `${screen.id} kind`);
    }
  }
  const byRoute = Object.fromEntries(screensOf(explored).map((one) => [one.route, one.source]));
  assert.deepEqual(byRoute["/"], ["Shop/HomeView.swift"]);
  assert.deepEqual(byRoute["/orders/1040"], ["Shop/OrderView.swift"]);

  const canvases = pageCanvases(explored);
  assert.deepEqual(canvases.map((one) => one.title), ["Home", "Orders", "Settings", "Order 1040"]);
  const homeCanvas = canvases.find((one) => one.route === "/");
  assert.deepEqual([...new Set(homeCanvas.explored.flows[0].screens.map((one) => one.kind))], ["Home", "Dialogs"]);
  const settingsCanvas = canvases.find((one) => one.route === "/settings");
  assert.deepEqual(settingsCanvas.explored.flows[0].screens.map((one) => one.kind).sort(), ["Dialogs", "Settings", "Settings"]);
});

test("the caps hold: --per-page and --depth bound what one page keeps", async () => {
  const one = await explore(shopApp(), { routes: ["/settings"], perPage: 2 });
  assert.equal(screensOf(one).filter((screen) => screen.route === "/settings").length, 2);
  const shallow = await explore(shopApp(), { routes: ["/"], depth: 1 });
  assert.deepEqual(shallow.pages, ["/"], "named routes only: links found are not followed");
});

test("with no route from the app, a tab that changes the heading and a push with a back button are pages reached by steps", async () => {
  const flat = [["heading", "Home"], ["tab", "Week", { y: 120, selected: true }], ["tab", "Month", { y: 120, x: 140 }], ["text", "3 visits this week"], ...tabBar("Home", ["Home", "Settings"])];
  const states = {
    home: tree(null, [], flat),
    month: tree(null, [], [...flat.filter((one) => one[1] !== "3 visits this week"), ["text", "12 visits this month"]]),
    settings: tree(null, [], [["heading", "Settings"], ["button", "Profile"], ...tabBar("Settings", ["Home", "Settings"])]),
    profile: tree(null, [], [["button", "Back"], ["heading", "Profile"], ["text", "Ana Lopez"]]),
  };
  const driver = createFakeDriver({
    states,
    routes: { "/": "home" },
    on: [
      { in: "home", node: "Month", action: "tap", go: "month" },
      { in: "home", node: "tag=tab-settings", action: "tap", go: "settings" },
      { in: "month", node: "tag=tab-settings", action: "tap", go: "settings" },
      { in: "settings", node: "tag=tab-home", action: "tap", go: "home" },
      { in: "settings", node: "Profile", action: "tap", go: "profile" },
      { in: "profile", node: "Back", action: "tap", go: "settings" },
    ],
    clock: fakeClock(),
  });
  const explored = await exploreDevice({ driver, root: "/nowhere", adapter: { ...ADAPTER, routeFiles: null }, settings: {}, clock: driver.clock, log: () => undefined });
  const screens = screensOf(explored);
  const month = screens.find((one) => one.label === "Month");
  assert.ok(month, "a segment that keeps the heading is a state");
  assert.equal(month.stateKind, "tab");
  const settings = screens.find((one) => one.label === "Settings");
  assert.ok(settings, "the Settings tab is a page");
  assert.equal(settings.route, "/");
  assert.equal(settings.stateKind, "page");
  assert.deepEqual(settings.steps, [{ click: "Settings", role: "tab" }]);
  const profile = screens.find((one) => one.label === "Profile");
  assert.ok(profile, "a push is a page");
  assert.deepEqual(profile.steps, [{ click: "Settings", role: "tab" }, { click: "Profile", role: "button" }]);
  assert.deepEqual(explored.pages, ["/"]);
});

/* ------------------------------------------------------------------ refusals */

test("saves: an app whose writes the device cannot stop explores only once the project says its backend is a test one", async () => {
  assert.throws(() => writesGate({ capabilities: { abortsWrites: false }, settings: {} }), /"backendSafe": true/);
  assert.doesNotThrow(() => writesGate({ capabilities: { abortsWrites: false }, settings: { backendSafe: true } }));
  assert.doesNotThrow(() => writesGate({ capabilities: { abortsWrites: true }, settings: {} }));
  const driver = shopApp();
  await assert.rejects(explore(driver, { adapter: { ...ADAPTER, capabilities: { abortsWrites: false } } }), /backendSafe/);
  assert.equal(driver.calls.length, 0, "refused before the app is touched");
});

test("--ready: a headline met as one line is waited for on every frame; one that never shows falls back to the screen the app shows, said once", async () => {
  /* The home page's heading wraps on the phone: the tree reports it with its line break. */
  const wrapped = { ...STATES, home: tree("/", [], [["heading", "Home of\nthe shop"], ...home.slice(1)]) };
  const met = await explore(createFakeDriver({ states: wrapped, routes: ROUTES, on: ON, clock: fakeClock() }), { routes: ["/"], ready: "Home of the shop" });
  const first = screensOf(met)[0];
  assert.ok(first, "the page is explored");
  assert.deepEqual(first.steps[0], { waitFor: "Home of the shop", seconds: 120 }, "every frame starts with the wait, as the capture runs it");

  const lines = [];
  const never = await explore(createFakeDriver({ states: STATES, routes: ROUTES, on: ON, clock: fakeClock() }), { routes: ["/"], ready: "Loaded", log: (line) => lines.push(line) });
  assert.ok(screensOf(never).length > 0, "the run explores the screen the app shows, never zero states");
  assert.ok(screensOf(never).every((one) => !one.steps.some((step) => step.waitFor === "Loaded")), "no frame waits for a target that never showed");
  const said = lines.filter((line) => line.startsWith("ready:"));
  assert.equal(said.length, 1, lines.join("\n"));
  assert.match(said[0], /^ready: 120s and --ready "Loaded" never showed, so the explorer starts from the screen the app shows \("Home", "Welcome back", "New Order"\): no visible control named "Loaded" within 120s/);
});

test("a driver that reads no tree cannot explore, and says so", async () => {
  const link = { name: "link", calls: [], prepare: async () => ({}), open: async () => ({ ok: true }), tree: async () => null, act: async () => ({ ok: false }), idle: async () => ({ ok: true }), close: async () => undefined };
  await assert.rejects(explore(link), /link driver reads no tree/);
});

test("the command: --help, a run that names no canvas, and a web project are answered before any device is touched", () => {
  const help = spawnSync(process.execPath, [TOOL, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /--canvas <slug>/);
  const bare = spawnSync(process.execPath, [TOOL], { encoding: "utf8" });
  assert.equal(bare.status, 2);
  const web = mkdtempSync(path.join(tmpdir(), "explore-device-web-"));
  writeFileSync(path.join(web, "package.json"), JSON.stringify({ dependencies: { next: "15.0.0", react: "19.0.0" } }));
  const refused = spawnSync(process.execPath, [TOOL, "--canvas", "shop", "--project", web], { encoding: "utf8" });
  assert.equal(refused.status, 2, refused.stdout + refused.stderr);
  assert.match(refused.stderr, /explore\.mjs/);
});
