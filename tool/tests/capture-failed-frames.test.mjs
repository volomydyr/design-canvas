/**
 * A device capture's failed frames (capture-device.mjs): each one that keeps its previous picture goes on the run record with its
 * line; the app is brought back to a known state after a failed frame; the app on another phone holding the canvas's connection
 * stops the run by name; the retake command and the refusal of ready name the failed frames; `--only` never leaves out a frame
 * whose code changed. Fake driver and fake phone, no simulator.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { captureDevice, readyRefusal } from "../capture-device.mjs";
import { readRun } from "../capture-gates.mjs";
import { createFakeDriver, fakeClock } from "../drivers/fake.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const write = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};
const FLOWS = `export const MAIN = { title: "Shop", viewport: { w: 390, h: 844 }, flows: [{ id: "f", title: "F", screens: [
  { id: "orders", label: "Orders", route: "/orders", expect: ["3 open orders"] },
  { id: "gone", label: "Gone", route: "/orders", expect: ["Not on the screen"] },
  { id: "later", label: "Later", route: "/orders", expect: ["Orders"] },
  { id: "kept", label: "Kept", route: "/orders", expect: ["Orders"] },
], edges: [] }] };
`;
function project(shots = []) {
  const root = mkdtempSync(path.join(tmpdir(), "capture-failed-"));
  made.push(root);
  write(root, "package.json", JSON.stringify({ name: "shop", private: true }));
  write(root, "design-canvas/settings.json", JSON.stringify({ simulator: { driver: "xcuitest", app: "com.example.shop", device: "PHONE-1", settle: 0 } }));
  write(root, "design-canvas/project/flows.ts", FLOWS);
  if (shots.length > 0) write(root, "design-canvas/shots/main/manifest.json", JSON.stringify({ shots }));
  return { root, canvasDir: path.join(root, "design-canvas") };
}
const node = (id, role, label, y) => ({ id, tag: null, role, label, value: null, hint: null, box: { x: 16, y, w: 200, h: 20 }, actions: [], enabled: true, selected: false, focused: false, surface: null });
const ORDERS = { route: "/orders", surfaces: [], nodes: [node("h", "heading", "Orders", 60), node("t", "text", "3 open orders", 100)] };
const png = (tag) => {
  const head = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(head, 0);
  head.writeUInt32BE(13, 8);
  head.write("IHDR", 12, "ascii");
  head.writeUInt32BE(1206, 16);
  head.writeUInt32BE(2622, 20);
  return Buffer.concat([head, Buffer.from(tag)]);
};
function phone() {
  const calls = [];
  return {
    platform: "ios",
    label: "the iOS Simulator",
    calls,
    ready: async () => ({ ok: true, device: { id: "PHONE-1", name: "iPhone 17 Pro", booted: true } }),
    quietStatusBar: async () => ({ ok: true }),
    restoreStatusBar: async () => ({ ok: true }),
    scale: async () => ({ ok: true, scale: 3 }),
    terminate: async (appId) => (calls.push(`terminate ${appId}`), { ok: true }),
    screenshot: async (file) => (writeFileSync(file, png("a")), { ok: true, file, w: 1206, h: 2622 }),
  };
}
const copyPictures = async (from, to, small) => {
  writeFileSync(to, readFileSync(from));
  writeFileSync(small, readFileSync(from));
};
const run = async ({ root, canvasDir, driver, only = [], device = phone() }) => {
  const lines = [];
  const result = await captureDevice({ root, canvasDir, slug: "main", only, device, driver, clock: fakeClock(), log: (line = "") => lines.push(String(line)), writePictures: copyPictures, platform: "ios", screenCheck: null });
  return { result, lines, device };
};
const driverOf = (extra = {}) => Object.assign(createFakeDriver({ states: { orders: ORDERS }, routes: { "/orders": "orders" } }), { appId: "com.example.shop" }, extra);

test("a failed frame goes on the run record with its line, the app is brought back to a known state, and the retake names it", async () => {
  const { root, canvasDir } = project();
  const driver = driverOf();
  const { result, lines, device } = await run({ root, canvasDir, driver });
  assert.deepEqual(result.written, ["orders", "later", "kept"]);
  assert.deepEqual(result.why, { gone: 'the app does not show "Not on the screen", so the previous picture was kept' });
  assert.deepEqual(readRun(canvasDir, "main").failed, ["gone"]);
  assert.deepEqual(driver.calls.filter((one) => one.op === "open").map((one) => one.fresh), [true, false, true, false], "the frame after the failed one opens fresh");
  assert.ok(device.calls.includes("terminate com.example.shop"));
  assert.ok(result.notes.includes("after 1 failed frame(s) (gone) the app was brought back to a known state before the next frame, so what a failed frame left open could not fail the frames after it"));
  assert.match(lines.join("\n"), /\nretake the 1 failed frame\(s\) on iPhone 17 Pro: .*capture-device\.mjs --canvas main --device PHONE-1 --only gone$/m);
  assert.match(readyRefusal(result), /^NOT READY: 1 frame\(s\) on iPhone 17 Pro keep an old picture after a failed capture \(gone\): retake them with .*--only gone$/);
});

test("a frame still on the record from an earlier run keeps ready refused on its phone, never on another phone", async () => {
  const { root, canvasDir } = project([
    { screenId: "kept", file: "kept.webp", device: "iPhone 17 Pro" },
    { screenId: "later", file: "later.webp", device: "iPhone Duo" },
  ]);
  write(root, "design-canvas/rounds/main/last-run.json", JSON.stringify({ at: "2026-11-20T10:00:00.000Z", failed: ["kept", "later"] }));
  const { result } = await run({ root, canvasDir, driver: driverOf(), only: ["orders"] });
  assert.deepEqual(result.failedRecord, ["kept"], "the frame taken on the other phone is that phone's to retake");
  assert.match(readyRefusal(result), /\(kept\): retake them with .*--device PHONE-1 --only kept$/);
});

test("the app on another phone holding the connection stops the run before the batch, by name, and mid-batch after a failure", async () => {
  const held = "the app connected to the canvas runs on iPhone Duo (DUO-1), not on iPhone 17 Pro (PHONE-1), the simulator being photographed: close the app on iPhone Duo, since each running copy takes the canvas's connection from the other, or photograph that one with --device DUO-1";
  const { root, canvasDir } = project();
  const before = driverOf({ elsewhere: async () => held });
  const stopped = await run({ root, canvasDir, driver: before });
  assert.equal(stopped.result.stopped, true);
  assert.deepEqual(stopped.result.failures, [`capture-device: ${held}`]);
  assert.equal(before.calls.filter((one) => one.op === "open").length, 0, "nothing opened");
  let asked = 0;
  const midway = driverOf({ elsewhere: async () => ((asked += 1) > 1 ? held : null) });
  const { result } = await run({ root, canvasDir, driver: midway });
  assert.deepEqual(result.written, ["orders"]);
  assert.equal(result.failures.at(-1), `stopped: ${held}; the 2 frame(s) left (later, kept) were not taken`);
  assert.deepEqual(result.why, { gone: held, later: `not taken: ${held}`, kept: `not taken: ${held}` });
});

test("--only adds frames and never leaves out one whose code changed since its picture on this phone, and says so with the time", async () => {
  const { root, canvasDir } = project([
    { screenId: "kept", file: "kept.webp", device: "iPhone 17 Pro", stamp: "an older stamp" },
    { screenId: "later", file: "later.webp", device: "iPhone Duo", stamp: "an older stamp" },
  ]);
  const { result, lines } = await run({ root, canvasDir, driver: driverOf(), only: ["orders"] });
  assert.deepEqual(result.written, ["orders", "kept"]);
  assert.ok(lines.includes("also retaking 1 frame(s) --only did not name, because their code changed since their picture (kept): about 12 s more, at 12 s a plain frame and 30 s one that waits or takes a picture, until this canvas has measured its own"));
  assert.ok(lines.indexOf(lines.find((one) => one.startsWith("also retaking"))) < lines.findIndex((one) => / -> /.test(one)), "said before the first frame");
});

/* ------------------------------------------------------------------ the second round of faults */

import { encodePng } from "../device-look.mjs";
import { inFullView } from "../device-steps.mjs";
import { flatShare, FLAT_SHARE } from "../device/flat-picture.mjs";
import { nearestTexts, readTreeClaims } from "../drivers/tree.mjs";
import { retakeLine } from "../capture-device.mjs";

const OTHER_FLOWS = `export const MAIN = { title: "Shop", viewport: { w: 390, h: 844 }, flows: [
  { id: "f", title: "F", screens: [
    { id: "orders", label: "Orders", route: "/orders", expect: ["Orders"], redesigns: "orders-original" },
    { id: "hangs", label: "Hangs", route: "/hang", expect: ["Orders"] },
    { id: "after", label: "After", route: "/orders", expect: ["Orders"] },
  ], edges: [] },
  { id: "today", title: "Today", reference: true, app: "today", screens: [{ id: "orders-original", label: "Today", route: "/orders", app: "today", expect: ["Orders"] }], edges: [] },
] };
`;

test("A: an app that is not installed fails its frame at once; a frame that hangs fails by name after its limit and the run goes on; an original frame is never auto-added", async () => {
  const { root, canvasDir } = project([{ screenId: "orders-original", file: "o.webp", device: "iPhone 17 Pro", stamp: "an older stamp" }]);
  write(root, "design-canvas/project/flows.ts", OTHER_FLOWS);
  write(root, "design-canvas/settings.json", JSON.stringify({ simulator: { driver: "xcuitest", app: "com.example.shop", device: "PHONE-1", settle: 0 }, apps: { today: { simulator: { linkBase: "today://", bundleId: "com.example.today" } } } }));
  const driver = driverOf();
  const open = driver.open.bind(driver);
  driver.open = (args) => (args.address === "/hang" ? new Promise(() => {}) : open(args));
  const device = Object.assign(phone(), { installed: async (appId) => ({ ok: true, installed: appId !== "com.example.today" }) });
  const lines = [];
  const result = await captureDevice({ root, canvasDir, slug: "main", only: ["orders"], device, driver, clock: fakeClock(), log: (line = "") => lines.push(String(line)), writePictures: copyPictures, platform: "ios", screenCheck: null, frameLimitMs: 200 });
  assert.ok(!lines.some((one) => one.startsWith("also retaking")), "the original is another app's picture: not auto-added");
  const all = await captureDevice({ root, canvasDir, slug: "main", device, driver, clock: fakeClock(), log: () => {}, writePictures: copyPictures, platform: "ios", screenCheck: null, frameLimitMs: 200 });
  assert.deepEqual(all.written.sort(), ["after", "orders"], all.failures.join("\n"));
  assert.ok(all.failures.includes('orders-original: it shows the app "today" (com.example.today), which is not installed on iPhone 17 Pro, so the previous picture was kept: install it there, or take this frame on a phone that has it'));
  assert.ok(all.failures.includes("hangs: it took longer than 0 s (opening it), so it was stopped and the previous picture was kept; the run went on"));
  assert.deepEqual(Object.keys(all.why).sort(), ["hangs", "orders-original"]);
  assert.deepEqual(result.written, ["orders"]);
});

test("B: the retake line is based on this canvas's measured seconds when it has them, else 12 s plain and 30 s for a frame that waits", () => {
  const frames = [{ id: "a" }, { id: "b", steps: [{ waitFor: "Done" }] }];
  assert.equal(retakeLine(frames), "also retaking 2 frame(s) --only did not name, because their code changed since their picture (a, b): about 42 s more, at 12 s a plain frame and 30 s one that waits or takes a picture, until this canvas has measured its own");
  assert.equal(retakeLine(frames, 20), "also retaking 2 frame(s) --only did not name, because their code changed since their picture (a, b): about 40 s more, at 20.0 s a frame, as this canvas measured");
});

test("C: a layer that is a control's own fill (the control's very box) does not cover its words; a bar over them still does", () => {
  const tab = (id, y, more = {}) => ({ id, tag: null, role: "tab", label: "Profile", value: null, hint: null, box: { x: 300, y, w: 90, h: 44 }, actions: ["tap"], enabled: true, selected: false, focused: false, surface: null, ...more });
  const fill = (y) => ({ id: "fill", tag: null, role: "layer", label: "", value: null, hint: null, box: { x: 300, y, w: 90, h: 44 }, actions: [], enabled: true, selected: false, focused: false, surface: null, paint: "opaque" });
  const own = readTreeClaims({ route: "/", surfaces: [], nodes: [tab("t", 8), fill(8)] }, { claims: ["Profile"] });
  assert.deepEqual([...own.seen], ["Profile"]);
  const bar = { ...fill(0), box: { x: 0, y: 0, w: 402, h: 100 } };
  assert.deepEqual([...readTreeClaims({ route: "/", surfaces: [], nodes: [tab("t", 8), bar] }, { claims: ["Profile"] }).covered], ["Profile"]);
});

test("D: a control's drawn words count beside its accessible label, and a missed claim names the nearest texts found", () => {
  const button = { id: "b", tag: null, role: "button", label: "See all products", text: "See All", value: null, hint: null, box: { x: 300, y: 300, w: 80, h: 30 }, actions: ["tap"], enabled: true, selected: false, focused: false, surface: null };
  const heading = { ...button, id: "h", role: "heading", label: "Recent products", text: undefined, actions: [] };
  const home = { route: "/", surfaces: [], nodes: [button, heading] };
  assert.deepEqual([...readTreeClaims(home, { claims: ["See All"] }).seen], ["See All"]);
  assert.deepEqual(nearestTexts(home, "Recent Products"), ["Recent products", "See all products"]);
  assert.deepEqual(nearestTexts(home, "Checkout"), []);
});

test("E: a target behind a fixed footer band, outside its list's visible area, is not in full view", () => {
  const list = { id: "list", role: "group", label: "", box: { x: 0, y: 0, w: 402, h: 760 }, actions: ["scroll"] };
  const behind = { id: "row", role: "cell", label: "Delete", box: { x: 0, y: 780, w: 402, h: 44 }, actions: ["tap", "scroll"] };
  const shown = { ...behind, id: "row2", box: { x: 0, y: 600, w: 402, h: 44 } };
  const tree = { route: "/", surfaces: [], nodes: [list, behind, shown] };
  assert.equal(inFullView(tree, behind, { w: 402, h: 874 }), false);
  assert.equal(inFullView(tree, shown, { w: 402, h: 874 }), true);
});

test("G: a flat picture is taken once more after the app settles, then fails by name onto the failed record", async () => {
  const white = encodePng({ w: 40, h: 80, data: Buffer.alloc(40 * 80 * 4, 255) });
  const drawn = encodePng({ w: 40, h: 80, data: Buffer.from(Array.from({ length: 40 * 80 * 4 }, (_, at) => (at % 4 === 3 ? 255 : (at * 37) % 256))) });
  assert.ok(flatShare({ w: 40, h: 80, data: Buffer.alloc(40 * 80 * 4, 255) }) >= FLAT_SHARE);
  const { root, canvasDir } = project();
  const takes = { orders: [white, white, drawn, drawn], gone: [], later: [white, white, white, white], kept: [drawn, drawn] };
  const device = phone();
  let current = "orders";
  device.screenshot = async (file) => (writeFileSync(file, (takes[current].shift() ?? drawn)), { ok: true, file, w: 40, h: 80 });
  const driver = driverOf();
  const open = driver.open.bind(driver);
  driver.open = async (args) => {
    current = ["orders", "gone", "later", "kept"][driver.calls.filter((one) => one.op === "open").length] ?? "kept";
    return open(args);
  };
  const isFlat = async (bytes) => Buffer.from(bytes).equals(white);
  const result = await captureDevice({ root, canvasDir, slug: "main", device, driver, clock: fakeClock(), log: () => {}, writePictures: copyPictures, platform: "ios", screenCheck: null, isFlat });
  assert.ok(result.written.includes("orders"), "flat at first, drawn after the settle: written");
  assert.ok(!result.written.includes("later"));
  assert.equal(result.why.later, "the picture came out one flat color (the app was reloading or had not drawn yet), and again after it settled, so the previous picture was kept");
});
