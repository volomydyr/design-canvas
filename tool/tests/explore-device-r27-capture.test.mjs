/**
 * The phone capture with frames whose steps press a control that saves data (a favorite the explorer pressed where the data could
 * be put back, or a control named in --press): the app's data is copied aside at the start, put back after each such frame, and
 * once at the end, so the frames after it show the app as it was. No device: a fake app and phone.
 *
 *   node --test tool/tests/explore-device-r27-capture.test.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { captureDevice, stepsSave } from "../capture-device.mjs";
import { createFakeDriver, fakeClock } from "../drivers/fake.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const TAPPED = new Set(["button", "link", "tab", "cell"]);
function tree(route, nodes) {
  return {
    route,
    surfaces: [],
    nodes: nodes.map(([role, label], at) => ({
      id: `n${at}`,
      tag: null,
      role,
      label,
      value: null,
      hint: null,
      box: { x: 16, y: 60 + at * 50, w: 300, h: 40 },
      actions: TAPPED.has(role) ? ["tap"] : [],
      enabled: true,
      selected: false,
      focused: false,
      surface: null,
    })),
  };
}

function project(screens) {
  const root = mkdtempSync(path.join(tmpdir(), "explore-r27-capture-"));
  made.push(root);
  const put = (file, text) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  put("package.json", JSON.stringify({ name: "studio", private: true, dependencies: { expo: "56.0.0", "expo-router": "6.0.0", "react-native": "0.85.0" } }));
  put("design-canvas/settings.json", JSON.stringify({ simulator: { driver: "rn-probe", bundleId: "com.example.studio", settle: 0 } }));
  put("design-canvas/project/flows.ts", `export const MAIN = ${JSON.stringify({ title: "Studio", flows: [{ id: "studio", title: "Studio", note: "n", screens, edges: [] }] })};\n`);
  return { root, canvasDir: path.join(root, "design-canvas") };
}

const HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 0xc9, 0, 0, 0, 0xd2]);
/** A phone that copies an app's data aside and puts it back, each call noted in `order` beside the driver's opens. */
function fakePhone(order) {
  return {
    platform: "ios",
    label: "the iOS Simulator",
    ready: async () => ({ ok: true, device: { id: "PHONE-1", name: "iPhone", booted: true } }),
    scale: async () => ({ ok: true, scale: 0.5 }),
    async terminate() {
      return { ok: true };
    },
    async screenshot(file) {
      writeFileSync(file, Buffer.concat([HEAD, Buffer.from("still")]));
      return { ok: true, file, w: 201, h: 437 };
    },
    async dataSnapshot(appId) {
      order.push(`snapshot ${appId}`);
      return { ok: true, copy: null };
    },
    async dataRestore() {
      order.push("restore");
      return { ok: true };
    },
  };
}
const copyPictures = async (from, to, small) => {
  writeFileSync(to, readFileSync(from));
  writeFileSync(small, readFileSync(from));
};

function studio(order) {
  const page = tree("/studio", [["heading", "Lifestyle Image"], ["text", "Walnut Tabletop"], ["button", "Add Walnut to Favorites"], ["button", "Tips"]]);
  const favored = tree("/studio", [["heading", "Lifestyle Image"], ["text", "Saved to your favorites"]]);
  const tips = tree("/studio", [["heading", "Tips"], ["text", "Use daylight"]]);
  const driver = createFakeDriver({
    states: { page, favored, tips },
    routes: { "/studio": "page" },
    on: [
      { in: "page", node: "Add Walnut to Favorites", action: "tap", go: "favored" },
      { in: "page", node: "Tips", action: "tap", go: "tips" },
    ],
    clock: fakeClock(),
  });
  const open = driver.open.bind(driver);
  driver.open = async (request) => {
    order.push(`open${request?.fresh ? " fresh" : ""}`);
    return open(request);
  };
  return driver;
}
const capture = (app, order, driver) =>
  captureDevice({ root: app.root, canvasDir: app.canvasDir, slug: "main", device: fakePhone(order), driver, clock: fakeClock(), log: () => {}, platform: "react-native", screenCheck: null, writePictures: copyPictures });

test("stepsSave: a step that presses a favorite, a remembered choice or Generate; a plain press is not one", () => {
  assert.equal(stepsSave([{ click: "Add Walnut to Favorites" }]), true);
  assert.equal(stepsSave([{ click: "Tips" }, { click: "Don't remind me again" }]), true);
  assert.equal(stepsSave([{ click: "Generate" }]), true);
  assert.equal(stepsSave([{ click: "tag=favorite-toggle" }]), true);
  assert.equal(stepsSave([{ click: "Tips" }, { waitFor: "Use daylight" }]), false);
  assert.equal(stepsSave([]), false);
});

test("capture: the app's data is copied aside, put back after a frame whose steps saved data, and once at the end", async () => {
  const order = [];
  const app = project([
    { id: "studio", label: "Studio", route: "/studio", device: "phone" },
    { id: "favored", label: "Favored", route: "/studio", steps: [{ click: "Add Walnut to Favorites" }], device: "phone" },
    { id: "tips", label: "Tips", route: "/studio", steps: [{ click: "Tips" }], device: "phone" },
  ]);
  const result = await capture(app, order, studio(order));
  assert.deepEqual(result.failures, []);
  assert.deepEqual(result.written.sort(), ["favored", "studio", "tips"]);
  assert.equal(order[0], "snapshot com.example.studio", order.join(" | "));
  assert.equal(order.filter((one) => one.startsWith("snapshot")).length, 1);
  /* Opens: studio, favored, then a put back, then tips from a fresh app; the last put back after every frame. */
  const restores = order.flatMap((one, at) => (one === "restore" ? [at] : []));
  assert.equal(restores.length, 2, order.join(" | "));
  const opens = order.flatMap((one, at) => (one.startsWith("open") ? [at] : []));
  assert.ok(restores[0] > opens[1] && restores[0] < opens[2], order.join(" | "));
  assert.equal(order[opens[2]], "open fresh");
  assert.equal(restores[1], order.length - 1);
});

test("capture: with no frame that saves data, nothing is copied aside or put back", async () => {
  const order = [];
  const app = project([
    { id: "studio", label: "Studio", route: "/studio", device: "phone" },
    { id: "tips", label: "Tips", route: "/studio", steps: [{ click: "Tips" }], device: "phone" },
  ]);
  const result = await capture(app, order, studio(order));
  assert.deepEqual(result.failures, []);
  assert.deepEqual(order.filter((one) => !one.startsWith("open")), []);
});
