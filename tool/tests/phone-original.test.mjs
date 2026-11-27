/**
 * A phone app's redesign with its original from ANOTHER phone app behind each frame's switch, as a web redesign has it:
 * `apps.<name>` names the other app with a `simulator` block of its own (and its folder, `worktree`, for a driver that needs
 * one), a reference flow says `app: "<name>"`, and the device capture opens those frames on that app. Also the Metro port a
 * React Native app gives in its `simulator` block. No simulator is started: fake drivers on a fake phone.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { captureDevice } from "../capture-device.mjs";
import { createFakeDriver, fakeClock } from "../drivers/fake.mjs";
import { mapProblems } from "../explore-map.mjs";
import { runtimeOf } from "../platforms/react-native.mjs";
import { phoneAppContext, readSettingsSafe, unknownApps } from "../project-settings.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const write = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};
const EXPO = { name: "prototype", private: true, dependencies: { expo: "56.0.0", "expo-router": "6.0.0", "react-native": "0.85.0" } };
const ORIGINAL = { driver: "rn-probe", bundleId: "com.example.original", metroPort: 8081 };

function project({ settings, flows = null, pkg = EXPO } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "phone-original-"));
  made.push(root);
  write(root, "package.json", JSON.stringify(pkg));
  write(root, "design-canvas/settings.json", JSON.stringify(settings));
  if (flows) write(root, "design-canvas/project/flows.ts", flows);
  return { root, canvasDir: path.join(root, "design-canvas") };
}
const ownSim = { driver: "rn-probe", bundleId: "com.example.prototype", linkBase: "prototype://", metroPort: 8112, device: "PHONE-1", settle: 0 };

/* ------------------------------------------------------------------ settings */

test("settings: another phone app is a simulator block of its own, with its folder when its driver needs one", () => {
  const { canvasDir, root } = project({ settings: { simulator: ownSim, apps: { original: { worktree: "../original", simulator: ORIGINAL } } } });
  const read = readSettingsSafe(canvasDir);
  assert.equal(read.error, null, read.error);
  assert.deepEqual(read.settings.phoneApps, {
    original: { worktree: path.resolve(root, "..", "original"), simulator: { linkBase: null, settle: 2500, bundleId: "com.example.original", driver: "rn-probe", metroPort: 8081 } },
  });
  assert.deepEqual(read.settings.apps, {}, "a phone app is never an address");
  assert.equal(read.settings.simulator.metroPort, 8112, "the project's own Metro port is kept");

  const context = phoneAppContext(read.settings, "original", root);
  assert.equal(context.root, path.resolve(root, "..", "original"));
  assert.equal(context.settings.simulator.bundleId, "com.example.original");
  assert.equal(context.settings.simulator.device, "PHONE-1", "the other app is photographed on the project's own phone");
  assert.equal(phoneAppContext(read.settings, "nope", root), null);

  const noFolder = readSettingsSafe(project({ settings: { simulator: ownSim, apps: { original: { simulator: { driver: "xcuitest", bundleId: "com.example.original" } } } } }).canvasDir);
  assert.equal(noFolder.error, null, "a driver that steers the installed app needs no folder");
  assert.equal(phoneAppContext(noFolder.settings, "original", "/x").root, "/x");
});

test("settings: what another phone app may not say is refused in words", () => {
  const refused = (apps) => readSettingsSafe(project({ settings: { simulator: ownSim, apps } }).canvasDir).error ?? "";
  assert.match(refused({ original: { simulator: { driver: "rn-probe", bundleId: "com.example.original" } } }), /apps\.original.*rn-probe.*"worktree"/);
  assert.match(refused({ original: { simulator: { driver: "xcuitest", bundleId: "com.example.original", device: "X" } } }), /apps\.original.*photographed on the project's own phone.*"device"/);
  assert.match(refused({ original: { simulator: { driver: "xcuitest" } } }), /apps\.original.*"bundleId"/);
  assert.match(refused({ original: { worktree: "../o", simulator: ORIGINAL, other: 1 } }), /apps\.original/);
  assert.match(refused({ original: { simulator: { ...ORIGINAL, metroPort: "8081" } } }), /"metroPort" is a port number/);
});

test("the Metro port a React Native app gives in its simulator block wins over its scripts", () => {
  const { root } = project({ settings: {} });
  assert.equal(runtimeOf({ root, settings: { simulator: { bundleId: "com.example.prototype", metroPort: 8112 } } }).metro.port, 8112);
  assert.equal(runtimeOf({ root, settings: { simulator: { bundleId: "com.example.prototype" } } }).metro.port, 8081, "unsaid: the default");
});

test("a frame of another phone app is known when the settings name that app as a phone app", () => {
  const screens = [{ id: "home-original", app: "original" }];
  assert.deepEqual(unknownApps(screens, { phoneApps: { original: { simulator: ORIGINAL } } }), []);
  assert.match(unknownApps(screens, { simulator: ownSim, phoneApps: {} })[0], /add "apps": \{ "original": \{ "simulator": \{ "bundleId": "<its app id>"/);
});

/* ------------------------------------------------------------------ question map */

test("the map check takes today's surface from another phone app the settings name, and says how to name one", () => {
  const question = {
    id: "home",
    surface: "The Home Page",
    title: "How Is Home Laid Out?",
    note: "Today home is one list",
    asked: "show home another way",
    options: 1,
    plan: [{ answers: "Cards" }],
    compare: true,
    standalone: true,
    today: { app: "original", route: "/MainTabScreen/Home", expect: ["Home"] },
    reuse: [],
    states: [{ id: "default", label: "Home", new: true }],
    cases: [],
  };
  const map = { canvas: "home", title: "Home", note: "Home", questions: [question] };
  const named = project({ settings: { simulator: ownSim, apps: { original: { worktree: "../original", simulator: ORIGINAL } } } });
  const said = mapProblems(map, { root: named.root, slug: "home" }).filter((line) => /today "app"/.test(line));
  assert.deepEqual(said, [], "a phone app the settings name is today's app");
  const bare = project({ settings: { simulator: ownSim } });
  const missing = mapProblems(map, { root: bare.root, slug: "home" }).join("\n");
  assert.match(missing, /today "app" is "original", which design-canvas\/settings\.json does not name: add "apps": \{ "original": \{ "simulator"/);
});

/* ------------------------------------------------------------------ the capture */

const FLOWS = `export const MAIN = { title: "Prototype", redesign: true, flows: [
  { id: "main-original", title: "Original", note: "The original pages", reference: true, app: "original", edges: [], screens: [
    { id: "home-original", label: "Home", route: "/MainTabScreen/Home", expect: ["Original home"] },
    { id: "more-original", label: "More", route: "/MainTabScreen/More" },
  ] },
  { id: "main", title: "Pages", note: "The pages", edges: [], screens: [
    { id: "home", label: "Home", route: "/home", kind: "Pages", expect: ["New home"], redesigns: "home-original" },
    { id: "more", label: "More", route: "/more", kind: "Pages", redesigns: "more-original" },
  ] },
] };\n`;

const node = (id, label, y) => ({ id, tag: null, role: "text", label, value: null, hint: null, box: { x: 10, y, w: 200, h: 20 }, actions: [], enabled: true, selected: false, focused: false, surface: null });
const tree = (route, words) => ({ route, surfaces: [], nodes: words.map((label, at) => node(`n${at}`, label, 60 + at * 30)) });

function fakePhone() {
  const calls = [];
  let tag = 0;
  return {
    platform: "ios",
    label: "the iOS Simulator",
    calls,
    async ready() {
      return { ok: true, device: { id: "PHONE-1", name: "iPhone Duo", booted: true } };
    },
    async scale() {
      return { ok: true, scale: 3 };
    },
    async launch(app) {
      calls.push(`launch ${app}`);
      return { ok: true };
    },
    async screenshot(file) {
      /* Two shots of each frame are the same picture: a tag per pair. */
      const head = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 30, 0, 0, 0, 60]);
      writeFileSync(file, Buffer.concat([head, Buffer.from(`shot-${Math.floor(tag++ / 2)}`)]));
      calls.push("screenshot");
      return { ok: true, file, w: 30, h: 60 };
    },
  };
}
const copyPictures = async (from, to, small) => {
  writeFileSync(to, readFileSync(from));
  writeFileSync(small, readFileSync(from));
};

function drivers() {
  const own = createFakeDriver({ states: { home: tree("/home", ["New home"]), more: tree("/more", ["New more"]) }, routes: { "/home": "home", "/more": "more" } });
  const original = createFakeDriver({
    states: { home: tree("/MainTabScreen/Home", ["Original home"]), more: tree("/MainTabScreen/More", ["Original more"]) },
    routes: { "/MainTabScreen/Home": "home", "/MainTabScreen/More": "more" },
  });
  own.name = "rn-probe";
  original.name = "rn-probe";
  return { own, original };
}

async function capture(app, { only = [], driverOf } = {}) {
  const phone = fakePhone();
  const { own, original } = drivers();
  const lines = [];
  const result = await captureDevice({
    root: app.root,
    canvasDir: app.canvasDir,
    slug: "main",
    only,
    device: phone,
    driver: own,
    appDriver: driverOf ?? (async (name) => (name === "original" ? original : null)),
    clock: fakeClock(),
    log: (line = "") => lines.push(String(line)),
    platform: "react-native",
    writePictures: copyPictures,
  });
  return { result, phone, own, original, lines };
}
const manifest = (canvasDir) => Object.fromEntries(JSON.parse(readFileSync(path.join(canvasDir, "shots", "main", "manifest.json"), "utf8")).shots.map((one) => [one.screenId, one]));
const opened = (driver) => driver.calls.filter((one) => one.op === "open").map((one) => one.address);

test("the capture takes the original's frames on the other app, with that app in front, and the redesign's on its own", async () => {
  const app = project({ settings: { simulator: ownSim, apps: { original: { worktree: "../original", simulator: ORIGINAL } } }, flows: FLOWS });
  const { result, phone, own, original } = await capture(app);
  assert.deepEqual(result.failures, []);
  assert.deepEqual(result.written.sort(), ["home", "home-original", "more", "more-original"]);
  assert.deepEqual(opened(own), ["/home", "/more"], "the redesign's frames on the project's app");
  assert.deepEqual(opened(original), ["/MainTabScreen/Home", "/MainTabScreen/More"], "the original's frames on the other app");
  assert.equal(original.calls.filter((one) => one.op === "open")[0].fresh, true, "the other app's first frame opens fresh");
  assert.ok(phone.calls.includes("launch com.example.original"), "the other app is brought to the front before its frames");
  assert.ok(original.calls.some((one) => one.op === "close"), "the other app's driver is closed");
  const shots = manifest(app.canvasDir);
  assert.equal(shots["home-original"].claims[0].met, true, "the original's claims are read from the other app");
  assert.notEqual(shots.home.hash, shots["home-original"].hash);
});

test("--only on a redesigned frame brings its original along when the original has no picture yet", async () => {
  const app = project({ settings: { simulator: ownSim, apps: { original: { worktree: "../original", simulator: ORIGINAL } } }, flows: FLOWS });
  const { result, lines } = await capture(app, { only: ["home"] });
  assert.deepEqual(result.written.sort(), ["home", "home-original"]);
  assert.ok(lines.some((line) => /also capturing home-original: home redesigns it, and it has no picture yet/.test(line)), lines.join("\n"));
  const again = await capture(app, { only: ["home"] });
  assert.deepEqual(again.result.written, ["home"], "with its picture on record, the original is left alone");
});

test("a frame of an app the settings do not name stops the run before anything opens", async () => {
  const app = project({ settings: { simulator: ownSim }, flows: FLOWS });
  const { result, own } = await capture(app);
  assert.equal(result.stopped, true);
  assert.match(result.failures[0], /home-original: is taken from the app "original", which design-canvas\/settings\.json does not name/);
  assert.deepEqual(opened(own), []);
});

test("another app whose driver cannot open fails its own frames only", async () => {
  const app = project({ settings: { simulator: ownSim, apps: { original: { worktree: "../original", simulator: ORIGINAL } } }, flows: FLOWS });
  const { result } = await capture(app, {
    driverOf: async () => {
      throw new Error("no canvas server answers for ../original");
    },
  });
  assert.deepEqual(result.written.sort(), ["home", "more"]);
  assert.match(result.failures.join("\n"), /home-original: the app "original" could not be reached: no canvas server answers/);
  assert.match(result.failures.join("\n"), /more-original: the app "original" could not be reached/);
});
