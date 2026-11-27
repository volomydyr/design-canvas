/**
 * The device capture (capture-device.mjs) and its two ways in: the link driver, which is the deep-link capture the iOS
 * Simulator path had before it (capture-sim.mjs, now a shim with the same flags), and any driver that reads a tree, here the fake
 * driver on a fake device. No simulator, emulator or browser is started: the link driver runs against the device tests' stand-in
 * `xcrun` (plus a stand-in `sips`), the tree drivers against an in-memory device.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";

import { captureDevice } from "../capture-device.mjs";
import { createFakeDriver, fakeClock } from "../drivers/fake.mjs";
import { linkRoute } from "../drivers/link.mjs";
import { fakeWorld, record, simList } from "./fixtures/device-records/fake-world.mjs";

const TOOL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FAKE_BIN = path.join(TOOL, "tests", "fixtures", "device-records", "fake-bin.cjs");
const PRO = "9F3C924F-1ED9-48D0-928B-546CAFD6FAEB"; // iPhone 17 Pro, iOS 26.4
const IO = ["simctl", "io", PRO, "screenshot", "*"];

/*
 * What capture-sim.mjs at 3c9cb5b ran for the Expo canvas below (`EXPO_FLOWS`, settings `{ linkBase: "exp://127.0.0.1:8081/--",
 * device: PRO, settle: 0 }`), recorded once against this same stand-in xcrun and sips. The temporary picture paths are shown as
 * <png> and <webp>. Its `simctl list devices booted` and the screenshots and sips calls belong to how it checked the phone and
 * wrote pictures; the deep-link driving is the terminate, launch and openurl lines, which the link driver must repeat exactly.
 */
const RECORDED_3C9CB5B = [
  "xcrun simctl list devices booted",
  `xcrun simctl terminate ${PRO} host.exp.Exponent`,
  `xcrun simctl openurl ${PRO} exp://127.0.0.1:8081/--/`,
  `xcrun simctl io ${PRO} screenshot <png>`,
  `xcrun simctl io ${PRO} screenshot <png>`,
  `xcrun simctl io ${PRO} screenshot <png>`,
  `xcrun simctl io ${PRO} screenshot <png>`,
  `xcrun simctl openurl ${PRO} exp://127.0.0.1:8081/--/`,
  `xcrun simctl io ${PRO} screenshot <png>`,
  "sips -s format webp <png> --out <webp>",
  "sips -s format webp --resampleWidth 2 <png> --out <webp>",
  `xcrun simctl launch ${PRO} host.exp.Exponent`,
  `xcrun simctl openurl ${PRO} exp://127.0.0.1:8081/--/orders`,
  `xcrun simctl io ${PRO} screenshot <png>`,
  "sips -s format webp <png> --out <webp>",
  "sips -s format webp --resampleWidth 2 <png> --out <webp>",
  `xcrun simctl launch ${PRO} host.exp.Exponent`,
  `xcrun simctl openurl ${PRO} exp://127.0.0.1:8081/--/compose`,
  `xcrun simctl io ${PRO} screenshot <png>`,
  "sips -s format webp <png> --out <webp>",
  "sips -s format webp --resampleWidth 2 <png> --out <webp>",
  `xcrun simctl terminate ${PRO} host.exp.Exponent`,
  `xcrun simctl openurl ${PRO} exp://127.0.0.1:8081/--/items/1?tab=notes`,
  `xcrun simctl io ${PRO} screenshot <png>`,
  `xcrun simctl io ${PRO} screenshot <png>`,
  `xcrun simctl io ${PRO} screenshot <png>`,
  `xcrun simctl io ${PRO} screenshot <png>`,
  `xcrun simctl openurl ${PRO} exp://127.0.0.1:8081/--/items/1?tab=notes`,
  `xcrun simctl io ${PRO} screenshot <png>`,
  "sips -s format webp <png> --out <webp>",
  "sips -s format webp --resampleWidth 2 <png> --out <webp>",
  `xcrun simctl launch ${PRO} host.exp.Exponent`,
  `xcrun simctl openurl ${PRO} exp://127.0.0.1:8081/--/design-canvas/explore/main/layout/1-cards`,
  `xcrun simctl io ${PRO} screenshot <png>`,
  "sips -s format webp <png> --out <webp>",
  "sips -s format webp --resampleWidth 2 <png> --out <webp>",
];
const DRIVING = /^xcrun simctl (terminate|launch|openurl) /;

const EXPO_FLOWS = `export const MAIN = {
  title: "Shop",
  viewport: { w: 402, h: 874 },
  flows: [
    {
      id: "shop",
      title: "Shop",
      screens: [
        { id: "home", label: "Home", route: "/" },
        { id: "orders-empty", label: "Orders", route: "/orders", state: "empty" },
        { id: "compose", label: "Compose", route: "/compose", relaunchAfter: true },
        { id: "item", label: "Item", route: "/items/1?tab=notes" },
        { id: "why", label: "Why", explain: "A note" },
      ],
      edges: [],
    },
  ],
  explorations: [
    { id: "layout", title: "Layout", surface: "Home", round: 1, screens: [{ id: "layout-cards", label: "Cards", route: "/design-canvas/explore/main/layout/1-cards" }] },
  ],
};
`;

const made = [];
let world;
let shot;
let other;
before(() => {
  world = fakeWorld();
  /* The pictures are written by `sips` where it can: a stand-in here too, so nothing on the Mac runs. */
  writeFileSync(path.join(world.bin, "sips"), `#!/bin/sh\nexec "${process.execPath}" "${FAKE_BIN}" "sips" "$@"\n`);
  chmodSync(path.join(world.bin, "sips"), 0o755);
  shot = record("shot.png");
  other = path.join(world.dir, "other.png");
  writeFileSync(other, Buffer.concat([readFileSync(shot), Buffer.from([0])]));
});
after(() => {
  world.done();
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const write = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};
function project({ flows, settings = {}, pkg = { name: "shop", private: true, dependencies: { expo: "56.0.0", "expo-router": "6.0.0", "react-native": "0.85.0" } } }) {
  const root = mkdtempSync(path.join(tmpdir(), "capture-device-"));
  made.push(root);
  write(root, "package.json", JSON.stringify(pkg));
  write(root, "design-canvas/settings.json", JSON.stringify(settings));
  write(root, "design-canvas/project/flows.ts", flows);
  return { root, canvasDir: path.join(root, "design-canvas") };
}
const manifestOf = (canvasDir, slug = "main") => JSON.parse(readFileSync(path.join(canvasDir, "shots", slug, "manifest.json"), "utf8"));
const quiet = () => {
  const lines = [];
  return { lines, log: (line = "") => lines.push(String(line)) };
};

/* ------------------------------------------------------------------ the link driver: today's deep links */

test("the link driver's simctl driving for an Expo canvas is 3c9cb5b's, line for line, in the same order", async () => {
  const { root, canvasDir } = project({ flows: EXPO_FLOWS, settings: { simulator: { linkBase: "exp://127.0.0.1:8081/--", device: PRO, settle: 0 } } });
  world.script([
    { bin: "xcrun", args: ["simctl", "list", "devices", "available", "--json"], stdout: simList(PRO) },
    { bin: "xcrun", args: ["simctl", "list", "devicetypes", "--json"], stdoutFile: record("simctl-list-devicetypes.json") },
    { bin: "plutil", args: ["-extract", "capabilities.ScreenDimensionsCapability.main-screen-scale", "raw", "*"], stdout: "3.000000\n" },
    /* A start shows the loading screen first (`other`), then the app (`shot`), which then holds still. */
    { bin: "xcrun", args: IO, times: 1, copy: { from: other, toArg: -1 } },
    { bin: "xcrun", args: IO, times: 8, copy: { from: shot, toArg: -1 } },
    { bin: "xcrun", args: IO, times: 1, copy: { from: other, toArg: -1 } },
    { bin: "xcrun", args: IO, copy: { from: shot, toArg: -1 } },
    { bin: "sips", args: [], prefix: true, copy: { from: shot, toArg: -1 } },
  ]);
  const { log, lines } = quiet();
  const clock = fakeClock(1_000);
  const result = await captureDevice({ root, canvasDir, slug: "main", env: world.env, clock, log, who: "capture-sim" });
  assert.deepEqual(result.failures, [], lines.join("\n"));
  assert.deepEqual(result.written, ["home", "orders-empty", "compose", "item", "layout-cards"]);

  const now = world.lines();
  assert.deepEqual(now.filter((line) => DRIVING.test(line)), RECORDED_3C9CB5B.filter((line) => DRIVING.test(line)), "terminate, launch and openurl: the same commands, the same order");

  /* What is new around them: the phone checked through the device layer, the status bar fixed for the run and given back after,
     and each frame shot until two pictures in a row are the same. */
  const quietAt = now.findIndex((line) => line.startsWith(`xcrun simctl status_bar ${PRO} override --time 9:41`));
  assert.ok(quietAt !== -1 && quietAt < now.findIndex((line) => DRIVING.test(line)), "the status bar is fixed before the first link");
  assert.equal(now.at(-1), `xcrun simctl status_bar ${PRO} clear`, "and given back at the end");
  assert.ok(!now.includes("xcrun simctl list devices booted"), "the phone is found by the device layer, which refuses several booted phones");

  const shots = manifestOf(canvasDir).shots;
  assert.deepEqual(shots.map((one) => one.screenId), result.written);
  const home = shots[0];
  assert.equal(home.backend, "simulator", "a deep-link capture still says so");
  assert.equal(home.claimsVerified, false);
  assert.deepEqual(home.claimsDeclared, []);
  assert.equal(home.device, "iPhone 17 Pro");
  assert.equal(home.stable, true);
  assert.equal(home.tries, 2);
  assert.equal(home.settleMs, 0);
  /* 6x13 pixels at 3 pixels per point: the frame's size comes from the phone, never from a declared guess. */
  assert.deepEqual([home.w, home.h], [2, 4]);
  assert.deepEqual(home.small, { w: 1, h: 1 });
  assert.equal(shots[1].url, "/orders?canvas=empty", "the manifest keeps the frame's address");
  for (const id of result.written) {
    assert.ok(existsSync(path.join(canvasDir, "shots", "main", `${id}.webp`)), `${id}.webp`);
    assert.ok(existsSync(path.join(canvasDir, "shots", "main", "small", `${id}.webp`)), `small/${id}.webp`);
  }
});

test("the link driver opens a frame's route as the deep link it always was: the pinned state left out, the app's own query kept", () => {
  assert.equal(linkRoute("/orders?canvas=empty"), "/orders");
  assert.equal(linkRoute("/items/1?tab=notes&canvas=a%20b"), "/items/1?tab=notes");
  assert.equal(linkRoute("/items/1?tab=notes"), "/items/1?tab=notes");
  assert.equal(linkRoute("/a?"), "/a?", "an address with no state is left exactly as written");
  assert.equal(linkRoute("/design-canvas/explore/main/q/1-a?state=open"), "/design-canvas/explore/main/q/1-a?state=open");
  assert.equal(linkRoute("/orders?canvas=empty#top"), "/orders#top");
});

test("a link frame with steps or network rules is photographed at its route, as before, with a note that they were not run", async () => {
  const flows = `export const MAIN = {
  title: "Shop",
  viewport: { w: 402, h: 874 },
  flows: [{ id: "f", title: "F", screens: [
    { id: "filter", label: "Filter", route: "/orders", steps: [{ click: "Filter" }], expect: ["Sort by"], network: [{ hold: "/api/orders" }] },
  ], edges: [] }],
};
`;
  const { root, canvasDir } = project({ flows, settings: { simulator: { linkBase: "shop://", device: PRO, settle: 0 } } });
  world.script([
    { bin: "xcrun", args: ["simctl", "list", "devices", "available", "--json"], stdout: simList(PRO) },
    { bin: "xcrun", args: IO, copy: { from: shot, toArg: -1 } },
    { bin: "sips", args: [], prefix: true, copy: { from: shot, toArg: -1 } },
  ]);
  const { log } = quiet();
  const result = await captureDevice({ root, canvasDir, slug: "main", env: world.env, clock: fakeClock(), log });
  assert.deepEqual(result.failures, []);
  assert.deepEqual(result.written, ["filter"]);
  /* Settings keep a trailing slash out of the link base, so "shop://" reads as "shop:" and the route is joined with one slash. */
  assert.ok(world.lines().includes(`xcrun simctl openurl ${PRO} shop:/orders`));
  assert.ok(result.notes.some((one) => /filter: its 1 step\(s\) were not run/.test(one)), result.notes.join("\n"));
  assert.ok(result.notes.some((one) => /filter: its network rules were not applied/.test(one)), result.notes.join("\n"));
  const [entry] = manifestOf(canvasDir).shots;
  assert.deepEqual(entry.claimsDeclared, ["Sort by"]);
  /* The scale could not be read here (no device type answer): the declared width, as before. */
  assert.deepEqual([entry.w, entry.h], [402, 871]);
});

/* ------------------------------------------------------------------ capture-sim.mjs, the shim */

const shim = (root, args, env = world.env) =>
  spawnSync(process.execPath, [path.join(TOOL, "capture-sim.mjs"), "--project", root, ...args], { env, encoding: "utf8" });

test("capture-sim.mjs keeps its flags: --scheme, --settle, --only, --device; a missing phone says how to start one", () => {
  const { root, canvasDir } = project({ flows: EXPO_FLOWS, settings: {} });
  world.script([
    { bin: "xcrun", args: ["simctl", "list", "devices", "available", "--json"], stdout: simList(PRO) },
    { bin: "xcrun", args: IO, copy: { from: shot, toArg: -1 } },
    { bin: "sips", args: [], prefix: true, copy: { from: shot, toArg: -1 } },
  ]);
  const run = shim(root, ["--canvas", "main", "--scheme", "myapp", "--settle", "0", "--only", "item,home", "--device", PRO]);
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /\[capture-sim\] using: iPhone 17 Pro/);
  assert.match(run.stdout, /2 frame\(s\) written/);
  /* No app id with a bare scheme: nothing is terminated or launched, as before. */
  assert.deepEqual(world.lines().filter((line) => DRIVING.test(line)), [`xcrun simctl openurl ${PRO} myapp://`, `xcrun simctl openurl ${PRO} myapp://items/1?tab=notes`]);
  assert.deepEqual(manifestOf(canvasDir).shots.map((one) => one.screenId), ["home", "item"]);

  world.script([{ bin: "xcrun", args: ["simctl", "list", "devices", "available", "--json"], stdout: simList() }]);
  const off = shim(root, ["--canvas", "main", "--scheme", "myapp", "--device", PRO]);
  assert.equal(off.status, 1);
  assert.match(off.stderr, /iPhone 17 Pro is not running/);
  assert.match(off.stderr, new RegExp(`xcrun simctl boot ${PRO}`));
  assert.doesNotMatch(off.stderr, /Simulator\.app/, "this Mac's Xcode has no Simulator.app to name");

  const none = shim(root, ["--canvas", "main"]);
  assert.equal(none.status, 1);
  assert.match(none.stderr, /"simulator": \{ "linkBase": "exp:\/\/127\.0\.0\.1:<metro port>\/--" \}/, "today's words for a canvas with no link base");
});

test("capture-sim.mjs --open shows the phone through the device layer, never `open -a Simulator`", () => {
  const { root } = project({ flows: EXPO_FLOWS, settings: { simulator: { linkBase: "myapp://", device: PRO, settle: 0 } } });
  world.script([
    { bin: "xcrun", args: ["simctl", "list", "devices", "available", "--json"], stdout: simList(PRO) },
    { bin: "xcrun", args: IO, copy: { from: shot, toArg: -1 } },
    { bin: "sips", args: [], prefix: true, copy: { from: shot, toArg: -1 } },
    { bin: "pgrep", args: ["-x", "DeviceHub"], code: 1 },
  ]);
  const run = shim(root, ["--canvas", "main", "--only", "home", "--open"]);
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const lines = world.lines();
  assert.ok(!lines.includes("open -a Simulator"));
  const opened = lines.filter((line) => line.startsWith("open "));
  /* DeviceHub on this phone (Xcode 27) or Simulator.app by its full path before it; neither on a Mac without Xcode. */
  for (const line of opened) assert.match(line, /DeviceHub\.app|Simulator\.app/, line);
});

/* ------------------------------------------------------------------ a driver that reads a tree */

const node = (id, role, label, box, more = {}) => ({ id, tag: null, role, label, value: null, hint: null, box, actions: role === "button" ? ["tap"] : [], enabled: true, selected: false, focused: false, surface: null, ...more });
const ORDERS = {
  route: "/orders",
  surfaces: [],
  nodes: [
    node("h1", "heading", "Orders", { x: 16, y: 60, w: 200, h: 34 }),
    node("b1", "button", "Filter", { x: 300, y: 58, w: 80, h: 40 }),
    node("t1", "text", "3 open orders", { x: 16, y: 100, w: 200, h: 20 }),
  ],
};
const FILTER = {
  route: "/orders",
  surfaces: [{ role: "sheet", title: "Filter" }],
  nodes: [...ORDERS.nodes, node("s1", "heading", "Sort by", { x: 16, y: 420, w: 120, h: 28 }, { surface: 0 }), node("s2", "button", "Apply", { x: 16, y: 780, w: 180, h: 50 }, { surface: 0 })],
};
const OPTION = {
  route: "/",
  surfaces: [],
  nodes: [node("o0", "group", "", { x: 0, y: 0, w: 402, h: 874 }, { tag: "explore-state:layout:cards" }), node("o1", "text", "Cards", { x: 16, y: 80, w: 100, h: 20 })],
};

/** A PNG's first 24 bytes with this size, then `tag`: enough for the size reader, and two tags make two different pictures. */
const png = (w, h, tag = "a") => {
  const head = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(head, 0);
  head.writeUInt32BE(13, 8);
  head.write("IHDR", 12, "ascii");
  head.writeUInt32BE(w, 16);
  head.writeUInt32BE(h, 20);
  return Buffer.concat([head, Buffer.from(tag)]);
};
/** A phone that photographs from a script: `takes` is the tag of each picture in turn, the last repeated. */
function fakeDevice({ platform = "ios", takes = [], scale = 3, size = { w: 1206, h: 2622 } } = {}) {
  const calls = [];
  const queue = [...takes];
  let last = "a";
  return {
    platform,
    label: platform === "android" ? "the Android emulator" : "the iOS Simulator",
    calls,
    async ready() {
      calls.push("ready");
      return { ok: true, device: { id: "PHONE-1", name: platform === "android" ? "Pixel 9" : "iPhone 17 Pro", booted: true } };
    },
    async quietStatusBar() {
      calls.push("quietStatusBar");
      return { ok: true };
    },
    async restoreStatusBar() {
      calls.push("restoreStatusBar");
      return { ok: true };
    },
    async scale() {
      return { ok: true, scale };
    },
    async screenshot(file) {
      last = queue.length > 0 ? queue.shift() : last;
      calls.push(`screenshot ${last}`);
      writeFileSync(file, png(size.w, size.h, last));
      return { ok: true, file, ...size };
    },
    async window() {
      return { ok: true };
    },
    async front() {
      return { ok: true };
    },
  };
}
/** The pictures copied as they are: the WebP encoding is the link test's (sips) and the capture browser's business. */
const copyPictures = async (from, to, small) => {
  writeFileSync(to, readFileSync(from));
  writeFileSync(small, readFileSync(from));
};

const TREE_FLOWS = `export const MAIN = {
  title: "Shop",
  viewport: { w: 390, h: 844 },
  network: [{ fail: "/api/stock" }],
  flows: [
    {
      id: "orders",
      title: "Orders",
      screens: [
        { id: "orders", label: "Orders", route: "/orders", state: "three", expect: ["3 open orders"], expectMissing: ["No orders"] },
        { id: "filter", label: "Filter", route: "/orders", steps: [{ click: "Filter" }], expect: ["Sort by"], network: [{ hold: "/api/orders" }] },
        { id: "gone", label: "Gone", route: "/orders", expect: ["Not on the screen"] },
        { id: "moving", label: "Moving", route: "/orders" },
        { id: "bad-step", label: "Bad", route: "/orders", steps: [{ click: "css=.filter" }] },
      ],
      edges: [{ from: "orders", to: "filter", origin: "Filter" }],
    },
  ],
  explorations: [
    { id: "layout", title: "Layout", surface: "Orders", round: 1, screens: [{ id: "layout-cards", label: "Cards", route: "/design-canvas/explore/main/layout/1-cards", expectSelector: '[data-explore-state="layout:cards"]' }] },
  ],
};
`;

function treeDriver() {
  const driver = createFakeDriver({
    states: { orders: ORDERS, filter: FILTER, option: OPTION },
    routes: { "/orders": "orders", "/design-canvas/explore/main/layout/1-cards": "option" },
    on: [{ in: "orders", node: "Filter", action: "tap", go: "filter" }],
  });
  driver.drew = async () => ({ drew: { Button: [{ x: 300, y: 58, w: 80, h: 40 }] }, parts: { button: [{ x: 300, y: 58, w: 80, h: 40 }] }, copies: {} });
  return driver;
}

test("a driver that reads a tree: address, network, steps, claims, origins, drawn parts, two equal shots, the frame's size from the phone", async () => {
  const { root, canvasDir } = project({ flows: TREE_FLOWS, settings: { simulator: { driver: "xcuitest", app: "com.example.shop", device: PRO, settle: 300 } }, pkg: { name: "shop", private: true } });
  /* A picture kept from before, which a frame that misses its claim must leave in place. */
  write(root, "design-canvas/shots/main/gone.webp", "OLD");
  write(root, "design-canvas/shots/main/manifest.json", JSON.stringify({ shots: [{ screenId: "gone", file: "gone.webp", w: 1, h: 1, hash: "old" }] }));
  /* Each frame's shots in turn: orders a,a; filter b,b; gone c,c; moving d,e,d,e,d (never twice the same); option f,f. */
  const device = fakeDevice({ takes: ["a", "a", "b", "b", "c", "c", "d", "e", "d", "e", "d", "f", "f"] });
  const driver = treeDriver();
  const clock = fakeClock();
  const { log } = quiet();
  const result = await captureDevice({ root, canvasDir, slug: "main", device, driver, clock, log, writePictures: copyPictures, platform: "ios" });

  /* What was asked of the app, frame by frame: the whole address (state and option included), the merged network rules, fresh
     only for the first frame. */
  const opens = driver.calls.filter((one) => one.op === "open");
  /* bad-step is refused before it is opened: its step list is checked first, as the web checks it before a browser exists. */
  assert.deepEqual(opens.map((one) => one.address), ["/orders?canvas=three", "/orders", "/orders", "/orders", "/design-canvas/explore/main/layout/1-cards"]);
  /* After "gone" failed, the app is brought back to a known state, so the frame after it opens fresh; bad-step never opened it. */
  assert.deepEqual(opens.map((one) => one.fresh), [true, false, false, true, false]);
  assert.deepEqual(opens[0].network, [{ fail: "/api/stock" }]);
  assert.deepEqual(opens[1].network, [{ fail: "/api/stock" }, { hold: "/api/orders" }]);
  assert.ok(driver.calls.some((one) => one.op === "idle" && one.ms === 300), "the settle is the driver's idle");
  assert.equal(driver.calls.at(-1).op, "close");
  assert.deepEqual(device.calls.slice(0, 2), ["ready", "quietStatusBar"]);
  assert.equal(device.calls.at(-1), "restoreStatusBar");

  assert.deepEqual(result.written, ["orders", "filter", "moving", "layout-cards"]);
  const failures = result.failures.join("\n");
  assert.match(failures, /gone: the app does not show "Not on the screen", so the previous picture was kept/);
  assert.match(failures, /moving: never captured the same picture twice, so it is still moving/);
  assert.match(failures, /bad-step: .*css=/);
  assert.equal(readFileSync(path.join(canvasDir, "shots", "main", "gone.webp"), "utf8"), "OLD");

  const shots = Object.fromEntries(manifestOf(canvasDir).shots.map((one) => [one.screenId, one]));
  assert.equal(shots.gone.hash, "old", "the kept frame's entry is the old one");
  const orders = shots.orders;
  assert.equal(orders.backend, "ios-simulator");
  assert.equal(orders.device, "iPhone 17 Pro");
  assert.equal(orders.claimsVerified, true);
  assert.equal(orders.claimsDeclared, undefined);
  assert.deepEqual(orders.claims, [
    { claim: "3 open orders", met: true },
    { claim: 'nothing saying "No orders"', met: true },
  ]);
  assert.deepEqual([orders.w, orders.h], [402, 874], "1206x2622 pixels at 3 pixels per point, not the declared 390");
  assert.deepEqual(orders.small, { w: 101, h: 219 });
  assert.equal(orders.stable, true);
  assert.equal(orders.tries, 2);
  assert.deepEqual(orders.origins, [{ to: "filter", origin: "Filter", x: 300, y: 58, w: 80, h: 40 }]);
  assert.deepEqual(orders.parts, { button: [{ x: 300, y: 58, w: 80, h: 40 }] });
  assert.deepEqual(orders.copies, {});
  assert.deepEqual(orders.drew, { Button: [{ x: 300, y: 58, w: 80, h: 40 }] });
  assert.equal(orders.url, "/orders?canvas=three");

  assert.deepEqual(shots.filter.claims, [{ claim: "Sort by", met: true }], "the steps reached the sheet");
  assert.equal(shots.moving.stable, false);
  assert.equal(shots.moving.tries, 5);
  assert.deepEqual(shots["layout-cards"].claims, [{ claim: '[data-explore-state="layout:cards"]', met: true }], "the option's mark, read as a test id");
});

test("a frame on the Android emulator says so; a run that cannot reach the phone stops before anything is opened", async () => {
  const flows = `export const MAIN = { title: "Shop", viewport: { w: 412, h: 915 }, flows: [{ id: "f", title: "F", screens: [{ id: "orders", label: "Orders", route: "/orders", expect: ["Orders"] }], edges: [] }] };\n`;
  const { root, canvasDir } = project({ flows, settings: { emulator: { driver: "uiautomator", app: "com.example.shop" } }, pkg: { name: "shop", private: true } });
  const driver = treeDriver();
  const { log } = quiet();
  const done = await captureDevice({ root, canvasDir, slug: "main", device: fakeDevice({ platform: "android", scale: 2.625, size: { w: 1080, h: 2400 } }), driver, clock: fakeClock(), log, writePictures: copyPictures, platform: "android" });
  assert.deepEqual(done.failures, []);
  const [entry] = manifestOf(canvasDir).shots;
  assert.equal(entry.backend, "android-emulator");
  assert.equal(entry.device, "Pixel 9");
  assert.deepEqual([entry.w, entry.h], [411, 914]);

  const off = { ...fakeDevice(), ready: async () => ({ ok: false, why: "no emulator is running", fix: "emulator -avd canvas-phone" }) };
  const stopped = await captureDevice({ root, canvasDir, slug: "main", device: off, driver: treeDriver(), clock: fakeClock(), log, writePictures: copyPictures, platform: "android" });
  assert.equal(stopped.stopped, true);
  assert.match(stopped.failures.join("\n"), /no emulator is running/);
  assert.match(stopped.failures.join("\n"), /emulator -avd canvas-phone/);
});
