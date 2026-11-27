/**
 * Two simulators running the same app: each copy of the canvas's part connects to the one canvas server, and the latest to say
 * hello takes the line. The rn-probe driver must drive the app on the simulator it photographs (`--device`), so the app's hello
 * names the simulator it runs on, and the driver refuses, in one line, an app that runs on another one.
 *
 * - The canvas's part (stubs/rn/canvas-native.tsx, bundled for Node over a stand-in react-native) says which simulator it runs
 *   on: the tools' launch argument, else the simulator's folder in a path the app knows (a built bundle's address, Expo's
 *   document folder); nothing on a device that names none.
 * - The driver compares that with the device layer's phone before an open, and again after it (the other copy may take the
 *   line meanwhile); it starts a built app with the launch argument that names the phone.
 *
 * No simulator starts: a stand-in channel and device.
 *
 *   node --test tool/tests/probe-other-device.test.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const TOOL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SKILL = path.dirname(TOOL);
const load = (rel) => import(pathToFileURL(path.join(TOOL, rel)).href);
const require = createRequire(path.join(SKILL, "package.json"));
const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-probe-device-")));
after(() => rmSync(scratch, { recursive: true, force: true }));

const HERE_PHONE = "11111111-2222-3333-4444-555555555555";
const OTHER_PHONE = "AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE";

/* ------------------------------------------------------------------ the driver */

/** A stand-in channel: each hello in `hellos` is the connected app's at that wait, the last one kept; commands are kept. */
function channel(hellos, replies = {}) {
  const sent = [];
  let at = 0;
  return {
    sent,
    async send(command, params) {
      sent.push({ command, params });
      return { ok: true, reply: replies[command] ?? { ok: true, route: "/orders", known: true } };
    },
    async waitForHello() {
      const hello = hellos[Math.min(at, hellos.length - 1)];
      at += 1;
      return hello ? { connected: true, hello: { type: "hello", app: "design-canvas", protocol: 1, platform: "ios", ...hello }, generation: Math.min(at, hellos.length) } : { connected: false, hello: null, generation: 0 };
    },
  };
}

/** A stand-in device layer bound to one phone, with the phones it lists. */
const phone = (id = HERE_PHONE) => ({
  platform: "ios",
  label: "the iOS Simulator",
  id,
  launched: [],
  async list() {
    return { ok: true, devices: [{ id: HERE_PHONE, name: "Phone Fold A", booted: true }, { id: OTHER_PHONE, name: "Phone Fold B", booted: true }] };
  },
  async launch(appId, options = {}) {
    this.launched.push({ appId, ...options });
    return { ok: true };
  },
  async terminate() {
    return { ok: true };
  },
});

test("an app on another simulator than the one photographed is refused before it is driven, naming both and the fix", async () => {
  const { createDriver } = await load("drivers/rn-probe.mjs");
  const line = channel([{ device: OTHER_PHONE }]);
  const driver = await createDriver({ channel: line, device: phone(), settings: {}, startServer: null });
  const opened = await driver.open({ address: "/orders" });
  assert.equal(opened.ok, false);
  assert.equal(
    opened.why,
    `the app connected to the canvas runs on Phone Fold B (${OTHER_PHONE}), not on Phone Fold A (${HERE_PHONE}), the simulator being photographed: close the app on Phone Fold B, since each running copy takes the canvas's connection from the other, or photograph that one with --device ${OTHER_PHONE}`,
  );
  assert.equal(line.sent.some((one) => one.command === "open"), false, "nothing is sent to the app on the other phone");
});

test("the app on the photographed simulator is driven; an app whose hello names no simulator is driven as before", async () => {
  const { createDriver } = await load("drivers/rn-probe.mjs");
  const same = channel([{ device: HERE_PHONE.toLowerCase() }]);
  assert.deepEqual(await (await createDriver({ channel: same, device: phone(), settings: {}, startServer: null })).open({ address: "/orders" }), { ok: true, route: "/orders" });
  const unnamed = channel([{}]);
  assert.deepEqual(await (await createDriver({ channel: unnamed, device: phone(), settings: {}, startServer: null })).open({ address: "/orders" }), { ok: true, route: "/orders" });
});

test("the other copy taking the line while the frame opened is caught after the open", async () => {
  const { createDriver } = await load("drivers/rn-probe.mjs");
  const line = channel([{ device: HERE_PHONE }, { device: OTHER_PHONE }]);
  const driver = await createDriver({ channel: line, device: phone(), settings: {}, startServer: null });
  const opened = await driver.open({ address: "/orders" });
  assert.equal(opened.ok, false);
  assert.match(opened.why, /^the app connected to the canvas runs on Phone Fold B .* not on Phone Fold A/);
});

test("a device layer that has not picked its phone yet picks it to compare; one that lists no names gives the ids alone", async () => {
  const { createDriver } = await load("drivers/rn-probe.mjs");
  const layer = { platform: "ios", label: "the iOS Simulator", id: null, target: async () => ({ ok: true, id: HERE_PHONE }) };
  const driver = await createDriver({ channel: channel([{ device: OTHER_PHONE }]), device: layer, settings: {}, startServer: null });
  const opened = await driver.open({ address: "/orders" });
  assert.equal(opened.ok, false);
  assert.match(opened.why, new RegExp(`^the app connected to the canvas runs on ${OTHER_PHONE}, not on ${HERE_PHONE}, the simulator being photographed`));
});

test("a built app started by the driver on the iOS Simulator is told which simulator it runs on, by a launch argument", async () => {
  const { createDriver } = await load("drivers/rn-probe.mjs");
  const root = path.join(scratch, "built");
  mkdirSync(root, { recursive: true });
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "bare", private: true, dependencies: { react: "19.2.0", "react-native": "0.85.0" } }));
  const layer = phone();
  /* No app at first; after the launch, the app's hello. */
  const line = channel([null, { device: HERE_PHONE }]);
  const driver = await createDriver({ channel: line, device: layer, root, settings: { simulator: { driver: "rn-probe", bundleId: "com.example.bare" } }, startServer: null, coldMs: 50 });
  const opened = await driver.open({ address: "/orders" });
  assert.equal(opened.ok, true, opened.why);
  assert.deepEqual(layer.launched, [{ appId: "com.example.bare", args: ["-designCanvasDevice", HERE_PHONE] }]);
});

/* ------------------------------------------------------------------ the canvas's part in the app */

/** react-native for Node, its native modules and Settings changeable by the test. */
const FAKE_RN = `import { createElement } from "react";
export const calls = [];
const host = (name) => { const one = (props) => createElement("rn-" + name, props); one.displayName = name; return one; };
export const View = host("view");
export const Text = host("text");
export const ScrollView = host("scroll");
export const Platform = { OS: "ios", Version: "26.5", select: (one) => one.ios ?? one.default };
export const Dimensions = { get: () => ({ width: 402, height: 874, scale: 3, fontScale: 1 }) };
export const PixelRatio = { get: () => 3, getFontScale: () => 1 };
export const NativeModules = { SourceCode: { getConstants: () => ({ scriptURL: "http://127.0.0.1:8081/index.bundle?platform=ios" }) } };
export const settings = {};
export const Settings = { get: (key) => settings[key] };
export const DevSettings = { reload: (reason) => calls.push(["reload", reason ?? null]) };
export const LogBox = { ignoreAllLogs: (on) => calls.push(["ignoreAllLogs", on]) };
export const Keyboard = { dismiss: () => calls.push(["dismiss"]) };
export const InteractionManager = { runAfterInteractions: (fn) => { setTimeout(() => fn && fn(), 0); return { cancel() {} }; } };
export const Linking = { getInitialURL: async () => null, addEventListener: () => ({ remove() {} }) };
export const TextInput = Object.assign(host("text-input"), { State: { currentlyFocusedInput: () => null } });
const flat = (style) => Array.isArray(style) ? Object.assign({}, ...style.map(flat)) : style && typeof style === "object" ? style : {};
export const StyleSheet = { flatten: flat, create: (one) => one, absoluteFillObject: {} };
export const processColor = () => null;
`;

let part = null;
async function canvasPart() {
  if (part) return part;
  const root = path.join(scratch, "part");
  const put = (rel, text) => {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  };
  put("design-canvas/project/canvas-native.tsx", readFileSync(path.join(SKILL, "stubs", "rn", "canvas-native.tsx"), "utf8"));
  put("design-canvas/project/system.tsx", readFileSync(path.join(SKILL, "stubs", "project-system.starter.tsx"), "utf8"));
  put("design-canvas/core/system-specimen.native.tsx", readFileSync(path.join(SKILL, "core", "system-specimen.native.tsx"), "utf8"));
  put("design-canvas/core/system.ts", readFileSync(path.join(SKILL, "core", "system.ts"), "utf8"));
  put("design-canvas/generated/explore.tsx", readFileSync(path.join(SKILL, "stubs", "generated-explore.starter.tsx"), "utf8"));
  const { serverPortText } = await load("server/app-channel.mjs");
  put("design-canvas/generated/canvas-server.ts", serverPortText(0));
  put("node_modules/react-native/index.js", FAKE_RN);
  put("node_modules/react-native/package.json", '{ "name": "react-native", "main": "index.js" }');
  symlinkSync(path.join(SKILL, "node_modules", "react"), path.join(root, "node_modules", "react"));
  put("entry.tsx", 'export * from "./design-canvas/project/canvas-native";\nexport * as fakeRn from "react-native";\n');
  const out = path.join(root, "bundle.mjs");
  await require("esbuild").build({
    entryPoints: [path.join(root, "entry.tsx")],
    bundle: true,
    format: "esm",
    platform: "node",
    jsx: "automatic",
    outfile: out,
    nodePaths: [path.join(root, "node_modules"), path.join(SKILL, "node_modules")],
    external: ["react", "react/*"],
    logLevel: "silent",
  });
  const fetchBefore = globalThis.fetch;
  globalThis.__DEV__ = true;
  part = await import(pathToFileURL(out).href);
  globalThis.fetch = fetchBefore;
  return part;
}

const SIM_HOME = (udid) => `/Users/someone/Library/Developer/CoreSimulator/Devices/${udid}/data`;

test("the app's hello names its simulator from the tools' launch argument, a built bundle's path, or Expo's document folder", async () => {
  const probe = await canvasPart();
  const { NativeModules, settings } = probe.fakeRn;
  const source = NativeModules.SourceCode;
  try {
    /* A development bundle from Metro and nothing else: no simulator named. */
    assert.equal((await probe.canvasCommand("hello", {})).device ?? null, null);

    /* A built app's bundle lives in the simulator's folder. */
    NativeModules.SourceCode = { getConstants: () => ({ scriptURL: `file://${SIM_HOME(OTHER_PHONE.toLowerCase())}/Containers/Bundle/Application/X/App.app/main.jsbundle` }) };
    assert.equal((await probe.canvasCommand("hello", {})).device, OTHER_PHONE);
    NativeModules.SourceCode = source;

    /* An Expo app's document folder does too. */
    globalThis.expo = { modules: { ExponentFileSystem: { documentDirectory: `file://${SIM_HOME(HERE_PHONE)}/Containers/Data/Application/Y/Documents/` } } };
    assert.equal((await probe.canvasCommand("hello", {})).device, HERE_PHONE);

    /* The launch argument the tools pass wins. */
    settings.designCanvasDevice = OTHER_PHONE;
    assert.equal((await probe.canvasCommand("hello", {})).device, OTHER_PHONE);
  } finally {
    NativeModules.SourceCode = source;
    delete settings.designCanvasDevice;
    delete globalThis.expo;
  }
});
