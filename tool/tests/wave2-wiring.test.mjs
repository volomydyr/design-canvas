/**
 * The joins between the platform seams that no single seam owned: each test here is one place where one tool hands another what
 * it now knows about the project's platform.
 *
 *   node --test tool/tests/wave2-wiring.test.mjs
 *
 * What these tests prove:
 *   - Pages the device explorer reached by presses (a driver with no route) are canvases of their own, named by their heading.
 *   - The Design System leaves out a stack's route files (`.vue` views, Svelte `+page` files) as it leaves out Next's.
 *   - A change to the platform detection is a new way of proving Open, so earlier proofs are not reused.
 *   - A device capture records the tree's state signature, and, when the driver cannot say what drew what, the hand-drawn copies
 *     read from the picture against the Design System's resting looks.
 *   - Open is left for later only where the app's driver reads no tree: the driver decides, not the adapter's declared default.
 *   - A round brings the kit current with the install plan's own kit.
 *   - The re-shoot check of a device canvas compares a picture with the device's size, never the declared phone viewport.
 *   - A React Native canvas's server port file is git-ignored; a Next project's ignore lines are today's.
 *   - The device Open page is written in the device's own words.
 *   - A React Native project with no adapter file keeps today's component index; its raw controls come with its adapter file.
 *   - A scratch copy of the skill carries the tool's subfolders, so no test runs on the missing-folder fallbacks.
 *   - The exploration round and the hook hand the project's adapter to the map check, the option check and the registry.
 *   - The built check reads the slot capability.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { captureDevice } from "../capture-device.mjs";
import * as captureModule from "../capture-device.mjs";
import { builtProblems } from "../check-canvas.mjs";
import { buildIndex } from "../components.mjs";
import { decodePng, encodePng, isPictureLook, lookString, pictureLook } from "../device-look.mjs";
import { createFakeDriver, fakeClock } from "../drivers/fake.mjs";
import { stateSignature } from "../drivers/tree.mjs";
import { exploreDevice } from "../explore-device.mjs";
import * as livePass from "../live-pass.mjs";
import { pageCanvases } from "../page-canvases.mjs";
import { adapterFor } from "../platforms/index.mjs";
import { currentKit } from "../round-prints.mjs";
import { openPage } from "../server/simulator.mjs";
import * as systemGenerate from "../system-generate.mjs";
import { scratchSkill } from "./skill-tools.mjs";
import { withBeside, withGo, withReferences, withPlans } from "./plan-fixture.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SKILL = path.dirname(TOOL);
const DETECT = path.join(TOOL, "tests", "fixtures", "detect");
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const temp = (name) => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), `wave2-wiring-${name}-`)));
  made.push(dir);
  return dir;
};
const write = (root, rel, text) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), text);
};
const source = (name) => readFileSync(path.join(TOOL, name), "utf8");

/* ------------------------------------------------------------------ device trees */

const TAPPED = new Set(["button", "link", "tab", "switch", "cell"]);
/** One tree: `nodes` as [role, label, options], ids in order, boxes down the screen unless given. */
function tree(route, surfaces, nodes) {
  return {
    route,
    surfaces,
    nodes: nodes.map(([role, label, { tag = null, value = null, surface = null, x = 16, y, w = 120, h = 40, selected = false } = {}], at) => ({
      id: `n${at}`,
      tag,
      role,
      label,
      value,
      hint: null,
      box: { x, y: y ?? 60 + at * 50, w, h },
      actions: TAPPED.has(role) ? ["tap"] : [],
      enabled: true,
      selected,
      focused: false,
      surface,
    })),
  };
}
const tabBar = (selected, names) => names.map((label, at) => ["tab", label, { tag: `tab-${label.toLowerCase()}`, x: at * 134, y: 800, selected: label === selected }]);

/* ------------------------------------------------------------------ 3: pages reached by presses */

test("pages the device explorer reached by presses from one address are canvases of their own, named by their heading", async () => {
  const flat = [["heading", "Home"], ["tab", "Week", { y: 120, selected: true }], ["tab", "Month", { y: 120, x: 140 }], ["text", "3 visits this week"], ...tabBar("Home", ["Home", "Settings"])];
  const states = {
    home: tree(null, [], flat),
    month: tree(null, [], [...flat.filter((one) => one[1] !== "3 visits this week"), ["text", "12 visits this month"]]),
    settings: tree(null, [], [["heading", "Settings"], ["button", "Profile"], ...tabBar("Settings", ["Home", "Settings"])]),
    profile: tree(null, [], [["button", "Back"], ["heading", "Profile"], ["text", "Ana Lopez"]]),
  };
  const driver = createFakeDriver({
    states,
    routes: { "/": "home" },
    on: [
      { in: "home", node: "Month", action: "tap", go: "month" },
      { in: "home", node: "tag=tab-settings", action: "tap", go: "settings" },
      { in: "month", node: "tag=tab-settings", action: "tap", go: "settings" },
      { in: "settings", node: "tag=tab-home", action: "tap", go: "home" },
      { in: "settings", node: "Profile", action: "tap", go: "profile" },
      { in: "profile", node: "Back", action: "tap", go: "settings" },
    ],
    clock: fakeClock(),
  });
  const adapter = { platform: "ios", appDir: ".", capabilities: { explorer: "device", abortsWrites: true }, routeFiles: null };
  const explored = await exploreDevice({ driver, root: "/nowhere", adapter, settings: {}, clock: driver.clock, log: () => undefined });
  assert.deepEqual(explored.pages, ["/"], "every page is recorded at the one address");

  const canvases = pageCanvases(explored);
  assert.deepEqual(canvases.map((one) => one.title), ["Home", "Settings", "Profile"]);
  assert.deepEqual(canvases.map((one) => one.slug), ["home", "settings", "profile"]);
  const labels = Object.fromEntries(canvases.map((one) => [one.title, one.explored.flows[0].screens.map((screen) => screen.label)]));
  assert.deepEqual(labels.Home, ["Home", "Month"], "the page at the address keeps only its own states");
  assert.deepEqual(labels.Settings, ["Settings"]);
  assert.deepEqual(labels.Profile, ["Profile"]);
  const settings = canvases.find((one) => one.title === "Settings");
  assert.equal(settings.route, "/");
  assert.deepEqual(settings.explored.flows[0].screens[0].steps, [{ click: "Settings", role: "tab" }], "reached by its presses");
});

/* ------------------------------------------------------------------ 4: a stack's route files are pages, not parts */

test("the Design System leaves a stack's route files out of the parts: a Vue view is a page", () => {
  const file = "src/views/SaveButton.vue";
  const index = { components: { [file]: { exports: ["SaveButton"], importers: 3 } } };
  const use = { file, part: "SaveButton", roles: new Set(), wrote: new Set(), by: new Set(), paints: true, wraps: false, roots: new Map(), sizes: [] };
  const uses = new Map([[`${file}#SaveButton`, use]]);
  assert.deepEqual([...systemGenerate.eligibleWrappers(index, uses)], [`${file}#SaveButton`], "a Next project: today's route names only");
  assert.deepEqual([...systemGenerate.eligibleWrappers(index, uses, { routeExts: [".vue"] })], [], "a Vue project: its views are its pages");
  /* The command hands the project's stack extensions to the part choice. */
  assert.match(source("system-generate.mjs"), /routeExts = stackFacts\(root\)\.sourceExts/);
});

/* ------------------------------------------------------------------ 5: the live proof's tool files */

test("the platform detection is one of the files a live proof runs through", () => {
  assert.ok(livePass.LIVE_TOOL_FILES.includes("stack.mjs"));
  assert.ok(livePass.LIVE_TOOL_FILES.includes("closure.mjs"));
});

/* ------------------------------------------------------------------ 6: the device capture's signature and picture copies */

/** A picture `w` by `h`, white, with `rects` filled: `[{ x, y, w, h, rgb }]`. */
function picture(w, h, rects = []) {
  const data = Buffer.alloc(w * h * 4, 255);
  for (const rect of rects)
    for (let y = rect.y; y < rect.y + rect.h; y += 1)
      for (let x = rect.x; x < rect.x + rect.w; x += 1) {
        const at = (y * w + x) * 4;
        data[at] = rect.rgb[0];
        data[at + 1] = rect.rgb[1];
        data[at + 2] = rect.rgb[2];
        data[at + 3] = 255;
      }
  return { w, h, data };
}
/** A phone at one pixel per point that always shows the same picture. */
function stillDevice(bytes, { scale = 1 } = {}) {
  return {
    platform: "ios",
    label: "the iOS Simulator",
    ready: async () => ({ ok: true, device: { id: "PHONE-1", name: "iPhone 17 Pro", booted: true } }),
    quietStatusBar: async () => ({ ok: true }),
    restoreStatusBar: async () => ({ ok: true }),
    scale: async () => ({ ok: true, scale }),
    screenshot: async (file) => {
      writeFileSync(file, bytes);
      const { w, h } = decodePng(bytes);
      return { ok: true, file, w, h };
    },
  };
}
const copyPictures = async (from, to, small) => {
  writeFileSync(to, readFileSync(from));
  writeFileSync(small, readFileSync(from));
};
const ORDERS_FLOWS = `export const MAIN = { title: "Shop", viewport: { w: 100, h: 200 }, flows: [{ id: "f", title: "F", screens: [{ id: "orders", label: "Orders", route: "/orders", expect: ["Orders"] }], edges: [] }] };\n`;
function deviceProject() {
  const root = temp("capture");
  write(root, "package.json", JSON.stringify({ name: "shop", private: true }));
  write(root, "design-canvas/settings.json", JSON.stringify({ simulator: { driver: "xcuitest", app: "com.example.shop" } }));
  write(root, "design-canvas/project/flows.ts", ORDERS_FLOWS);
  return { root, canvasDir: path.join(root, "design-canvas") };
}
const ordersTree = () => tree("/orders", [], [["heading", "Orders", { y: 60 }], ["button", "Save", { x: 10, y: 10, w: 40, h: 20 }]]);

test("a device capture records the tree's state signature, and the copies read from the picture when the driver says nothing of what drew", async () => {
  const { root, canvasDir } = deviceProject();
  /* The Design System's button at rest: blue. The screen's Save is red, so it is a copy drawn by something else. */
  const blue = lookString(pictureLook(picture(40, 20, [{ x: 0, y: 0, w: 40, h: 20, rgb: [20, 60, 200] }]), { scale: 1 }));
  write(root, "design-canvas/shots/_system/manifest.json", JSON.stringify({ sets: [{ id: "button", name: "Button", blocks: [{ id: "variants", rows: [], columns: [], cells: { "variants/primary/default": { w: 40, h: 20, hash: "x", look: blue } } }] }] }));
  const bytes = encodePng(picture(100, 200, [{ x: 10, y: 10, w: 40, h: 20, rgb: [220, 30, 30] }]));
  const states = { orders: ordersTree() };
  const driver = createFakeDriver({ states, routes: { "/orders": "orders" } });
  assert.equal(typeof driver.drew, "undefined", "the fake driver reads no drawn parts");
  const result = await captureDevice({ root, canvasDir, slug: "main", device: stillDevice(bytes), driver, clock: fakeClock(), log: () => undefined, writePictures: copyPictures, platform: "ios" });
  assert.deepEqual(result.failures, []);
  const [shot] = JSON.parse(readFileSync(path.join(canvasDir, "shots", "main", "manifest.json"), "utf8")).shots;
  assert.equal(shot.signature, stateSignature(states.orders), "what the live pass compares an Open with");
  assert.equal(shot.copies?.button?.length, 1, JSON.stringify(shot.copies));
  const [copy] = shot.copies.button;
  assert.deepEqual([copy.x, copy.y, copy.w, copy.h, copy.by], [10, 10, 40, 20, null]);
  assert.ok(isPictureLook(copy.look), "a look read from pixels, marked so");
});

test("a device capture with a driver that reads its drawn parts keeps them, and with no Design System records no picture copies", async () => {
  const { root, canvasDir } = deviceProject();
  const bytes = encodePng(picture(100, 200, [{ x: 10, y: 10, w: 40, h: 20, rgb: [220, 30, 30] }]));
  const plain = createFakeDriver({ states: { orders: ordersTree() }, routes: { "/orders": "orders" } });
  await captureDevice({ root, canvasDir, slug: "main", device: stillDevice(bytes), driver: plain, clock: fakeClock(), log: () => undefined, writePictures: copyPictures, platform: "ios" });
  let [shot] = JSON.parse(readFileSync(path.join(canvasDir, "shots", "main", "manifest.json"), "utf8")).shots;
  assert.equal(shot.copies, undefined, "nothing to tell a copy from without the Design System");
  assert.equal(typeof shot.signature, "string");
  const drawing = createFakeDriver({ states: { orders: ordersTree() }, routes: { "/orders": "orders" } });
  drawing.drew = async () => ({ drew: { Button: [{ x: 1, y: 1, w: 2, h: 2 }] }, parts: { button: [] }, copies: { button: [] } });
  await captureDevice({ root, canvasDir, slug: "main", device: stillDevice(bytes), driver: drawing, clock: fakeClock(), log: () => undefined, writePictures: copyPictures, platform: "ios" });
  [shot] = JSON.parse(readFileSync(path.join(canvasDir, "shots", "main", "manifest.json"), "utf8")).shots;
  assert.deepEqual(shot.copies, { button: [] }, "the driver's own record wins");
});

/* ------------------------------------------------------------------ 7: Open later only for a driver with no tree */

test("how Open is proved follows the app's driver: later only where the driver reads no tree", () => {
  const openProofFor = (...args) => livePass.openProofFor(...args);
  assert.equal(openProofFor({ platform: "web", settings: {} }), "browser");
  assert.equal(openProofFor({ platform: null, settings: {} }), "browser");
  assert.equal(openProofFor({ platform: "react-native", settings: { simulator: { linkBase: "exp://127.0.0.1:8081/--" } } }), "later", "today's Expo path: deep links");
  assert.equal(openProofFor({ platform: "ios", settings: {} }), "device", "XCUITest reads the tree");
  assert.equal(openProofFor({ platform: "android", settings: {} }), "device");
  assert.equal(openProofFor({ platform: "ios", settings: { simulator: { driver: "link" } } }), "later");
  assert.equal(openProofFor({ platform: "ios", settings: { simulator: { driver: "no-such-driver" } } }), "device", "an unknown driver is the check's to refuse");
  /* The run plan every round reads asks the same question as the check it runs. */
  assert.match(source("snap.mjs"), /openLater: openProofFor\(\{ platform, settings: settings \?\? \{\} \}\) === "later"/);
});

/* ------------------------------------------------------------------ 10: the kit the install plan names */

test("a round brings the kit current with the install plan's own kit", async () => {
  const skill = temp("kit-skill");
  write(
    skill,
    "scripts/in-project.mjs",
    `export const asked = [];
export function kitProblems(target, skill, options = {}) { asked.push(options); return []; }
export async function installPlanOf(target, skill, { needs }) { asked.push({ planned: Boolean(needs) }); return { adapter: {}, plan: { kit: ["types.ts"] }, problems: [], label: "test" }; }
export function appNeeds() { return { pin: false, specimen: false, explore: false }; }
`,
  );
  const root = temp("kit-project");
  mkdirSync(path.join(root, "design-canvas", "core"), { recursive: true });
  assert.deepEqual(await currentKit({ root, say: () => undefined, skill }), []);
  const { asked } = await import(pathToFileURL(path.join(skill, "scripts", "in-project.mjs")).href);
  assert.deepEqual(asked.filter((one) => "kit" in one), [{ kit: ["types.ts"] }]);
});

/* ------------------------------------------------------------------ 12: the device's size */

test("a device canvas's pictures are measured against the device's size, read from the device", async () => {
  const deviceSize = (...args) => captureModule.deviceSize(...args);
  const phone = { ...stillDevice(encodePng(picture(1206, 2622))), scale: async () => ({ ok: true, scale: 3 }) };
  assert.deepEqual(await deviceSize({ device: phone }), { w: 402, h: 874 });
  const android = { ...phone, scale: async () => ({ ok: true, scale: 2.625, pixels: { w: 1080, h: 2400 }, points: { w: 411, h: 914 } }), screenshot: async () => assert.fail("the emulator gives its size") };
  assert.deepEqual(await deviceSize({ device: android }), { w: 411, h: 914 });
  assert.equal(await deviceSize({ device: { ...phone, ready: async () => ({ ok: false, why: "off" }) } }), null, "a device that is off has no size to compare with");
  const round = source("explore-round.mjs");
  assert.match(round, /deviceSize\(/);
  assert.doesNotMatch(round, /widths\.get\(frame\.id\) !== \(frame\.viewport\?\.w \?\? viewport\.w\)/, "never the declared phone viewport alone");
});

/* ------------------------------------------------------------------ 14: the React Native port file */

test("a React Native canvas's server port file is git-ignored; a Next project's lines are today's five", async () => {
  const { planIgnores, IGNORE_RULES, ignoreRulesFor } = await import(pathToFileURL(path.join(SKILL, "scripts", "ignore-rules.mjs")).href);
  const rn = temp("ignore-rn");
  write(rn, "package.json", JSON.stringify({ dependencies: { expo: "54.0.0", "react-native": "0.81.0", "expo-router": "6.0.0" } }));
  const next = temp("ignore-next");
  write(next, "package.json", JSON.stringify({ dependencies: { next: "16.0.0", react: "19.0.0" } }));
  assert.equal(IGNORE_RULES.length, 5, "the shared list is today's");
  assert.ok(planIgnores(rn, "").lines.includes("design-canvas/generated/canvas-server.ts"));
  assert.deepEqual(planIgnores(next, "").lines, IGNORE_RULES.map((rule) => rule.line));
  assert.deepEqual(ignoreRulesFor(next), IGNORE_RULES);
  assert.ok(ignoreRulesFor(rn).some((rule) => rule.probe === "design-canvas/generated/canvas-server.ts"));
});

/* ------------------------------------------------------------------ 15: the Open page's words */

test("the device Open page is written in the device's own words", () => {
  const ios = openPage({ asked: "/orders", label: "Orders" });
  assert.equal(openPage({ asked: "/orders", label: "Orders", device: "ios" }), ios);
  assert.match(ios, /<title>Orders in the iOS Simulator<\/title>/);
  const android = openPage({ asked: "/orders", label: "Orders", device: "android" });
  assert.match(android, /<title>Orders in the Android emulator<\/title>/);
  assert.match(android, /Opening in the Android emulator/);
  assert.match(android, /The emulator comes to the front with this screen/);
  assert.match(android, /Starting the emulator/);
  assert.doesNotMatch(android, /Simulator|simulator"?[ .]/);
  const named = openPage({ asked: "/orders", label: "Order in the simulator", device: "android" });
  assert.match(named, /<title>Order in the simulator in the Android emulator<\/title>/, "the frame's own label is never rewritten");
  assert.doesNotMatch(source("server/app.mjs"), /replaceAll\("the iOS Simulator"/);
});

/* ------------------------------------------------------------------ 17: React Native's raw controls with its adapter file only */

test("a React Native project with no adapter file keeps today's index; its raw controls come with its adapter file", async () => {
  const root = temp("rn-index");
  write(root, "package.json", JSON.stringify({ dependencies: { expo: "54.0.0", "react-native": "0.81.0", "expo-router": "6.0.0" } }));
  write(root, "app/index.tsx", "export default function Home() {\n  return <View><Pressable onPress={go}><Text>Go</Text></Pressable><button /></View>;\n}\n");
  const detected = await adapterFor(root, { dir: temp("no-adapters") });
  assert.equal(detected.platform, "react-native");
  assert.equal(detected.file, null);
  const { builtAt: _a, ...today } = buildIndex({ root, registry: null });
  const { builtAt: _b, ...seen } = buildIndex({ root, registry: null, adapter: detected });
  assert.deepEqual(seen, today, "no adapter file: today's index, field for field");
  assert.equal(seen.rawJobs, undefined);
  const withFile = buildIndex({ root, registry: null, adapter: { ...detected, file: "/skill/tool/platforms/react-native.mjs" } });
  assert.equal(withFile.rawJobs?.Pressable, "button");
  assert.deepEqual(withFile.raw["app/index.tsx"], { button: 1, Pressable: 1 });
});

/* ------------------------------------------------------------------ 19: scratch skills carry the subfolders */

test("a scratch copy of the skill carries the tool's subfolders, so its tools load as the skill's do", async () => {
  const dir = temp("scratch");
  const tool = scratchSkill(dir);
  for (const folder of ["platforms", "device", "drivers", "owners", "lang", "server"]) assert.ok(existsSync(path.join(tool, folder)), folder);
  assert.ok(existsSync(path.join(tool, "platforms", "index.mjs")));
  const snap = await import(pathToFileURL(path.join(tool, "snap.mjs")).href);
  assert.equal(typeof snap.runPlan, "function", "snap.mjs loads from the copy, so round.mjs never falls back");
});

/* ------------------------------------------------------------------ 21: the built check by capability */

test("the built check reads the slot capability: a platform that cannot slot draws its options on a page of their own", () => {
  const maps = new Map([["shop", { questions: [{ id: "alerts", today: { route: "/settings" }, slot: "app/settings.tsx:2" }] }]]);
  const screens = [{ id: "alerts-1", route: "/design-canvas/explore/shop/alerts/1-grouped?state=default" }];
  assert.match(builtProblems({ screens, maps }).join("\n"), /drawn inside that screen/, "the web, as today");
  assert.deepEqual(builtProblems({ screens, maps, slot: false }), []);
  assert.match(builtProblems({ screens, maps, native: true, slot: true }).join("\n"), /drawn inside that screen/, "a phone platform that can slot");
  assert.match(source("check-canvas.mjs"), /slot: adapter \? adapter\.capabilities\.slot !== false : !nativeApp\(ROOT\)/);
});

/* ------------------------------------------------------------------ the stubbed skill for whole-tool runs */

const STUBS = {
  "scripts/check-install.mjs": { body: "" },
  "scripts/install-canvas.mjs": { body: "" },
  "tool/explore.mjs": { body: "" },
  "tool/explore-device.mjs": { body: "" },
  "tool/capture.mjs": { body: `if (argv.includes("--plan")) console.log("plan: home"); else put(\`shots/\${arg("--canvas")}/manifest.json\`, { shots: [{ screenId: "home" }] });` },
  "tool/capture-device.mjs": { real: true, body: `put(\`shots/\${arg("--canvas")}/manifest.json\`, { shots: [{ screenId: "home" }] });` },
  "tool/capture-sim.mjs": { body: "" },
  "tool/preflight.mjs": { body: "" },
  "tool/parity.mjs": { real: true, body: "" },
  "tool/check-canvas.mjs": { real: true, body: `console.log("PASS");` },
  "tool/serve.mjs": { body: `console.log("the canvas: http://localhost:4999/design-canvas");` },
  "tool/system-generate.mjs": { real: true, body: `console.log("wrote the sets");` },
  "tool/system-capture.mjs": { body: "" },
  "tool/components.mjs": { real: true, body: "" },
};
function stubText(rel, { real = false, body }) {
  return `${real ? `export * from ${JSON.stringify(pathToFileURL(path.join(SKILL, rel)).href)};\n` : ""}import { appendFileSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const isMain = (() => { try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } })();
if (isMain) {
  const argv = process.argv.slice(2);
  const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : null);
  const root = arg("--project") ?? arg("--target");
  const put = (rel, data) => { const file = path.join(root, "design-canvas", rel); mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, JSON.stringify(data)); };
  appendFileSync(process.env.RP_LOG, JSON.stringify({ tool: ${JSON.stringify(rel)}, args: argv.filter((one, at) => one !== "--project" && argv[at - 1] !== "--project") }) + "\\n");
  ${body}
  process.exit(0);
}
`;
}
/**
 * A copy of the skill: every file linked to the real one; the tools under test copied (so the tools they load are this copy's),
 * the adapter folder holding only `adapters`, the tools they spawn replaced by stubs that log their arguments.
 */
function stubbedSkill(adapters = {}) {
  const dir = temp("skill");
  for (const sub of ["tool", "scripts"]) {
    mkdirSync(path.join(dir, sub));
    for (const name of readdirSync(path.join(SKILL, sub))) symlinkSync(path.join(SKILL, sub, name), path.join(dir, sub, name));
  }
  /* The copied tools import what the page shares with them (`core/`), so the copy links that folder whole. */
  symlinkSync(path.join(SKILL, "core"), path.join(dir, "core"));
  for (const rel of ["tool/snap.mjs", "tool/round.mjs", "tool/explore-round.mjs", "tool/explore-map.mjs", "tool/project-root.mjs"]) {
    rmSync(path.join(dir, rel));
    copyFileSync(path.join(SKILL, rel), path.join(dir, rel));
  }
  unlinkSync(path.join(dir, "tool", "platforms"));
  mkdirSync(path.join(dir, "tool", "platforms"));
  copyFileSync(path.join(TOOL, "platforms", "index.mjs"), path.join(dir, "tool", "platforms", "index.mjs"));
  for (const [name, text] of Object.entries(adapters)) write(dir, path.join("tool", "platforms", name), text);
  for (const [rel, stub] of Object.entries(STUBS)) {
    rmSync(path.join(dir, rel), { force: true });
    writeFileSync(path.join(dir, rel), stubText(rel, stub));
  }
  return dir;
}
let server;
let base;
before(async () => {
  server = http.createServer((req, res) => {
    if (req.url.startsWith("/api/design-canvas/shots")) {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ screens: [{ id: "home" }] }));
      return;
    }
    res.end("ok");
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

/** An iPhone project with the canvas installed and one canvas, `main`, of one frame never captured. */
function iosProject(settings = {}) {
  const root = temp("ios");
  cpSync(path.join(DETECT, "ios-swiftui"), root, { recursive: true });
  write(root, "design-canvas/settings.json", JSON.stringify(settings));
  write(root, "design-canvas/generated/main.json", JSON.stringify({ generatedAt: null, appUrl: null, pages: [], kinds: [], flows: [] }));
  write(root, "design-canvas/project/canvases/main.ts", `export const MainCanvas = { title: "Main", flows: [{ id: "main-flow", title: "Home", screens: [{ id: "home", label: "Home", route: "/home" }], edges: [] }] };\n`);
  write(root, "design-canvas/project/flows.ts", 'import { MainCanvas } from "./canvases/main";\n\nexport const CANVASES = {\n  main: MainCanvas,\n};\n');
  return root;
}
function run(skill, script, args, root) {
  const log = path.join(skill, "log.jsonl");
  writeFileSync(log, "");
  return new Promise((done) => {
    const child = spawn(process.execPath, [path.join(skill, "tool", script), ...args, "--project", root], {
      cwd: root,
      env: { ...process.env, RP_LOG: log, CANVAS_SWAP_RATE_MB: "1000000", CANVAS_SERVER_LIMIT_GB: "1000" },
    });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (status) => {
      const steps = readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
      done({ status, output, steps });
    });
  });
}
const argsOf = (result, name) => result.steps.find((one) => path.basename(one.tool) === name)?.args ?? null;
const iosAdapter = (capabilities, more = "") => ({
  "ios.mjs": `export const capabilities = ${JSON.stringify({ capture: "device", explorer: "device", openProof: "device", ...capabilities })};\n${more}`,
});

/* ------------------------------------------------------------------ 7: a round's Open proof by the driver */

test("a round leaves Open for later only where the driver reads no tree, whatever the adapter declares", async () => {
  const declaredLater = await run(stubbedSkill(iosAdapter({ openProof: "later" })), "round.mjs", ["--canvas", "main", "--canvas-url", base], iosProject());
  assert.equal(declaredLater.status, 0, declaredLater.output);
  assert.ok(!argsOf(declaredLater, "check-canvas.mjs").includes("--live-later"), "XCUITest reads the tree: Open is proved on the device now");
  const linked = await run(stubbedSkill(iosAdapter({ openProof: "device" })), "round.mjs", ["--canvas", "main", "--canvas-url", base], iosProject({ simulator: { driver: "link", linkBase: "shop://" } }));
  assert.equal(linked.status, 0, linked.output);
  assert.ok(argsOf(linked, "check-canvas.mjs").includes("--live-later"), "deep links read nothing back: Open waits");
});

/* ------------------------------------------------------------------ 20: the exploration round hands the adapter on */

const SWIFT_OPTION = `export const option = { ext: ".swift", pattern: /^\\d+-[a-z0-9-]+\\.swift$/, file: (n, name) => \`\${n}-\${name}.swift\`, idOf: (file) => file.split("/").pop().replace(/\\.swift$/, "") };
export function lintOption(file) { return { problems: ["the iPhone adapter checked " + file.split("/").pop()], states: [], fields: {} }; }
`;
const question = (extra = {}) => ({
  id: "alerts",
  surface: "The Alert Settings",
  title: "How Are Alerts Chosen?",
  note: "Today every alert is one long list of switches",
  asked: "group the alerts so the list reads quickly",
  options: 2,
  plan: [{ answers: "Alerts grouped by topic" }, { answers: "One switch per channel" }],
  reuse: [],
  states: [{ id: "default", label: "Alerts Listed", new: true }],
  cases: [],
  ...extra,
});

test("the exploration round checks the map and the options with the project's adapter", async () => {
  const root = iosProject();
  write(root, "design-canvas/project/explore/shop/map.json", JSON.stringify(withPlans({ canvas: "shop", title: "Settings", note: "How alerts are chosen", questions: [question({ today: { route: "/orders" }, slot: "Shop/ShopApp.swift:1" })] }, root)));
  withGo(root, "shop");
  withReferences(root, "shop");
  write(root, "design-canvas/project/explore/shop/alerts/1-grouped.swift", "struct Grouped {}\n");
  withBeside(root, "shop");
  const result = await run(stubbedSkill(iosAdapter({ slot: true }, SWIFT_OPTION)), "explore-round.mjs", ["--canvas", "shop"], root);
  assert.doesNotMatch(result.output, /only by hand/, "the map check knows this platform can slot");
  assert.match(result.output, /the iPhone adapter checked 1-grouped\.swift/, "the option check is the adapter's, over its own option files");
  const round = source("explore-round.mjs");
  assert.match(round, /roundFrames\(\{[^}]*capabilities: mapAdapter\.capabilities/);
  assert.match(round, /slotProblems\(\{[^}]*kind: slotKindOf\(mapAdapter\)/);
  assert.match(round, /writeOptionRegistry\(CANVAS_DIR, \{ option: mapAdapter\.option \}\)/);
});

test("the hook writes the option registry with the project's option record", () => {
  const dir = temp("hook");
  const tool = scratchSkill(dir);
  write(
    tool,
    "platforms/web-vue.mjs",
    `export const option = { ext: ".vue", pattern: /^\\d+-[a-z0-9-]+\\.vue$/, file: (n, name) => \`\${n}-\${name}.vue\`, idOf: (file) => file.split("/").pop().replace(/\\.vue$/, ""), registry: (options) => ({ file: "generated/explore.vue.ts", text: options.map((one) => one.key).join("\\n") + "\\n" }) };\n`,
  );
  const root = path.join(dir, "project");
  cpSync(path.join(DETECT, "vue"), root, { recursive: true });
  write(root, "design-canvas/project/explore/shop/map.json", JSON.stringify({ canvas: "shop", title: "Settings", note: "How alerts are chosen", questions: [question()] }));
  const option = path.join(root, "design-canvas/project/explore/shop/alerts/1-grouped.vue");
  write(root, "design-canvas/project/explore/shop/alerts/1-grouped.vue", "<template><div /></template>\n");
  const ran = spawnSync(process.execPath, [path.join(tool, "hook.mjs"), "--project", root], {
    cwd: root,
    encoding: "utf8",
    input: JSON.stringify({ hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: option } }),
  });
  assert.equal(ran.status, 0, ran.stderr);
  const registry = path.join(root, "design-canvas", "generated", "explore.vue.ts");
  assert.ok(existsSync(registry), `the adapter's registry is written:\n${ran.stdout}${ran.stderr}`);
  assert.equal(readFileSync(registry, "utf8"), "shop/alerts/1-grouped\n");
  assert.match(source("hook.mjs"), /questionOfFile\(realPath\(CANVAS_DIR\), realPath\(full\), option\)/);
});

/* ------------------------------------------------------------------ snap on a device: Open by the driver, only the frames that changed */

test("the run plan leaves Open for later by the app's driver, not by what the adapter declares", async () => {
  const runPlan = async (...args) => (await import("../snap.mjs")).runPlan(...args);
  const dir = temp("plan-adapters");
  write(dir, "android.mjs", `export const capabilities = { openProof: "later" };\n`);
  write(dir, "ios.mjs", `export const capabilities = { openProof: "device" };\n`);
  const android = await adapterFor(path.join(DETECT, "android-compose"), { settings: null, dir });
  assert.equal((await runPlan(android, {})).openLater, false, "UI Automator reads the tree: Open is proved on the device");
  assert.equal((await runPlan(android, { emulator: { driver: "link" } })).openLater, true, "deep links read nothing back");
  const ios = await adapterFor(path.join(DETECT, "ios-swiftui"), { settings: null, dir });
  assert.equal((await runPlan(ios, { simulator: { driver: "link", linkBase: "shop://" } })).openLater, true);
});

/** The iPhone project with a second frame, `orders`, beside `home`. */
function twoFrameProject() {
  const root = iosProject();
  write(
    root,
    "design-canvas/project/canvases/main.ts",
    `export const MainCanvas = { title: "Main", flows: [{ id: "main-flow", title: "Home", screens: [{ id: "home", label: "Home", route: "/home" }, { id: "orders", label: "Orders", route: "/orders" }], edges: [] }] };\n`,
  );
  return root;
}

test("snap on a device retakes only the frames that changed, and nothing when none did; a link-driver app's check waits for Open", async () => {
  const changed = twoFrameProject();
  write(changed, "design-canvas/shots/main/manifest.json", JSON.stringify({ shots: [{ screenId: "home", file: "home.webp", w: 402, h: 874 }] }));
  const some = await run(stubbedSkill(iosAdapter({})), "snap.mjs", ["--together", "--canvas", "main"], changed);
  assert.equal(some.status, 0, some.output);
  assert.deepEqual(argsOf(some, "capture-device.mjs"), ["--canvas", "main", "--only", "orders", "--adopt"], "the frame with no picture yet, and only it, adopting what the explorer took");

  const fresh = twoFrameProject();
  write(fresh, "design-canvas/shots/main/manifest.json", JSON.stringify({ shots: [{ screenId: "home", file: "home.webp", w: 402, h: 874 }, { screenId: "orders", file: "orders.webp", w: 402, h: 874 }] }));
  const none = await run(stubbedSkill(iosAdapter({})), "snap.mjs", ["--together", "--canvas", "main"], fresh);
  assert.equal(none.status, 0, none.output);
  assert.equal(argsOf(none, "capture-device.mjs"), null, "nothing changed: nothing photographed");
  assert.ok(!argsOf(none, "check-canvas.mjs").includes("--live-later"), "XCUITest: Open proved on the device");

  const linked = twoFrameProject();
  write(linked, "design-canvas/settings.json", JSON.stringify({ simulator: { driver: "link", linkBase: "shop://" } }));
  const later = await run(stubbedSkill(iosAdapter({ openProof: "device" })), "snap.mjs", ["--together", "--canvas", "main"], linked);
  assert.equal(later.status, 0, later.output);
  assert.ok(argsOf(later, "check-canvas.mjs").includes("--live-later"), "deep links: Open waits for a later check");
});

/* ------------------------------------------------------------------ a device shot's stamp */

test("a device shot records the stamp of what it is made of: an edited file makes its frame due, an untouched one stays current", async () => {
  const root = temp("stamp");
  write(root, "Shop.xcodeproj/project.pbxproj", "// !$*UTF8*$!\n");
  write(root, "Shop/OrdersView.swift", "struct OrdersView {}\n");
  write(root, "Shop/HomeView.swift", "struct HomeView {}\n");
  write(root, "design-canvas/settings.json", JSON.stringify({ simulator: { driver: "xcuitest", app: "com.example.shop" } }));
  write(
    root,
    "design-canvas/project/flows.ts",
    `export const MAIN = { title: "Shop", flows: [{ id: "f", title: "F", screens: [
      { id: "orders", label: "Orders", route: "/orders", source: ["Shop/OrdersView.swift"], expect: ["Orders"] },
      { id: "home", label: "Home", route: "/home", source: ["Shop/HomeView.swift"], expect: ["Home"] },
    ], edges: [] }] };\n`,
  );
  const canvasDir = path.join(root, "design-canvas");
  const states = { orders: ordersTree(), home: tree("/home", [], [["heading", "Home", { y: 60 }]]) };
  const driver = createFakeDriver({ states, routes: { "/orders": "orders", "/home": "home" } });
  const result = await captureDevice({ root, canvasDir, slug: "main", device: stillDevice(encodePng(picture(100, 200, [{ x: 10, y: 40, w: 80, h: 100, rgb: [40, 90, 200] }]))), driver, clock: fakeClock(), log: () => undefined, writePictures: copyPictures, platform: "ios" });
  assert.deepEqual(result.failures, []);
  const shots = Object.fromEntries(JSON.parse(readFileSync(path.join(canvasDir, "shots", "main", "manifest.json"), "utf8")).shots.map((one) => [one.screenId, one]));
  assert.ok(shots.orders.stamp?.decl, "the declaration's stamp");
  assert.ok(Object.keys(shots.orders.stamp.sources ?? {}).includes("Shop/OrdersView.swift"), JSON.stringify(shots.orders.stamp));
  assert.ok(!Object.keys(shots.orders.stamp.sources).includes("Shop/HomeView.swift"), "only what the frame is made of");

  const { deviceRetakes } = await import("../snap.mjs");
  assert.deepEqual(await deviceRetakes({ root, canvasDir, slug: "main" }), [], "nothing changed: nothing due");
  write(root, "Shop/OrdersView.swift", "struct OrdersView { let edited = true }\n");
  assert.deepEqual(await deviceRetakes({ root, canvasDir, slug: "main" }), ["orders"], "the edited file's frame, and only it");
});
