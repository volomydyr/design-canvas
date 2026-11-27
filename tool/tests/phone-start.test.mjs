/**
 * How a React Native app is started and proved on the phone: a built Expo app (no expo-dev-client) is started by its bundle id,
 * never by a link that raises iOS's "Open in" prompt; a development build's scheme is approved before its link; an app whose
 * bundle is older than the canvas server's port file gets a line naming the port; and the device Open pass takes its picture
 * and its visits the capture's way. No simulator: stand-in xcrun, fake devices and drivers.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

import { quickVisits, settledDevice } from "../check-device-open.mjs";
import { deviceFor } from "../device/index.mjs";
import { staleBundleWhy } from "../drivers/rn-probe.mjs";
import { runtimeOf } from "../platforms/react-native.mjs";
import { fakeWorld } from "./fixtures/device-records/fake-world.mjs";

const made = [];
let world;
before(() => {
  world = fakeWorld();
});
after(() => {
  world.done();
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const EXPO = { expo: "56.0.0", "expo-router": "6.0.0", "react-native": "0.85.0" };
function project(dependencies, files = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "phone-start-"));
  made.push(root);
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "prototype", private: true, dependencies }));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  return root;
}

/* ------------------------------------------------------------------ starting the app */

test("a built Expo app with its own id is started by its id, never by a link; a development build keeps its link", () => {
  const built = project(EXPO);
  const pick = (one) => ({ kind: one.kind, start: one.start });
  assert.deepEqual(pick(runtimeOf({ root: built, settings: { simulator: { bundleId: "com.example.prototype", linkBase: "prototype://" } } })), {
    kind: "built",
    start: { launch: "com.example.prototype" },
  });
  assert.deepEqual(pick(runtimeOf({ root: built, settings: { simulator: { bundleId: "com.example.prototype" } } })), { kind: "built", start: { launch: "com.example.prototype" } });
  const dev = project({ ...EXPO, "expo-dev-client": "6.0.0" });
  assert.equal(runtimeOf({ root: dev, settings: { simulator: { bundleId: "com.example.prototype", linkBase: "prototype://" } } }).kind, "dev-client");
});

test("a link scheme is approved for its app inside the phone, as Expo Go's is", async () => {
  const PHONE = "9F3C924F-1ED9-48D0-928B-546CAFD6FAEB";
  world.script([]);
  const phone = deviceFor({ simulator: { device: PHONE } }, "ios", { env: world.env });
  phone.id = PHONE;
  assert.deepEqual(await phone.approveScheme("prototype", "com.example.prototype"), { ok: true });
  assert.deepEqual(world.lines(), [
    `xcrun simctl spawn ${PHONE} defaults write com.apple.launchservices.schemeapproval com.apple.CoreSimulator.CoreSimulatorBridge-->prototype -string com.example.prototype`,
  ]);
  assert.equal((await phone.approveScheme("bad scheme", "x")).ok, false);
});

/* ------------------------------------------------------------------ a stale bundle */

const portFile = (port, token) => `export const CANVAS_SERVER_PORT = ${port};\nexport const APP_CHANNEL_PATH = "/api/design-canvas/app-channel";\nexport const CANVAS_CHANNEL_TOKEN = "${token}";\n`;

test("an app that does not connect: the line names the port its bundle dials and the server's", async () => {
  const root = project(EXPO, { "design-canvas/generated/canvas-server.ts": portFile(4141, "new") });
  const metro = (body) => async () => ({ ok: true, text: async () => body });
  const moved = await staleBundleWhy({ root, metro: { port: 8112, local: true }, fetch: metro(portFile(4136, "old")) });
  assert.match(moved, /the app's bundle dials the canvas server on port 4136, and the server runs on port 4141 \(design-canvas\/generated\/canvas-server\.ts, written \d\d:\d\d\): reload the app; a bundler that does not watch files \(Metro started with CI=1\)/);
  const retoken = await staleBundleWhy({ root, metro: { port: 8112, local: true }, fetch: metro(portFile(4141, "old")) });
  assert.match(retoken, /carries the canvas server's token from an earlier start \(port 4141/);
  const silent = await staleBundleWhy({ root, metro: { port: 8112, local: true }, fetch: async () => { throw new Error("no Metro"); } });
  assert.match(silent, /the canvas server runs on port 4141 .*an app whose bundle is older still dials the port and token it had/);
  assert.equal(await staleBundleWhy({ root: project(EXPO) }), null, "no port file: nothing to say");
});

/* ------------------------------------------------------------------ the Open pass's picture and visits */

const fakeClock = () => {
  let now = 0;
  const slept = [];
  return { slept, now: () => now, sleep: async (ms) => { slept.push(ms); now += ms; } };
};
const png = (tag) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 30, 0, 0, 0, 60]), Buffer.from(tag)]);

test("the Open picture waits the frame's settle and needs two equal shots, as the capture's does; each is kept to look at", async () => {
  /* Right after a reload the bundler's banner is over the app; it is gone a moment later. */
  const shots = ["banner", "app", "app"];
  const device = {
    platform: "ios",
    label: "the iOS Simulator",
    taken: 0,
    async screenshot(file) {
      writeFileSync(file, png(shots[Math.min(this.taken++, shots.length - 1)]));
      return { ok: true, file, w: 30, h: 60 };
    },
  };
  const keep = mkdtempSync(path.join(tmpdir(), "open-kept-"));
  made.push(keep);
  const clock = fakeClock();
  const settled = settledDevice(device, { settleMs: 2500, keep, clock });
  const file = path.join(keep, "..", `frame-${process.pid}.png`);
  made.push(file);
  const taken = await settled.screenshot(file);
  assert.equal(taken.ok, true);
  assert.equal(readFileSync(file).subarray(24).toString(), "app", "the settled picture, not the banner");
  assert.equal(clock.slept[0], 2500, "the frame's settle first");
  assert.equal(device.taken, 3, "until two equal pictures in a row");
  assert.equal(readFileSync(path.join(keep, path.basename(file))).subarray(24).toString(), "app", "the live picture kept");
  assert.equal(settled.label, "the iOS Simulator", "everything else is the device's own");
});

test("the Open visits are the capture's: the first reloads the app, the next take a fresh stack, a frame's second visit reloads", async () => {
  const calls = [];
  const driver = { name: "rn-probe", async open(args) {
    calls.push([args.address, args.fresh]);
    return { ok: true };
  } };
  const quick = quickVisits(driver);
  for (const address of ["/home", "/media", "/media", "/more"]) await quick.open({ address, fresh: true, press: "1" });
  assert.deepEqual(calls, [["/home", true], ["/media", false], ["/media", true], ["/more", false]]);
  assert.equal(quick.name, "rn-probe");
});
