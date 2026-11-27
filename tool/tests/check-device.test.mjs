/**
 * Tests for the check on phone and tablet canvases and on the stacks beside Next (`check-canvas.mjs`, `live-pass.mjs`,
 * `preflight-rules.mjs`): how a project's Open is proved (in the browser, on the device through a driver that reads the app's
 * tree, or later where the driver reads none), the device Open pass itself on the scripted fake driver and a fake device, the
 * `.html` route of a plain web app, option ids by the stack's option pattern, and the note on what a device explorer cannot reach.
 *
 *   node --test tool/tests/check-device.test.mjs
 *
 * One test decodes pictures in a browser and needs the skill's own node_modules (`npm install` at the skill root); without them
 * it is skipped by name.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { builtProblems, opensReplay, optionIdsOf, trackedHtmlRoutes } from "../check-canvas.mjs";
import { createFakeDriver, fakeClock } from "../drivers/fake.mjs";
import { stateSignature } from "../drivers/tree.mjs";
import { optionFiles } from "../explore-map.mjs";
import {
  addressOf,
  chooseLive,
  deviceAddress,
  deviceOpenPass,
  deviceProofKind,
  deviceVisit,
  liveLaterRefusal,
  openProofOf,
  pictureChange,
  proofKind,
} from "../live-pass.mjs";
import { bareOpens, gestureGaps, gestureNote } from "../preflight-rules.mjs";
import { defaultsFor } from "../platforms/index.mjs";
import { NO_SKILL_DEPS } from "./skill-tools.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const tree = (name) => JSON.parse(readFileSync(path.join(HERE, "fixtures", "device-records", "trees", `${name}.json`), "utf8"));

const made = [];
const scratch = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "canvas-check-device-"));
  made.push(dir);
  return dir;
};
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/* ------------------------------------------------------------------ how Open is proved */

test("Open is proved in the browser on the web, on the device where the driver reads a tree, and later only where it reads none", () => {
  assert.equal(openProofOf({ platform: "web", driver: null }), "browser");
  assert.equal(openProofOf({ platform: null, driver: null }), "browser", "no detected platform keeps today's web path");
  /* Today's React Native canvases photograph through deep links (the link driver), which read no tree. */
  assert.equal(openProofOf({ platform: "react-native", driver: "link" }), "later");
  for (const [platform, driver] of [["ios", "xcuitest"], ["react-native", "rn-probe"], ["android", "uiautomator"], ["android", "compose"], ["flutter", "flutter"]])
    assert.equal(openProofOf({ platform, driver }), "device", `${platform} with ${driver}`);
  assert.equal(openProofOf({ platform: "ios", driver: "link" }), "later", "an iPhone app opened by deep links only");
});

test("--live-later is refused on the web and where the driver reads the app's tree, and allowed only where it reads none", () => {
  /* Today's words on a web app, unchanged. */
  assert.equal(
    liveLaterRefusal({ openProof: "browser" }),
    "refusing --live-later: it is for a React Native app, whose screens open in the simulator; a web app's Open buttons are proved now",
  );
  const device = liveLaterRefusal({ openProof: "device", driver: "xcuitest", where: "iOS Simulator" });
  assert.match(device, /^refusing --live-later: /);
  assert.match(device, /xcuitest driver reads the app's tree/);
  assert.match(device, /iOS Simulator/);
  assert.equal(liveLaterRefusal({ openProof: "later", driver: "link" }), null);
});

test("a device canvas's Open replays its steps on the device, so a pressed frame is never a bare Open there", () => {
  assert.equal(opensReplay({ openProof: "device", canvasBase: "http://localhost:4000", base: null }), true);
  assert.equal(opensReplay({ openProof: "browser", canvasBase: "http://localhost:4000", base: "http://localhost:3000" }), true);
  assert.equal(opensReplay({ openProof: "browser", canvasBase: "http://localhost:3000", base: "http://localhost:3000" }), false);
  const pressed = [{ id: "filter", route: "/orders", steps: [{ click: "New Order" }] }];
  assert.deepEqual(bareOpens(pressed, { replays: opensReplay({ openProof: "device", canvasBase: "http://localhost:4000", base: null }) }), []);
});

test("a device proof is recorded against the device and the app, and against the driver that made it", () => {
  const address = deviceAddress({ backend: "ios-simulator", app: "com.example.shop" });
  assert.equal(address, "ios-simulator:com.example.shop");
  assert.equal(addressOf(address), address, "a device address is compared whole");
  assert.equal(addressOf("http://localhost:3000/base/?x=1#y"), "http://localhost:3000/base", "a web address keeps today's form");
  assert.equal(deviceAddress({ backend: "android-emulator", app: null }), "android-emulator:app");
  assert.notEqual(deviceProofKind("xcuitest"), proofKind(null), "a browser proof never stands for a device proof");
  const screens = [{ id: "orders", url: "/orders" }, { id: "empty", url: "/orders?canvas=empty" }];
  const choice = chooseLive({
    screens,
    unproven: new Set(),
    address,
    provenOn: new Map([["orders", address], ["empty", "http://localhost:3000"]]),
    how: deviceProofKind("xcuitest"),
    provenHow: new Map([["orders", deviceProofKind("xcuitest")], ["empty", deviceProofKind("xcuitest")]]),
  });
  assert.deepEqual(choice.visit.map((one) => one.id), ["empty"], "a frame proved in a browser is proved again on the device");
});

/* ------------------------------------------------------------------ one frame's visit */

/** The scripted app: the orders tab, its Filter sheet, an alert, a list, and a loading screen that turns into the orders tab. */
function app({ later = {} } = {}) {
  const clock = fakeClock();
  const driver = createFakeDriver({
    states: { orders: tree("tab-bar"), filter: tree("sheet"), discard: tree("alert"), list: tree("list"), loading: { route: "/orders", surfaces: [], nodes: [] } },
    routes: { "/orders": "orders", "/list": "list", "/slow": "loading" },
    on: [{ in: "orders", node: "tag=new-order", action: "tap", go: "filter" }],
    later,
    clock,
  });
  return { driver, clock };
}

const SAME = Buffer.from("same picture");
const OTHER = Buffer.from("other picture");
/** A picture comparison that knows two pictures only by their bytes: the browser's decoding is tested on its own below. */
const compareBytes = async (captured, live) => ({ changedPct: captured.equals(live) ? 0 : 4.2, sizeChanged: false });
const visitOptions = (driver, clock, extra = {}) => ({
  driver,
  clock,
  where: "iOS Simulator",
  captured: SAME,
  takePicture: async () => SAME,
  comparePicture: compareBytes,
  ...extra,
});

test("a frame whose Open lands on its picture passes: its address opened fresh, its claims read on the open surface", async () => {
  const { driver, clock } = app();
  const screen = { id: "orders-empty", route: "/orders", state: "empty", url: "/orders?canvas=empty", expect: ["3 open orders", "New Order"] };
  const problems = await deviceVisit(screen, visitOptions(driver, clock, { signature: stateSignature(tree("tab-bar")), press: 3 }));
  assert.deepEqual(problems, []);
  const opened = driver.calls.find((call) => call.op === "open");
  assert.equal(opened.address, "/orders?canvas=empty", "the frame's own address, its pinned state in it");
  assert.equal(opened.fresh, true);
  assert.equal(opened.press, 3);
});

test("a pressed frame's steps run on the device before its claims are read", async () => {
  const { driver, clock } = app();
  const screen = { id: "filter", route: "/orders", url: "/orders", steps: [{ click: "tag=new-order" }], expect: ["Only open"] };
  assert.deepEqual(await deviceVisit(screen, visitOptions(driver, clock, { signature: stateSignature(tree("sheet")) })), []);
  assert.ok(driver.calls.some((call) => call.op === "act" && call.action === "tap" && call.node?.tag === "new-order"));
});

test("a frame's network rules go to the app with the canvas's own", async () => {
  const { driver, clock } = app();
  const screen = { id: "orders", route: "/orders", url: "/orders", network: [{ fail: "/api/orders" }] };
  await deviceVisit(screen, visitOptions(driver, clock, { canvasNetwork: [{ hold: "/api/user" }] }));
  assert.deepEqual(driver.calls.find((call) => call.op === "open").network, [{ hold: "/api/user" }, { fail: "/api/orders" }]);
  const { driver: plain, clock: still } = app();
  await deviceVisit({ id: "orders", route: "/orders", url: "/orders" }, visitOptions(plain, still));
  assert.equal(plain.calls.find((call) => call.op === "open").network, undefined, "no rules, none sent");
});

test("an Open that does not land fails with the reason: no screen, steps that do not run, a claim not shown or under a sheet", async () => {
  {
    const { driver, clock } = app();
    const [line] = await deviceVisit({ id: "gone", route: "/gone", url: "/gone" }, visitOptions(driver, clock));
    assert.match(line, /^gone: its Open destination did not open on the iOS Simulator: the fake app has no screen at \/gone/);
  }
  {
    const { driver, clock } = app();
    const [line] = await deviceVisit({ id: "filter", route: "/orders", url: "/orders", steps: [{ click: "Pay" }] }, visitOptions(driver, clock));
    assert.match(line, /^filter: its steps do not run on the iOS Simulator: step 1 \(click "Pay"\): no visible control named "Pay"/);
  }
  {
    const { driver, clock } = app();
    const lines = await deviceVisit({ id: "filter", route: "/orders", url: "/orders", steps: [{ hover: "Orders" }] }, visitOptions(driver, clock));
    assert.match(lines[0], /^filter: its steps do not run on the iOS Simulator: .*hover/, "a step a device cannot do is refused before anything runs");
    assert.equal(driver.calls.filter((call) => call.op === "open").length, 0);
  }
  {
    const { driver, clock } = app();
    const lines = await deviceVisit({ id: "orders", route: "/orders", url: "/orders", expect: ["5 open orders"] }, visitOptions(driver, clock));
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^orders: its Open destination does not show "5 open orders" on the iOS Simulator, so the button does not land on the picture \(it showed "Orders 3 open orders/);
  }
  {
    const { driver, clock } = app();
    const lines = await deviceVisit({ id: "filter", route: "/orders", url: "/orders", steps: [{ click: "tag=new-order" }], expect: ["3 open orders"] }, visitOptions(driver, clock));
    assert.deepEqual(lines, ['filter: its Open destination has "3 open orders" under another surface (sheet "Filter") on the iOS Simulator, so it is not what the viewer sees']);
  }
});

test("claims are waited for on the capture's budget: a loading screen that turns into its frame passes", async () => {
  const { driver, clock } = app({ later: { loading: { reads: 3, go: "orders" } } });
  const problems = await deviceVisit({ id: "slow", route: "/slow", url: "/slow", expect: ["3 open orders"] }, visitOptions(driver, clock));
  assert.deepEqual(problems, []);
  assert.ok(clock.now() > 0 && clock.now() < 25_000, "it waited, and not the whole budget");
});

test("words a frame must not show, and the canvas's forbidden words, fail its Open", async () => {
  const { driver, clock } = app();
  const lines = await deviceVisit(
    { id: "orders", route: "/orders", url: "/orders", expectMissing: ["New Order"] },
    visitOptions(driver, clock, { forbid: ["3 open orders"] }),
  );
  assert.deepEqual(lines, ['orders: its Open destination shows "New Order" on the iOS Simulator', 'orders: its Open destination shows "3 open orders" on the iOS Simulator']);
});

test("an expectSelector is read through the mark it names", async () => {
  const { driver, clock } = app();
  assert.deepEqual(await deviceVisit({ id: "orders", route: "/orders", url: "/orders", expectSelector: "[data-testid=new-order]" }, visitOptions(driver, clock)), []);
  const { driver: again, clock: still } = app();
  const [line] = await deviceVisit({ id: "orders", route: "/orders", url: "/orders", expectSelector: "[data-testid=pay]" }, visitOptions(again, still));
  assert.match(line, /^orders: its Open destination does not show "\[data-testid=pay\]" on the iOS Simulator/);
});

test("an Open that lands on another state than its picture fails, by the tree's signature and by the picture", async () => {
  {
    const { driver, clock } = app();
    /* Captured with the sheet open, opened without the press that opens it. */
    const [line] = await deviceVisit({ id: "filter", route: "/orders", url: "/orders" }, visitOptions(driver, clock, { signature: stateSignature(tree("sheet")) }));
    assert.match(line, /^filter: its Open destination on the iOS Simulator is another state than its picture: /);
    assert.match(line, /no surface open where its picture had 1/);
    assert.match(line, /"Only open"/);
  }
  {
    const { driver, clock } = app();
    const lines = await deviceVisit({ id: "orders", route: "/orders", url: "/orders" }, visitOptions(driver, clock, { takePicture: async () => OTHER }));
    assert.deepEqual(lines, ["orders: its Open destination on the iOS Simulator looks different from its picture (4.2% of it changed)"]);
  }
  {
    const { driver, clock } = app();
    const lines = await deviceVisit({ id: "orders", route: "/orders", url: "/orders" }, visitOptions(driver, clock, { takePicture: async () => OTHER, comparePicture: async () => ({ changedPct: 0.2, sizeChanged: false }) }));
    assert.deepEqual(lines, [], "a change under the change report's flag is the same picture");
  }
  {
    const { driver, clock } = app();
    const lines = await deviceVisit({ id: "orders", route: "/orders", url: "/orders" }, visitOptions(driver, clock, { comparePicture: async () => ({ changedPct: 0, sizeChanged: true, why: "1179x2556 against 1290x2796" }) }));
    assert.deepEqual(lines, ["orders: its Open destination on the iOS Simulator is another size than its picture (1179x2556 against 1290x2796)"]);
  }
  {
    const { driver, clock } = app();
    const lines = await deviceVisit({ id: "orders", route: "/orders", url: "/orders" }, visitOptions(driver, clock, { takePicture: async () => null }));
    assert.deepEqual(lines, ["orders: the iOS Simulator gave no picture of its Open destination, so nothing shows it is the frame's picture"]);
  }
});

test("a driver that reads no tree proves nothing about where Open lands", async () => {
  const driver = {
    name: "link",
    calls: [],
    prepare: async () => ({}),
    open: async () => ({ ok: true }),
    tree: async () => null,
    act: async () => ({ ok: false, why: "no" }),
    idle: async () => ({ ok: true }),
    close: async () => {},
  };
  const lines = await deviceVisit({ id: "orders", route: "/orders", url: "/orders" }, visitOptions(driver, fakeClock()));
  assert.deepEqual(lines, ["orders: the link driver read no tree of the app on the iOS Simulator, so nothing proves where its Open lands"]);
});

/* ------------------------------------------------------------------ the whole pass */

function fakeDevice({ ready = { ok: true }, picture = SAME } = {}) {
  const calls = [];
  return {
    calls,
    async ready() {
      calls.push("ready");
      return ready;
    },
    async screenshot(file) {
      calls.push("screenshot");
      writeFileSync(file, picture);
      return { ok: true, file, w: 10, h: 10 };
    },
  };
}

test("the device pass opens each frame once on one device, retries a miss once, closes the driver, and names the clean frames", async () => {
  const { driver, clock } = app();
  const device = fakeDevice();
  const shotsDir = scratch();
  writeFileSync(path.join(shotsDir, "orders.png"), SAME);
  writeFileSync(path.join(shotsDir, "gone.png"), SAME);
  const screens = [
    { id: "orders", route: "/orders", url: "/orders", expect: ["3 open orders"] },
    { id: "gone", route: "/gone", url: "/gone" },
  ];
  const shotOf = new Map([["orders", { screenId: "orders", file: "orders.png", signature: stateSignature(tree("tab-bar")) }], ["gone", { screenId: "gone", file: "gone.png" }]]);
  const result = await deviceOpenPass({ screens, shotOf, shotsDir, scratch: scratch(), device, makeDriver: async () => driver, where: "iOS Simulator", comparePicture: compareBytes, clock });
  assert.equal(result.failed, null);
  assert.deepEqual(result.clean, ["orders"]);
  assert.equal(result.byId.get("gone").length, 1);
  assert.equal(driver.calls.filter((call) => call.op === "open" && call.address === "/gone").length, 2, "a miss is visited once more");
  assert.equal(driver.calls.filter((call) => call.op === "prepare").length, 1);
  assert.equal(driver.calls.at(-1).op, "close");
  const presses = driver.calls.filter((call) => call.op === "open").map((call) => call.press);
  assert.equal(new Set(presses).size, presses.length, "every Open starts fresh with a press of its own");
});

test("the device pass needs the device: off, every frame keeps waiting and the line says how to turn it on; nothing to visit, nothing is asked", async () => {
  const device = fakeDevice({ ready: { ok: false, why: "no iPhone simulator is booted", fix: "boot one in Xcode's DeviceHub" } });
  let made = 0;
  const off = await deviceOpenPass({ screens: [{ id: "orders", route: "/orders", url: "/orders" }], shotOf: new Map(), shotsDir: scratch(), scratch: scratch(), device, makeDriver: async () => (made += 1), where: "iOS Simulator", comparePicture: compareBytes });
  assert.equal(off.failed, "the Open pass needs the iOS Simulator, and no iPhone simulator is booted: boot one in Xcode's DeviceHub; the frames waiting for it keep waiting");
  assert.deepEqual(off.clean, []);
  assert.equal(made, 0, "no driver is opened without a device");
  const idle = fakeDevice();
  const none = await deviceOpenPass({ screens: [], shotOf: new Map(), shotsDir: scratch(), scratch: scratch(), device: idle, makeDriver: async () => (made += 1), where: "iOS Simulator", comparePicture: compareBytes });
  assert.equal(none.failed, null);
  assert.deepEqual(idle.calls, [], "no frame to visit asks nothing of the device");
  const broken = await deviceOpenPass({
    screens: [{ id: "orders", route: "/orders", url: "/orders" }],
    shotOf: new Map(),
    shotsDir: scratch(),
    scratch: scratch(),
    device: fakeDevice(),
    makeDriver: async () => {
      throw new Error("the flutter driver is not built yet (flutter.mjs)");
    },
    where: "iOS Simulator",
    comparePicture: compareBytes,
  });
  assert.equal(broken.failed, "the Open pass could not reach the app on the iOS Simulator: the flutter driver is not built yet (flutter.mjs); the frames waiting for it keep waiting");
});

test("pictures are compared in the browser: the same picture is unchanged, a moved box is not, and a sharper copy is scaled first", { skip: NO_SKILL_DEPS }, async () => {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    const shoot = async (left, scale = 1) => {
      const page = await browser.newPage({ viewport: { width: 200, height: 400 }, deviceScaleFactor: scale });
      await page.setContent(`<body style="margin:0;background:#fff"><div style="position:absolute;left:${left}px;top:40px;width:60px;height:60px;background:#08f"></div></body>`);
      const bytes = await page.screenshot();
      await page.close();
      return bytes;
    };
    const one = await shoot(20);
    const moved = await shoot(120);
    const sharper = await shoot(20, 2);
    assert.deepEqual(await pictureChange({ context, before: one, after: one }), { changedPct: 0, sizeChanged: false, why: null });
    const change = await pictureChange({ context, before: one, after: moved });
    assert.ok(change.changedPct > 5, `a moved box changes the picture (${change.changedPct}%)`);
    const scaled = await pictureChange({ context, before: one, after: sharper });
    assert.equal(scaled.sizeChanged, false);
    assert.ok(scaled.changedPct < 0.5, `the same screen at twice the pixels is the same picture (${scaled.changedPct}%)`);
    const wide = await (async () => {
      const page = await browser.newPage({ viewport: { width: 400, height: 400 } });
      const bytes = await page.screenshot();
      await page.close();
      return bytes;
    })();
    const other = await pictureChange({ context, before: one, after: wide });
    assert.equal(other.sizeChanged, true);
    assert.equal(other.why, "400x400 against 200x400");
  } finally {
    await browser.close();
  }
});

/* ------------------------------------------------------------------ built: .html routes and option ids */

test("1, built: an .html route is a screen of a plain web app only when the file is tracked outside the canvas's folder", () => {
  const root = scratch();
  const git = (...args) => spawnSync("git", args, { cwd: root, encoding: "utf8" });
  git("init", "-q");
  mkdirSync(path.join(root, "public"), { recursive: true });
  mkdirSync(path.join(root, "design-canvas", "mock"), { recursive: true });
  writeFileSync(path.join(root, "index.html"), "<p>home</p>");
  writeFileSync(path.join(root, "public", "settings.html"), "<p>settings</p>");
  writeFileSync(path.join(root, "design-canvas", "mock", "draft.html"), "<p>a prototype</p>");
  writeFileSync(path.join(root, "loose.html"), "<p>not tracked</p>");
  git("add", "index.html", "public/settings.html", "design-canvas/mock/draft.html");
  const tracked = trackedHtmlRoutes(root);
  assert.equal(tracked("/index.html"), true);
  assert.equal(tracked("/settings.html?tab=2#top"), true, "served from public/");
  assert.equal(tracked("/public/settings.html"), true);
  assert.equal(tracked("/mock/draft.html"), false, "a page in the canvas's own folder is a prototype");
  assert.equal(tracked("/design-canvas/mock/draft.html"), false);
  assert.equal(tracked("/loose.html"), false, "an untracked file is no screen of the app");

  const frame = (id, route) => ({ id, route, url: route });
  const screens = [frame("home", "/index.html"), frame("draft", "/design-canvas/mock/draft.html"), frame("loose", "/loose.html")];
  const today = builtProblems({ screens, maps: new Map() });
  assert.equal(today.length, 3, "without the plain stack every .html route is refused, as today");
  assert.match(today[0], /^home: its route \/index.html loads a static HTML file, not a screen of the app$/);
  const plain = builtProblems({ screens, maps: new Map(), htmlRoute: tracked });
  assert.deepEqual(plain.map((line) => line.split(":")[0]), ["draft", "loose"]);
});

test("option ids follow the stack's option files: today's .tsx ids exactly, and another stack's own pattern", () => {
  const canvasDir = path.join(scratch(), "design-canvas");
  const dir = path.join(canvasDir, "project", "explore", "lab", "layout");
  mkdirSync(dir, { recursive: true });
  for (const name of ["2-table.tsx", "1-cards.tsx", "10-split.tsx", "3-list.vue", "notes.md", "4-grid_old.tsx"]) writeFileSync(path.join(dir, name), "");
  const tsx = defaultsFor("web").option;
  assert.deepEqual(optionIdsOf(canvasDir, "lab", "layout", tsx), optionFiles(canvasDir, "lab", "layout").map((file) => path.basename(file, ".tsx")));
  assert.deepEqual(optionIdsOf(canvasDir, "lab", "layout", tsx), ["1-cards", "2-table", "10-split"]);
  const vue = { pattern: /^\d+-[a-z0-9-]+\.vue$/, idOf: (file) => path.basename(file, ".vue") };
  assert.deepEqual(optionIdsOf(canvasDir, "lab", "layout", vue), ["3-list"]);
  const dart = { pattern: /^\d+_[a-z0-9_]+\.dart$/, idOf: (file) => path.basename(file, ".dart").replace(/_/g, "-") };
  writeFileSync(path.join(dir, "5_big_cards.dart"), "");
  assert.deepEqual(optionIdsOf(canvasDir, "lab", "layout", dart), ["5-big-cards"]);
  assert.deepEqual(optionIdsOf(canvasDir, "lab", "missing", tsx), []);
});

/* ------------------------------------------------------------------ what the device explorer cannot reach */

test("the coverage note on a device canvas names the states only a gesture reaches", () => {
  const root = scratch();
  mkdirSync(path.join(root, "Shop", "Views"), { recursive: true });
  mkdirSync(path.join(root, "build"), { recursive: true });
  writeFileSync(
    path.join(root, "Shop", "Views", "OrdersView.swift"),
    ["List {", "  ForEach(orders) { order in", "    OrderRow(order)", "      .swipeActions { Button(\"Archive\") {} }", "  }", "}", ".refreshable { await load() }"].join("\n"),
  );
  writeFileSync(path.join(root, "Shop", "Views", "PhotoView.swift"), "Image(photo).gesture(MagnifyGesture().onChanged { _ in })\n.onLongPressGesture { menu = true }\n");
  writeFileSync(path.join(root, "build", "Generated.swift"), ".swipeActions { }\n");
  const gaps = gestureGaps({ root, platform: "ios" });
  assert.deepEqual(
    gaps.map((one) => `${one.gesture} ${one.file}:${one.line}`),
    ["swipe actions Shop/Views/OrdersView.swift:4", "pull to refresh Shop/Views/OrdersView.swift:7", "pinch Shop/Views/PhotoView.swift:1", "long press Shop/Views/PhotoView.swift:2"],
  );
  const note = gestureNote(gaps);
  assert.match(note, /^Only a gesture reaches these, and the explorer taps, types and scrolls: /);
  assert.match(note, /swipe actions \(Shop\/Views\/OrdersView\.swift:4\)/);
  assert.match(note, /pin each state one of them opens/);
  assert.equal(gestureNote([]), null);

  const rn = scratch();
  mkdirSync(path.join(rn, "app"), { recursive: true });
  mkdirSync(path.join(rn, "ios"), { recursive: true });
  writeFileSync(path.join(rn, "app", "orders.tsx"), "<Pressable onLongPress={() => setMenu(true)} />\n<FlatList refreshControl={<RefreshControl />} />\n");
  writeFileSync(path.join(rn, "ios", "AppDelegate.swift"), ".swipeActions { }\n");
  assert.deepEqual(gestureGaps({ root: rn, platform: "react-native" }).map((one) => one.gesture), ["long press", "pull to refresh"]);

  const flutter = scratch();
  mkdirSync(path.join(flutter, "lib"), { recursive: true });
  writeFileSync(path.join(flutter, "lib", "orders.dart"), "Dismissible(key: k, child: row)\nGestureDetector(onLongPress: () {}, child: x)\n");
  assert.deepEqual(gestureGaps({ root: flutter, platform: "flutter" }).map((one) => one.gesture), ["swipe", "long press"]);

  const android = scratch();
  mkdirSync(path.join(android, "app", "src", "main"), { recursive: true });
  writeFileSync(path.join(android, "app", "src", "main", "Trips.kt"), "Modifier.combinedClickable(onClick = {}, onLongClick = { menu = true })\nSwipeToDismissBox(state) {}\n");
  assert.deepEqual(gestureGaps({ root: android, platform: "android" }).map((one) => one.gesture), ["long press", "swipe"]);
});
