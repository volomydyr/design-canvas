/**
 * Tests for steps on a phone or tablet app (`device-steps.mjs`) and for the backend option of `parseSteps` (`steps.mjs`): the
 * same eight step types as the web, run over a driver's tree, on the scripted fake driver and a fake clock, so no device and no
 * real wait is needed.
 *
 *   node --test tool/tests/device-steps.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { STEP_BEAT_MS, runDeviceSteps } from "../device-steps.mjs";
import { createFakeDriver, fakeClock } from "../drivers/fake.mjs";
import { FIRST_STEP_MS, StepError, parseSteps } from "../steps.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const tree = (name) => JSON.parse(readFileSync(path.join(HERE, "fixtures", "device-records", "trees", `${name}.json`), "utf8"));

/** A small app over the hand-made trees: the orders tab, its Filter sheet, an alert over it, the profile form, the list. */
function app({ on = [], later = {}, start = "/orders", states = {} } = {}) {
  const clock = fakeClock();
  const driver = createFakeDriver({
    states: { orders: tree("tab-bar"), filter: tree("sheet"), discard: tree("alert"), profile: tree("form"), list: tree("list"), ...states },
    routes: { "/orders": "orders", "/settings/profile": "profile", "/list": "list" },
    on: [
      { in: "orders", node: "tag=new-order", action: "tap", go: "filter" },
      { in: "filter", node: "Close", action: "tap", go: "discard" },
      { in: "discard", node: "Cancel", action: "tap", go: "filter" },
      ...on,
    ],
    later,
    clock,
  });
  return { driver, clock, open: () => driver.open({ address: start }) };
}

const acted = (driver) => driver.calls.filter((call) => call.op === "act").map((call) => `${call.action} ${call.node?.id ?? "-"}${call.text !== undefined ? ` ${call.text}` : ""}`);

/** The StepError a run throws, for its fields. */
async function failure(run) {
  try {
    await run();
  } catch (error) {
    assert.ok(error instanceof StepError, `a StepError, got ${error}`);
    return error;
  }
  assert.fail("the steps ran without an error");
}

/* ------------------------------------------------------------------ parseSteps, the backend option */

test("on the web, tag= is refused with the css=[data-testid=...] fix, wherever a target goes", () => {
  assert.throws(
    () => parseSteps([{ click: "tag=pay" }], "s"),
    (error) => {
      assert.equal(error.message, 's: steps[0] click "tag=pay" is a test id on a phone app, which a web page does not read: write it as "css=[data-testid=pay]"');
      return true;
    },
  );
  assert.throws(() => parseSteps([{ fill: "tag=email", with: "a" }], "s"), /fill "tag=email" is a test id .* "css=\[data-testid=email\]"/);
  assert.throws(() => parseSteps([{ press: "Enter", on: "tag=email" }], "s"), /steps\[0\] press\.on "tag=email" is a test id/);
  assert.throws(() => parseSteps([{ waitFor: "tag=done" }], { backend: "web" }), /waitFor "tag=done" is a test id/);
  /* Everything the web took before still parses, and the list comes back unchanged. */
  const list = [{ click: "Pay" }, { hover: "css=#x" }, { scroll: "css=.t", to: 3 }];
  assert.equal(parseSteps(list, "s"), list);
  assert.equal(parseSteps(list, "s", { backend: "web" }), list);
});

test("on a device, a name or tag= is a target and the list comes back unchanged", () => {
  const list = [
    { click: "Pay" },
    { click: "tag=new-order" },
    { click: "Edit", nth: -1, within: "tag=row-1002" },
    { click: "Edit", role: "button", within: "Order 1001" },
    { fill: "Email", with: "ada@example.com" },
    { fill: "tag=email-field", with: "x" },
    { press: "Enter", on: "Email" },
    { waitText: "Saved" },
    { closeWelcome: "Got it" },
    { closeWelcome: true },
    { scroll: "Order 1040" },
    { waitFor: "tag=list", seconds: 60 },
  ];
  assert.equal(parseSteps(list, { backend: "device" }), list);
  assert.equal(parseSteps(list, "s", { backend: "device" }), list);
  assert.throws(() => parseSteps([{ tap: "x" }], { backend: "device", where: "orders" }), /^Error: orders: steps\[0\] has an unknown step type "tap"/);
  assert.throws(() => parseSteps([{ click: "x" }], { backend: "simulator" }), /backend is "web" or "device", not "simulator"/);
});

test("on a device, css= is refused with the fix: a name, or the test id as tag=", () => {
  assert.throws(
    () => parseSteps([{ click: "css=[data-testid=pay]" }], { backend: "device", where: "s" }),
    (error) => {
      assert.equal(error.message, 's: steps[0] click "css=[data-testid=pay]" is a CSS selector, and an app on a phone or tablet has no CSS: name the control by its exact accessible name, or by its test id as "tag=pay"');
      return true;
    },
  );
  assert.throws(() => parseSteps([{ waitFor: "css=#loaded" }], { backend: "device" }), /waitFor "css=#loaded" is a CSS selector, .* as "tag=<id>"/);
  assert.throws(() => parseSteps([{ press: "Enter", on: "css=#q" }], { backend: "device" }), /press\.on "css=#q" is a CSS selector/);
  /* A selector written bare, and another engine's prefix, are refused with the device's alternatives. */
  assert.throws(() => parseSteps([{ click: "[data-testid=go]" }], { backend: "device" }), /click "\[data-testid=go\]" is a selector, .* as "tag=go"/);
  assert.throws(() => parseSteps([{ click: "id=save" }], { backend: "device" }), /click "id=save" uses Playwright's id= engine, which steps do not read: a target is a control's exact accessible name or tag=<id>/);
  assert.throws(() => parseSteps([{ click: "Edit", within: "[role=dialog]" }], { backend: "device" }), /within "\[role=dialog\]" is a CSS selector, and an app on a phone or tablet has no CSS: name what holds the control, by its name or as tag=<id>/);
  assert.throws(() => parseSteps([{ click: "Edit", within: "css=.row" }], { backend: "device" }), /within "css=\.row" is a CSS selector/);
});

test("on a device, hover and scroll to a pixel offset are refused with the reason", () => {
  assert.throws(
    () => parseSteps([{ hover: "Add Photo" }], { backend: "device", where: "s" }),
    (error) => {
      assert.equal(error.message, "s: steps[0] hover has no pointer to rest on a phone or tablet: show the state another way (a press, or a pinned state)");
      return true;
    },
  );
  assert.throws(
    () => parseSteps([{ scroll: "tag=list", to: 330 }], { backend: "device", where: "s" }),
    (error) => {
      assert.equal(error.message, 's: steps[0] scroll to a pixel offset has no meaning in an app on a phone or tablet: name the control to bring into view, { "scroll": "<its name>" }');
      return true;
    },
  );
});

test("on a device, tag= needs an id, and a role has nothing to narrow on it", () => {
  assert.throws(() => parseSteps([{ click: "tag=" }], { backend: "device" }), /click needs a test id after "tag="/);
  assert.throws(() => parseSteps([{ click: "tag=pay", role: "button" }], { backend: "device" }), /click takes no role with a tag= target/);
});

/* ------------------------------------------------------------------ every step type on the fake driver */

test("click presses the one control named, by name or by tag=, and waits a beat for the app after each step", async () => {
  const { driver, clock, open } = app();
  await open();
  await runDeviceSteps(driver, [{ click: "tag=new-order" }, { click: "Close" }, { click: "Cancel" }], { clock });
  assert.deepEqual(acted(driver), ["tap b1", "tap s4", "tap a4"]);
  assert.deepEqual(
    driver.calls.filter((call) => call.op === "idle").map((call) => call.ms),
    [STEP_BEAT_MS, STEP_BEAT_MS, STEP_BEAT_MS],
  );
  assert.equal(STEP_BEAT_MS, 200);
});

test("a control that appears late is waited for; one that never does fails after the first step's wait, naming what shows", async () => {
  const { driver, clock, open } = app({ states: { blank: { route: "/orders", surfaces: [], nodes: [] } }, later: { blank: { reads: 3, go: "orders" } } });
  await driver.open({ address: "/orders" });
  driver.goTo("blank");
  await runDeviceSteps(driver, [{ click: "New Order" }], { clock });
  assert.deepEqual(acted(driver), ["tap b1"]);

  await open();
  const started = clock.now();
  const error = await failure(() => runDeviceSteps(driver, [{ click: "Archive" }], { clock }));
  assert.equal(error.kind, "missing");
  assert.equal(error.step, 1);
  assert.equal(error.message, 'step 1 (click "Archive"): no visible control named "Archive". What is showing: "New Order", "Home", "Orders", "Settings". Matches: 0 in the tree');
  assert.ok(clock.now() - started >= FIRST_STEP_MS, `waited ${clock.now() - started} ms`);
});

test("a later step waits ten seconds for its control, the first step twenty-five", async () => {
  const { driver, clock, open } = app();
  await open();
  const started = clock.now();
  const error = await failure(() => runDeviceSteps(driver, [{ click: "New Order" }, { click: "Archive" }], { clock }));
  assert.equal(error.step, 2);
  const waited = clock.now() - started;
  assert.ok(waited >= 10_000 && waited < FIRST_STEP_MS, `waited ${waited} ms`);
});

test("two controls with one name is ambiguous, in the web's words, and nth or within picks one", async () => {
  const { driver, clock } = app();
  await driver.open({ address: "/list" });
  const error = await failure(() => runDeviceSteps(driver, [{ click: "Edit" }], { clock }));
  assert.equal(error.kind, "ambiguous");
  assert.equal(error.message, 'step 1 (click "Edit"): 2 visible controls are named "Edit": add nth (from 0) or within (the name or tag= of what holds it) to say which; nth -1 is the last');
  await runDeviceSteps(driver, [{ click: "Edit", nth: -1 }, { click: "Edit", within: "Order 1001" }], { clock });
  assert.deepEqual(acted(driver), ["tap e2", "tap e1"]);
});

test("a control under an open sheet is not pressed: it is hidden, and the line says so", async () => {
  const { driver, clock, open } = app();
  await open();
  const error = await failure(() => runDeviceSteps(driver, [{ click: "New Order" }, { click: "New Order" }], { clock }));
  assert.equal(error.step, 2);
  assert.match(error.message, /^step 2 \(click "New Order"\): no visible control named "New Order"\. What is showing: "Apply", "Close"\. Matches: 1 in the tree, 1 hidden \(under another surface\)$/);
});

test("a disabled control is waited on, then the step fails as the browser's press would", async () => {
  const { driver, clock } = app();
  await driver.open({ address: "/settings/profile" });
  const error = await failure(() => runDeviceSteps(driver, [{ click: "Save" }], { clock }));
  assert.equal(error.kind, "failed");
  assert.equal(error.message, 'step 1 (click "Save"): control named "Save" stayed disabled for 5s');
  assert.deepEqual(acted(driver), []);
});

test("fill types into a field by its label, its placeholder or tag=", async () => {
  const { driver, clock } = app();
  await driver.open({ address: "/settings/profile" });
  await runDeviceSteps(driver, [{ fill: "Email", with: "ada@example.com" }, { fill: "Search settings", with: "dark" }, { fill: "tag=email-field", with: "x" }], { clock });
  assert.deepEqual(acted(driver), ["setText f1 ada@example.com", "setText f3 dark", "setText f1 x"]);
  const error = await failure(() => runDeviceSteps(driver, [{ fill: "Notifications", with: "1" }], { clock }));
  assert.match(error.message, /^step 1 \(fill "Notifications" with "1"\): no visible field named "Notifications"/);
});

test("press focuses the field it is on first, and a bare press goes to whatever has the focus", async () => {
  const { driver, clock } = app();
  await driver.open({ address: "/settings/profile" });
  await runDeviceSteps(driver, [{ press: "Enter", on: "Name" }, { press: "Tab" }], { clock });
  assert.deepEqual(acted(driver), ["focus f2", "key f2 Enter", "key - Tab"]);
});

test("waitText waits for words on the open surface, never words under it", async () => {
  const { driver, clock, open } = app({ states: { blank: { route: "/orders", surfaces: [], nodes: [] } }, later: { blank: { reads: 4, go: "orders" } } });
  await open();
  driver.goTo("blank");
  await runDeviceSteps(driver, [{ waitText: "3 open orders" }], { clock });
  await runDeviceSteps(driver, [{ click: "New Order" }, { waitText: "Only open" }], { clock });
  const started = clock.now();
  const error = await failure(() => runDeviceSteps(driver, [{ waitText: "3 open orders" }], { clock }));
  assert.equal(error.kind, "text");
  assert.equal(error.message, 'step 1 (waitText "3 open orders"): "3 open orders" never appeared on the open surface within 25s');
  assert.ok(clock.now() - started >= FIRST_STEP_MS);
});

test("closeWelcome presses the button when it shows and goes on without a word when it does not", async () => {
  const welcome = tree("tab-bar");
  welcome.surfaces = [{ role: "dialog", title: "Welcome" }];
  welcome.nodes.push({ id: "w1", tag: null, role: "button", label: "Got it", value: null, hint: null, box: { x: 100, y: 400, w: 200, h: 44 }, actions: ["tap"], enabled: true, selected: false, focused: false, surface: 0 });
  const { driver, clock, open } = app({ states: { welcome }, on: [{ in: "welcome", node: "Got it", action: "tap", go: "orders" }] });
  await open();
  driver.goTo("welcome");
  await runDeviceSteps(driver, [{ closeWelcome: "Got it" }, { click: "New Order" }], { clock });
  assert.deepEqual(acted(driver), ["tap w1", "tap b1"]);

  await open();
  const started = clock.now();
  await runDeviceSteps(driver, [{ closeWelcome: "Got it" }], { clock });
  assert.ok(clock.now() - started <= 2_500, `looked for ${clock.now() - started} ms`);
  assert.deepEqual(acted(driver), ["tap w1", "tap b1"]);
});

test("closeWelcome: true presses the clicks of dismiss.json, and says so when there are none", async () => {
  const { driver, clock, open } = app();
  await open();
  await runDeviceSteps(driver, [{ closeWelcome: true }], { clock, dismissals: { clicks: [{ click: "Not Now", within: null }, { click: "New Order", within: null }] } });
  assert.deepEqual(acted(driver), ["tap b1"]);
  const error = await failure(() => runDeviceSteps(driver, [{ closeWelcome: true }], { clock, dismissals: { clicks: [] } }));
  assert.equal(error.message, 'step 1 (closeWelcome (dismiss.json)): closeWelcome: true performs the click steps of design-canvas/dismiss.json and this project has none: name the button instead, closeWelcome: "Got it"');
});

test("scroll brings a control into view: at once when it is in the tree, by swiping its list when it is below the fold", async () => {
  const further = tree("list");
  further.nodes.push({ id: "r40", tag: "row-1040", role: "cell", label: "Order 1040", value: null, hint: null, box: { x: 0, y: 600, w: 402, h: 60 }, actions: ["tap"], enabled: true, selected: false, focused: false, surface: null });
  const { driver, clock } = app({ states: { further }, on: [{ in: "list", node: "tag=orders-list", action: "scroll", go: "further" }] });
  await driver.open({ address: "/list" });
  /* By name a scroll looks among the controls, as on the web; a row is named with its role, or by its test id. A row already on
     the screen, whose scroll moves nothing, fails: the frame would be the page as it opens. */
  const still = await failure(() => runDeviceSteps(driver, [{ scroll: "Order 1002", role: "cell" }], { clock }));
  assert.equal(still.kind, "scroll-no-move");
  assert.match(still.message, /^step 1 \(scroll "Order 1002"\): the scroll moved nothing: "Order 1002" was already on the screen.*Point the scroll at something below the first screen$/);
  assert.deepEqual(acted(driver), ["scroll r2"]);
  await runDeviceSteps(driver, [{ scroll: "tag=row-1040" }], { clock });
  assert.deepEqual(acted(driver), ["scroll r2", "scroll l1 down", "scroll r40"]);
});

test("scroll gives up when the list stops moving, and says what it looked for", async () => {
  const { driver, clock } = app({ on: [{ in: "list", node: "tag=orders-list", action: "scroll", go: "list" }] });
  await driver.open({ address: "/list" });
  const error = await failure(() => runDeviceSteps(driver, [{ scroll: "Order 1040", role: "cell" }], { clock }));
  assert.equal(error.kind, "missing");
  assert.match(error.message, /^step 1 \(scroll "Order 1040"\): no visible cell named "Order 1040"/);
  /* One swipe that changed nothing, then no more. */
  assert.deepEqual(acted(driver), ["scroll l1 down"]);
});

test("waitFor waits for a control or a test id, up to its seconds", async () => {
  const { driver, clock, open } = app({ states: { blank: { route: "/orders", surfaces: [], nodes: [] } }, later: { blank: { reads: 5, go: "orders" } } });
  await open();
  driver.goTo("blank");
  await runDeviceSteps(driver, [{ waitFor: "tag=tab-settings" }], { clock });
  const started = clock.now();
  const error = await failure(() => runDeviceSteps(driver, [{ waitFor: "Archive", seconds: 3 }], { clock }));
  assert.equal(error.kind, "missing");
  assert.equal(error.message, 'step 1 (waitFor "Archive" for up to 3s): no visible control named "Archive" within 3s. Matches: 0 in the tree');
  assert.ok(clock.now() - started >= 3_000 && clock.now() - started < 10_000);
});

/** A first screen whose headline the app wraps: a text node, its label with the line break the tree reports. */
const HEADLINE = {
  route: "/",
  surfaces: [],
  nodes: [
    { id: "n1", tag: null, role: "text", label: "Managing health\nis hard...", value: null, hint: null, box: { x: 71, y: 86, w: 259, h: 80 }, actions: [], enabled: true, selected: false, focused: false, surface: null },
    { id: "n2", tag: null, role: "button", label: "Get\nstarted", value: null, hint: null, box: { x: 20, y: 700, w: 360, h: 56 }, actions: ["tap"], enabled: true, selected: false, focused: false, surface: null },
  ],
};

test("waitFor with no role is met by a headline that shows as that one line, its line break read as a space", async () => {
  const { driver, clock, open } = app({ states: { blank: { route: "/", surfaces: [], nodes: [] }, first: HEADLINE }, later: { blank: { reads: 4, go: "first" } } });
  await open();
  driver.goTo("blank");
  await runDeviceSteps(driver, [{ waitFor: "Managing health is hard...", seconds: 120 }], { clock });
  await runDeviceSteps(driver, [{ waitFor: "Managing health\nis hard..." }], { clock });
  /* Part of the line is not the line. */
  const part = await failure(() => runDeviceSteps(driver, [{ waitFor: "Managing health", seconds: 2 }], { clock }));
  assert.equal(part.kind, "missing");
  /* A role asked for is a control of that role, never words. */
  const role = await failure(() => runDeviceSteps(driver, [{ waitFor: "Managing health is hard...", role: "button", seconds: 2 }], { clock }));
  assert.match(role.message, /no visible button named "Managing health is hard\.\.\." within 2s/);
});

test("a control whose label the app wraps is pressed by its name on one line, and a failure line never breaks at a line break", async () => {
  const { driver, clock, open } = app({ states: { first: HEADLINE }, routes: {} });
  await open();
  driver.goTo("first");
  await runDeviceSteps(driver, [{ click: "Get started" }], { clock });
  assert.deepEqual(acted(driver), ["tap n2"]);
  const error = await failure(() => runDeviceSteps(driver, [{ waitFor: "Never\nshown", seconds: 1 }], { clock }));
  assert.equal(error.message.split("\n").length, 1, error.message);
  assert.match(error.message, /no visible control named "Never shown" within 1s/);
});

test("waitText is met by words a label wraps onto two lines", async () => {
  const { driver, clock, open } = app({ states: { first: HEADLINE } });
  await open();
  driver.goTo("first");
  await runDeviceSteps(driver, [{ waitText: "health is hard" }], { clock });
  await runDeviceSteps(driver, [{ waitText: "Managing health\nis" }], { clock });
});

test("hover and scroll to an offset are refused even when the steps were not parsed for a device", async () => {
  const { driver, clock, open } = app();
  await open();
  const hover = await failure(() => runDeviceSteps(driver, [{ hover: "New Order" }], { clock }));
  assert.equal(hover.kind, "failed");
  assert.match(hover.message, /^step 1 \(hover "New Order"\): hover has no pointer to rest on a phone or tablet/);
  const to = await failure(() => runDeviceSteps(driver, [{ scroll: "tag=orders-list", to: 3 }], { clock }));
  assert.match(to.message, /scroll to a pixel offset has no meaning/);
  const css = await failure(() => runDeviceSteps(driver, [{ click: "css=#x" }], { clock }));
  assert.match(css.message, /is a CSS selector, and an app on a phone or tablet has no CSS/);
});

test("a driver that reads no tree cannot run steps, and an action the app refuses fails the step with its reason", async () => {
  const blind = { name: "link", prepare: async () => ({}), open: async () => ({ ok: true }), tree: async () => null, act: async () => ({ ok: true }), idle: async () => ({ ok: true }), close: async () => {} };
  const error = await failure(() => runDeviceSteps(blind, [{ click: "Pay" }], { clock: fakeClock() }));
  assert.equal(error.message, 'step 1 (click "Pay"): the link driver reads no tree from the app, so it cannot press, type or wait for words: reach this state by its address or a pinned state');

  const { driver, clock, open } = app();
  await open();
  driver.refuse("tap", "the app did not answer");
  const refused = await failure(() => runDeviceSteps(driver, [{ click: "New Order" }], { clock }));
  assert.equal(refused.kind, "failed");
  assert.equal(refused.message, 'step 1 (click "New Order"): the app did not answer');
});
