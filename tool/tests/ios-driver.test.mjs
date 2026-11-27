/**
 * The XCUITest canvas driver (tool/drivers/xcuitest.mjs and its runner in tool/ios/CanvasDriver/).
 *
 * Unit (always): the runner commands as the client encodes them, the xcodebuild argument lists and the runner's environment,
 * an Open's launch inputs, what each `act` sends, the tree read from an XCUITest snapshot (hand-made rules and a snapshot
 * recorded from the runner), and the whole driver against a stand-in runner on a local port.
 *
 * End to end (CANVAS_IOS_E2E=1, one simulator, the canvas's own, created when missing, booted, shut down after): the runner is
 * built, the probe app is built and installed, and four things are proved: the runner's port answers from Node; launch
 * arguments reach the app's UserDefaults; the app stays on its screen after presses; two screenshots of a still screen are
 * byte-identical with the status bar fixed. CANVAS_IOS_RECORD=1 also writes the probe's snapshots into the runner's records.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { checkDriver, openDriver } from "../drivers/index.mjs";
import { checkTree, findTarget, surfaceWords } from "../drivers/tree.mjs";
import {
  RUNNER_COMMANDS,
  RUNNER_ENV,
  STARTS,
  actCommands,
  buildArgs,
  createXcuitestDriver,
  encodeCommand,
  openCommand,
  runnerDir,
  runnerEnv,
  serveArgs,
  treeOf,
  xcodeBuildOf,
} from "../drivers/xcuitest.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DRIVER_SRC = path.join(HERE, "..", "ios", "CanvasDriver");
const RECORDS = path.join(DRIVER_SRC, "records");

/* ------------------------------------------------------------------ commands */

test("the runner's commands are the plan's eight, hold (the Design System's Pressed state) and quit, each encoded as one JSON body", () => {
  assert.deepEqual(RUNNER_COMMANDS, ["alive", "launch", "openurl", "tap", "hold", "type", "key", "swipe", "tree", "quit"]);
  assert.equal(encodeCommand("hold", { x: 20, y: 40, ms: 650 }), '{"cmd":"hold","x":20,"y":40,"ms":650}');
  assert.equal(encodeCommand("alive"), '{"cmd":"alive"}');
  assert.equal(encodeCommand("tree"), '{"cmd":"tree"}');
  assert.equal(encodeCommand("tap", { x: 20.5, y: 40 }), '{"cmd":"tap","x":20.5,"y":40}');
  assert.equal(
    encodeCommand("launch", { args: ["-designCanvasAddress", "/orders?canvas=empty"], env: { DESIGN_CANVAS_NETWORK: "[]" } }),
    '{"cmd":"launch","args":["-designCanvasAddress","/orders?canvas=empty"],"env":{"DESIGN_CANVAS_NETWORK":"[]"}}',
  );
  assert.equal(encodeCommand("openurl", { url: "shop://orders/1" }), '{"cmd":"openurl","url":"shop://orders/1"}');
  assert.equal(encodeCommand("type", { x: 1, y: 2, text: "Ada", clear: 3 }), '{"cmd":"type","x":1,"y":2,"text":"Ada","clear":3}');
  assert.equal(encodeCommand("type", { text: "Ada" }), '{"cmd":"type","text":"Ada"}');
  assert.equal(encodeCommand("key", { name: "Enter" }), '{"cmd":"key","name":"Enter"}');
  assert.equal(encodeCommand("swipe", { x: 10, y: 500, toX: 10, toY: 200 }), '{"cmd":"swipe","x":10,"y":500,"toX":10,"toY":200}');
});

test("a command the runner does not know, or one missing what it needs, is refused before it is sent", () => {
  assert.throws(() => encodeCommand("click", { x: 1, y: 1 }), /no runner command "click"/);
  assert.throws(() => encodeCommand("tap", { x: 1 }), /tap needs x and y/);
  assert.throws(() => encodeCommand("tap", { x: Number.NaN, y: 1 }), /tap needs x and y/);
  assert.throws(() => encodeCommand("swipe", { x: 1, y: 1, toX: 2 }), /swipe needs x, y, toX and toY/);
  assert.throws(() => encodeCommand("openurl", {}), /openurl needs a url/);
  assert.throws(() => encodeCommand("key", {}), /key needs a name/);
  assert.throws(() => encodeCommand("type", { x: 1, y: 2 }), /type needs text/);
  assert.throws(() => encodeCommand("type", { x: 1, text: "a" }), /type takes x and y together/);
  assert.throws(() => encodeCommand("launch", { args: ["-a", 3] }), /launch args are strings/);
  assert.throws(() => encodeCommand("launch", { env: { A: 1 } }), /launch env values are strings/);
});

test("an Open is one fresh launch with the address, the press count and the network rules as the app's launch inputs", () => {
  assert.deepEqual(openCommand({ address: "/orders?canvas=empty", press: "2", network: [{ match: "/api", hold: true }] }), {
    cmd: "launch",
    args: ["-designCanvasAddress", "/orders?canvas=empty", "-designCanvasPress", "2"],
    env: { DESIGN_CANVAS_NETWORK: '[{"match":"/api","hold":true}]' },
  });
  assert.deepEqual(openCommand({ address: "/" }), { cmd: "launch", args: ["-designCanvasAddress", "/"], env: {} });
});

/* ------------------------------------------------------------------ build and run */

test("the runner is built once per Xcode build into the caches folder, and served on the simulator with its port and app", () => {
  assert.equal(xcodeBuildOf("Xcode 27.2\nBuild version 27B52\n"), "27B52");
  assert.equal(xcodeBuildOf("nonsense"), null);
  assert.equal(runnerDir("27B52", { cacheRoot: "/c" }), "/c/ios-driver/27B52");
  assert.equal(runnerDir("27B52"), path.join(homedir(), "Library", "Caches", "design-canvas", "ios-driver", "27B52"));
  assert.deepEqual(buildArgs({ project: "/s/CanvasDriver.xcodeproj", derivedData: "/c/ios-driver/27B52" }), [
    "build-for-testing",
    "-project",
    "/s/CanvasDriver.xcodeproj",
    "-scheme",
    "CanvasDriver",
    "-destination",
    "generic/platform=iOS Simulator",
    "-derivedDataPath",
    "/c/ios-driver/27B52",
  ]);
  assert.deepEqual(serveArgs({ xctestrun: "/c/x.xctestrun", udid: "U-1" }), [
    "test-without-building",
    "-xctestrun",
    "/c/x.xctestrun",
    "-destination",
    "id=U-1",
    "-only-testing:CanvasDriverUITests/CanvasDriverTests/testServe",
  ]);
  assert.deepEqual(RUNNER_ENV, { port: "TEST_RUNNER_CANVAS_PORT", app: "TEST_RUNNER_CANVAS_APP" });
  assert.deepEqual(runnerEnv({ port: 4801, app: "com.acme.shop" }), { TEST_RUNNER_CANVAS_PORT: "4801", TEST_RUNNER_CANVAS_APP: "com.acme.shop" });
});

/* ------------------------------------------------------------------ act */

const field = { id: "n4", tag: "email", role: "textbox", label: "Email", value: "old@x.io", hint: "Email", box: { x: 20, y: 100, w: 200, h: 40 }, actions: ["tap", "setText", "key", "focus"], enabled: true, selected: false, focused: false, surface: null };
const pay = { id: "n7", tag: null, role: "button", label: "Pay", value: null, hint: null, box: { x: 10, y: 700, w: 100, h: 50 }, actions: ["tap"], enabled: true, selected: false, focused: false, surface: null };
const list = { id: "n2", tag: null, role: "list", label: null, value: null, hint: null, box: { x: 0, y: 100, w: 400, h: 600 }, actions: ["scroll"], enabled: true, selected: false, focused: false, surface: null };

test("each act is sent as runner commands at the node's center, in points", () => {
  assert.deepEqual(actCommands({ node: pay, action: "tap" }), [{ cmd: "tap", x: 60, y: 725 }]);
  assert.deepEqual(actCommands({ node: field, action: "focus" }), [{ cmd: "tap", x: 120, y: 120 }]);
  assert.deepEqual(actCommands({ node: field, action: "setText", text: "ada@x.io" }), [{ cmd: "type", x: 120, y: 120, text: "ada@x.io", clear: 8 }]);
  assert.deepEqual(actCommands({ node: field, action: "key", text: "Enter" }), [{ cmd: "tap", x: 120, y: 120 }, { cmd: "key", name: "Enter" }]);
  assert.deepEqual(actCommands({ action: "key", text: "Tab" }), [{ cmd: "key", name: "Tab" }]);
  /* One page of what scrolls: from 80% to 20% of its height for "down", the other way for "up". */
  assert.deepEqual(actCommands({ node: list, action: "scroll", text: "down" }), [{ cmd: "swipe", x: 200, y: 580, toX: 200, toY: 220 }]);
  assert.deepEqual(actCommands({ node: list, action: "scroll", text: "up" }), [{ cmd: "swipe", x: 200, y: 220, toX: 200, toY: 580 }]);
});

test("an act the node does not offer, or one with nothing to act on, is refused in words", () => {
  assert.throws(() => actCommands({ node: pay, action: "setText", text: "x" }), /button "Pay" offers no setText/);
  assert.throws(() => actCommands({ action: "tap" }), /tap needs a node/);
  assert.throws(() => actCommands({ node: list, action: "scroll", text: "sideways" }), /scroll takes "down" or "up"/);
  assert.throws(() => actCommands({ node: pay, action: "wiggle" }), /no action "wiggle"/);
});

/* ------------------------------------------------------------------ tree */

const frame = (x, y, w, h) => ({ x, y, w, h });
/** A hand-made snapshot in the runner's shape: a navigation bar, a list with a field and a cell, a tab bar, an alert on top. */
const HAND = {
  type: "application",
  label: "Shop",
  frame: frame(0, 0, 402, 874),
  enabled: true,
  selected: false,
  focused: false,
  children: [
    { type: "statusBar", frame: frame(0, 0, 402, 54), enabled: true, selected: false, focused: false, children: [{ type: "staticText", label: "9:41", frame: frame(20, 10, 40, 20), enabled: true, selected: false, focused: false }] },
    {
      type: "window",
      frame: frame(0, 0, 402, 874),
      enabled: true,
      selected: false,
      focused: false,
      children: [
        {
          type: "navigationBar",
          identifier: "Orders",
          frame: frame(0, 54, 402, 96),
          enabled: true,
          selected: false,
          focused: false,
          children: [{ type: "staticText", label: "Orders", frame: frame(16, 100, 120, 40), enabled: true, selected: false, focused: false }],
        },
        {
          type: "collectionView",
          frame: frame(0, 150, 402, 640),
          enabled: true,
          selected: false,
          focused: false,
          children: [
            { type: "textField", identifier: "search", placeholder: "Search", value: "", frame: frame(16, 160, 370, 36), enabled: true, selected: false, focused: true },
            {
              type: "cell",
              frame: frame(0, 210, 402, 44),
              enabled: true,
              selected: false,
              focused: false,
              children: [{ type: "button", label: "Order 1", identifier: "order-1", frame: frame(16, 210, 370, 44), enabled: true, selected: false, focused: false }],
            },
            { type: "other", frame: frame(0, 260, 402, 10), enabled: true, selected: false, focused: false },
            { type: "switch", label: "Gift wrap", value: "1", frame: frame(16, 280, 370, 44), enabled: false, selected: false, focused: false },
            { type: "other", label: "Vertical scroll bar, 1 page", value: "0%", frame: frame(372, 150, 30, 600), enabled: true, selected: false, focused: false, children: [{ type: "other", frame: frame(372, 150, 30, 600), enabled: true, selected: false, focused: false }] },
          ],
        },
        {
          type: "tabBar",
          frame: frame(0, 790, 402, 84),
          enabled: true,
          selected: false,
          focused: false,
          children: [
            { type: "button", label: "Orders", frame: frame(0, 790, 201, 50), enabled: true, selected: true, focused: false },
            { type: "button", label: "Settings", frame: frame(201, 790, 201, 50), enabled: true, selected: false, focused: false },
          ],
        },
        { type: "toolbar", label: "Toolbar", identifier: "Toolbar", frame: frame(0, 0, 402, 874), enabled: true, selected: false, focused: false, children: [{ type: "other", frame: frame(0, 0, 402, 874), enabled: true, selected: false, focused: false }] },
        { type: "keyboard", frame: frame(0, 500, 402, 300), enabled: true, selected: false, focused: false, children: [{ type: "key", label: "q", frame: frame(0, 500, 40, 40), enabled: true, selected: false, focused: false }] },
      ],
    },
    {
      type: "window",
      frame: frame(0, 0, 402, 874),
      enabled: true,
      selected: false,
      focused: false,
      children: [
        {
          type: "alert",
          label: "Delete order?",
          frame: frame(60, 350, 282, 170),
          enabled: true,
          selected: false,
          focused: false,
          children: [
            { type: "staticText", label: "Delete order?", frame: frame(70, 360, 262, 22), enabled: true, selected: false, focused: false },
            { type: "button", label: "Delete", frame: frame(60, 470, 141, 50), enabled: true, selected: false, focused: false },
            { type: "button", label: "Cancel", frame: frame(201, 470, 141, 50), enabled: true, selected: false, focused: false },
          ],
        },
      ],
    },
  ],
};

test("an XCUITest snapshot becomes the driver tree: web role words, tags from identifiers, an alert as the open surface", () => {
  const tree = treeOf(HAND);
  assert.deepEqual(checkTree(tree), []);
  assert.equal(tree.route, null);
  assert.deepEqual(tree.surfaces, [{ role: "alert", title: "Delete order?" }]);
  const by = (label) => tree.nodes.filter((node) => node.label === label);
  /* The status bar and the keyboard are not the app's screen, a scroll indicator is not a word on it, and a bar's own name
     ("Toolbar", the navigation bar's title as its name) is not a word either: none of them are read. */
  assert.equal(by("9:41").length, 0);
  assert.equal(by("q").length, 0);
  assert.equal(by("Vertical scroll bar, 1 page").length, 0);
  assert.equal(tree.nodes.some((node) => node.value === "0%"), false);
  assert.equal(by("Toolbar").length, 0);
  assert.equal(tree.nodes.find((node) => node.tag === "Toolbar")?.role, "group", "a bar keeps its identifier as its tag");
  assert.equal(by("Orders").find((node) => node.role === "heading")?.box.y, 100, "the navigation bar's title is the heading");
  assert.deepEqual(
    tree.nodes.find((node) => node.tag === "search"),
    { id: tree.nodes.find((node) => node.tag === "search").id, tag: "search", role: "textbox", label: null, value: "", hint: "Search", box: frame(16, 160, 370, 36), actions: ["tap", "setText", "key", "focus"], enabled: true, selected: false, focused: true, surface: null },
  );
  assert.equal(by("Order 1")[0].role, "button");
  assert.equal(by("Order 1")[0].tag, "order-1");
  assert.equal(tree.nodes.filter((node) => node.role === "cell").length, 1);
  assert.deepEqual(tree.nodes.find((node) => node.role === "list").actions, ["scroll"]);
  const tabs = tree.nodes.filter((node) => node.role === "tab");
  assert.deepEqual(tabs.map((node) => [node.label, node.selected]), [["Orders", true], ["Settings", false]], "a tab bar's buttons are tabs");
  const toggle = by("Gift wrap")[0];
  assert.deepEqual([toggle.role, toggle.value, toggle.enabled, toggle.actions], ["switch", "1", false, ["tap"]]);
  assert.ok(by("Delete").every((node) => node.surface === 0), "the alert's buttons sit on the alert");
  assert.equal(by("Order 1")[0].surface, null);
  /* An empty container with no name, no tag and nothing to do is not a node. */
  assert.equal(tree.nodes.some((node) => node.box.y === 260), false);
  assert.equal(new Set(tree.nodes.map((node) => node.id)).size, tree.nodes.length, "ids are unique");

  /* Read with the shared rules: with the alert open, only its words count and the screen's controls are under it. */
  assert.deepEqual(surfaceWords(tree), ["Delete order?", "Delete", "Cancel"]);
  assert.equal(findTarget(tree, { name: "Delete" }).node.label, "Delete");
  assert.match(findTarget(tree, { name: "Order 1" }).error.message, /1 hidden \(under another surface\)/);
});

test("the probe app's snapshots recorded from the real runner read as trees the shared rules accept", (t) => {
  const files = ["probe-home.json", "probe-alert.json"].map((name) => path.join(RECORDS, name));
  if (!files.every(existsSync)) return t.skip("no recorded snapshot yet: run the e2e test once with CANVAS_IOS_RECORD=1");
  const home = treeOf(JSON.parse(readFileSync(files[0], "utf8")));
  assert.deepEqual(checkTree(home), []);
  assert.deepEqual(home.surfaces, []);
  assert.equal(findTarget(home, { name: "Next" }).node.role, "button");
  assert.equal(findTarget(home, { name: "tag=probe-field", kind: "field" }).node.role, "textbox");
  assert.ok(home.nodes.some((node) => node.tag === "probe-address"));
  assert.ok(home.nodes.some((node) => node.role === "heading" && node.label === "Probe"));
  const alert = treeOf(JSON.parse(readFileSync(files[1], "utf8")));
  assert.deepEqual(checkTree(alert), []);
  assert.equal(alert.surfaces.length, 1);
  assert.equal(alert.surfaces[0].role, "alert");
  assert.ok(surfaceWords(alert).includes("Probe alert"));
  assert.equal(findTarget(alert, { name: "OK" }).node.surface, 0);
});

/* ------------------------------------------------------------------ the driver against a stand-in runner */

/** A runner on a local port that answers from a script and keeps every command. */
async function fakeRunner(answers = {}) {
  const heard = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      const command = JSON.parse(body || "{}");
      heard.push(command);
      const answer = typeof answers[command.cmd] === "function" ? answers[command.cmd](command) : (answers[command.cmd] ?? { ok: true });
      response.writeHead(200, { "content-type": "application/json", connection: "close" });
      response.end(JSON.stringify(answer));
    });
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return { port: server.address().port, heard, close: () => new Promise((done) => server.close(done)) };
}

const fakeDevice = () => {
  const calls = [];
  return {
    platform: "ios",
    calls,
    target: async () => ({ ok: true, id: "U-1" }),
    terminate: async (app) => (calls.push(["terminate", app]), { ok: true }),
  };
};
const instantClock = () => {
  let now = 0;
  return { now: () => now, sleep: async (ms) => void (now += ms) };
};

test("over a runner already listening, the driver opens, reads, acts and settles with the runner's commands", async () => {
  const runner = await fakeRunner({
    alive: { ok: true, state: "runningForeground" },
    launch: { ok: true, state: "runningForeground" },
    tree: { ok: true, tree: HAND },
  });
  try {
    const driver = createXcuitestDriver({ device: fakeDevice(), settings: { simulator: { app: "com.acme.shop" } }, runnerPort: runner.port, clock: instantClock() });
    checkDriver(driver, "xcuitest");
    assert.equal(driver.name, "xcuitest");
    assert.deepEqual(await driver.prepare(), { rebuilt: false, why: `the canvas driver already answers on port ${runner.port}` });
    assert.deepEqual(await driver.open({ address: "/orders?canvas=empty", press: "1", fresh: true }), { ok: true });
    const tree = await driver.tree();
    assert.deepEqual(checkTree(tree), []);
    const cancel = tree.nodes.find((node) => node.label === "Cancel");
    assert.deepEqual(await driver.act({ node: cancel, action: "tap" }), { ok: true });
    assert.deepEqual(await driver.idle({ ms: 500 }), { ok: true });
    await driver.close();
    const cmds = runner.heard.map((one) => one.cmd);
    assert.equal(cmds[0], "alive");
    assert.deepEqual(runner.heard[1], { cmd: "launch", app: "com.acme.shop", args: ["-designCanvasAddress", "/orders?canvas=empty", "-designCanvasPress", "1"], env: {} });
    assert.deepEqual(runner.heard.find((one) => one.cmd === "tap"), { cmd: "tap", x: 271.5, y: 495 });
    /* Settling reads the tree until two reads agree; a runner the driver did not start is left running. */
    assert.ok(cmds.filter((one) => one === "tree").length >= 3);
    assert.equal(cmds.includes("quit"), false);
  } finally {
    await runner.close();
  }
});

test("a runner's refusal comes back as { ok: false, why }, and a driver with no app id is refused when made", async () => {
  const runner = await fakeRunner({ alive: { ok: true }, launch: { ok: false, why: "the app com.acme.shop is not installed" }, tap: { ok: false, why: "nothing at 1,1" } });
  try {
    const driver = createXcuitestDriver({ device: fakeDevice(), settings: { simulator: { bundleId: "com.acme.shop" } }, runnerPort: runner.port, clock: instantClock() });
    await driver.prepare();
    assert.deepEqual(await driver.open({ address: "/" }), { ok: false, why: "the app com.acme.shop is not installed" });
    assert.deepEqual(await driver.act({ node: pay, action: "tap" }), { ok: false, why: "nothing at 1,1" });
    assert.deepEqual(await driver.act({ node: pay, action: "setText", text: "x" }), { ok: false, why: 'button "Pay" offers no setText' });
  } finally {
    await runner.close();
  }
  assert.throws(() => createXcuitestDriver({ device: fakeDevice(), settings: {} }), /needs the app's bundle id/);
});

/** A stand-in for the runner's xcodebuild: each start a child that ends at once (`stops` of them first), then ones that keep running. */
function fakeServe({ stops }) {
  const started = [];
  const spawnImpl = (cmd, args) => {
    const child = new EventEmitter();
    child.exitCode = null;
    child.signalCode = null;
    child.kill = () => {
      child.signalCode = "SIGTERM";
      child.emit("exit", null, "SIGTERM");
    };
    started.push({ cmd, args });
    if (started.length <= stops)
      setImmediate(() => {
        child.exitCode = 65;
        child.emit("exit", 65, null);
      });
    return child;
  };
  return { started, spawnImpl };
}

/** A runner cache with the runner "built": xcodebuild -version answers, and the build leaves its xctestrun. */
function fakeBuild(cacheRoot) {
  return async (cmd, args) => {
    if (args[0] === "-version") return { ok: true, stdout: "Xcode 27.2\nBuild version 27B52\n", stderr: "" };
    const products = path.join(cacheRoot, "ios-driver", "27B52", "Build", "Products");
    mkdirSync(products, { recursive: true });
    writeFileSync(path.join(products, "CanvasDriver_iphonesimulator.xctestrun"), "");
    return { ok: true, stdout: "", stderr: "" };
  };
}

test("a runner the simulator ends while it starts is started once more by itself, and a second end is reported", async () => {
  assert.equal(STARTS, 2);
  const cacheRoot = mkdtempSync(path.join(tmpdir(), "canvas-runner-"));
  const serve = fakeServe({ stops: 1 });
  const runner = await fakeRunner({ alive: () => (serve.started.length > 1 ? { ok: true } : { ok: false, why: "not yet" }) });
  const said = [];
  try {
    const driver = createXcuitestDriver({ device: fakeDevice(), settings: { simulator: { app: "com.acme.shop" } }, port: runner.port, cacheRoot, run: fakeBuild(cacheRoot), spawn: serve.spawnImpl, log: (line) => said.push(line), clock: instantClock() });
    await driver.prepare();
    assert.equal(serve.started.length, 2);
    assert.ok(said.some((line) => /stopped while starting \(xcodebuild exit 65\).*started once more/.test(line)), said.join("\n"));
    assert.equal(driver.port, runner.port);
  } finally {
    await runner.close();
  }

  const twice = fakeServe({ stops: 2 });
  const silent = await fakeRunner({ alive: { ok: false, why: "not yet" } });
  try {
    const driver = createXcuitestDriver({ device: fakeDevice(), settings: { simulator: { app: "com.acme.shop" } }, port: silent.port, cacheRoot, run: fakeBuild(cacheRoot), spawn: twice.spawnImpl, clock: instantClock() });
    await assert.rejects(driver.prepare(), /the canvas driver stopped before it answered \(xcodebuild exit 65\)/);
    assert.equal(twice.started.length, 2);
  } finally {
    await silent.close();
    rmSync(cacheRoot, { recursive: true, force: true });
  }
});

test("the loader opens it by name for an iOS app", async () => {
  const runner = await fakeRunner({ alive: { ok: true } });
  try {
    const driver = await openDriver({ platform: "ios", settings: { simulator: { app: "com.acme.shop" } }, device: fakeDevice(), runnerPort: runner.port });
    assert.equal(driver.name, "xcuitest");
  } finally {
    await runner.close();
  }
});

/* ------------------------------------------------------------------ end to end, on the canvas's own simulator */

const E2E = process.env.CANVAS_IOS_E2E === "1";
const SIM_NAME = "Design Canvas iPhone 17 Pro";
const PROBE_APP = "dev.designcanvas.probe";

const run = (file, args, options = {}) => execFileSync(file, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...options });
const simctl = (...args) => run("xcrun", ["simctl", ...args]);

/** The phone the canvas's own simulator is made as, the review phone. */
const SIM_TYPE = "iPhone 17 Pro";

/** The canvas's own iPhone: the one with its name, else made as an iPhone 17 Pro on the newest iOS runtime that has one. */
function canvasSimulator() {
  const listed = JSON.parse(simctl("list", "devices", "available", "--json")).devices;
  for (const [runtime, phones] of Object.entries(listed)) {
    const found = phones.find((one) => one.name === SIM_NAME);
    if (found) return { udid: found.udid, runtime, created: false };
  }
  const runtimes = JSON.parse(simctl("list", "runtimes", "available", "--json")).runtimes.filter((one) => one.platform === "iOS" && one.isAvailable !== false);
  runtimes.sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }));
  const runtime = runtimes.find((one) => one.supportedDeviceTypes.some((type) => type.name === SIM_TYPE));
  assert.ok(runtime, `no iOS runtime on this Mac has an ${SIM_TYPE}`);
  const type = runtime.supportedDeviceTypes.find((one) => one.name === SIM_TYPE);
  const udid = simctl("create", SIM_NAME, type.identifier, runtime.identifier).trim();
  return { udid, runtime: runtime.identifier, created: true, type: `${type.name}, iOS ${runtime.version}` };
}

test("e2e: on the canvas's own simulator the runner answers, launch inputs arrive, the app stays put and pictures are still", { skip: E2E ? false : "set CANVAS_IOS_E2E=1 to run it (builds the runner and boots one simulator)", timeout: 1_800_000 }, async (t) => {
  const { deviceFor } = await import("../device/index.mjs");
  const sim = canvasSimulator();
  t.diagnostic(`simulator ${SIM_NAME} ${sim.udid}${sim.created ? ` created (${sim.type})` : ""}`);
  const state = JSON.parse(simctl("list", "devices", "--json")).devices;
  const wasBooted = Object.values(state).flat().find((one) => one.udid === sim.udid)?.state === "Booted";
  if (!wasBooted) {
    simctl("boot", sim.udid);
    simctl("bootstatus", sim.udid, "-b");
  }
  const work = mkdtempSync(path.join(tmpdir(), "canvas-ios-driver-"));
  const device = deviceFor({ simulator: { device: sim.udid, app: PROBE_APP } }, "ios");
  let driver = null;
  try {
    /* The probe app, built from the runner's own project and installed. */
    const started = Date.now();
    run("xcodebuild", ["build", "-project", path.join(DRIVER_SRC, "CanvasDriver.xcodeproj"), "-scheme", "CanvasProbe", "-destination", `id=${sim.udid}`, "-derivedDataPath", path.join(work, "probe"), "-quiet"]);
    const app = path.join(work, "probe", "Build", "Products", "Debug-iphonesimulator", "CanvasProbe.app");
    assert.equal((await device.install(app)).ok, true, "the probe app installs");
    t.diagnostic(`probe built and installed in ${Math.round((Date.now() - started) / 1000)}s`);

    driver = createXcuitestDriver({ device, settings: { simulator: { device: sim.udid, app: PROBE_APP } }, log: (line) => t.diagnostic(line) });
    const prepared = await driver.prepare();
    t.diagnostic(`runner prepared: ${JSON.stringify(prepared)}`);

    /* 1. The port answers from Node. */
    const alive = await fetch(`http://127.0.0.1:${driver.port}/`, { method: "POST", body: encodeCommand("alive") }).then((reply) => reply.json());
    assert.equal(alive.ok, true, `alive: ${JSON.stringify(alive)}`);
    assert.equal(alive.app, PROBE_APP);
    t.diagnostic(`proof 1, the port answers from Node: ${JSON.stringify(alive)}`);

    /* 2. Launch arguments reach UserDefaults, the network rules the environment. */
    const address = "/orders?canvas=empty&explore=s/q/1-dense";
    const network = [{ match: "/api/orders", hold: true }];
    assert.deepEqual(await driver.open({ address, press: "3", network, fresh: true }), { ok: true });
    await driver.idle({ ms: 3000 });
    const home = await driver.tree();
    const labelOf = (tag) => home.nodes.find((node) => node.tag === tag)?.label;
    assert.equal(labelOf("probe-address"), address);
    assert.equal(labelOf("probe-press"), "3");
    assert.equal(labelOf("probe-network"), JSON.stringify(network));
    t.diagnostic(`proof 2, launch inputs in the app: address ${labelOf("probe-address")}, press ${labelOf("probe-press")}, network ${labelOf("probe-network")}`);
    if (process.env.CANVAS_IOS_RECORD === "1") {
      mkdirSync(RECORDS, { recursive: true });
      writeFileSync(path.join(RECORDS, "probe-home.json"), `${JSON.stringify(await driver.snapshot(), null, 2)}\n`);
    }

    /* Typing into a field by its tag. */
    const fieldNode = findTarget(home, { name: "tag=probe-field", kind: "field" }).node;
    assert.deepEqual(await driver.act({ node: fieldNode, action: "setText", text: "Ada" }), { ok: true });
    await driver.idle({ ms: 1500 });
    assert.equal((await driver.tree()).nodes.find((node) => node.tag === "probe-field")?.value, "Ada");

    /* 3. The app stays on its screen after presses: Next pushes the second screen, which is still there seconds later and
          after the runner has been asked other things. */
    const fresh = await driver.tree();
    assert.deepEqual(await driver.act({ node: findTarget(fresh, { name: "Next" }).node, action: "tap" }), { ok: true });
    await driver.idle({ ms: 3000 });
    const pushed = await driver.tree();
    assert.ok(pushed.nodes.some((node) => node.tag === "probe-second"), `the second screen is showing; showing instead: ${surfaceWords(pushed).join(" | ")}`);
    await new Promise((done) => setTimeout(done, 5000));
    const later = await driver.tree();
    assert.ok(later.nodes.some((node) => node.tag === "probe-second"), "the second screen is still showing 5 s later");
    const still = await fetch(`http://127.0.0.1:${driver.port}/`, { method: "POST", body: encodeCommand("alive") }).then((reply) => reply.json());
    assert.equal(still.state, "runningForeground");
    t.diagnostic(`proof 3, the app stays: second screen showing after 5 s, app ${still.state}`);

    /* The alert, for the recorded surface. */
    assert.deepEqual(await driver.open({ address: "/", fresh: true }), { ok: true });
    await driver.idle({ ms: 3000 });
    assert.deepEqual(await driver.act({ node: findTarget(await driver.tree(), { name: "Show alert" }).node, action: "tap" }), { ok: true });
    await driver.idle({ ms: 2000 });
    const alertTree = await driver.tree();
    assert.equal(alertTree.surfaces[0]?.role, "alert", `surfaces: ${JSON.stringify(alertTree.surfaces)}`);
    if (process.env.CANVAS_IOS_RECORD === "1") writeFileSync(path.join(RECORDS, "probe-alert.json"), `${JSON.stringify(await driver.snapshot(), null, 2)}\n`);
    assert.deepEqual(await driver.act({ node: findTarget(alertTree, { name: "OK" }).node, action: "tap" }), { ok: true });
    await driver.idle({ ms: 1500 });

    /* 4. Two screenshots of a still screen are byte for byte the same with the status bar fixed. */
    assert.equal((await device.quietStatusBar()).ok, true);
    await new Promise((done) => setTimeout(done, 1500));
    const shots = [path.join(work, "a.png"), path.join(work, "b.png")];
    for (const shot of shots) assert.equal((await device.screenshot(shot)).ok, true);
    const [a, b] = shots.map((shot) => createHash("sha256").update(readFileSync(shot)).digest("hex"));
    t.diagnostic(`proof 4, two screenshots: ${a.slice(0, 16)} ${b.slice(0, 16)} ${a === b ? "identical" : "DIFFERENT"}`);
    assert.equal(a, b);

    /* After the runner is told to quit, is the app it launched still on screen? Recorded, not asserted: Open depends on it. */
    await driver.close();
    driver = null;
    await new Promise((done) => setTimeout(done, 3000));
    const running = simctl("spawn", sim.udid, "launchctl", "list").split("\n").some((line) => line.includes(`UIKitApplication:${PROBE_APP}`));
    t.diagnostic(`after the runner quit, the probe app is ${running ? "still running" : "no longer running"}`);
  } finally {
    if (driver) await driver.close();
    await device.restoreStatusBar();
    simctl("shutdown", sim.udid);
    rmSync(work, { recursive: true, force: true });
  }
});
