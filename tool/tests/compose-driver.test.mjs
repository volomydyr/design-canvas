/**
 * The compose driver (tool/drivers/compose.mjs) against a stand-in `adb` on a PATH that holds nothing else, and the canvas's
 * Android files inside the app (stubs/android/), read as text: the exact `content call` argument list of every request, a large
 * answer read with `run-as cat`, the recorded answers of the in-app provider turned into the driver's tree and into the shape
 * drawn-parts.mjs keeps (`drew`, `parts`, `copies`), and the constants the Kotlin side and the Node side must agree on.
 *
 * No Android SDK, emulator or app is needed. The recorded answers are hand-made in the provider's documented shape (Compose
 * semantics and inspection groups, in screen pixels on a 1080x2424 phone at density 2.625); recordings from a real app replace
 * them once the emulator runs one.
 *
 *   node --test tool/tests/compose-driver.test.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import { deviceFor } from "../device/index.mjs";
import { LAUNCH, MARKS } from "../drivers/contract.mjs";
import { checkDriver, openDriver } from "../drivers/index.mjs";
import { checkTree, findTarget, readTreeClaims } from "../drivers/tree.mjs";
import { fakeWorld, record } from "./fixtures/device-records/fake-world.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.resolve(HERE, "..", "..");
const STUBS = path.join(SKILL, "stubs", "android");

let compose;
let world;
const made = [];
before(async () => {
  compose = await import("../drivers/compose.mjs");
  world = fakeWorld();
});
after(() => {
  world?.done();
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const S = "emulator-5554";
const APP = "com.example.trips";
const URI = `content://${APP}.designcanvas`;
const devicesOne = { bin: "adb", args: ["devices"], stdoutFile: record("adb-devices-one.txt") };
const avdName = { bin: "adb", args: ["-s", S, "emu", "avd", "name"], stdoutFile: record("emu-avd-name-phone.txt") };
const avds = { bin: "emulator", args: ["-list-avds"], stdoutFile: record("emulator-list-avds.txt") };
const LISTING = 3;
/** The fixture app's launcher activity, as the emulator names it (`cmd package resolve-activity --brief`). */
const launcher = {
  bin: "adb",
  args: ["-s", S, "shell", "cmd", "package", "resolve-activity", "--brief", "-a", "android.intent.action.MAIN", "-c", "android.intent.category.LAUNCHER", "com.example.trips"],
  stdoutFile: record("resolve-activity-trips.txt"),
};
const android = () => deviceFor({ emulator: { app: APP, driver: "compose", device: S } }, "android", { env: world.env, pollMs: 1 });
const settings = { emulator: { app: APP, driver: "compose", device: S } };

/** What the provider prints through `content call`: the answer as base64url JSON in one Bundle key. */
const said = (answer) => `Result: Bundle[{answer=${Buffer.from(JSON.stringify(answer), "utf8").toString("base64url")}}]\n`;
/** A rule answering one provider method, whatever its argument. */
const answers = (method, answer, more = {}) => ({ bin: "adb", args: ["-s", S, "shell", "content", "call", "--uri", URI, "--method", method], prefix: true, stdout: said(answer), ...more });
/** The JSON a call carried in `--arg`, decoded. */
const argOf = (call) => {
  const at = call.args.indexOf("--arg");
  return at === -1 ? undefined : JSON.parse(Buffer.from(call.args[at + 1], "base64url").toString("utf8"));
};
const providerCalls = () => world.calls().filter((one) => one.args.includes("content"));

const scratch = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "canvas-compose-"));
  made.push(dir);
  return dir;
};

/* ------------------------------------------------------------------ recorded answers */

/**
 * The provider's `tree` answer on the trips screen with a Delete dialog open: Compose's merged semantics nodes per window, the
 * resumed activity's window first and every window above it after, in screen pixels.
 */
const RAW_TREE = {
  ok: true,
  density: 2.625,
  route: "trips",
  pinned: { state: "empty", known: true },
  windows: [
    { key: "r11", kind: "activity", title: null, bounds: [0, 0, 1080, 2424] },
    { key: "r22", kind: "dialog", title: "Delete trip?", bounds: [84, 840, 996, 1470] },
  ],
  nodes: [
    { id: 1, window: "r11", tag: null, role: null, text: ["Trips"], heading: true, bounds: [42, 147, 567, 231], actions: [], enabled: true },
    { id: 2, window: "r11", tag: "new-trip", role: "Button", text: ["New trip"], bounds: [756, 147, 1038, 242], actions: ["OnClick"], enabled: true },
    { id: 3, window: "r11", tag: "search", role: null, text: ["Search trips"], editable: "Lis", bounds: [42, 273, 1038, 420], actions: ["OnClick", "SetText", "RequestFocus", "OnImeAction"], enabled: true, focused: true },
    { id: 4, window: "r11", tag: "only-upcoming", role: "Switch", text: ["Only upcoming"], toggle: "On", bounds: [42, 441, 1038, 567], actions: ["OnClick"], enabled: true },
    { id: 5, window: "r11", tag: "trip-list", role: null, text: [], bounds: [0, 588, 1080, 2100], actions: ["ScrollBy"], enabled: true },
    { id: 6, window: "r11", tag: null, role: null, text: ["Lisbon", "3 days"], bounds: [42, 609, 1038, 777], actions: ["OnClick"], enabled: true },
    { id: 7, window: "r11", tag: null, role: null, contentDescription: ["Trip photo"], text: [], bounds: [42, 798, 210, 966], actions: [], enabled: true },
    { id: 8, window: "r11", tag: null, role: "Button", text: ["Archive"], bounds: [42, 2121, 504, 2247], actions: ["OnClick"], enabled: false },
    { id: 9, window: "r11", tag: null, role: "Tab", text: ["Settings"], bounds: [546, 2289, 1038, 2394], actions: ["OnClick"], enabled: true, selected: false },
    { id: 10, window: "r11", tag: null, role: "Checkbox", text: ["All trips"], toggle: "Indeterminate", bounds: [42, 1995, 504, 2100], actions: ["OnClick"], enabled: true },
    { id: 11, window: "r22", tag: null, role: null, text: ["Delete trip?"], heading: false, bounds: [126, 882, 954, 966], actions: [], enabled: true },
    { id: 12, window: "r22", tag: "confirm-delete", role: "Button", text: ["Delete"], bounds: [588, 1344, 954, 1449], actions: ["OnClick"], enabled: true },
    { id: 13, window: "r22", tag: null, role: "Button", text: ["Cancel"], bounds: [126, 1344, 546, 1449], actions: ["OnClick"], enabled: true },
  ],
};

/** The node the driver makes of a raw one, with the fields every node has. */
const node = (fields) => ({ tag: null, value: null, hint: null, actions: [], enabled: true, selected: false, focused: false, surface: null, ...fields });

const TREE = {
  route: "/trips",
  surfaces: [{ role: "dialog", title: "Delete trip?" }],
  nodes: [
    node({ id: "r11:1", role: "heading", label: "Trips", box: { x: 16, y: 56, w: 200, h: 32 } }),
    node({ id: "r11:2", tag: "new-trip", role: "button", label: "New trip", box: { x: 288, y: 56, w: 107.4, h: 36.2 }, actions: ["tap"] }),
    node({ id: "r11:3", tag: "search", role: "textbox", label: "Search trips", value: "Lis", box: { x: 16, y: 104, w: 379.4, h: 56 }, actions: ["tap", "setText", "focus", "key"], focused: true }),
    node({ id: "r11:4", tag: "only-upcoming", role: "switch", label: "Only upcoming", value: "1", box: { x: 16, y: 168, w: 379.4, h: 48 }, actions: ["tap"] }),
    node({ id: "r11:5", tag: "trip-list", role: "list", label: "", box: { x: 0, y: 224, w: 411.4, h: 576 }, actions: ["scroll"] }),
    node({ id: "r11:6", role: "button", label: "Lisbon 3 days", box: { x: 16, y: 232, w: 379.4, h: 64 }, actions: ["tap"] }),
    node({ id: "r11:7", role: "image", label: "Trip photo", box: { x: 16, y: 304, w: 64, h: 64 } }),
    node({ id: "r11:8", role: "button", label: "Archive", box: { x: 16, y: 808, w: 176, h: 48 }, actions: ["tap"], enabled: false }),
    node({ id: "r11:9", role: "tab", label: "Settings", box: { x: 208, y: 872, w: 187.4, h: 40 }, actions: ["tap"] }),
    node({ id: "r11:10", role: "checkbox", label: "All trips", value: "mixed", box: { x: 16, y: 760, w: 176, h: 40 }, actions: ["tap"] }),
    node({ id: "r22:11", role: "text", label: "Delete trip?", box: { x: 48, y: 336, w: 315.4, h: 32 }, surface: 0 }),
    node({ id: "r22:12", tag: "confirm-delete", role: "button", label: "Delete", box: { x: 224, y: 512, w: 139.4, h: 40 }, actions: ["tap"], surface: 0 }),
    node({ id: "r22:13", role: "button", label: "Cancel", box: { x: 48, y: 512, w: 160, h: 40 }, actions: ["tap"], surface: 0 }),
    node({ id: "mark:pinned", tag: MARKS.pinned, role: "group", label: "", box: { x: 0, y: 0, w: 411.4, h: 923.4 } }),
  ],
};

/**
 * The provider's `drew` answer on the trips screen: Compose's inspection groups in pre-order (parents first), each with its name,
 * the file and line it was called from, its box in screen pixels and the parameters it was handed.
 */
const RAW_DREW = {
  ok: true,
  inspection: true,
  density: 2.625,
  groups: [
    { id: 0, parent: null, name: "TripsScreen", file: "MainActivity.kt", line: 30, box: [0, 0, 1050, 2100], params: [{ name: "trips", kind: "object", type: "java.util.List" }] },
    { id: 1, parent: 0, name: "Scaffold", file: "TripsScreen.kt", line: 20, box: [0, 0, 1050, 2100], params: [] },
    { id: 2, parent: 1, name: null, file: "TripsScreen.kt", line: 21, box: [0, 0, 1050, 2100], params: [] },
    { id: 3, parent: 2, name: "Column", file: "TripsScreen.kt", line: 22, box: [0, 0, 1050, 2100], params: [] },
    { id: 4, parent: 3, name: "AppButton", file: "TripsScreen.kt", line: 24, box: [756, 147, 1038, 242], params: [
      { name: "text", kind: "string", value: "New trip" },
      { name: "variant", kind: "enum", type: "com.example.trips.ui.ButtonVariant", value: "Primary" },
      { name: "onClick", kind: "lambda" },
      { name: "enabled", kind: "boolean", value: true, default: true },
    ] },
    { id: 5, parent: 4, name: "Button", file: "AppButton.kt", line: 12, box: [756, 147, 1038, 242], params: [{ name: "onClick", kind: "lambda" }] },
    { id: 6, parent: 5, name: "Surface", file: "Button.kt", line: 118, box: [756, 147, 1038, 242], params: [] },
    { id: 7, parent: 5, name: "Text", file: "AppButton.kt", line: 13, box: [800, 168, 990, 220], params: [{ name: "text", kind: "string", value: "New trip" }] },
    { id: 8, parent: 3, name: "Button", file: "TripsScreen.kt", line: 30, box: [42, 2016, 504, 2100], params: [{ name: "onClick", kind: "lambda" }] },
    { id: 9, parent: 8, name: "Text", file: "TripsScreen.kt", line: 31, box: [84, 2037, 462, 2079], params: [{ name: "text", kind: "string", value: "Export" }] },
    { id: 10, parent: 3, name: "StatusBadge", file: "TripsScreen.kt", line: 40, box: [42, 609, 210, 651], params: [
      { name: "tone", kind: "enum", type: "com.example.trips.ui.Tone", value: "Warning" },
      { name: "text", kind: "string", value: "Soon" },
    ] },
    { id: 11, parent: 3, name: "StatusBadge", file: "TripsScreen.kt", line: 40, box: [42, 819, 210, 861], params: [
      { name: "tone", kind: "enum", type: "com.example.trips.ui.Tone", value: "Warning" },
      { name: "text", kind: "string", value: "Soon" },
    ] },
    { id: 12, parent: 3, name: "StatusBadge", file: "TripsScreen.kt", line: 40, box: [0, 0, 0, 0], params: [] },
    { id: 13, parent: 3, name: "remember", file: "TripsScreen.kt", line: 23, box: [0, 0, 1050, 2100], params: [] },
  ],
};

/** A Kotlin project holding the three composables the recorded screen draws, and a private helper that is no part. */
function kotlinProject() {
  const root = scratch();
  const src = path.join(root, "app", "src", "main", "java", "com", "example", "trips");
  mkdirSync(path.join(src, "ui"), { recursive: true });
  mkdirSync(path.join(root, "app", "build", "generated"), { recursive: true });
  writeFileSync(
    path.join(src, "TripsScreen.kt"),
    "package com.example.trips\n\n@Composable\nfun TripsScreen(trips: List<Trip>) {\n  Scaffold { Column { AppButton(\"New trip\", ButtonVariant.Primary) {} } }\n}\n\n@Composable\nprivate fun Helper() {}\n",
  );
  writeFileSync(path.join(src, "ui", "AppButton.kt"), "package com.example.trips.ui\n\n@Composable\nfun AppButton(text: String, variant: ButtonVariant, onClick: () -> Unit) {}\n");
  writeFileSync(path.join(src, "ui", "StatusBadge.kt"), "package com.example.trips.ui\n\n@Composable internal fun StatusBadge(tone: Tone, text: String) {}\n");
  writeFileSync(path.join(src, "MainActivity.kt"), "package com.example.trips\n\nclass MainActivity : ComponentActivity()\n");
  /* A build output is never read as the project's code. */
  writeFileSync(path.join(root, "app", "build", "generated", "Copy.kt"), "@Composable\nfun AppButton() {}\n");
  return root;
}
const FILES = {
  TripsScreen: "app/src/main/java/com/example/trips/TripsScreen.kt",
  AppButton: "app/src/main/java/com/example/trips/ui/AppButton.kt",
  StatusBadge: "app/src/main/java/com/example/trips/ui/StatusBadge.kt",
};

/* ------------------------------------------------------------------ the request channel */

test("a request is one content call to the app's own authority, its argument base64url JSON: one shell word, never split", () => {
  assert.deepEqual(compose.callArgs(APP, "tree"), ["shell", "content", "call", "--uri", URI, "--method", "tree"]);
  const args = compose.callArgs(APP, "act", { id: "r11:3", action: "setText", text: "Café & 'tea' $HOME" });
  assert.deepEqual(args.slice(0, 7), ["shell", "content", "call", "--uri", URI, "--method", "act"]);
  assert.equal(args[7], "--arg");
  assert.match(args[8], /^[A-Za-z0-9_-]+$/, "nothing the phone's shell would read");
  assert.deepEqual(JSON.parse(Buffer.from(args[8], "base64url").toString("utf8")), { id: "r11:3", action: "setText", text: "Café & 'tea' $HOME" });
  assert.throws(() => compose.callArgs(APP, "rm"), /no method "rm"/);
  assert.throws(() => compose.callArgs("com.example; reboot", "tree"), /not a package name/);
});

test("the provider's printed answer is read from its Bundle; a large one names a file in the app's cache, read with run-as cat", () => {
  assert.deepEqual(compose.readCallOutput({ ok: true, stdout: said({ ok: true, n: 1 }), stderr: "" }), { ok: true, answer: { ok: true, n: 1 } });
  assert.deepEqual(compose.readCallOutput({ ok: true, stdout: "Result: Bundle[{file=tree.b64}]\n", stderr: "" }), { ok: true, file: "tree.b64" });
  assert.deepEqual(compose.readArgs(APP, "tree.b64"), ["exec-out", "run-as", APP, "cat", "cache/designcanvas/tree.b64"]);
  assert.throws(() => compose.readArgs(APP, "../../databases/app.db"), /not an answer file/);
  const missing = compose.readCallOutput({
    ok: true,
    stdout: "",
    stderr: `Error while accessing provider:${APP}.designcanvas\njava.lang.IllegalArgumentException: Unknown authority ${APP}.designcanvas\n\tat android.os.Parcel.x(Parcel.java:1)\n`,
  });
  assert.equal(missing.ok, false);
  assert.match(missing.why, /Unknown authority com\.example\.trips\.designcanvas/);
  assert.match(missing.why, /debug build/);
  const none = compose.readCallOutput({ ok: true, stdout: "Result: null\n", stderr: "" });
  assert.equal(none.ok, false);
  assert.match(none.why, /answered nothing/);
});

test("prepare asks the app's provider who it is; another protocol or no provider is refused with what to do", async () => {
  world.script([devicesOne, avdName, avds, answers("hello", { ok: true, protocol: compose.PROTOCOL, app: APP, inspection: true, okhttp: false })]);
  const driver = await compose.createDriver({ device: android(), settings });
  const ready = await driver.prepare();
  assert.equal(ready.rebuilt, false);
  assert.equal(typeof driver.drew, "function", "inspection answers, so the parts each screen drew are read from the app");
  assert.deepEqual(world.lines().slice(LISTING), [`adb -s ${S} shell content call --uri ${URI} --method hello`]);

  world.script([devicesOne, avdName, avds, answers("hello", { ok: true, protocol: compose.PROTOCOL + 1, app: APP, inspection: true })]);
  await assert.rejects(
    (async () => {
      const other = await compose.createDriver({ device: android(), settings });
      await other.prepare();
    })(),
    /protocol/,
  );

  world.script([devicesOne, avdName, avds, { bin: "adb", args: ["-s", S, "shell", "content", "call"], prefix: true, stderr: `Error while accessing provider:${APP}.designcanvas\njava.lang.IllegalArgumentException: Unknown authority ${APP}.designcanvas\n` }]);
  const bare = await compose.createDriver({ device: android(), settings });
  await assert.rejects(() => bare.prepare(), /Unknown authority/);
});

test("the riskiest part's fallback: an app whose inspection tables do not answer has no drew, so the capture reads pictures", async () => {
  world.script([devicesOne, avdName, avds, answers("hello", { ok: true, protocol: compose.PROTOCOL, app: APP, inspection: false, inspectionWhy: "no composition data on the root views" })]);
  const driver = await compose.createDriver({ device: android(), settings });
  assert.equal(typeof driver.drew, "function");
  const ready = await driver.prepare();
  assert.equal(driver.drew, undefined, "capture-device reads the Design System's resting looks when a driver has no drew");
  assert.match(ready.why, /pictures/);
  assert.match(ready.why, /no composition data on the root views/);
  checkDriver(driver, "compose");
});

/* ------------------------------------------------------------------ open */

test("a screen opens fresh at its address: am start -S with the address, press and network extras, then the app says it holds it", async () => {
  const address = "/trips?canvas=empty";
  const network = [{ answer: "/api/trips", data: [] }];
  const resolve = ["-s", S, "shell", "cmd", "package", "resolve-activity", "--brief", "-a", "android.intent.action.MAIN", "-c", "android.intent.category.LAUNCHER", APP];
  world.script([devicesOne, avdName, avds, { bin: "adb", args: resolve, stdoutFile: record("resolve-activity-trips.txt") }, answers("where", { ok: true, address, press: "4", applied: true, route: "/trips" })]);
  const driver = await compose.createDriver({ device: android(), settings });
  const opened = await driver.open({ address, network, press: 4, fresh: true });
  assert.deepEqual(opened, { ok: true });
  const lines = world.lines().slice(LISTING);
  assert.equal(lines[0], `adb ${resolve.join(" ")}`);
  assert.equal(
    lines[1],
    `adb -s ${S} shell am start -W -S -n ${APP}/.MainActivity --es ${LAUNCH.android.address} '/trips?canvas=empty' --es ${LAUNCH.android.press} 4 --es ${LAUNCH.android.network} '[{"answer":"/api/trips","data":[]}]'`,
  );
  assert.equal(lines[2], `adb -s ${S} shell content call --uri ${URI} --method where`);
  assert.equal(lines.length, 3);
});

test("an app that started without taking the address is a failed open, never a picture of the wrong screen", async () => {
  world.script([devicesOne, avdName, avds, launcher, answers("where", { ok: true, address: null, applied: false })]);
  const driver = await compose.createDriver({ device: android(), settings });
  const opened = await driver.open({ address: "/trips", fresh: true });
  assert.equal(opened.ok, false);
  assert.match(opened.why, /did not take the address \/trips/);

  world.script([devicesOne, avdName, avds, launcher, answers("where", { ok: false, why: "no option drafts/header/2-compact in the registry" })]);
  const unknown = await (await compose.createDriver({ device: android(), settings })).open({ address: "/trips?explore=drafts/header/2-compact&state=default" });
  assert.deepEqual(unknown, { ok: false, why: "no option drafts/header/2-compact in the registry" });

  world.script([devicesOne, avdName, avds]);
  const bad = await (await compose.createDriver({ device: android(), settings })).open({ address: "trips" });
  assert.equal(bad.ok, false);
  assert.match(bad.why, /starting with \//);
  assert.deepEqual(world.lines().slice(LISTING), [], "a refused address runs nothing on the phone");
});

test("an option page and the Design System open through the canvas's own door: the app stopped, then its designcanvas link", async () => {
  world.script([devicesOne, avdName, avds, answers("where", { ok: true, address: "/design-canvas/system/button,badge", applied: true })]);
  const driver = await compose.createDriver({ device: android(), settings });
  assert.deepEqual(await driver.open({ address: "/design-canvas/system/button,badge", press: 2 }), { ok: true });
  const link = compose.doorLink(APP, { address: "/design-canvas/system/button,badge", press: 2 });
  assert.equal(link, `designcanvas://${APP}/open?address=%2Fdesign-canvas%2Fsystem%2Fbutton%2Cbadge&press=2`);
  assert.deepEqual(world.lines().slice(LISTING), [
    `adb -s ${S} shell am force-stop ${APP}`,
    `adb -s ${S} shell am start -W -a android.intent.action.VIEW -d '${link}' -p ${APP}`,
    `adb -s ${S} shell content call --uri ${URI} --method where`,
  ]);
  const withRules = compose.doorLink(APP, { address: "/design-canvas/explore/drafts/header/1-tall?state=empty", network: [{ hold: "/api/x" }] });
  const network = new URL(withRules).searchParams.get("network");
  assert.deepEqual(JSON.parse(Buffer.from(network, "base64url").toString("utf8")), [{ hold: "/api/x" }]);
});

/* ------------------------------------------------------------------ the tree */

test("the recorded semantics become the driver's tree: dp boxes, the web's role words, actions, surfaces, and the pinned mark", () => {
  const tree = compose.composeTree(RAW_TREE);
  assert.deepEqual(checkTree(tree), []);
  assert.deepEqual(tree, TREE);
  /* The same reading every other device driver's tree gets. */
  const claims = readTreeClaims(tree, { claims: ["Delete", "Trips"], selector: "[data-canvas-pinned]" });
  assert.equal(claims.seen.has("Delete"), true);
  assert.equal(claims.covered.has("Trips"), true, "words behind the dialog are covered, as on the web");
  assert.equal(claims.selector, true);
  assert.equal(findTarget(tree, { name: "Cancel" }).node.id, "r22:13");
});

test("an unknown pinned state carries the unknown mark; no pin carries none; a route keeps its leading slash", () => {
  const unknown = compose.composeTree({ ...RAW_TREE, route: "/trips/{id}", pinned: { state: "nope", known: false } });
  assert.equal(unknown.nodes.at(-1).tag, MARKS.pinnedUnknown);
  assert.equal(unknown.route, "/trips/{id}");
  const none = compose.composeTree({ ...RAW_TREE, route: null, pinned: null });
  assert.equal(none.nodes.some((one) => one.id.startsWith("mark:")), false);
  assert.equal(none.route, null);
  assert.throws(() => compose.composeTree({ ok: false, why: "no Compose root is showing" }), /no Compose root is showing/);
});

test("tree, act and idle each make one content call; act sends the node's id and nothing else of it", async () => {
  world.script([
    devicesOne,
    avdName,
    avds,
    answers("tree", RAW_TREE),
    answers("act", { ok: true }),
    answers("idle", { ok: true, idle: false }),
  ]);
  const driver = await compose.createDriver({ device: android(), settings });
  const tree = await driver.tree();
  assert.deepEqual(tree, TREE);
  const field = tree.nodes.find((one) => one.tag === "search");
  assert.deepEqual(await driver.act({ node: field, action: "setText", text: "Porto" }), { ok: true });
  assert.deepEqual(await driver.act({ action: "key", text: "Enter" }), { ok: true });
  assert.deepEqual(await driver.idle({ ms: 1500 }), { ok: true });
  const sent = providerCalls().map((one) => [one.args[one.args.indexOf("--method") + 1], argOf(one)]);
  assert.deepEqual(sent, [
    ["tree", undefined],
    ["act", { id: "r11:3", action: "setText", text: "Porto" }],
    ["act", { action: "key", text: "Enter" }],
    ["idle", { ms: 1500 }],
  ]);
  const refused = await driver.act({ node: field, action: "swipe" });
  assert.equal(refused.ok, false);
  assert.match(refused.why, /tap, setText, key, scroll, focus/);
  assert.equal(providerCalls().length, 4, "an action the interface does not have never reaches the app");
});

test("a refusal from the app comes back in its words; a large tree is read from the app's cache with run-as cat", async () => {
  const encoded = Buffer.from(JSON.stringify(RAW_TREE), "utf8").toString("base64url");
  const file = path.join(world.dir, "tree.b64");
  writeFileSync(file, `${encoded}\n`);
  world.script([
    devicesOne,
    avdName,
    avds,
    answers("act", { ok: false, why: "button \"Archive\" is disabled" }),
    { bin: "adb", args: ["-s", S, "shell", "content", "call", "--uri", URI, "--method", "tree"], stdout: "Result: Bundle[{file=tree.b64}]\n" },
    { bin: "adb", args: ["-s", S, "exec-out", "run-as", APP, "cat", "cache/designcanvas/tree.b64"], stdoutFile: file },
  ]);
  const driver = await compose.createDriver({ device: android(), settings });
  assert.deepEqual(await driver.act({ node: { id: "r11:8" }, action: "tap" }), { ok: false, why: "button \"Archive\" is disabled" });
  assert.deepEqual(await driver.tree(), TREE);
  assert.deepEqual(world.lines().slice(LISTING + 1), [
    `adb -s ${S} shell content call --uri ${URI} --method tree`,
    `adb -s ${S} exec-out run-as ${APP} cat cache/designcanvas/tree.b64`,
  ]);
});

/* ------------------------------------------------------------------ drew */

test("the recorded inspection groups become drawn-parts' drew: project parts by file, library parts written by project code", () => {
  const names = { fileOf: { TripsScreen: [FILES.TripsScreen], AppButton: [FILES.AppButton], StatusBadge: [FILES.StatusBadge] } };
  const drawn = compose.composeDrew(RAW_DREW, { names });
  assert.deepEqual(Object.keys(drawn), ["drew"], "no parts or copies before a Design System exists");
  assert.deepEqual(drawn.drew, {
    TripsScreen: { file: FILES.TripsScreen, boxes: [{ x: 0, y: 0, w: 400, h: 800 }] },
    Scaffold: { lib: true, by: ["TripsScreen"], boxes: [{ x: 0, y: 0, w: 400, h: 800, in: "TripsScreen" }] },
    AppButton: {
      file: FILES.AppButton,
      by: ["TripsScreen"],
      boxes: [{ x: 288, y: 56, w: 107, h: 36 }],
      v: [{ p: { text: "New trip", variant: { $enum: "com.example.trips.ui.ButtonVariant.Primary" } }, n: 1, b: { x: 288, y: 56, w: 107, h: 36 } }],
    },
    Button: {
      lib: true,
      by: ["AppButton", "TripsScreen"],
      boxes: [{ x: 288, y: 56, w: 107, h: 36, in: "AppButton" }, { x: 16, y: 768, w: 176, h: 32 }],
      v: [{ c: ["New trip"], n: 1, b: { x: 288, y: 56, w: 107, h: 36 }, in: "AppButton" }, { c: ["Export"], n: 1, b: { x: 16, y: 768, w: 176, h: 32 } }],
    },
    StatusBadge: {
      file: FILES.StatusBadge,
      by: ["TripsScreen"],
      boxes: [{ x: 16, y: 232, w: 64, h: 16 }, { x: 16, y: 312, w: 64, h: 16 }],
      v: [{ p: { tone: { $enum: "com.example.trips.ui.Tone.Warning" }, text: "Soon" }, n: 2, b: { x: 16, y: 232, w: 64, h: 16 } }],
    },
  });
});

test("with a Design System, the parts on screen and the raw Material controls screen code drew by hand where a part does that job", () => {
  const names = {
    fileOf: { TripsScreen: [FILES.TripsScreen], AppButton: [FILES.AppButton], StatusBadge: [FILES.StatusBadge] },
    parts: { AppButton: ["button"], StatusBadge: ["badge"] },
    jobs: { button: "button", badge: "pill or badge" },
  };
  const drawn = compose.composeDrew(RAW_DREW, { names });
  assert.deepEqual(drawn.parts, { button: [{ x: 288, y: 56, w: 107, h: 36 }], badge: [{ x: 16, y: 232, w: 64, h: 16 }, { x: 16, y: 312, w: 64, h: 16 }] });
  /* The Button inside AppButton is how the button part is built; the one the screen wrote itself is a copy. */
  assert.deepEqual(drawn.copies, { button: [{ x: 16, y: 768, w: 176, h: 32, by: "TripsScreen" }] });
});

test("with no names handed in, the project's composables are read from its Kotlin files (build output and private ones left out)", async () => {
  const root = kotlinProject();
  assert.deepEqual(compose.kotlinComposables(root), { TripsScreen: [FILES.TripsScreen], AppButton: [FILES.AppButton], StatusBadge: [FILES.StatusBadge] });
  world.script([devicesOne, avdName, avds, answers("drew", RAW_DREW)]);
  const driver = await compose.createDriver({ device: android(), settings, root });
  const drawn = await driver.drew();
  assert.deepEqual(Object.keys(drawn.drew), ["TripsScreen", "Scaffold", "AppButton", "Button", "StatusBadge"]);
  assert.equal(drawn.drew.AppButton.file, FILES.AppButton);
  world.script([devicesOne, avdName, avds, answers("drew", { ok: true, inspection: false, why: "no composition data" })]);
  assert.equal(await driver.drew(), null, "a screen whose tables do not answer is left to the pictures");
});

/* ------------------------------------------------------------------ the driver interface */

test("the compose driver is opened by name like every driver, and refuses to start with no package or off Android", async () => {
  world.script([devicesOne, avdName, avds]);
  const driver = await openDriver({ platform: "android", root: scratch(), settings, device: android() });
  assert.equal(driver.name, "compose");
  assert.equal(driver.appId, APP);
  for (const method of ["prepare", "open", "tree", "act", "idle", "close", "drew"]) assert.equal(typeof driver[method], "function", method);
  assert.equal(driver.renderPart, undefined, "the specimen is photographed and cut, as the plan says for Compose");
  await assert.rejects(() => compose.createDriver({ device: android(), settings: { emulator: { driver: "compose" } } }), /"emulator": \{ "app": "com\.example\.app" \}/);
  const iphone = deviceFor({ simulator: { device: "booted" } }, "ios", { env: world.env });
  await assert.rejects(() => compose.createDriver({ device: iphone, settings }), /Android emulator/);
});

/* ------------------------------------------------------------------ the files inside the app */

const walk = (dir) => readdirSync(dir).flatMap((name) => (statSync(path.join(dir, name)).isDirectory() ? walk(path.join(dir, name)) : [path.join(dir, name)]));
const stub = (rel) => readFileSync(path.join(STUBS, rel), "utf8");

test("every Android file the install copies is listed once with where it goes, and nothing else sits in stubs/android", () => {
  const listed = compose.ANDROID_STUBS.map((one) => one.from).sort();
  const there = walk(STUBS).map((file) => path.relative(STUBS, file)).sort();
  assert.deepEqual(listed, there);
  for (const one of compose.ANDROID_STUBS) {
    assert.match(one.to, /^src\/debug\/(AndroidManifest\.xml|java\/designcanvas\/\w+\.kt)$/, `${one.from} goes into the debug source set`);
    if (one.from.startsWith("okhttp/")) assert.equal(one.when, "okhttp", "the interceptor only for an app that uses OkHttp");
    else assert.equal(one.when, undefined, one.from);
  }
  for (const want of ["AndroidManifest.xml", "DesignCanvasProvider.kt", "CanvasState.kt", "CanvasSlot.kt", "SpecimenActivity.kt"])
    assert.ok(compose.ANDROID_STUBS.some((one) => one.to.endsWith(`/${want}`) || one.to.endsWith(want)), want);
});

test("the Kotlin side speaks the driver's protocol: authority, methods, answer folder, extras, door scheme, marks", () => {
  const kotlin = compose.ANDROID_STUBS.filter((one) => one.from.endsWith(".kt")).map((one) => [one.from, stub(one.from)]);
  const all = kotlin.map(([, text]) => text).join("\n");
  const provider = stub("designcanvas/DesignCanvasProvider.kt");
  assert.match(provider, new RegExp(`const val PROTOCOL = ${compose.PROTOCOL}\\b`));
  assert.match(provider, /const val AUTHORITY_SUFFIX = "\.designcanvas"/);
  assert.match(provider, /const val ANSWER_DIR = "designcanvas"/);
  for (const method of compose.METHODS) assert.match(provider, new RegExp(`"${method}" ->`), `the provider answers ${method}`);
  for (const extra of Object.values(LAUNCH.android)) assert.ok(all.includes(`"${extra}"`), `the app reads the ${extra} extra`);
  assert.ok(all.includes(`"${compose.DOOR_SCHEME}"`), "the door's scheme");
  assert.ok(all.includes(`"${MARKS.systemReady}"`) && all.includes('"canvas-cell:') && all.includes('"explore-state:'), "the marks");
  assert.ok(all.includes(`"${MARKS.pinned}"`) === false, "the pinned mark is the driver's own node, not a Compose tag");
  for (const [from, text] of kotlin) {
    assert.match(text, /^(\/\*[\s\S]*?\*\/\s*)?package designcanvas\n/, `${from} is in the designcanvas package`);
    assert.match(text, /DELETE WITH: the design-canvas\/ folder/, `${from} says what removes it`);
    if (!from.startsWith("okhttp/")) assert.doesNotMatch(text, /okhttp3/, `${from} compiles in an app without OkHttp`);
  }
});

test("the debug manifest declares the provider on the app's own authority and the specimen door, for debug builds only", () => {
  const manifest = stub("AndroidManifest.xml");
  assert.match(manifest, /android:authorities="\$\{applicationId\}\.designcanvas"/);
  assert.match(manifest, /android:name="designcanvas\.DesignCanvasProvider"[\s\S]*?android:exported="true"/);
  assert.match(manifest, /android:name="designcanvas\.SpecimenActivity"/);
  assert.match(manifest, new RegExp(`<data android:scheme="${compose.DOOR_SCHEME}"`));
  assert.match(manifest, /design-canvas:local/, "an existing debug manifest takes the same lines as one marked block");
});
