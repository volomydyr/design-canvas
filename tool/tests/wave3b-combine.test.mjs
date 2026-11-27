/**
 * Wave 3b combine: the pieces the eight wave 3b tasks left for the combined copy, each checked on its own seam.
 *
 *   node --test tool/tests/wave3b-combine.test.mjs
 *
 * The device capture opens its driver through the platform adapter, relaunches after a relaunchAfter frame and notes network
 * rules an Android app did not take; the compose driver prefers the names it is handed and keeps a screen's hand-drawn control;
 * the device explorer asks the adapter whether the app's saves are stopped; the Design System plans Flutter's own columns and
 * splits Android variants by enum constant; the Flutter in-app file takes the column names the tools send; the Android option
 * check reads extension properties; Flutter's pages leave out a redirect; a Flutter style helper is no second control; the iOS
 * runner answers a system alert; and the installer leaves a plain app without a TypeScript states file, replaces only an
 * untouched older Next specimen page, and gives a React app outside Next its page slot for the Design System alone.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { checkPlan } from "../../scripts/in-project.mjs";
import { captureDevice } from "../capture-device.mjs";
import { drawnPartNames } from "../drawn-parts.mjs";
import { createComposeDriver } from "../drivers/compose.mjs";
import { createFakeDriver, fakeClock } from "../drivers/fake.mjs";
import { exploreDevice, writesGate } from "../explore-device.mjs";
import { kotlinIndex } from "../lang/kotlin.mjs";
import { countRaw, rawTableFor } from "../lang/raw-controls.mjs";
import android from "../platforms/android.mjs";
import flutter, { LARGE_TEXT_SCALE } from "../platforms/flutter.mjs";
import { adapterFor } from "../platforms/index.mjs";
import { deviceStatesOf, lookKeys, partVariants } from "../system-generate.mjs";
import { NO_SKILL_DEPS } from "./skill-tools.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.resolve(HERE, "..", "..");
const TREES = path.join(HERE, "fixtures", "detect");
const ANDROID_APP = path.join(HERE, "fixtures", "android-compose");
const ANDROID_RECORDS = path.join(HERE, "fixtures", "device-records", "android-compose");
const FLUTTER_APP = path.join(HERE, "fixtures", "flutter-app");

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = (prefix = "canvas-wave3b-") => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
  made.push(dir);
  return dir;
};
const write = (root, rel, text) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), text);
};
const read = (root, rel) => readFileSync(path.join(root, rel), "utf8");

/* ------------------------------------------------------------------ the device capture */

const node = (id, role, label, box) => ({ id, tag: null, role, label, value: null, hint: null, box, actions: role === "button" ? ["tap"] : [], enabled: true, selected: false, focused: false, surface: null });
const TRIPS = { route: "/trips", surfaces: [], nodes: [node("h1", "heading", "Trips", { x: 16, y: 60, w: 200, h: 34 })] };
const FLOWS = `export const MAIN = {
  title: "Trips",
  viewport: { w: 412, h: 915 },
  flows: [
    {
      id: "trips",
      title: "Trips",
      screens: [
        { id: "list", label: "List", route: "/trips" },
        { id: "editing", label: "Editing", route: "/trips", relaunchAfter: true },
        { id: "after", label: "After", route: "/trips", network: [{ hold: "/api/trips" }] },
        { id: "last", label: "Last", route: "/trips" },
      ],
      edges: [],
    },
  ],
};
`;

/** A phone whose every picture is the same, so each frame is stable at the second shot. */
function stillPhone() {
  const head = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(head, 0);
  head.writeUInt32BE(13, 8);
  head.write("IHDR", 12, "ascii");
  head.writeUInt32BE(1080, 16);
  head.writeUInt32BE(2400, 20);
  return {
    platform: "android",
    label: "the Android emulator",
    async ready() {
      return { ok: true, device: { id: "emulator-5554", name: "Pixel 9", booted: true } };
    },
    async quietStatusBar() {
      return { ok: true };
    },
    async restoreStatusBar() {
      return { ok: true };
    },
    async scale() {
      return { ok: true, scale: 2.625 };
    },
    async screenshot(file) {
      writeFileSync(file, head);
      return { ok: true, file, w: 1080, h: 2400 };
    },
  };
}

/** A fake app driver whose opens keep every argument, and which answers `hello` the way the compose driver does. */
function recordingDriver({ okhttp }) {
  const fake = createFakeDriver({ states: { trips: TRIPS }, routes: { "/trips": "trips" }, clock: fakeClock() });
  const opens = [];
  const hellos = [];
  const driver = {
    ...fake,
    name: "compose",
    async open(args) {
      opens.push(args);
      return fake.open(args);
    },
    async hello() {
      hellos.push(opens.length);
      return { ok: true, okhttp };
    },
  };
  return { driver, opens, hellos };
}

function tripsCanvas() {
  const root = scratch();
  write(root, "settings.gradle.kts", 'include(":app")\n');
  write(root, "app/build.gradle.kts", 'plugins { id("com.android.application") }\nandroid { namespace = "com.example.trips" }\n');
  write(root, "design-canvas/settings.json", JSON.stringify({ emulator: { app: "com.example.trips", driver: "compose", settle: 0 } }));
  write(root, "design-canvas/project/flows.ts", FLOWS);
  return { root, canvasDir: path.join(root, "design-canvas") };
}

test("the device capture opens its driver through the adapter's openDriver, with the project, its settings and the device", async () => {
  const { root, canvasDir } = tripsCanvas();
  const made = recordingDriver({ okhttp: true });
  const asked = [];
  const adapter = {
    platform: "android",
    async openDriver(ctx) {
      asked.push(ctx);
      return made.driver;
    },
  };
  const device = stillPhone();
  const result = await captureDevice({ root, canvasDir, slug: "main", device, adapter, platform: "android", clock: fakeClock(), log: () => undefined, writePictures: copyPictures });
  assert.equal(asked.length, 1, "the adapter opened the driver");
  assert.equal(asked[0].root, root);
  assert.equal(asked[0].platform, "android");
  assert.equal(asked[0].device, device);
  assert.equal(asked[0].settings.emulator.app, "com.example.trips", "the project's settings");
  assert.equal(asked[0].settings.emulator.driver, "compose");
  assert.deepEqual(result.written, ["list", "editing", "after", "last"], result.failures.join("\n"));
});

test("the frame after a relaunchAfter frame is opened with relaunch: true and fresh, the others without relaunch", async () => {
  const { root, canvasDir } = tripsCanvas();
  const made = recordingDriver({ okhttp: true });
  const adapter = { platform: "android", openDriver: async () => made.driver };
  await captureDevice({ root, canvasDir, slug: "main", device: stillPhone(), adapter, platform: "android", clock: fakeClock(), log: () => undefined, writePictures: copyPictures });
  assert.deepEqual(
    made.opens.map((one) => [one.fresh, one.relaunch === true]),
    [
      [true, false],
      [false, false],
      [true, true],
      [false, false],
    ],
  );
});

test("a frame whose network rules the app's client did not take (hello.okhttp false) is noted; a frame with no rules asks nothing", async () => {
  const { root, canvasDir } = tripsCanvas();
  const unhooked = recordingDriver({ okhttp: false });
  const result = await captureDevice({
    root,
    canvasDir,
    slug: "main",
    device: stillPhone(),
    adapter: { platform: "android", openDriver: async () => unhooked.driver },
    platform: "android",
    clock: fakeClock(),
    log: () => undefined,
    writePictures: copyPictures,
  });
  assert.deepEqual(unhooked.hellos, [3], "asked once, after the frame with rules opened");
  const notes = result.notes.filter((one) => /network rules were not applied/.test(one));
  assert.equal(notes.length, 1, result.notes.join("\n"));
  assert.match(notes[0], /^after: its network rules were not applied: the app's network client does not carry the canvas's interceptor/);
  assert.ok(result.written.includes("after"), "the frame is still photographed");

  const hooked = recordingDriver({ okhttp: true });
  const fine = await captureDevice({ root, canvasDir, slug: "main", device: stillPhone(), adapter: { platform: "android", openDriver: async () => hooked.driver }, platform: "android", clock: fakeClock(), log: () => undefined, writePictures: copyPictures });
  assert.ok(!fine.notes.some((one) => /network rules were not applied/.test(one)), fine.notes.join("\n"));
});

const copyPictures = async (from, to, small) => {
  writeFileSync(to, readFileSync(from));
  writeFileSync(small, readFileSync(from));
};

/* ------------------------------------------------------------------ the compose driver's drew */

/** An emulator whose app answers each provider method from `answers` (method -> JSON). */
function answeringEmulator(answers) {
  return {
    platform: "android",
    async target() {
      return { ok: true, id: "emulator-5554" };
    },
    async adb(args) {
      const method = args[args.indexOf("--method") + 1];
      const answer = Buffer.from(JSON.stringify(answers[method] ?? { ok: false, why: `no ${method}` }), "utf8").toString("base64url");
      return { ok: true, stdout: `Result: Bundle[{answer=${answer}}]\n`, stderr: "" };
    },
  };
}
const SYSTEM = {
  sets: [
    { id: "app-button", name: "App Button", source: "app/src/main/java/com/example/trips/ui/AppButton.kt" },
    { id: "app-text-field", name: "App Text Field", source: "app/src/main/java/com/example/trips/ui/AppTextField.kt" },
  ],
};
const SETTINGS_DREW = JSON.parse(readFileSync(path.join(ANDROID_RECORDS, "settings.drew.json"), "utf8"));

test("compose drew({ names }) prefers the names it is handed over the driver's own", async () => {
  let asked = 0;
  const driver = await createComposeDriver({
    device: answeringEmulator({ drew: SETTINGS_DREW }),
    settings: { emulator: { app: "com.example.trips" } },
    root: ANDROID_APP,
    namesOf: async () => {
      asked += 1;
      return { fileOf: {} };
    },
  });
  const shot = await driver.drew({ names: drawnPartNames(kotlinIndex(ANDROID_APP), SYSTEM) });
  assert.equal(asked, 0, "the driver's own names are not read when names are given");
  assert.deepEqual(Object.keys(shot.parts).sort(), ["app-button", "app-text-field"], "the given names' Design System");
});

test("compose drew with the Kotlin index's names keeps the screen's hand-drawn Sign out button as a copy (the project's composables join fileOf)", async () => {
  const driver = await createComposeDriver({ device: answeringEmulator({ drew: SETTINGS_DREW }), settings: { emulator: { app: "com.example.trips" } }, root: ANDROID_APP });
  const shot = await driver.drew({ names: drawnPartNames(kotlinIndex(ANDROID_APP), SYSTEM) });
  assert.deepEqual(shot.copies.button?.map((one) => one.by), ["SettingsScreen"]);
  assert.equal(shot.copies["text field"], undefined, "the field inside AppTextField is the part's own");
  assert.ok(shot.drew.AppButton.file.endsWith("AppButton.kt"), "a part keeps the index's file");
});

/* ------------------------------------------------------------------ the device explorer's saves gate */

function okhttpApp({ interceptor }) {
  const root = scratch();
  write(root, "settings.gradle.kts", 'include(":app")\n');
  write(
    root,
    "app/build.gradle.kts",
    'plugins { id("com.android.application") }\nandroid { namespace = "com.example.trips"\n buildFeatures { compose = true } }\ndependencies { implementation("com.squareup.okhttp3:okhttp:4.12.0") }\n',
  );
  write(
    root,
    "app/src/main/java/com/example/trips/Api.kt",
    `package com.example.trips\n\nimport okhttp3.OkHttpClient\n\nval client = OkHttpClient.Builder()${interceptor ? "\n    .addInterceptor(designcanvas.CanvasOkHttp.interceptor) // design-canvas:local" : ""}\n    .build()\n`,
  );
  return root;
}

test("the explorer's saves gate asks the Android adapter whether this app's client carries the interceptor", async () => {
  const hooked = okhttpApp({ interceptor: true });
  const bare = okhttpApp({ interceptor: false });
  const adapter = await adapterFor(hooked, { settings: null });
  assert.equal(adapter.platform, "android");
  assert.doesNotThrow(() => writesGate({ capabilities: adapter.capabilities, settings: {}, root: hooked, adapter }));
  assert.throws(() => writesGate({ capabilities: adapter.capabilities, settings: {}, root: bare, adapter }), /"backendSafe": true/);
  assert.doesNotThrow(() => writesGate({ capabilities: adapter.capabilities, settings: { backendSafe: true }, root: bare, adapter }));
  /* The explorer itself passes its root: a hooked app is not refused before the app is touched. */
  const driver = createFakeDriver({ states: { trips: TRIPS }, routes: { "/trips": "trips" }, clock: fakeClock() });
  const explored = await exploreDevice({ driver, root: hooked, adapter: { ...adapter, routeFiles: () => [{ route: "/trips", file: "x.kt", dynamic: false }] }, settings: {}, depth: 0, clock: driver.clock, log: () => undefined });
  assert.deepEqual(explored.pages, ["/trips"]);
  await assert.rejects(exploreDevice({ driver, root: bare, adapter, settings: {}, clock: driver.clock, log: () => undefined }), /backendSafe/);
});

/* ------------------------------------------------------------------ the Design System on a phone */

test("Flutter's Design System columns end with Dark and Large text, as the iPhone's do", () => {
  const button = deviceStatesOf("flutter", "button", ["ElevatedButton(onPressed: onPressed, child: child)"]);
  assert.deepEqual(button.columns.slice(-2), ["dark", "large-text"]);
  assert.deepEqual(deviceStatesOf("flutter", "text field", ["TextField(enabled: enabled)"]).columns, ["default", "focus", "disabled", "dark", "large-text"]);
  assert.deepEqual(deviceStatesOf("android", "button", ["Button(enabled = enabled)"]).columns, ["default", "pressed", "disabled"], "Android's columns as they were");
});

test("an enum prop ({ $enum }) is a look prop by its constant's name, so Android variants split by look", () => {
  const instances = [
    { name: "AppButton", screen: "settings", p: { text: "Notification settings", variant: { $enum: "com.example.trips.ui.ButtonVariant.Secondary" } }, b: { x: 0, y: 0, w: 300, h: 48 } },
    { name: "AppButton", screen: "trips", p: { text: "Plan a trip", variant: { $enum: "com.example.trips.ui.ButtonVariant.Primary" } }, b: { x: 0, y: 0, w: 300, h: 48 } },
    { name: "AppButton", screen: "trip", p: { text: "Check in", variant: { $enum: "com.example.trips.ui.ButtonVariant.Primary" } }, b: { x: 0, y: 0, w: 300, h: 48 } },
  ];
  assert.deepEqual(lookKeys(instances).words, ["variant"]);
  const variants = partVariants({ part: "AppButton", handed: instances }, { job: "button" });
  assert.deepEqual(variants.map((one) => one.label).sort(), ["Primary", "Secondary"]);
  assert.deepEqual(variants.find((one) => one.label === "Primary").screens, ["trip", "trips"]);
  assert.deepEqual(variants.find((one) => one.label === "Secondary").look, { variant: "Secondary" });
});

/* ------------------------------------------------------------------ the Flutter in-app file */

const DART = readFileSync(path.join(SKILL, "stubs", "flutter", "design_canvas.dart"), "utf8");

test("the Flutter in-app part draws Large text at the iPhone lane's size, 33 over 17", () => {
  const given = /const double _largeText = ([^;]+);/.exec(DART)?.[1];
  assert.equal(Function(`return (${given});`)(), LARGE_TEXT_SCALE);
});

test("the Flutter in-app part takes the column names the tools send: focus and large-text", () => {
  const part = DART.slice(DART.indexOf("static Future<Map<String, Object?>> _part("));
  const body = part.slice(0, part.indexOf("\n  }\n") + 4);
  const kept = /case ([^:]+):\s*\n\s*break;/.exec(body)?.[1] ?? "";
  for (const column of ["default", "pressed", "focus", "dark", "large-text"]) assert.ok(kept.split("||").map((one) => one.trim()).includes(`'${column}'`), `${column} in ${kept}`);
  assert.match(body, /final textScale = [^;]*column == 'large-text'[^;]*\? _largeText : 1\.0;/);
  assert.match(body, /else if \(!ownColumn && \(column == 'focus' \|\| column == 'focused'\)\) \{/);
});

test("OptionInfo takes optional pros and cons, on Flutter and on Android", () => {
  assert.match(DART, /const OptionInfo\(\{required this\.label, this\.note, this\.pros, this\.cons, this\.page = false\}\);/);
  assert.match(DART, /final String\? pros;/);
  assert.match(DART, /final String\? cons;/);
  const kotlin = readFileSync(path.join(SKILL, "stubs", "android", "designcanvas", "CanvasState.kt"), "utf8");
  assert.match(kotlin, /class OptionInfo\(val label: String, val note: String\? = null, val pros: String\? = null, val cons: String\? = null\)/);
});

test("the CanvasSlot doc example wraps the element in a line before and a line after, the element's own line untouched", () => {
  const doc = DART.slice(DART.indexOf("/// An exploration option drawn in place of one element"), DART.indexOf("class CanvasSlot extends"));
  const example = /```dart\n([\s\S]*?)\/\/\/ ```/.exec(doc)?.[1].split("\n").map((line) => line.replace(/^\/\/\/ ?/, "")).filter(Boolean);
  assert.deepEqual(example, ["CanvasSlot(name: 'trips/header', props: {'trips': trips}, child: // design-canvas:local", "  TripsHeader(trips: trips),", "), // design-canvas:local"]);
  assert.equal(flutter.slot?.close ?? "), // design-canvas:local", "), // design-canvas:local");
});

/* ------------------------------------------------------------------ option checks, routes and raw controls */

test("an Android option may import the product's extension property: `val TripStatus.label` declares label", () => {
  const text = [
    '@file:JvmName("Option1NextTrip")',
    "",
    "package designcanvas.explore.trips.header.o1_next_trip",
    "",
    "import androidx.compose.material3.Text",
    "import androidx.compose.runtime.Composable",
    "import com.example.trips.screens.label",
    "import designcanvas.OptionInfo",
    "",
    'val option = OptionInfo(label = "Next Trip First", note = "The header names the next departure")',
    "",
    "val states: Map<String, @Composable (Map<String, Any?>) -> Unit> = mapOf(",
    '    "default" to @Composable { _: Map<String, Any?> -> Text("Next up") },',
    ")",
    "",
  ].join("\n");
  const file = path.join(ANDROID_APP, "design-canvas", "project", "explore", "trips", "header", "1-next-trip.kt");
  const judged = android.lintOption(file, { root: ANDROID_APP, slug: "trips", question: { id: "header", states: [{ id: "default" }] }, text, inScreen: true });
  assert.deepEqual(judged.problems, []);
  const wrong = android.lintOption(file, { root: ANDROID_APP, slug: "trips", question: { id: "header", states: [{ id: "default" }] }, text: text.replace("screens.label", "screens.TripStatusLabel"), inScreen: true });
  assert.ok(wrong.problems.some((one) => /does not declare/.test(one.message ?? one)), "a name the package lacks is still refused");
});

test("a Flutter GoRoute that only redirects is no page of the app's routes; the pages around it stay", () => {
  const routes = flutter.routeFiles(FLUTTER_APP).map((one) => one.route);
  assert.ok(!routes.includes("/"), routes.join(", "));
  for (const route of ["/settings", "/settings/notifications", "/trips", "/trips/:id"]) assert.ok(routes.includes(route), `${route} in ${routes.join(", ")}`);
});

test("ElevatedButton.styleFrom( is a style helper, not a second ElevatedButton; a named constructor still counts", () => {
  const table = rawTableFor("flutter").dart;
  const text = "ElevatedButton(\n  onPressed: signOut,\n  style: ElevatedButton.styleFrom(backgroundColor: Colors.red),\n  child: const Text('Sign out'),\n)\nTextButton.styleFrom();\nElevatedButton.icon(onPressed: x, icon: i, label: l)\n";
  assert.deepEqual(countRaw(text, table, "dart"), { ElevatedButton: 2 });
  assert.deepEqual(countRaw(readFileSync(path.join(FLUTTER_APP, "lib", "screens", "settings_screen.dart"), "utf8"), table, "dart").ElevatedButton, 1);
  assert.deepEqual(countRaw("Button.styleFrom(x)\n", rawTableFor("android").kotlin, "kotlin"), { Button: 1 }, "Kotlin's reading is unchanged");
});

/* ------------------------------------------------------------------ the iOS runner */

test("the iOS runner answers a SpringBoard alert on launch and before reading the tree, pressing its last button and saying so", () => {
  const swift = readFileSync(path.join(SKILL, "tool", "ios", "CanvasDriver", "Runner", "CanvasDriverTests.swift"), "utf8");
  assert.match(swift, /XCUIApplication\(bundleIdentifier: "com\.apple\.springboard"\)/);
  assert.match(swift, /\.alerts\.firstMatch/);
  assert.match(swift, /buttons\.element\(boundBy: buttons\.count - 1\)/);
  const launch = swift.slice(swift.indexOf("private func launch("), swift.indexOf("private func openURL("));
  assert.match(launch, /app\.launch\(\)[\s\S]*answerSystemAlert\(\)/);
  assert.match(launch, /reply\["alert"\] = alert/);
  const tree = swift.slice(swift.indexOf("private func tree("), swift.indexOf("private func number("));
  assert.ok(tree.indexOf("answerSystemAlert()") >= 0 && tree.indexOf("answerSystemAlert()") < tree.indexOf("app.snapshot()"), tree);
});

/* ------------------------------------------------------------------ the installer */

const envFor = (dir) => ({ ...process.env, CANVAS_ANSWERS_FILE: path.join(dir, "answers.json"), GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", XDG_CONFIG_HOME: path.join(dir, "xdg") });
function projectFrom(tree, files = {}) {
  const root = path.join(scratch(), "repo");
  cpSync(path.join(TREES, tree), root, { recursive: true });
  for (const [rel, text] of Object.entries(files)) write(root, rel, text);
  const git = (...args) => execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: root, env: envFor(path.dirname(root)), stdio: ["ignore", "pipe", "pipe"] });
  git("init", "-q");
  git("add", "-A");
  git("commit", "-qm", "the team's project", "--no-verify");
  return root;
}
const install = (root) => {
  const result = spawnSync(process.execPath, [path.join(SKILL, "scripts", "install-canvas.mjs"), "--target", root], { cwd: root, env: envFor(path.dirname(root)), encoding: "utf8" });
  return { status: result.status, out: `${result.stdout}${result.stderr}` };
};
const declareSet = (root) => {
  const file = path.join(root, "design-canvas", "project", "system.tsx");
  writeFileSync(file, readFileSync(file, "utf8").replace(/sets:\s*\[\s*\]/, 'sets: [{ id: "button", name: "Button", level: "atoms", group: "Actions", source: "x.tsx", blocks: [] }]'));
};

test("a plain app's states are design-canvas/project/states.js alone: no TypeScript states file beside it", { skip: NO_SKILL_DEPS }, () => {
  const root = projectFrom("plain");
  const result = install(root);
  assert.equal(result.status, 0, result.out);
  assert.ok(existsSync(path.join(root, "design-canvas", "project", "states.js")), result.out);
  assert.ok(!existsSync(path.join(root, "design-canvas", "project", "states.ts")), "no states.ts beside states.js");
  assert.ok(existsSync(path.join(root, "design-canvas", "project", "flows.ts")));
  /* A React app outside Next keeps its TypeScript states: the canvas's React files import it. */
  const react = projectFrom("vite-react");
  assert.equal(install(react).status, 0);
  assert.ok(existsSync(path.join(react, "design-canvas", "project", "states.ts")));
});

/* The Next specimen page's stub as installs before the Design System's address change wrote it. */
const OLDER_SYSTEM_PAGE = `"use client";
/**
 * Route stub for the design system's specimen page, at \`/design-canvas/system/<set>\`. Next's router requires a file
 * here; the page itself lives in \`design-canvas/core/system-specimen.tsx\` (one of the three core files the app compiles,
 * kept current by the installer), and the sets in \`design-canvas/project/system.tsx\`. It is the one canvas page in the
 * app, because it renders the project's own components. Nobody reviews this page: \`system-capture.mjs\` photographs it.
 *
 * A client page, because each set renders its cells with functions, and functions do not cross from server to client.
 *
 * DELETE WITH: the \`design-canvas/\` folder.
 */
import { SystemSpecimen } from "../../../../design-canvas/core/system-specimen";
import { SYSTEM } from "../../../../design-canvas/project/system";

export default function DesignCanvasSystemPage() {
  return <SystemSpecimen system={SYSTEM} />;
}
`;
const PAGE = "app/design-canvas/system/[set]/page.tsx";

test("the Next specimen page an older install wrote is replaced when it is byte for byte the older stub, and kept when the team changed it", { skip: NO_SKILL_DEPS }, () => {
  const current = readFileSync(path.join(SKILL, "stubs", "app-design-canvas-system-page.tsx"), "utf8");
  assert.notEqual(current, OLDER_SYSTEM_PAGE, "the stub changed since");
  const root = projectFrom("next");
  assert.equal(install(root).status, 0);
  declareSet(root);
  write(root, PAGE, OLDER_SYSTEM_PAGE);
  const again = install(root);
  assert.equal(again.status, 0, again.out);
  assert.equal(read(root, PAGE), current, again.out);
  assert.match(again.out, /app\/design-canvas\/system\/\[set\]\/page\.tsx \(the canvas's older specimen page, replaced\)/);

  const edited = `${OLDER_SYSTEM_PAGE}// the team's line\n`;
  write(root, PAGE, edited);
  assert.equal(install(root).status, 0);
  assert.equal(read(root, PAGE), edited, "a page the team changed is the team's");
});

const REACT_PKG = `${JSON.stringify({ name: "app", private: true, dependencies: { react: "19.2.0", "react-dom": "19.2.0", "react-router-dom": "7.0.0", vite: "7.3.1" } }, null, 2)}\n`;
const REACT_LAYOUT = 'import { Outlet } from "react-router-dom";\n\nexport default function Layout() {\n  return (\n    <div className="shell">\n      <Outlet />\n    </div>\n  );\n}\n';

test("a React app outside Next gets the page slot and its page for the Design System alone, and no to-do about Next's router", async () => {
  const root = scratch();
  write(root, "package.json", REACT_PKG);
  write(root, "src/Layout.tsx", REACT_LAYOUT);
  const adapter = await adapterFor(root, { settings: null });
  const ctx = { root, skill: SKILL, canvasDir: path.join(root, "design-canvas"), platform: adapter.platform, stack: adapter.stack, expoRouter: false, appDir: adapter.appDir, why: adapter.why, declarations: null, settings: null, fresh: true };
  const planOf = async (needs) => {
    const { plan, problems } = checkPlan(await adapter.installPlan({ ...ctx, needs: { pin: false, specimen: false, explore: false, ...needs } }), { target: root, skill: SKILL });
    assert.deepEqual(problems, []);
    return plan;
  };
  const specimen = await planOf({ specimen: true });
  const paths = specimen.files.map((one) => one.path);
  assert.ok(paths.includes("design-canvas/project/canvas-page.tsx"), paths.join(", "));
  assert.ok(paths.includes("design-canvas/generated/explore.tsx"), "the page imports the option registry");
  assert.ok(!paths.includes("design-canvas/project/canvas-slot.tsx"), "no exploration, no slot");
  assert.deepEqual(specimen.localLines.map((one) => one.file), ["src/Layout.tsx"]);
  assert.ok(!specimen.todo.some((line) => /router/.test(line)), specimen.todo.join("\n"));
  assert.ok(specimen.kit.includes("system-specimen.tsx"));
  const none = await planOf({});
  assert.ok(!none.files.some((one) => one.path === "design-canvas/project/canvas-page.tsx"), "nothing asked, no page");
  assert.deepEqual(none.localLines, []);
});
