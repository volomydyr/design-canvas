/**
 * Tests for what a native iPhone app's whole-app run met (a SwiftUI app with a sign-in first run, a search field whose placeholder
 * is a text of its own, a file opened full screen by a system viewer): a whole-app device run starts from every pinned state, a
 * nameless search field is explored and filled, a state whose picture the capture would refuse is not kept, and a frame the
 * device capture just photographed needs no second Open visit. No simulator: the fake driver and a scripted phone.
 *
 *   node --test tool/tests/r32-meddy-device.test.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { captureDevice } from "../capture-device.mjs";
import { fieldUnderWords, runDeviceSteps } from "../device-steps.mjs";
import { createFakeDriver, fakeClock } from "../drivers/fake.mjs";
import { exploreDevice, pictureCheck, statePins, stepFor } from "../explore-device.mjs";
import { deviceAddress, deviceCapturedMiss, deviceCapturedProofs, openStamp, readCapturedOn } from "../live-pass.mjs";
import { parseSteps } from "../steps.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = (name = "r32-meddy-") => {
  const dir = mkdtempSync(path.join(tmpdir(), name));
  made.push(dir);
  return dir;
};
const write = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};

const TAPPED = new Set(["button", "link", "tab", "cell"]);
const FIELDS = new Set(["textbox", "searchbox"]);
const node = (id, role, label, box, more = {}) => ({
  id,
  tag: null,
  role,
  label,
  value: FIELDS.has(role) ? "" : null,
  hint: null,
  box,
  actions: FIELDS.has(role) ? ["tap", "setText", "key", "focus"] : TAPPED.has(role) ? ["tap"] : [],
  enabled: true,
  selected: false,
  focused: false,
  surface: null,
  ...more,
});
const ADAPTER = { platform: "ios", appDir: ".", capabilities: { explorer: "device", abortsWrites: true }, routeFiles: () => [] };

/* ------------------------------------------------------------------ the pinned states */

const STATES_SWIFT = `#if DEBUG
import Foundation
// case "commented-out":
@objc(DesignCanvasStates) final class CanvasStates: NSObject, DesignCanvasStateSource {
  static func apply(_ state: String) -> Bool {
    switch state {
    case "welcome":
      signOut()
    /* case "in-a-block": */
    case "records", "home":
      signIn()
    case "records-empty":
      signIn()
    default:
      return false
    }
    return true
  }
}
#endif
`;

test("statePins reads the states states.swift pins, comments and addresses left out; the starter pins none", () => {
  const root = scratch();
  write(root, "design-canvas/project/states.swift", STATES_SWIFT);
  assert.deepEqual(statePins(root), ["welcome", "records", "home", "records-empty"]);
  const starter = scratch();
  write(starter, "design-canvas/project/states.swift", readFileSync(new URL("../../stubs/ios/states.starter.swift", import.meta.url), "utf8"));
  assert.deepEqual(statePins(starter), []);
  assert.deepEqual(statePins(scratch()), [], "no file, no pins");
});

const page = (route, heading, extra = []) => ({ route, surfaces: [], nodes: [node(`${heading}-h`, "heading", heading, { x: 16, y: 60, w: 300, h: 34 }), node(`${heading}-t`, "text", `${heading} page words`, { x: 16, y: 110, w: 300, h: 20 }), ...extra] });

test("a whole-app run explores every pinned state as a page; a run with --routes explores only those", async () => {
  const root = scratch();
  write(root, "design-canvas/project/states.swift", STATES_SWIFT);
  const states = { open: page("/", "Records"), welcome: page("/", "Welcome"), empty: page("/", "Nothing uploaded yet"), home: page("/", "Home") };
  const routes = { "/": "open", "/?canvas=welcome": "welcome", "/?canvas=records": "open", "/?canvas=home": "home", "/?canvas=records-empty": "empty" };
  const run = (named) =>
    exploreDevice({ driver: createFakeDriver({ states, routes, clock: fakeClock() }), root, adapter: ADAPTER, routes: named, clock: fakeClock(), log: () => {}, deviceKind: "phone" });
  const whole = await run([]);
  for (const one of ["/?canvas=welcome", "/?canvas=home", "/?canvas=records-empty"]) assert.ok(whole.pages.includes(one), `${one} in ${whole.pages}`);
  /* The records pin opens what "/" opens: one page, not two. */
  assert.equal(whole.pages.filter((one) => one === "/" || one === "/?canvas=records").length, 1);
  const narrow = await run(["/?canvas=home"]);
  assert.deepEqual(narrow.pages, ["/?canvas=home"]);
});

/* ------------------------------------------------------------------ a search field whose placeholder is a text of its own */

const PLACEHOLDER = "What records are you looking for?";
/* The field the app draws: a ZStack of the placeholder text and an empty TextField over it, neither name nor placeholder in the tree. */
const RECORDS = {
  route: "/",
  surfaces: [],
  nodes: [
    node("h", "heading", "Records", { x: 16, y: 60, w: 300, h: 34 }),
    node("f", "textbox", null, { x: 56, y: 110, w: 300, h: 44 }),
    node("p", "text", PLACEHOLDER, { x: 56, y: 122, w: 260, h: 20 }),
    node("c1", "cell", "Cholesterol panel", { x: 16, y: 180, w: 360, h: 60 }),
    node("c2", "cell", "Lisinopril 10mg", { x: 16, y: 250, w: 360, h: 60 }),
    node("c3", "cell", "Chest X-ray", { x: 16, y: 320, w: 360, h: 60 }),
  ],
};

test("the explorer writes a step for a nameless search field, by where it sits, which a device run accepts", () => {
  const step = stepFor(RECORDS, RECORDS.nodes[1]);
  assert.ok(step, "a step for the field");
  assert.equal(step.with, "a");
  assert.match(step.fill, /^(after|before)=/);
  assert.equal(step.nth, undefined, "a fill takes no nth");
  assert.doesNotThrow(() => parseSteps([step], { backend: "device", where: "search" }));
});

test("fill finds the nameless field its words are drawn on, and types into it", async () => {
  assert.equal(fieldUnderWords(RECORDS, PLACEHOLDER)?.id, "f");
  const driver = createFakeDriver({ states: { records: RECORDS }, routes: { "/": "records" }, clock: fakeClock() });
  await driver.open({ address: "/", fresh: true });
  await runDeviceSteps(driver, [{ fill: PLACEHOLDER, with: "cholesterol" }], { clock: fakeClock() });
  assert.equal((await driver.tree()).nodes.find((one) => one.id === "f").value, "cholesterol");
});

test("fill types into no guess: two fields equally near, or words that are no field's, fail as missing", async () => {
  const two = { ...RECORDS, nodes: [...RECORDS.nodes.filter((one) => one.id !== "f"), node("f1", "textbox", null, { x: 0, y: 122, w: 40, h: 20 }), node("f2", "textbox", null, { x: 332, y: 122, w: 40, h: 20 })] };
  assert.equal(fieldUnderWords(two, PLACEHOLDER), null);
  const none = { ...RECORDS, nodes: RECORDS.nodes.filter((one) => one.id !== "f") };
  assert.equal(fieldUnderWords(none, PLACEHOLDER), null);
  const driver = createFakeDriver({ states: { records: none }, routes: { "/": "records" }, clock: fakeClock() });
  await driver.open({ address: "/", fresh: true });
  await assert.rejects(runDeviceSteps(driver, [{ fill: PLACEHOLDER, with: "x" }], { clock: fakeClock() }), (error) => error.kind === "missing" && /no visible field/.test(error.message));
});

/* ------------------------------------------------------------------ a state the capture's cover check would refuse */

const DETAILS = {
  route: "/",
  surfaces: [],
  nodes: [
    node("b", "button", "Back", { x: 16, y: 60, w: 60, h: 34 }),
    node("t", "heading", "Cholesterol panel", { x: 16, y: 110, w: 300, h: 34 }),
    node("u", "text", "Uploaded on Nov 24, 2026", { x: 16, y: 150, w: 300, h: 20 }),
    node("m", "text", "What does it mean for you", { x: 16, y: 180, w: 300, h: 20 }),
    node("n", "text", "Your cholesterol is in a healthy range", { x: 16, y: 200, w: 300, h: 20 }),
    node("o", "button", "Open file", { x: 16, y: 240, w: 200, h: 44 }),
  ],
};
/* A system viewer presented full screen: the tree lists no surface for it and still lists the page under it, while the picture
   shows only the file and its Close. */
const VIEWER = { route: "/", surfaces: [], nodes: [...DETAILS.nodes, node("x", "button", "Close", { x: 330, y: 60, w: 40, h: 40 })] };
const DETAIL_LINES = ["Cholesterol panel", "Uploaded on Nov 24, 2026", "What does it mean for you", "Your cholesterol is in a healthy range", "Back", "Open file"];

function viewerPhone(driver) {
  const phone = { platform: "ios" };
  phone.scale = async () => ({ ok: true, scale: 3 });
  phone.terminate = async () => ({ ok: true });
  phone.screenshot = async (file) => {
    const now = await driver.tree();
    writeFileSync(file, now?.nodes.some((one) => one.label === "Close") ? "viewer" : "app");
    return { ok: true, file, w: 1206, h: 2622 };
  };
  const reader = async (files) => {
    const pictures = new Map();
    for (const file of files) {
      const words = readFileSync(file, "utf8") === "viewer" ? ["Close", "LDL 96 mg/dL", "HDL 58 mg/dL"] : DETAIL_LINES;
      pictures.set(file, { width: 1206, height: 2622, words: words.map((text) => ({ text, confidence: 0.9 })) });
    }
    return { ok: true, pictures };
  };
  return { phone, reader };
}

test("a state whose own picture misses what the app's tree draws is not kept, and is named as opening a surface outside the app", async () => {
  for (const watched of [false, true]) {
    const clock = fakeClock();
    const driver = createFakeDriver({
      states: { details: DETAILS, viewer: VIEWER },
      routes: { "/": "details" },
      on: [{ in: "details", node: "Open file", action: "tap", go: "viewer" }, { in: "viewer", node: "Close", action: "tap", go: "details" }],
      clock,
    });
    const { phone, reader } = viewerPhone(driver);
    /* A phone watched for a shutdown wraps the check: its picture methods must still reach it. */
    const watch = watched ? { guard: (one) => one, call: (run) => run(), down: false } : null;
    const lines = [];
    const explored = await exploreDevice({ driver, root: "/nowhere", adapter: ADAPTER, routes: ["/"], clock, log: (line) => lines.push(line), device: phone, appId: "com.example.records", deviceKind: "phone", phone: watch, covered: pictureCheck(phone, scratch(), { reader, clock }) });
    const ids = explored.flows.flatMap((flow) => flow.screens.map((one) => one.label));
    assert.ok(!ids.includes("Open file"), `${watched ? "watched: " : ""}${ids}\n${lines.join("\n")}`);
    assert.ok((explored.outside ?? []).some((one) => one.label === "Open file"), `${watched ? "watched: " : ""}the dropped state is named`);
    assert.ok(lines.some((line) => /^skip Open file: its picture is not what the app's tree draws/.test(line)), lines.join("\n"));
  }
});

/* ------------------------------------------------------------------ the Open proved by the device capture's visit */

const ADDRESS = deviceAddress({ backend: "ios-simulator", app: "com.example.records" });
const AT = "2026-12-04T12:00:00.000Z";
const frame = (over = {}) => ({ id: "records-cholesterol", url: "/?canvas=records", route: "/?canvas=records", steps: [{ click: "Cholesterol panel", role: "cell" }], expect: ["Cholesterol panel"], ...over });
const shotOf = (screen, over = {}) => ({ screenId: screen.id, url: screen.url, capturedAt: "2026-12-04T11:59:50.000Z", claimsVerified: true, signature: "sig", stable: true, claims: [{ claim: "Cholesterol panel", met: true }], stamp: { decl: "decl-now" }, ...over });
const contextFor = (screen, over = {}) => ({ shot: shotOf(screen), capturedOn: { address: ADDRESS, at: AT }, decls: ["decl-now"], address: ADDRESS, openOf: openStamp(screen, { network: [] }), network: [], ...over });

test("a device frame the capture photographed on this device, as declared now, is proved by that visit; any gap sends it to a visit", () => {
  const screen = frame();
  assert.equal(deviceCapturedMiss(screen, contextFor(screen)), null);
  const misses = [
    [{ capturedOn: undefined }, /not photographed on this device/],
    [{ capturedOn: { address: "android-emulator:com.example.records", at: AT } }, /not photographed on this device/],
    [{ shot: shotOf(screen, { capturedAt: "2026-12-04T12:30:00.000Z" }) }, /not the capture's/],
    [{ shot: shotOf(screen, { claimsVerified: false }) }, /read no tree/],
    [{ shot: shotOf(screen, { signature: undefined }) }, /read no tree/],
    [{ shot: shotOf(screen, { stable: false }) }, /did not settle/],
    [{ shot: shotOf(screen, { claims: [{ claim: "Cholesterol panel", met: false }] }) }, /missed a claim/],
    [{ shot: shotOf(screen, { url: "/?canvas=home" }) }, /another address/],
    [{ decls: ["decl-changed"] }, /declared otherwise/],
    [{ openOf: "older" }, /Open changed/],
  ];
  for (const [over, why] of misses) assert.match(deviceCapturedMiss(screen, contextFor(screen, over)) ?? "", why, JSON.stringify(over));
  for (const over of [{ app: "original" }, { repeats: "records" }, { fold: "folded" }, { url: undefined }]) assert.notEqual(deviceCapturedMiss(frame(over), contextFor(frame(over))), null, JSON.stringify(over));
});

test("the split keeps a sample visit and proves the rest by the capture", () => {
  const screens = [frame({ id: "a", steps: [] }), frame({ id: "b" }), frame({ id: "c", steps: [{ click: "Cholesterol panel" }, { click: "Open file" }] }), frame({ id: "d" })];
  const split = deviceCapturedProofs(screens, { of: (screen) => (screen.id === "d" ? contextFor(screen, { capturedOn: undefined }) : contextFor(screen)) });
  assert.deepEqual(split.samples, ["c"], "the one with the most steps is still opened");
  assert.deepEqual(split.captured.sort(), ["a", "b"]);
  assert.deepEqual(split.visit.map((one) => one.id).sort(), ["c", "d"]);
  assert.deepEqual(split.proven, []);
});

test("the device capture records where and when it photographed each frame it read from the tree", async () => {
  const root = scratch("r32-capture-");
  const canvasDir = path.join(root, "design-canvas");
  write(root, "package.json", JSON.stringify({ name: "records", private: true }));
  write(root, "design-canvas/settings.json", JSON.stringify({ simulator: { driver: "xcuitest", app: "com.example.records", device: "PHONE-1", settle: 300 } }));
  write(
    root,
    "design-canvas/project/flows.ts",
    `export const MAIN = { title: "Records", viewport: { w: 402, h: 874 }, flows: [{ id: "records", title: "Records", screens: [{ id: "details", label: "Details", route: "/details", expect: ["Cholesterol panel"] }], edges: [] }] };\n`,
  );
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0x04, 0xb6, 0, 0, 0x0a, 0x3e]), Buffer.from("a")]);
  const device = {
    platform: "ios",
    label: "the iOS Simulator",
    ready: async () => ({ ok: true, device: { id: "PHONE-1", name: "iPhone 17 Pro", booted: true } }),
    quietStatusBar: async () => ({ ok: true }),
    restoreStatusBar: async () => ({ ok: true }),
    scale: async () => ({ ok: true, scale: 3 }),
    screenshot: async (file) => {
      writeFileSync(file, png);
      return { ok: true, file, w: 1206, h: 2622 };
    },
    window: async () => ({ ok: true }),
    front: async () => ({ ok: true }),
  };
  const driver = createFakeDriver({ states: { details: DETAILS }, routes: { "/details": "details" } });
  const copy = async (from, to, small) => {
    writeFileSync(to, readFileSync(from));
    writeFileSync(small, readFileSync(from));
  };
  const result = await captureDevice({ root, canvasDir, slug: "main", device, driver, clock: fakeClock(), log: () => {}, writePictures: copy, platform: "ios" });
  assert.deepEqual(result.written, ["details"], result.failures?.join("\n"));
  const on = readCapturedOn(canvasDir, "main").get("details");
  assert.equal(on?.address, "ios-simulator:com.example.records");
  assert.ok(Date.parse(on.at) > 0);
});
