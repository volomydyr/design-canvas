/**
 * Tests for the uiautomator driver (`drivers/uiautomator.mjs`): an Android app read through `uiautomator dump` and pressed through
 * `adb shell input`, with nothing added to the app.
 *
 *   node --test tool/tests/uiautomator.test.mjs
 *
 * The dumps under fixtures/device-records/uiautomator/ are real: `adb exec-out uiautomator dump /dev/tty` on the canvas-phone AVD
 * (Android 16, API 36, 1080x2424 pixels at density 420, so 2.625 pixels per dp), each file the command's output byte for byte,
 * the "UI hierchary dumped to" line included. settings.xml is the Settings home (rows that are clickable layouts around two
 * texts, a node whose clipped bounds come back upside down); search-empty.xml and search-typed.xml the settings search field
 * empty (it reports its hint as its text) and after `input text wi%sfi`; dialog.xml a system dialog, a window smaller than the
 * screen; timer.xml the Clock app's running timer (buttons named only by a content description); launcher.xml the home screen.
 * The same running timer, dumped again, answered `ERROR: could not get idle state.` on stdout with exit code 0 after 12 seconds:
 * that answer is kept here as text, since it is not XML.
 *
 * The driver's commands run through the real device layer against a stand-in adb (fixtures/device-records/fake-world.mjs), so
 * every argument list is checked exactly and no emulator is needed.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import { deviceFor } from "../device/index.mjs";
import { runDeviceSteps } from "../device-steps.mjs";
import { checkDriver, openDriver } from "../drivers/index.mjs";
import { fakeClock } from "../drivers/fake.mjs";
import { checkTree, findTarget, isShowing, surfaceText } from "../drivers/tree.mjs";
import { actCommands, createDriver, inputTextChunks, keyCodeOf, parseDump, readDump, roleOf } from "../drivers/uiautomator.mjs";
import { fakeWorld, record } from "./fixtures/device-records/fake-world.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DUMPS = path.join(HERE, "fixtures", "device-records", "uiautomator");
const dumpFile = (name) => path.join(DUMPS, `${name}.xml`);
const dumpText = (name) => readFileSync(dumpFile(name), "utf8");
const SCALE = 420 / 160;
const SCREEN = { w: 1080, h: 2424 };
const treeOf = (name) => parseDump(readDump(dumpText(name)).xml, { scale: SCALE, screen: SCREEN });
const byLabel = (tree, label) => tree.nodes.find((node) => node.label === label);

/** Recorded on the running timer: the whole of stdout, exit code 0. */
const NOT_IDLE = "ERROR: could not get idle state.\n";
const NO_ROOT = "ERROR: null root node returned by UiTestAutomationBridge.\n";

/* ------------------------------------------------------------------ reading a dump */

test("a dump's XML is cut from the command's output; the two failures it prints are told apart", () => {
  const read = readDump(dumpText("settings"));
  assert.equal(read.ok, true);
  assert.ok(read.xml.startsWith("<?xml"));
  assert.ok(read.xml.endsWith("</hierarchy>"), "the trailing 'UI hierchary dumped to' line is not part of the XML");

  const busy = readDump(NOT_IDLE);
  assert.equal(busy.ok, false);
  assert.equal(busy.code, "not-idle");
  assert.match(busy.why, /never stayed still/);

  assert.equal(readDump(NO_ROOT).code, "no-root");
  const other = readDump("", "error: device offline\n");
  assert.deepEqual([other.ok, other.code, other.why], [false, "failed", "uiautomator dump failed: error: device offline"]);
});

test("every recorded dump parses into the tree shape a driver answers", () => {
  for (const name of ["settings", "search-empty", "search-typed", "dialog", "timer", "launcher"]) {
    const tree = treeOf(name);
    assert.deepEqual(checkTree(tree), [], name);
    assert.equal(tree.route, null, "uiautomator knows no route");
    assert.ok(tree.nodes.length > 10, name);
    assert.equal(new Set(tree.nodes.map((node) => node.id)).size, tree.nodes.length, `${name}: ids are unique`);
  }
});

test("bounds in pixels become a box in dp (density 420 is 2.625 pixels per dp), two decimals", () => {
  const tree = treeOf("settings");
  const row = byLabel(tree, "Network & internet Mobile, Wi‑Fi, hotspot");
  assert.ok(row, "a clickable row with no words of its own is named by the words inside it, as the web names a link");
  assert.deepEqual(row.box, { x: 0, y: 244.57, w: 411.43, h: 78.48 }, "[0,642][1080,848]");
  assert.equal(row.role, "button");
  assert.deepEqual(row.actions, ["tap", "focus"]);
  const title = byLabel(tree, "Network & internet");
  assert.equal(title.role, "text", "the row's title stays a text of its own, and &amp; is decoded");
  assert.deepEqual(title.box, { x: 80, y: 260.57, w: 166.1, h: 27.05 }, "[210,684][646,755]");
});

test("a node whose clipped bounds come back upside down has zero size, so it is not showing", () => {
  const tree = treeOf("settings");
  assert.match(dumpText("settings"), /bounds="\[210,2416\]\[392,2361\]"/, "the recording holds the inverted bounds");
  const clipped = tree.nodes.filter((node) => node.box.h === 0);
  assert.ok(clipped.length >= 3);
  for (const node of clipped) assert.equal(isShowing(tree, node), false);
});

test("a test id is the resource id without its package's prefix; a Compose testTag (no prefix) stays whole", () => {
  const tree = treeOf("settings");
  const bar = tree.nodes.find((node) => node.tag === "search_action_bar");
  assert.ok(bar, "com.android.settings:id/search_action_bar");
  assert.equal(bar.label, "Search Settings");
  assert.equal(bar.role, "button");
  const tagged = parseDump(
    '<?xml version="1.0"?><hierarchy rotation="0"><node index="0" text="Pay" resource-id="pay-button" class="android.view.View" package="com.example" content-desc="" checkable="false" checked="false" clickable="true" enabled="true" focusable="true" focused="false" scrollable="false" long-clickable="false" password="false" selected="false" bounds="[0,0][1080,2424]" /></hierarchy>',
    { scale: SCALE, screen: SCREEN },
  );
  assert.equal(tagged.nodes[0].tag, "pay-button");
  assert.match(dumpText("settings"), /<node index="0" text="" resource-id="" class="android.widget.FrameLayout"/);
  assert.equal(tree.nodes[0].tag, null, "an empty resource id is no tag");
  assert.equal(byLabel(tree, "Network & internet").tag, "title", "android:id/title");
});

test("roles come from the class, then from what the node can do", () => {
  const node = (cls, more = {}) => ({ class: cls, clickable: false, checkable: false, scrollable: false, password: false, ...more });
  assert.equal(roleOf(node("android.widget.Button")), "button");
  assert.equal(roleOf(node("com.google.android.material.button.MaterialButton")), "button");
  assert.equal(roleOf(node("android.widget.ImageButton")), "button");
  assert.equal(roleOf(node("android.widget.CheckBox")), "checkbox");
  assert.equal(roleOf(node("android.widget.RadioButton")), "radio");
  assert.equal(roleOf(node("android.widget.Switch")), "switch");
  assert.equal(roleOf(node("androidx.appcompat.widget.SwitchCompat")), "switch");
  assert.equal(roleOf(node("android.widget.ToggleButton")), "switch");
  assert.equal(roleOf(node("android.widget.EditText")), "textbox");
  assert.equal(roleOf(node("android.widget.EditText", { hint: "Search settings" })), "searchbox");
  assert.equal(roleOf(node("android.widget.Spinner")), "combobox");
  assert.equal(roleOf(node("android.widget.TextView")), "text");
  assert.equal(roleOf(node("android.widget.TextView", { clickable: true })), "button", "a launcher icon is a clickable text");
  assert.equal(roleOf(node("android.widget.ImageView")), "image");
  assert.equal(roleOf(node("android.widget.ImageView", { clickable: true })), "button");
  assert.equal(roleOf(node("androidx.recyclerview.widget.RecyclerView")), "list");
  assert.equal(roleOf(node("android.widget.FrameLayout", { scrollable: true })), "list");
  assert.equal(roleOf(node("android.widget.LinearLayout", { clickable: true })), "button");
  assert.equal(roleOf(node("android.view.View", { checkable: true, clickable: true })), "checkbox");
  assert.equal(roleOf(node("android.widget.LinearLayout")), "group");
});

test("a field: its text is the value, an empty field's hint is not, and it can be typed into", () => {
  const empty = treeOf("search-empty").nodes.find((node) => node.role === "searchbox");
  assert.equal(empty.hint, "Search settings");
  assert.equal(empty.value, "", "an empty EditText reports its hint as its text");
  assert.equal(empty.focused, true);
  assert.deepEqual(empty.actions, ["tap", "setText", "key", "focus"]);
  const typed = treeOf("search-typed").nodes.find((node) => node.role === "searchbox");
  assert.equal(typed.value, "wi fi", "`input text wi%sfi` typed a space");
  assert.equal(typed.label, "");
  const found = findTarget(treeOf("search-empty"), { name: "Search settings", kind: "field" });
  assert.equal(found.node?.id, empty.id, "fill finds the field by its placeholder, as on the web");
});

test("a content description names a node; the words it prints stay readable as its value", () => {
  const tree = treeOf("timer");
  const pause = byLabel(tree, "Pause");
  assert.deepEqual([pause.role, pause.value, pause.actions], ["button", null, ["tap", "focus"]]);
  const add = byLabel(tree, "Add 1 minute");
  assert.deepEqual([add.role, add.value], ["button", "+1:00"]);
  const left = byLabel(tree, "9 minutes 45 seconds remaining");
  assert.deepEqual([left.role, left.value], ["text", "9:45"]);
  const words = surfaceText(tree);
  for (const printed of ["Timer", "9:45", "+1:00", "Pause"]) assert.ok(words.includes(printed), printed);
  const launcher = treeOf("launcher");
  const gmail = byLabel(launcher, "Gmail");
  assert.deepEqual([gmail.role, gmail.value], ["button", null], "text equal to the description is not repeated");
});

test("a window smaller than the screen is a dialog, titled by its alert title; with the screen unknown it is not guessed", () => {
  const tree = treeOf("dialog");
  assert.deepEqual(tree.surfaces, [{ role: "dialog", title: "Messages isn't responding" }]);
  assert.ok(tree.nodes.every((node) => node.surface === 0));
  assert.equal(findTarget(tree, { name: "Wait" }).node?.role, "button");
  assert.match(surfaceText(tree), /Messages isn't responding\nClose app\nWait/);
  assert.deepEqual(treeOf("settings").surfaces, [], "a full-screen window is the screen");
  const unknown = parseDump(readDump(dumpText("dialog")).xml, { scale: SCALE });
  assert.deepEqual(unknown.surfaces, []);
});

test("a bottom sheet inside a full-screen window is a sheet, and only its own nodes sit on it", () => {
  const sheet = parseDump(
    [
      '<?xml version="1.0"?><hierarchy rotation="0">',
      '<node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="com.example" content-desc="" clickable="false" bounds="[0,0][1080,2424]">',
      '<node index="0" text="" resource-id="com.example:id/touch_outside" class="android.view.View" package="com.example" content-desc="" clickable="true" bounds="[0,0][1080,2424]" />',
      '<node index="1" text="" resource-id="com.example:id/design_bottom_sheet" class="android.widget.FrameLayout" package="com.example" content-desc="" clickable="false" bounds="[0,1400][1080,2424]">',
      '<node index="0" text="Filter" resource-id="" class="android.widget.TextView" package="com.example" content-desc="" clickable="false" bounds="[42,1450][400,1520]" />',
      '<node index="1" text="Apply" resource-id="" class="android.widget.Button" package="com.example" content-desc="" clickable="true" bounds="[42,2200][500,2330]" />',
      "</node></node></hierarchy>",
    ].join(""),
    { scale: SCALE, screen: SCREEN },
  );
  assert.deepEqual(sheet.surfaces, [{ role: "sheet", title: "Filter" }]);
  assert.equal(byLabel(sheet, "Apply").surface, 0);
  assert.equal(byLabel(sheet, "Filter").surface, 0);
  assert.equal(sheet.nodes[0].surface, null, "the window's root is the screen behind the sheet");
});

test("XML entities in words are decoded", () => {
  const one = parseDump(
    '<?xml version="1.0"?><hierarchy rotation="0"><node index="0" text="A &amp; B &lt;3&gt; &quot;q&quot; it&apos;s&#10;two &#x263A;" resource-id="" class="android.widget.TextView" package="p" content-desc="" bounds="[0,0][10,10]" /></hierarchy>',
    { scale: 1 },
  );
  assert.equal(one.nodes[0].label, 'A & B <3> "q" it\'s\ntwo ☺');
});

/* ------------------------------------------------------------------ acting, as adb input argument lists */

test("tap is the box's centre in pixels", () => {
  const bar = treeOf("settings").nodes.find((node) => node.tag === "search_action_bar");
  assert.deepEqual(actCommands({ node: bar, action: "tap", scale: SCALE }), { ok: true, commands: [["input", "tap", "540", "258"]] });
});

test("setText: the field tapped, its text deleted to the end, then typed in chunks no adb escape can misread", () => {
  const typed = treeOf("search-typed");
  const field = typed.nodes.find((node) => node.role === "searchbox");
  assert.deepEqual(actCommands({ node: field, action: "setText", text: "Bluetooth & more", scale: SCALE }).commands, [
    ["input", "tap", "530", "237"],
    ["input", "keyevent", "KEYCODE_MOVE_END"],
    ["input", "keyevent", "KEYCODE_DEL", "KEYCODE_DEL", "KEYCODE_DEL", "KEYCODE_DEL", "KEYCODE_DEL"],
    ["input", "text", "Bluetooth%s&%smore"],
  ]);
  const empty = treeOf("search-empty").nodes.find((node) => node.role === "searchbox");
  assert.deepEqual(
    actCommands({ node: empty, action: "setText", text: "", scale: SCALE }).commands,
    [["input", "tap", "603", "237"]],
    "nothing to delete in an empty field and nothing to type",
  );
});

test("input text: a space is %s, and a literal %s is split so adb never turns it into a space", () => {
  assert.deepEqual(inputTextChunks("wi fi"), { ok: true, chunks: ["wi%sfi"] });
  assert.deepEqual(inputTextChunks("50%s off"), { ok: true, chunks: ["50%", "s%soff"] });
  assert.deepEqual(inputTextChunks("100%"), { ok: true, chunks: ["100%"] });
  assert.deepEqual(inputTextChunks(""), { ok: true, chunks: [] });
  const accented = inputTextChunks("Café");
  assert.equal(accented.ok, false);
  assert.match(accented.why, /adb input text types ASCII only: "é" .*compose driver/);
  assert.equal(inputTextChunks("two\nlines").ok, false, "a new line is a key (Enter), not text");
});

test("keys by the web's names, or an Android KEYCODE_ name; an unknown key is refused naming the known ones", () => {
  assert.equal(keyCodeOf("Enter"), "KEYCODE_ENTER");
  assert.equal(keyCodeOf("Tab"), "KEYCODE_TAB");
  assert.equal(keyCodeOf("Escape"), "KEYCODE_ESCAPE");
  assert.equal(keyCodeOf("Backspace"), "KEYCODE_DEL");
  assert.equal(keyCodeOf("ArrowDown"), "KEYCODE_DPAD_DOWN");
  assert.equal(keyCodeOf("a"), "KEYCODE_A");
  assert.equal(keyCodeOf("7"), "KEYCODE_7");
  assert.equal(keyCodeOf("KEYCODE_BACK"), "KEYCODE_BACK");
  assert.equal(keyCodeOf("Hyper"), null);
  assert.deepEqual(actCommands({ node: null, action: "key", text: "Enter", scale: SCALE }).commands, [["input", "keyevent", "KEYCODE_ENTER"]]);
  const refused = actCommands({ node: null, action: "key", text: "Hyper", scale: SCALE });
  assert.equal(refused.ok, false);
  assert.match(refused.why, /no key named "Hyper".*Enter, Tab, Escape/);
  const field = treeOf("search-typed").nodes.find((node) => node.role === "searchbox");
  assert.deepEqual(
    actCommands({ node: { ...field, focused: false }, action: "key", text: "Enter", scale: SCALE }).commands,
    [["input", "tap", "530", "237"], ["input", "keyevent", "KEYCODE_ENTER"]],
    "a key on a node that does not have the focus taps it first",
  );
});

test("scroll down and up swipe inside the node's box; scroll into view drags the node to the top of what scrolls around it", () => {
  const tree = treeOf("settings");
  const list = tree.nodes.find((node) => node.tag === "recycler_view");
  assert.deepEqual(actCommands({ node: list, action: "scroll", text: "down", scale: SCALE, tree }).commands, [["input", "swipe", "540", "1869", "540", "886", "400"]]);
  assert.deepEqual(actCommands({ node: list, action: "scroll", text: "up", scale: SCALE, tree }).commands, [["input", "swipe", "540", "886", "540", "1869", "400"]]);
  const top = byLabel(tree, "Google Services & preferences");
  assert.deepEqual(actCommands({ node: top, action: "scroll", scale: SCALE, tree }).commands, [], "a node already at the top of its list is left where it is");
  const row = byLabel(tree, "Network & internet Mobile, Wi‑Fi, hotspot");
  assert.deepEqual(
    actCommands({ node: row, action: "scroll", scale: SCALE, tree }).commands,
    [["input", "swipe", "540", "2164", "540", "1895", "1000"]],
    "dragged slowly by its distance from the list's top plus the touch slop the list swallows, so the list does not fling past it",
  );
  const loose = { ...row, id: "loose", box: { x: 0, y: 2000, w: 10, h: 10 } };
  assert.deepEqual(actCommands({ node: loose, action: "scroll", scale: SCALE, tree: { ...tree, nodes: [loose] } }).commands, [], "nothing scrolls around it");
  const refused = actCommands({ node: tree.nodes.find((node) => node.role === "text"), action: "scroll", text: "down", scale: SCALE, tree });
  assert.equal(refused.ok, false);
  assert.match(refused.why, /offers no scroll/);
});

test("an action the node does not offer is refused in the fake driver's words; focus is a tap", () => {
  const tree = treeOf("settings");
  const title = byLabel(tree, "Network & internet");
  const refused = actCommands({ node: title, action: "tap", scale: SCALE });
  assert.deepEqual(refused, { ok: false, why: 'text "Network & internet" offers no tap' });
  const row = byLabel(tree, "Network & internet Mobile, Wi‑Fi, hotspot");
  assert.deepEqual(actCommands({ node: row, action: "focus", scale: SCALE }).commands, [["input", "tap", "540", "745"]]);
  assert.equal(actCommands({ node: row, action: "swipe", scale: SCALE }).ok, false);
});

/* ------------------------------------------------------------------ the driver, against a stand-in adb */

let world;
before(() => {
  world = fakeWorld();
});
after(() => world.done());

const S = "emulator-5554";
const DUMP = ["-s", S, "exec-out", "uiautomator", "dump", "/dev/tty"];
const dumpRule = (more) => ({ bin: "adb", args: DUMP, ...more });
const density = { bin: "adb", args: ["-s", S, "shell", "wm", "density"], stdoutFile: record("wm-density.txt") };
const size = { bin: "adb", args: ["-s", S, "shell", "wm", "size"], stdoutFile: record("wm-size.txt") };
const getScale = (key, value) => ({ bin: "adb", args: ["-s", S, "shell", "settings", "get", "global", key], stdout: `${value}\n` });
const SCALES = ["window_animation_scale", "transition_animation_scale", "animator_duration_scale"];
const phone = (emulator = { app: "com.android.settings" }) => deviceFor({ emulator }, "android", { env: world.env }).at(S);
const driverOn = (emulator, more = {}) => createDriver({ device: phone(emulator), settings: { emulator }, clock: fakeClock(), ...more });
const DUMP_LINE = `adb ${DUMP.join(" ")}`;
const SCALE_LINES = [`adb -s ${S} shell wm density`, `adb -s ${S} shell wm size`];

test("the driver answers the interface, and an Android app with no driver named gets this one", async () => {
  const driver = driverOn({ app: "com.android.settings" });
  assert.equal(checkDriver(driver), driver);
  assert.equal(driver.name, "uiautomator");
  const opened = await openDriver({ platform: "android", settings: { emulator: { app: "com.android.settings" } }, device: phone() });
  assert.equal(opened.name, "uiautomator");
  assert.throws(() => createDriver({ device: { platform: "ios" }, settings: {} }), /steers an Android emulator/);
  assert.throws(() => createDriver({ settings: {} }), /needs the device layer/);
});

test("tree(): the scale read once, then one dump per read, parsed in dp", async () => {
  world.script([density, size, dumpRule({ stdoutFile: dumpFile("settings") })]);
  const driver = driverOn();
  const first = await driver.tree();
  assert.deepEqual(checkTree(first), []);
  assert.deepEqual(byLabel(first, "Network & internet").box, { x: 80, y: 260.57, w: 166.1, h: 27.05 });
  await driver.tree();
  assert.deepEqual(world.lines(), [...SCALE_LINES, DUMP_LINE, DUMP_LINE]);
});

test("could not get idle state: the emulator's animations are turned off once and the dump read again; close puts them back", async () => {
  world.script([
    density,
    size,
    dumpRule({ stdout: NOT_IDLE, times: 1 }),
    getScale(SCALES[0], "1.0"),
    getScale(SCALES[1], "0.5"),
    getScale(SCALES[2], "null"),
    dumpRule({ stdoutFile: dumpFile("timer") }),
  ]);
  const driver = driverOn();
  const tree = await driver.tree();
  assert.ok(byLabel(tree, "Pause"));
  const off = SCALES.flatMap((key) => [`adb -s ${S} shell settings get global ${key}`, `adb -s ${S} shell settings put global ${key} 0`]);
  assert.deepEqual(world.lines(), [...SCALE_LINES, DUMP_LINE, ...off, DUMP_LINE]);
  await driver.tree();
  assert.equal(world.lines().filter((line) => / settings /.test(line)).length, 6, "turned off once per driver");
  await driver.close();
  assert.deepEqual(world.lines().slice(-3), [
    `adb -s ${S} shell settings put global window_animation_scale 1.0`,
    `adb -s ${S} shell settings put global transition_animation_scale 0.5`,
    `adb -s ${S} shell settings delete global animator_duration_scale`,
  ]);
});

test("a screen that never goes idle even with animations off is a clear failure, not an empty tree", async () => {
  world.script([density, size, dumpRule({ stdout: NOT_IDLE }), ...SCALES.map((key) => getScale(key, "1.0"))]);
  const driver = driverOn();
  await assert.rejects(driver.tree(), (error) => {
    assert.equal(error.code, "not-idle");
    assert.match(error.message, /uiautomator could not read the screen: the app never stayed still for one second within ten/);
    assert.match(error.message, /even with the emulator's animations off/);
    assert.match(error.message, /compose driver/);
    return true;
  });
  await assert.rejects(driver.tree(), { code: "not-idle" });
  assert.equal(world.lines().filter((line) => line === DUMP_LINE).length, 3, "two dumps on the first read, one on the next");
  await driver.close();
});

test("a null root (the screen changing under the dump) is read once more before it fails", async () => {
  world.script([density, size, dumpRule({ stdout: NO_ROOT, times: 1 }), dumpRule({ stdoutFile: dumpFile("launcher") })]);
  const tree = await driverOn().tree();
  assert.ok(byLabel(tree, "Gmail"));
  world.script([density, size, dumpRule({ stdout: NO_ROOT })]);
  await assert.rejects(driverOn().tree(), { code: "no-root" });
});

test("act(): the argument lists go to adb shell, each value quoted once for the phone's shell", async () => {
  world.script([density, size, dumpRule({ stdoutFile: dumpFile("search-typed") })]);
  const driver = driverOn();
  const field = (await driver.tree()).nodes.find((node) => node.role === "searchbox");
  assert.deepEqual(await driver.act({ node: field, action: "setText", text: "it's on" }), { ok: true });
  assert.deepEqual(world.lines().slice(3), [
    `adb -s ${S} shell input tap 530 237`,
    `adb -s ${S} shell input keyevent KEYCODE_MOVE_END`,
    `adb -s ${S} shell input keyevent ${Array(5).fill("KEYCODE_DEL").join(" ")}`,
    `adb -s ${S} shell input text 'it'\\''s%son'`,
  ]);
  const refused = await driver.act({ node: field, action: "setText", text: "Zürich" });
  assert.equal(refused.ok, false);
  assert.match(refused.why, /ASCII only/);
  world.script([{ bin: "adb", args: ["-s", S, "shell", "input", "keyevent", "KEYCODE_ENTER"], stdout: "Error: Unknown command: keyevent\n" }]);
  assert.deepEqual(await driver.act({ node: null, action: "key", text: "Enter" }), { ok: false, why: "Error: Unknown command: keyevent" });
});

test("open(): the app started with the address as extras; press starts it fresh; a link base opens deep links", async () => {
  const resolve = ["-s", S, "shell", "cmd", "package", "resolve-activity", "--brief", "-a", "android.intent.action.MAIN", "-c", "android.intent.category.LAUNCHER", "com.example.trips"];
  world.script([{ bin: "adb", args: resolve, stdoutFile: record("resolve-activity-trips.txt") }]);
  const driver = driverOn({ app: "com.example.trips" });
  assert.deepEqual(await driver.open({ address: "/trips?canvas=empty", press: 2, network: [{ match: "/api", status: 500 }] }), { ok: true });
  assert.deepEqual(world.lines(), [
    `adb ${resolve.join(" ")}`,
    `adb -s ${S} shell am start -W -S -n com.example.trips/.MainActivity ` +
      `--es designcanvas.address '/trips?canvas=empty' --es designcanvas.press 2 --es designcanvas.network '[{"match":"/api","status":500}]'`,
  ]);
  world.script([]);
  await driver.open({ address: "/trips" });
  assert.deepEqual(world.lines(), [`adb -s ${S} shell am start -W -n com.example.trips/.MainActivity --es designcanvas.address /trips`], "the launcher activity is looked up once");
  world.script([]);
  const linked = driverOn({ app: "com.example.trips", linkBase: "trips://" });
  assert.deepEqual(await linked.open({ address: "/trips/7?canvas=empty", fresh: true }), { ok: true, link: "trips://trips/7" });
  assert.deepEqual(world.lines(), [
    `adb -s ${S} shell am force-stop com.example.trips`,
    `adb -s ${S} shell am start -W -a android.intent.action.VIEW -d trips://trips/7 -p com.example.trips`,
  ]);

  const nothing = await driverOn({}).open({ address: "/trips" });
  assert.equal(nothing.ok, false);
  assert.match(nothing.why, /"emulator": \{ "app": "<application id>" \}/);
  const bad = await driver.open({ address: "trips" });
  assert.equal(bad.ok, false);
  assert.match(bad.why, /an address is a route starting with \//);
});

test("prepare() reads the scale and turns the three animation scales to 0; idle() waits on the driver's clock", async () => {
  world.script([density, size]);
  const clock = fakeClock();
  const driver = driverOn(undefined, { clock });
  const prepared = await driver.prepare();
  assert.equal(prepared.rebuilt, false);
  const off = SCALES.flatMap((key) => [`adb -s ${S} shell settings get global ${key}`, `adb -s ${S} shell settings put global ${key} 0`]);
  assert.deepEqual(world.lines(), [...SCALE_LINES, ...off]);
  assert.deepEqual(await driver.idle({ ms: 700 }), { ok: true });
  assert.equal(clock.now(), 700);
});

test("device steps run over the driver: fill by placeholder, click by name", async () => {
  world.script([density, size, dumpRule({ stdoutFile: dumpFile("search-empty") })]);
  const clock = fakeClock();
  const driver = driverOn(undefined, { clock });
  await runDeviceSteps(driver, [{ fill: "Search settings", with: "wifi" }, { click: "Back" }], { clock });
  const sent = world.lines().filter((line) => / input /.test(line));
  assert.deepEqual(sent, [`adb -s ${S} shell input tap 603 237`, `adb -s ${S} shell input text wifi`, `adb -s ${S} shell input tap 63 237`]);
});
