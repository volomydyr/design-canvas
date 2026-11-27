/**
 * Wave 3 wiring, the device and React Native side: the joins between the platform tasks that no single task owned.
 *
 * - capture-device: a frame whose tree cannot be read fails alone; a driver that reads owners is handed the component names.
 * - uiautomator: the emulator's animations are off for the whole run, from prepare to close.
 * - The raw-control count: a React Native Pressable or Touchable* is a hand-drawn button only around a single text label.
 * - snap: a React Native canvas whose driver reads no tree keeps the browser explorer.
 * - The React Native adapter: new canvases reach the app by deep links; the install plan writes every file the canvas's part
 *   imports, and a states file whose pin function the root layout's line hands to the part.
 * - The rn-probe driver and the canvas's part in the app speak one protocol: every command the driver sends is answered.
 * - Open: the iOS Simulator link sent by the link driver; Open by a person keeps the person's saves, as on the web.
 * - xcuitest: scroll indicators known by their place, not their English name; a button's own label is one word on the screen.
 * - The device layer approves Expo Go's link scheme, so no system prompt covers the first link.
 *
 * No simulator, emulator or browser starts: stand-in devices, drivers and channels, and the device tests' stand-in commands.
 *
 *   node --test tool/tests/wave3-wiring-device.test.mjs
 */
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { fakeWorld, simList } from "./fixtures/device-records/fake-world.mjs";

const TOOL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SKILL = path.dirname(TOOL);
const DETECT = path.join(TOOL, "tests", "fixtures", "detect");
const load = (rel) => import(pathToFileURL(path.join(TOOL, rel)).href);
const require = createRequire(path.join(SKILL, "package.json"));

const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-wave3-device-")));
let world;
before(() => {
  world = fakeWorld();
});
after(() => {
  world.done();
  rmSync(scratch, { recursive: true, force: true });
});

const write = (root, rel, text) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), typeof text === "string" ? text : JSON.stringify(text));
};
function project(name, files = {}) {
  const root = path.join(scratch, name);
  rmSync(root, { recursive: true, force: true });
  for (const [rel, text] of Object.entries(files)) write(root, rel, text);
  return root;
}

const EXPO_PKG = { name: "shop", private: true, main: "expo-router/entry", dependencies: { expo: "56.0.0", "expo-router": "56.0.0", react: "19.2.0", "react-native": "0.85.0" } };
const fakeClock = (start = 0) => {
  let time = start;
  return { now: () => time, sleep: async (ms) => void (time += Math.max(0, ms)) };
};
const quiet = () => {
  const lines = [];
  return { lines, log: (line = "") => lines.push(String(line)) };
};
const node = (id, role, label, extra = {}) => ({ id, tag: null, role, label, value: null, hint: null, box: { x: 16, y: 60, w: 120, h: 40 }, actions: role === "button" ? ["tap"] : [], enabled: true, selected: false, focused: false, surface: null, ...extra });
const png = (w, h, tag) => {
  const head = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(head, 0);
  head.writeUInt32BE(13, 8);
  head.write("IHDR", 12, "ascii");
  head.writeUInt32BE(w, 16);
  head.writeUInt32BE(h, 20);
  return Buffer.concat([head, Buffer.from(tag)]);
};
/** A phone whose every picture is the same, so each frame is stable at its second shot. */
const stillPhone = () => ({
  platform: "ios",
  label: "the iOS Simulator",
  calls: [],
  ready: async () => ({ ok: true, device: { id: "PHONE-1", name: "iPhone 17 Pro", booted: true } }),
  quietStatusBar: async () => ({ ok: true }),
  restoreStatusBar: async () => ({ ok: true }),
  scale: async () => ({ ok: true, scale: 3 }),
  async screenshot(file) {
    writeFileSync(file, png(1206, 2622, "a"));
    return { ok: true, file, w: 1206, h: 2622 };
  },
});
const copyPictures = async (from, to, small) => {
  writeFileSync(to, readFileSync(from));
  writeFileSync(small, readFileSync(from));
};

/* ------------------------------------------------------------------ 1. capture-device: a tree that throws fails its frame */

test("capture-device: a driver whose tree() throws fails that frame with the reason, and the run goes on to the next", async () => {
  const { captureDevice } = await load("capture-device.mjs");
  const { createFakeDriver } = await load("drivers/fake.mjs");
  const flows = `export const MAIN = { title: "Shop", viewport: { w: 402, h: 874 }, flows: [{ id: "f", title: "F", screens: [
  { id: "spinner", label: "Spinner", route: "/spinner" },
  { id: "orders", label: "Orders", route: "/orders", expect: ["Orders"] },
], edges: [] }] };\n`;
  const root = project("tree-throws", { "package.json": { name: "shop", private: true }, "design-canvas/settings.json": {}, "design-canvas/project/flows.ts": flows });
  const tree = { route: "/orders", surfaces: [], nodes: [node("h", "heading", "Orders")] };
  const driver = createFakeDriver({ states: { spinner: tree, orders: tree }, routes: { "/spinner": "spinner", "/orders": "orders" } });
  const plainTree = driver.tree.bind(driver);
  let at = null;
  const plainOpen = driver.open.bind(driver);
  driver.open = async (args) => {
    at = args.address;
    return plainOpen(args);
  };
  driver.tree = async () => {
    if (at === "/spinner") throw Object.assign(new Error("uiautomator could not read the screen: the app never stayed still"), { code: "not-idle" });
    return plainTree();
  };
  const { log } = quiet();
  const result = await captureDevice({ root, canvasDir: path.join(root, "design-canvas"), slug: "main", device: stillPhone(), driver, clock: fakeClock(), log, writePictures: copyPictures, platform: "ios" });
  assert.equal(result.stopped, false);
  assert.deepEqual(result.written, ["orders"], "the next frame is photographed");
  assert.equal(result.failures.length, 1);
  assert.match(result.failures[0], /^spinner: the app's tree could not be read \(uiautomator could not read the screen: the app never stayed still\)/);
  assert.equal(driver.calls.at(-1).op, "close");
});

/* ------------------------------------------------------------------ 25. capture-device hands a reading driver the names */

test("capture-device: a driver that reads who drew what is handed the component index's names and the device's scale", async () => {
  const { captureDevice } = await load("capture-device.mjs");
  const { createFakeDriver } = await load("drivers/fake.mjs");
  const flows = `export const MAIN = { title: "Shop", viewport: { w: 402, h: 874 }, flows: [{ id: "f", title: "F", screens: [{ id: "orders", label: "Orders", route: "/orders" }], edges: [] }] };\n`;
  const root = project("drew-names", {
    "package.json": EXPO_PKG,
    "app/_layout.tsx": "export default function Layout() { return null; }\n",
    "components/ui/button.tsx": 'import { Pressable, Text } from "react-native";\nexport function Button({ label }: { label: string }) {\n  return <Pressable><Text>{label}</Text></Pressable>;\n}\n',
    "design-canvas/settings.json": {},
    "design-canvas/project/flows.ts": flows,
  });
  const tree = { route: "/orders", surfaces: [], nodes: [node("h", "heading", "Orders")] };
  const driver = createFakeDriver({ states: { orders: tree }, routes: { "/orders": "orders" } });
  const asked = [];
  driver.drew = async (args) => {
    asked.push(args);
    return { drew: {}, parts: {}, copies: {} };
  };
  const { log } = quiet();
  const result = await captureDevice({ root, canvasDir: path.join(root, "design-canvas"), slug: "main", device: stillPhone(), driver, clock: fakeClock(), log, writePictures: copyPictures, platform: "react-native" });
  assert.deepEqual(result.failures, []);
  assert.equal(asked.length, 1);
  assert.ok(asked[0]?.names?.project?.includes("Button"), `the project's components are named: ${JSON.stringify(asked[0])}`);
  assert.equal(asked[0].scale, 3, "boxes in the picture's pixels");
});

/* ------------------------------------------------------------------ 2. uiautomator: animations off for the run */

test("uiautomator: prepare() turns the emulator's three animation scales to 0 for the run, and close() gives them back", async () => {
  const { deviceFor } = await load("device/index.mjs");
  const { createDriver, ANIMATION_SCALES } = await load("drivers/uiautomator.mjs");
  const S = "emulator-5554";
  world.script([
    { bin: "adb", args: ["-s", S, "shell", "wm", "density"], stdout: "Physical density: 420\n" },
    { bin: "adb", args: ["-s", S, "shell", "wm", "size"], stdout: "Physical size: 1080x2400\n" },
    { bin: "adb", args: ["-s", S, "shell", "settings", "get", "global", ANIMATION_SCALES[0]], stdout: "1.0\n" },
    { bin: "adb", args: ["-s", S, "shell", "settings", "get", "global", ANIMATION_SCALES[1]], stdout: "0.5\n" },
    { bin: "adb", args: ["-s", S, "shell", "settings", "get", "global", ANIMATION_SCALES[2]], stdout: "null\n" },
  ]);
  const phone = deviceFor({ emulator: { app: "com.example.shop" } }, "android", { env: world.env }).at(S);
  const driver = createDriver({ device: phone, settings: { emulator: { app: "com.example.shop" } }, clock: fakeClock() });
  await driver.prepare();
  const settingsLines = () => world.lines().filter((line) => / settings /.test(line));
  assert.deepEqual(
    settingsLines(),
    ANIMATION_SCALES.flatMap((key) => [`adb -s ${S} shell settings get global ${key}`, `adb -s ${S} shell settings put global ${key} 0`]),
    "each scale read, then set to 0",
  );
  await driver.prepare();
  assert.equal(settingsLines().length, 6, "once per driver");
  await driver.close();
  assert.deepEqual(settingsLines().slice(6), [
    `adb -s ${S} shell settings put global ${ANIMATION_SCALES[0]} 1.0`,
    `adb -s ${S} shell settings put global ${ANIMATION_SCALES[1]} 0.5`,
    `adb -s ${S} shell settings delete global ${ANIMATION_SCALES[2]}`,
  ]);
});

/* ------------------------------------------------------------------ 14. React Native raw buttons */

test("a Pressable or Touchable* is a hand-drawn button only when its children are a single text label", async () => {
  const { RAW_CONTROLS, countRaw } = await load("lang/raw-controls.mjs");
  const table = { ...RAW_CONTROLS.web, ...RAW_CONTROLS["react-native"] };
  const count = (text) => countRaw(text, table, "jsx");
  assert.deepEqual(count('<Pressable onPress={save}><Text style={s.label}>Save</Text></Pressable>'), { Pressable: 1 });
  assert.deepEqual(count('<TouchableOpacity accessibilityLabel="a > b">\n  <ThemedText type="link">Go to {name}</ThemedText>\n</TouchableOpacity>'), { TouchableOpacity: 1 }, "a > inside a quoted prop, a project text part");
  assert.deepEqual(count("<Pressable><Text>Total <Text style={b}>{sum}</Text></Text></Pressable>"), { Pressable: 1 }, "a label with a bold span is still one label");
  assert.deepEqual(count("<Pressable onPress={open}>\n  <View><Text>{title}</Text><Text>{summary}</Text></View>\n</Pressable>"), {}, "a row is not a button");
  assert.deepEqual(count("<TouchableOpacity onPress={go}><Icon name=\"x\" /></TouchableOpacity>"), {}, "an icon alone is not a label");
  assert.deepEqual(count("<Pressable style={StyleSheet.absoluteFill} onPress={close} />"), {}, "a backdrop has no children");
  assert.deepEqual(count("<Pressable>{({ pressed }) => <Text>{pressed ? 'a' : 'b'}</Text>}</Pressable>"), {}, "a render function is not a text label");
  assert.deepEqual(count("<Pressable><Text>One</Text><Text>Two</Text></Pressable>"), {});
  assert.deepEqual(count("<Pressable onPress={pick}>\n  <Image source={photo} />\n  <Pressable onPress={remove}><Text>Remove</Text></Pressable>\n</Pressable>"), { Pressable: 1 }, "the card is not, the button inside it is");
  assert.deepEqual(count("<button>Save</button><Pressable><Text>Save</Text></Pressable><TextInput /><Switch />"), { button: 1, Pressable: 1, TextInput: 1, Switch: 1 }, "every other control counts as before");
});

/* A real React Native project, read only, named by CANVAS_TEST_RN_PROJECT: skipped when none is named. */
const RN_PROJECT = process.env.CANVAS_TEST_RN_PROJECT ? path.resolve(process.env.CANVAS_TEST_RN_PROJECT) : null;
test("on a real React Native project (read only), the rule leaves far fewer raw buttons than counting every Pressable", { skip: !(RN_PROJECT && existsSync(path.join(RN_PROJECT, "package.json"))) && "no React Native project named in CANVAS_TEST_RN_PROJECT" }, async () => {
  const root = RN_PROJECT;
  const { buildIndex, walkComponentFiles } = await load("components.mjs");
  const { adapterFor } = await load("platforms/index.mjs");
  const adapter = await adapterFor(root);
  assert.equal(adapter.platform, "react-native");
  const index = buildIndex({ root, registry: null, adapter });
  const names = ["Pressable", "TouchableOpacity", "TouchableHighlight", "TouchableWithoutFeedback"];
  const total = Object.values(index.raw).reduce((sum, sites) => sum + names.reduce((one, name) => one + (sites[name] ?? 0), 0), 0);
  const opening = new RegExp(`<(?:${names.join("|")})\\b`, "g");
  const every = walkComponentFiles(root).files.reduce((sum, file) => sum + (readFileSync(path.join(root, file), "utf8").match(opening)?.length ?? 0), 0);
  console.log(`  React Native project: ${total} raw button(s) by the label rule (${every} by counting every Pressable and Touchable*)`);
  assert.ok(total > 0 && total < every, `${total} raw buttons of ${every}`);
});

/* ------------------------------------------------------------------ 15. snap: the browser explorer on a treeless driver */

test("snap: a React Native canvas whose driver reads no tree keeps the browser explorer; with rn-probe it is explored on the device", async () => {
  const { runPlan, explorerStep } = await load("snap.mjs");
  const { adapterFor } = await load("platforms/index.mjs");
  const adapter = await adapterFor(path.join(DETECT, "expo"));
  assert.equal(adapter.id, "react-native");
  const linked = runPlan(adapter, {});
  assert.equal(linked.kind, "device", "photographed on the device");
  assert.equal(linked.capture, "capture-device.mjs");
  assert.equal(linked.explorer, "explore.mjs", "explored in the browser, as today");
  assert.equal(linked.browserExplorer, true);
  const probed = runPlan(adapter, { simulator: { driver: "rn-probe" } });
  assert.equal(probed.explorer, "explore-device.mjs");
  assert.equal(probed.browserExplorer, undefined);

  const base = { slug: "shop", routes: [], deviceFlags: ["--phone"], everything: false };
  assert.deepEqual(explorerStep(linked, { ...base, appBase: "http://localhost:8081" }), {
    label: "exploring every page and state",
    args: ["--canvas", "shop", "--url", "http://localhost:8081", "--lanes", "8", "--phone"],
  });
  assert.deepEqual(explorerStep(probed, { ...base, appBase: null }), { label: "exploring every page and state on the device", args: ["--canvas", "shop"] });
  const web = runPlan(await adapterFor(path.join(DETECT, "next")), {});
  assert.deepEqual(explorerStep(web, { ...base, appBase: "http://localhost:3055", everything: true }).args, ["--canvas", "shop", "--url", "http://localhost:3055", "--lanes", "8", "--phone", "--all"]);
});

/* ------------------------------------------------------------------ 16 and 25. the React Native install plan */

/** A scratch skill: the real stubs and core, the in-app part as the skill ships it, with or without the native specimen. */
function scratchSkill(name, { specimen = true } = {}) {
  const skill = path.join(scratch, name);
  if (existsSync(skill)) return skill;
  cpSync(path.join(SKILL, "stubs"), path.join(skill, "stubs"), { recursive: true });
  cpSync(path.join(SKILL, "core"), path.join(skill, "core"), { recursive: true, filter: (source) => !source.includes("__tests__") && (specimen || !source.endsWith("system-specimen.native.tsx")) });
  return skill;
}

const EXPO_LAYOUT = `import { DefaultTheme, ThemeProvider } from "@react-navigation/native";
import { Stack } from "expo-router";

export default function RootLayout() {
  return (
    <ThemeProvider value={DefaultTheme}>
      <Stack />
    </ThemeProvider>
  );
}
`;

async function planFor(root, { skill = SKILL, needs = {}, settings = null } = {}) {
  const { adapterFor } = await load("platforms/index.mjs");
  const adapter = await adapterFor(root);
  const { checkPlan } = await import(pathToFileURL(path.join(SKILL, "scripts", "in-project.mjs")).href);
  const raw = await adapter.installPlan({
    root,
    skill,
    canvasDir: path.join(root, "design-canvas"),
    platform: adapter.platform,
    stack: adapter.stack,
    expoRouter: adapter.expoRouter,
    appDir: adapter.appDir,
    why: adapter.why,
    needs: { pin: false, specimen: false, explore: false, ...needs },
    declarations: null,
    settings,
    fresh: settings === null,
  });
  const { plan, problems } = checkPlan(raw, { target: root, skill });
  assert.deepEqual(problems, []);
  return plan;
}

test("a new canvas of an Expo Go app reaches it by deep links: no rn-probe in the new settings until it is proved in Expo Go", async () => {
  const root = project("fresh-link", { "package.json": EXPO_PKG, "app/_layout.tsx": EXPO_LAYOUT });
  const plan = await planFor(root);
  assert.deepEqual(plan.settings, { simulator: { linkBase: "exp://127.0.0.1:8081/--" } });
});

test("the install plan writes every file the canvas's part imports, and the root layout's line hands it the states file's pin", async () => {
  const root = project("plan-imports", { "package.json": EXPO_PKG, "app/_layout.tsx": EXPO_LAYOUT });
  const plan = await planFor(root, { needs: { pin: true, explore: true }, settings: { simulator: { driver: "rn-probe", linkBase: "exp://127.0.0.1:8081/--" } } });
  /* What the installer always writes beside the plan (install-canvas.mjs), and the kit it copies into design-canvas/core/. */
  const written = new Set(["design-canvas/project/system.tsx", "design-canvas/project/flows.ts", ...plan.files.map((one) => one.path), ...plan.kit.map((name) => `design-canvas/core/${name}`)]);
  const has = (rel) => [".tsx", ".ts", ".mjs", ""].some((ext) => written.has(`${rel}${ext}`));
  const sources = {
    "design-canvas/project/canvas-native.tsx": path.join(SKILL, "stubs", "rn", "canvas-native.tsx"),
    "design-canvas/project/canvas-slot.tsx": path.join(SKILL, "stubs", "rn", "canvas-slot.tsx"),
    "design-canvas/core/system-specimen.native.tsx": path.join(SKILL, "core", "system-specimen.native.tsx"),
  };
  for (const [installed, source] of Object.entries(sources)) {
    assert.ok(written.has(installed), `${installed} is installed`);
    for (const [, spec] of readFileSync(source, "utf8").matchAll(/^import[^"']*["'](\.[^"']+)["']/gm)) {
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(installed), spec));
      assert.ok(has(target), `${installed} imports ${spec}, which the install writes (${target})`);
    }
  }
  const states = plan.files.find((one) => one.path === "design-canvas/project/states.ts");
  assert.ok(states, "the states file a React Native app's pin reads");
  assert.equal(states.overwrite, true, "a states file nobody has written in yet is the React Native one");
  assert.match(readFileSync(path.resolve(SKILL, states.from), "utf8"), /export function pinCanvasState\(/);

  const [line] = plan.localLines;
  const added = line.add(EXPO_LAYOUT);
  assert.match(added, /^ {6}<CanvasNative pin=\{pinCanvasState\} \/>\{\/\* design-canvas:local \*\/\}\n {6}<Stack \/>$/m);
  assert.match(added, /^import \{ pinCanvasState \} from "\.\.\/design-canvas\/project\/states"; \/\/ design-canvas:local$/m);
  assert.match(added, /^import \{ CanvasNative \} from "\.\.\/design-canvas\/project\/canvas-native"; \/\/ design-canvas:local$/m);
  const { addedLinesProblem } = await import(pathToFileURL(path.join(SKILL, "scripts", "seams.mjs")).href);
  assert.equal(addedLinesProblem(EXPO_LAYOUT, added), null, "added, marked lines only");
  assert.match(line.todo, /<CanvasNative pin=\{pinCanvasState\} \/>/);
});

test("a states file the team wrote without the pin function is kept, and the part is mounted without a pin, with a to-do", async () => {
  const own = 'const STATES: Record<string, () => void> = { empty() {} };\nexport function applyCanvasState() { return null; }\n';
  const root = project("plan-own-states", { "package.json": EXPO_PKG, "app/_layout.tsx": EXPO_LAYOUT, "design-canvas/project/states.ts": own });
  const plan = await planFor(root, { needs: { pin: true }, settings: { simulator: { driver: "rn-probe", linkBase: "exp://127.0.0.1:8081/--" } } });
  const states = plan.files.find((one) => one.path === "design-canvas/project/states.ts");
  assert.ok(!states || states.overwrite === false, "the team's file is never replaced");
  const added = plan.localLines[0].add(EXPO_LAYOUT);
  assert.match(added, /^ {6}<CanvasNative \/>\{\/\* design-canvas:local \*\/\}$/m);
  assert.doesNotMatch(added, /pinCanvasState/);
  assert.ok(plan.todo.some((one) => /design-canvas\/project\/states\.ts.*pinCanvasState/.test(one)), plan.todo.join("\n"));
});

test("a skill whose in-app part lacks the native specimen it imports installs no part, and says so", async () => {
  const root = project("plan-no-specimen", { "package.json": EXPO_PKG, "app/_layout.tsx": EXPO_LAYOUT });
  const plan = await planFor(root, { skill: scratchSkill("skill-no-specimen", { specimen: false }), needs: { pin: true }, settings: { simulator: { driver: "rn-probe" } } });
  assert.ok(!plan.files.some((one) => one.path === "design-canvas/project/canvas-native.tsx"), "a part that would not compile is not installed");
  assert.deepEqual(plan.localLines, []);
  assert.ok(plan.todo.some((one) => /a screen declares a state/.test(one)), plan.todo.join("\n"));
});

test("the React Native states starter: an unknown state says so and is not applied", async () => {
  const esbuild = require("esbuild");
  const text = readFileSync(path.join(SKILL, "stubs", "rn", "states.starter.ts"), "utf8");
  assert.match(text, /const STATES: Record<string, \(\) => void> = \{/, "the shape pin-stamp.mjs reads a pin from");
  const { code } = esbuild.transformSync(text, { loader: "ts", format: "esm" });
  const module = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
  const errors = [];
  const saved = console.error;
  console.error = (...args) => errors.push(args.join(" "));
  try {
    assert.deepEqual(module.pinCanvasState("nowhere"), { known: false });
  } finally {
    console.error = saved;
  }
  assert.match(errors.join("\n"), /nowhere/);
});

/* ------------------------------------------------------------------ 25. one protocol between rn-probe and CanvasNative */

/** The stand-in for react-native the canvas's part runs on in Node: the calls it makes are kept. */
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
/** The canvas's part laid out as an install puts it and bundled for Node, once. */
async function canvasPart() {
  if (part) return part;
  const root = path.join(scratch, "part");
  write(root, "design-canvas/project/canvas-native.tsx", readFileSync(path.join(SKILL, "stubs", "rn", "canvas-native.tsx"), "utf8"));
  write(root, "design-canvas/project/system.tsx", readFileSync(path.join(SKILL, "stubs", "project-system.starter.tsx"), "utf8"));
  write(root, "design-canvas/core/system-specimen.native.tsx", readFileSync(path.join(SKILL, "core", "system-specimen.native.tsx"), "utf8"));
  write(root, "design-canvas/core/system.ts", readFileSync(path.join(SKILL, "core", "system.ts"), "utf8"));
  write(root, "design-canvas/generated/explore.tsx", readFileSync(path.join(SKILL, "stubs", "generated-explore.starter.tsx"), "utf8"));
  const { serverPortText } = await load("server/app-channel.mjs");
  write(root, "design-canvas/generated/canvas-server.ts", serverPortText(0));
  write(root, "node_modules/react-native/index.js", FAKE_RN);
  write(root, "node_modules/react-native/package.json", '{ "name": "react-native", "main": "index.js" }');
  symlinkSync(path.join(SKILL, "node_modules", "react"), path.join(root, "node_modules", "react"));
  write(root, "entry.tsx", 'export * from "./design-canvas/project/canvas-native";\nexport * as fakeRn from "react-native";\n');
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
  /* The part wraps the global fetch for the app's requests; this test's own requests are not the app's. */
  globalThis.fetch = fetchBefore;
  return part;
}

test("every command the rn-probe driver sends is one the canvas's part in the app answers; reload answers first, then reloads", async () => {
  const { PROBE_COMMANDS } = await load("drivers/rn-probe.mjs");
  const probe = await canvasPart();
  const params = { open: { address: "/" }, act: { node: "n0", action: "tap" }, idle: { ms: 0 }, chrome: { quiet: true }, drawn: { names: {} } };
  for (const command of PROBE_COMMANDS) {
    try {
      await probe.canvasCommand(command, params[command] ?? {});
    } catch (error) {
      assert.doesNotMatch(String(error?.message ?? error), /has no command/, `"${command}" is answered`);
    }
  }
  probe.fakeRn.calls.length = 0;
  assert.deepEqual(await probe.canvasCommand("reload", {}), { ok: true });
  assert.equal(probe.fakeRn.calls.some(([what]) => what === "reload"), false, "not before the answer is on its way");
  await new Promise((done) => setTimeout(done, 200));
  assert.ok(probe.fakeRn.calls.some(([what]) => what === "reload"), "then the bundle reloads");
});

test("a bare app's hello names the screens its navigators declare, which rn-probe records as the app's routes", async () => {
  const probe = await canvasPart();
  const ref = {
    getRootState: () => ({ routeNames: ["Home", "Settings", "Item"], index: 0, routes: [{ name: "Home", state: { routeNames: ["Feed", "Saved"], index: 0, routes: [{ name: "Feed" }] } }, { name: "Item", params: { id: "7" } }] }),
    resetRoot() {},
  };
  probe.configureCanvasNative({ navigation: ref });
  const hello = await probe.canvasCommand("hello", {});
  assert.equal(hello.router, "react-navigation");
  assert.deepEqual(hello.routes, [
    { route: "/Home", name: "Home" },
    { route: "/Settings", name: "Settings" },
    { route: "/Item", name: "Item", params: true },
    { route: "/Home/Feed", name: "Feed" },
    { route: "/Home/Saved", name: "Saved" },
  ]);
  probe.configureCanvasNative({});
});

/** A stand-in for the canvas server's app channel, inside the process: what each command was sent with is kept. */
function fakeChannel(replies = {}) {
  const sent = [];
  return {
    sent,
    async send(command, params) {
      sent.push({ command, params });
      const reply = typeof replies[command] === "function" ? replies[command](params) : (replies[command] ?? { ok: true });
      return { ok: true, reply };
    },
    async waitForHello() {
      return { connected: true, hello: { type: "hello", app: "design-canvas", protocol: 1, platform: "ios" }, generation: 1 };
    },
  };
}

test("rn-probe reaches the app through a channel it is handed, forwards drew's names, and refuses a state the app does not know", async () => {
  const { createDriver } = await load("drivers/rn-probe.mjs");
  const channel = fakeChannel({ open: (params) => (String(params.address).includes("canvas=nowhere") ? { ok: true, kind: "screen", route: "/orders", state: "nowhere", known: false } : { ok: true, route: "/orders", known: true }) });
  const driver = await createDriver({ channel, settings: {}, startServer: null });
  await driver.prepare();
  assert.deepEqual(await driver.open({ address: "/orders" }), { ok: true, route: "/orders" });
  const unknown = await driver.open({ address: "/orders?canvas=nowhere" });
  assert.equal(unknown.ok, false);
  assert.match(unknown.why, /nowhere/);
  await driver.drew({ names: { project: ["Button"] }, scale: 3 });
  assert.deepEqual(channel.sent.find((one) => one.command === "drawn").params, { names: { project: ["Button"] }, scale: 3 });
  await driver.close();
  assert.equal(channel.sent.at(-1).command, "release", "a run the tools drove gives the app back to the person");
});

test("Open by a person keeps the person's saves, as web Open does: the frame's data rules go, the write guard does not", async () => {
  const { createDriver } = await load("drivers/rn-probe.mjs");
  const channel = fakeChannel();
  const driver = await createDriver({ channel, settings: {}, startServer: null });
  await driver.open({ address: "/orders", network: [{ hold: "query Orders" }, { writes: "block" }], person: true });
  assert.deepEqual(channel.sent.find((one) => one.command === "open").params.network, [{ hold: "query Orders" }, { writes: "allow" }]);
  await driver.close();
  assert.equal(channel.sent.some((one) => one.command === "release"), false, "the opened frame's rules stay, as a web page keeps its replay");

  const captured = fakeChannel();
  const tools = await createDriver({ channel: captured, settings: {}, startServer: null });
  await tools.open({ address: "/orders", network: [{ hold: "query Orders" }] });
  assert.deepEqual(captured.sent.find((one) => one.command === "open").params.network, [{ hold: "query Orders" }], "a capture keeps the write guard");
});

test("the canvas server's Open hands the driver its own app channel and says the press is a person's", async () => {
  const { canvasApp } = await load("server/app.mjs");
  const flows = 'export const CANVASES = { shop: { title: "Shop", note: "n", viewport: { w: 402, h: 874 }, flows: [{ id: "a", title: "A", screens: [{ id: "orders", label: "Orders", route: "/orders" }], edges: [] }] } };\n';
  const root = project("open-person", { "package.json": EXPO_PKG, "design-canvas/project/flows.ts": flows, "design-canvas/settings.json": { simulator: { driver: "rn-probe", linkBase: "exp://127.0.0.1:8081/--" } } });
  const phone = { id: "PHONE-1", name: "iPhone 17 Pro", booted: true };
  const device = { platform: "ios", pick: async () => ({ ok: true, device: phone, devices: [phone] }), shown: async () => [], window: async () => ({ ok: true }), front: async () => ({ ok: true }) };
  device.at = () => device;
  const asked = [];
  const app = await canvasApp({
    projectRoot: realpathSync(root),
    deviceTools: {
      deviceFor: () => device,
      openDriver: async (ctx) => {
        asked.push({ channel: ctx.channel });
        return { name: "rn-probe", prepare: async () => ({}), open: async (args) => (asked.push({ open: args }), { ok: true }), tree: async () => null, act: async () => ({ ok: true }), idle: async () => ({ ok: true }), close: async () => {} };
      },
    },
  });
  const log = console.log;
  console.log = () => {};
  try {
    const to = "/orders?design-canvas-open=shop~orders";
    const answer = await app.answer(new Request(`http://localhost:4100/api/design-canvas/open-in-simulator?to=${encodeURIComponent(to)}`, { method: "POST", headers: { host: "localhost:4100", origin: "http://localhost:4100" } }));
    assert.equal((await answer.json()).ok, true);
  } finally {
    console.log = log;
    app.stop();
  }
  assert.equal(asked[0].channel, app.channel, "the server's own channel, not a request to itself");
  assert.equal(asked[1].open.person, true);
});

test("rn-probe starting an app in Expo Go on the iPhone approves Expo Go's link scheme first", async () => {
  const { createDriver } = await load("drivers/rn-probe.mjs");
  const root = project("expo-go-start", { "package.json": EXPO_PKG });
  const calls = [];
  let hellos = 0;
  const channel = {
    send: async () => ({ ok: true, reply: { ok: true } }),
    waitForHello: async ({ after = 0 } = {}) => (hellos > after ? { connected: true, hello: { type: "hello" }, generation: hellos } : { connected: false, hello: null, generation: hellos }),
  };
  const device = {
    platform: "ios",
    prepareExpoGo: async () => (calls.push("prepareExpoGo"), { ok: true }),
    openLink: async (url) => {
      calls.push(`openLink ${url}`);
      hellos += 1;
      return { ok: true };
    },
  };
  const driver = await createDriver({ root, channel, device, settings: { simulator: { driver: "rn-probe", linkBase: "exp://127.0.0.1:8081/--" } }, startServer: null });
  assert.equal((await driver.open({ address: "/orders" })).ok, true);
  assert.deepEqual(calls, ["prepareExpoGo", "openLink exp://127.0.0.1:8081"]);
});

/* ------------------------------------------------------------------ 17. Open on the iOS Simulator by the link driver */

test("the link driver sends Open's link to every phone in view, retrying while the app starts, at most a minute", async () => {
  const { sendLinkToPhones } = await load("drivers/link.mjs");
  const { openInSimulator } = await load("server/simulator.mjs");
  const linkModule = await load("drivers/link.mjs");
  assert.equal(openInSimulator, linkModule.openInSimulator, "simulator.mjs keeps its name for the link driver's Open");
  const tries = { A: 0, B: 0 };
  const sent = [];
  const device = {
    at: (id) => ({
      openLink: async (link) => {
        tries[id] += 1;
        sent.push([id, link]);
        return id === "A" && tries.A < 3 ? { ok: false, why: "timed out" } : { ok: true };
      },
    }),
    front: async () => (sent.push(["front"]), { ok: true }),
  };
  const clock = fakeClock();
  const phones = [{ id: "A", name: "iPhone 17 Pro" }, { id: "B", name: "iPad Pro" }];
  const done = await sendLinkToPhones({ device, phones, link: "myapp://orders?canvasOpen=1", linkBase: "myapp://", started: false, clock });
  assert.deepEqual(done, { ok: true, started: false, device: "iPhone 17 Pro", devices: ["iPhone 17 Pro", "iPad Pro"] });
  assert.equal(tries.A, 3);
  assert.deepEqual(sent.at(-1), ["front"]);

  const never = { at: () => ({ openLink: async () => ({ ok: false, why: "timed out" }) }), front: async () => ({ ok: true }) };
  const late = fakeClock();
  const refused = await sendLinkToPhones({ device: never, phones: [phones[0]], link: "myapp://x", linkBase: "myapp://", started: false, clock: late });
  assert.deepEqual(refused, { ok: false, why: "iPhone 17 Pro did not take the link: timed out" });
  assert.ok(late.now() >= 60_000 && late.now() <= 64_000, `gave up after a minute (${late.now()} ms)`);
});

/* ------------------------------------------------------------------ 23. xcuitest's tree */

test("xcuitest: a scroll indicator is known by its type and its place, in any language; a button's own label is one word", async () => {
  const { treeOf } = await load("drivers/xcuitest.mjs");
  const frame = (x, y, w, h) => ({ x, y, w, h });
  const el = (type, more = {}) => ({ type, enabled: true, selected: false, focused: false, ...more });
  const snapshot = el("application", {
    frame: frame(0, 0, 402, 874),
    children: [
      el("window", {
        frame: frame(0, 0, 402, 874),
        children: [
          el("scrollView", {
            frame: frame(0, 100, 402, 700),
            children: [
              el("button", { label: "Pay", identifier: "pay", frame: frame(16, 120, 370, 44), children: [el("staticText", { label: "Pay", frame: frame(30, 130, 40, 20) })] }),
              el("button", { label: "Total, 12 dollars", frame: frame(16, 180, 370, 44), children: [el("staticText", { label: "Total", frame: frame(30, 190, 60, 20) })] }),
              el("staticText", { label: "Pay", frame: frame(16, 240, 60, 20) }),
              el("other", { label: "Vertikale Bildlaufleiste, 1 Seite", value: "0 %", frame: frame(372, 100, 30, 700) }),
              el("other", { label: "Horizontale Bildlaufleiste, 1 Seite", value: "0 %", frame: frame(0, 770, 402, 30) }),
              el("scrollBar", { label: "Scroll bar", frame: frame(396, 100, 6, 700) }),
              el("other", { label: "Progress", value: "40%", frame: frame(16, 300, 80, 80) }),
            ],
          }),
        ],
      }),
    ],
  });
  const tree = treeOf(snapshot);
  const labels = tree.nodes.map((one) => one.label);
  assert.ok(!labels.some((one) => /Bildlaufleiste|Scroll bar/.test(one ?? "")), `no indicator is a node: ${labels.join(" | ")}`);
  assert.ok(labels.includes("Progress"), "a named view inside a scroll view that is not at its edge stays");
  assert.deepEqual(tree.nodes.filter((one) => one.label === "Pay").map((one) => one.role), ["button", "text"], "the button's own Pay once; the text beside it stays");
  assert.deepEqual(tree.nodes.filter((one) => one.label === "Total").map((one) => one.role), ["text"], "a text inside a button that is not its whole name stays");
});

/* ------------------------------------------------------------------ 25. the device layer approves Expo Go's scheme */

test("prepareExpoGo marks Expo Go's intro seen and approves its exp link scheme on the iPhone", async () => {
  const { deviceFor } = await load("device/index.mjs");
  const PRO = "9F3C924F-1ED9-48D0-928B-546CAFD6FAEB";
  world.script([{ bin: "xcrun", args: ["simctl", "list", "devices", "available", "--json"], stdout: simList(PRO) }]);
  const phone = deviceFor({ simulator: { device: PRO } }, "ios", { env: world.env });
  assert.equal((await phone.prepareExpoGo()).ok, true);
  const lines = world.lines().filter((line) => line.includes(" spawn "));
  assert.deepEqual(lines, [
    `xcrun simctl spawn ${PRO} defaults write host.exp.Exponent EXDevMenuIsOnboardingFinished -bool YES`,
    `xcrun simctl spawn ${PRO} defaults write com.apple.launchservices.schemeapproval com.apple.CoreSimulator.CoreSimulatorBridge-->exp -string host.exp.Exponent`,
  ]);
});
