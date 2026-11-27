/**
 * A phone with two screens (the iPhone Duo, a foldable) in the device layer and the device capture: simctl refuses a screenshot
 * without `--display` there, the screen not in use photographs black, and which screen is in use follows the fold. Against the
 * device tests' stand-in `xcrun` and a recorded `simctl io enumerate` of a real iPhone Duo; no simulator is started.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

import { captureDevice } from "../capture-device.mjs";
import { deviceFor } from "../device/index.mjs";
import { allBlack, foldOf, screensOf } from "../device/ios-simulator.mjs";
import { encodePng } from "../device-look.mjs";
import { createFakeDriver, fakeClock } from "../drivers/fake.mjs";
import { fakeWorld, record } from "./fixtures/device-records/fake-world.mjs";

const DUO = "E4DB9B4E-B4DA-4F03-884B-1FF12D2A3A23";
const LIST = ["simctl", "list", "devices", "available", "--json"];
const ENUMERATE = ["simctl", "io", DUO, "enumerate"];
const PLAIN = ["simctl", "io", DUO, "screenshot", "*"];
const ON = (screen) => ["simctl", "io", DUO, "screenshot", `--display=${screen}`, "*"];
/* What simctl (Xcode 27.2) prints for a screenshot without --display on a two-screen phone, recorded on an iPhone Duo. */
const REFUSAL =
  "Detected file type from extension: PNG\nAn error was encountered processing the command (domain=NSPOSIXErrorDomain, code=22):\n" +
  "Cannot choose between 2 displays. Specify one with --display:\n    --display=3  LCD-1 (primary-1) 2007x2853\n    --display=1  LCD (primary) 1398x2034\nInvalid argument\n";
const DUO_LIST = JSON.stringify({
  devices: {
    "com.apple.CoreSimulator.SimRuntime.iOS-27-1": [
      { udid: DUO, name: "iPhone Duo", state: "Booted", isAvailable: true, deviceTypeIdentifier: "com.apple.CoreSimulator.SimDeviceType.iPhone-Duo" },
    ],
  },
});

let world;
let dir;
let black;
let lit;
const made = [];
before(() => {
  world = fakeWorld();
  dir = mkdtempSync(path.join(tmpdir(), "duo-screens-"));
  black = path.join(dir, "black.png");
  lit = path.join(dir, "lit.png");
  const w = 14;
  const h = 20;
  const dark = new Uint8Array(w * h * 4);
  for (let at = 3; at < dark.length; at += 4) dark[at] = 255;
  writeFileSync(black, encodePng({ w, h, data: dark }));
  const light = new Uint8Array(dark);
  /* One lit pixel, low on the screen, is enough to be in use. */
  light.set([255, 255, 255, 255], (17 * w + 9) * 4);
  writeFileSync(lit, encodePng({ w, h, data: light }));
});
after(() => {
  world.done();
  rmSync(dir, { recursive: true, force: true });
  for (const one of made) rmSync(one, { recursive: true, force: true });
});

const duo = () => deviceFor({ simulator: { device: DUO } }, "ios", { env: world.env, deviceHub: path.join(dir, "none.app"), simulatorApp: path.join(dir, "none.app") });
const listed = { bin: "xcrun", args: LIST, stdout: DUO_LIST };
const enumerated = { bin: "xcrun", args: ENUMERATE, stdoutFile: record("simctl-io-enumerate-duo.txt") };
const refused = { bin: "xcrun", args: PLAIN, code: 22, stderr: REFUSAL };
const shot = (screen, picture, times) => ({ bin: "xcrun", args: ON(screen), copy: { from: picture, toArg: -1 }, ...(times ? { times } : {}) });
const lines = ({ devicectl = false } = {}) => world.lines().filter((line) => !line.includes("simctl list") && (devicectl || !line.includes("devicectl")));

test("the phone's own screens are read from simctl io enumerate: the iPhone Duo's two, never TV out, CarPlay or the resizable scene", () => {
  const screens = screensOf(readFileSync(record("simctl-io-enumerate-duo.txt"), "utf8"));
  assert.deepEqual(screens, [
    { id: "1", name: "LCD", device: "primary", w: 1398, h: 2034, scale: 3 },
    { id: "3", name: "LCD-1", device: "primary-1", w: 2007, h: 2853, scale: 3 },
  ]);
  assert.equal(foldOf(screens[0], screens), "folded", "the smaller, outer screen in use: folded");
  assert.equal(foldOf(screens[1], screens), "unfolded", "the larger, inner screen in use: unfolded");
  assert.equal(foldOf(screens[0], [screens[0]]), null, "a phone with one screen has no fold");
  assert.deepEqual(screensOf("Port:\n    UUID: X\n    Class: Display\n"), [], "no Connected Screens list: none named");
});

test("a picture is black only when every pixel is, whatever its alpha", () => {
  assert.equal(allBlack(readFileSync(black)), true);
  assert.equal(allBlack(readFileSync(lit)), false);
  assert.equal(allBlack(readFileSync(record("shot.png"))), false, "the recorded phone screenshot");
  assert.equal(allBlack(Buffer.from("not a png")), false, "an unreadable picture is never called black");
});

test("folded: the refusal is read once, the screens are listed once, the cover screen is the picture, nothing listed again", async () => {
  world.script([listed, refused, enumerated, shot("1", lit)]);
  const phone = duo();
  const file = path.join(dir, "one.png");
  const first = await phone.screenshot(file);
  assert.deepEqual(first, { ok: true, file, w: 14, h: 20, screen: { id: "1", name: "LCD", w: 1398, h: 2034 }, fold: "folded" });
  assert.equal(allBlack(readFileSync(file)), false, "the file left is the lit picture");
  assert.equal((await phone.screenshot(file)).fold, "folded");
  assert.deepEqual(lines(), [
    `xcrun simctl io ${DUO} screenshot ${file}`,
    `xcrun simctl io ${DUO} enumerate`,
    `xcrun simctl io ${DUO} screenshot --display=1 ${file}`,
    `xcrun simctl io ${DUO} screenshot --display=1 ${file}`,
  ]);
});

test("unfolded, then folded during the run: the screen lit last is tried first, and the other is found when it goes black", async () => {
  world.script([listed, refused, enumerated, shot("1", black, 1), shot("3", lit, 2), shot("3", black), shot("1", lit)]);
  const phone = duo();
  const file = path.join(dir, "two.png");
  const open = await phone.screenshot(file);
  assert.equal(open.fold, "unfolded");
  assert.deepEqual(open.screen, { id: "3", name: "LCD-1", w: 2007, h: 2853 });
  assert.equal((await phone.screenshot(file)).fold, "unfolded");
  const closed = await phone.screenshot(file);
  assert.equal(closed.fold, "folded");
  assert.deepEqual(lines(), [
    `xcrun simctl io ${DUO} screenshot ${file}`,
    `xcrun simctl io ${DUO} enumerate`,
    `xcrun simctl io ${DUO} screenshot --display=1 ${file}`,
    `xcrun simctl io ${DUO} screenshot --display=3 ${file}`,
    `xcrun simctl io ${DUO} screenshot --display=3 ${file}`,
    `xcrun simctl io ${DUO} screenshot --display=3 ${file}`,
    `xcrun simctl io ${DUO} screenshot --display=1 ${file}`,
  ]);
});

test("with nothing lit before, the screen Xcode's device tool calls active is photographed first", async () => {
  const displays = { result: { displays: [{ displayId: 1, name: "LCD", active: false, type: { integrated: {} } }, { displayId: 3, name: "LCD-1", active: true, type: { integrated: {} } }] } };
  world.script([listed, refused, enumerated, { bin: "xcrun", args: ["devicectl", "device", "info", "displays", "--device", DUO, "-q", "-j", "-"], stdout: JSON.stringify(displays) }, shot("3", lit)]);
  const file = path.join(dir, "active.png");
  const open = await duo().screenshot(file);
  assert.equal(open.fold, "unfolded");
  assert.deepEqual(lines({ devicectl: true }), [
    `xcrun simctl io ${DUO} screenshot ${file}`,
    `xcrun simctl io ${DUO} enumerate`,
    `xcrun devicectl device info displays --device ${DUO} -q -j -`,
    `xcrun simctl io ${DUO} screenshot --display=3 ${file}`,
  ]);
  assert.equal(lines().length, 3, "without it, the same calls");
});

test("both screens black: refused in words, never a black picture taken for the app", async () => {
  world.script([listed, refused, enumerated, shot("1", black), shot("3", black)]);
  const file = path.join(dir, "three.png");
  const both = await duo().screenshot(file);
  assert.equal(both.ok, false);
  assert.match(both.why, /no screen of the phone is in use: black \(1 LCD, 3 LCD-1\)/);
});

test("a screen that is switched off has no picture at all: it is passed over like a black one", async () => {
  world.script([listed, refused, enumerated, { bin: "xcrun", args: ON("1"), code: 1, stderr: "Timeout waiting for screen surfaces\n" }, shot("3", lit)]);
  const file = path.join(dir, "off.png");
  const open = await duo().screenshot(file);
  assert.equal(open.ok, true);
  assert.equal(open.fold, "unfolded");
  world.script([listed, refused, enumerated, { bin: "xcrun", args: ON("1"), code: 1, stderr: "Timeout waiting for screen surfaces\n" }, shot("3", black)]);
  const neither = await duo().screenshot(file);
  assert.equal(neither.ok, false);
  assert.match(neither.why, /no screen of the phone is in use: black \(3 LCD-1\), and no picture \(1 LCD: Timeout waiting for screen surfaces\)/);
});

test("a phone with one screen is photographed with the same one command as before", async () => {
  world.script([listed, { bin: "xcrun", args: PLAIN, copy: { from: lit, toArg: -1 } }]);
  const file = path.join(dir, "four.png");
  assert.deepEqual(await duo().screenshot(file), { ok: true, file, w: 14, h: 20 });
  assert.deepEqual(lines(), [`xcrun simctl io ${DUO} screenshot ${file}`]);
});

test("the refusal with screens that cannot be listed says both", async () => {
  world.script([listed, refused, { bin: "xcrun", args: ENUMERATE, code: 1, stderr: "enumerate failed" }]);
  const answer = await duo().screenshot(path.join(dir, "five.png"));
  assert.equal(answer.ok, false);
  assert.equal(answer.why, "Cannot choose between 2 displays. Specify one with --display (the phone's screens could not be listed: enumerate failed)");
});

test("the device capture writes each frame's fold and screen size into the manifest", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "duo-capture-"));
  made.push(root);
  const put = (file, text) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  put("package.json", JSON.stringify({ name: "shop", private: true }));
  put("design-canvas/settings.json", JSON.stringify({ simulator: { driver: "xcuitest", app: "com.example.shop", device: DUO, settle: 0 } }));
  put(
    "design-canvas/project/flows.ts",
    `export const MAIN = { title: "Shop", flows: [{ id: "home", title: "Home", screens: [{ id: "home", label: "Home", route: "/home" }, { id: "more", label: "More", route: "/more" }] }] };\n`,
  );
  const home = { route: "/home", surfaces: [], nodes: [] };
  const driver = createFakeDriver({ states: { home, more: { ...home, route: "/more" } }, routes: { "/home": "home", "/more": "more" } });
  /* The status bar commands answer with nothing; the screen size and scale are not asked (the scale's answer is refused). */
  world.script([listed, refused, enumerated, shot("1", lit, 2), shot("1", black), shot("3", lit)]);
  const device = deviceFor({ simulator: { device: DUO } }, "ios", { env: world.env, deviceHub: path.join(dir, "none.app"), simulatorApp: path.join(dir, "none.app") });
  const result = await captureDevice({
    root,
    canvasDir: path.join(root, "design-canvas"),
    slug: "main",
    device,
    driver,
    clock: fakeClock(),
    log: () => {},
    platform: "ios",
    writePictures: async (from, to, small) => {
      writeFileSync(to, readFileSync(from));
      writeFileSync(small, readFileSync(from));
    },
  });
  assert.deepEqual(result.written, ["home", "more"], result.failures.join("\n"));
  const shots = Object.fromEntries(JSON.parse(readFileSync(path.join(root, "design-canvas", "shots", "main", "manifest.json"), "utf8")).shots.map((one) => [one.screenId, one]));
  assert.equal(shots.home.fold, "folded");
  assert.deepEqual(shots.home.screen, { id: "1", name: "LCD", w: 1398, h: 2034 });
  assert.equal(shots.more.fold, "unfolded");
  assert.deepEqual(shots.more.screen, { id: "3", name: "LCD-1", w: 2007, h: 2853 });
});
