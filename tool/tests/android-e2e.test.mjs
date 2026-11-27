/**
 * The Android fixture (tool/tests/fixtures/android-compose/): a small Kotlin app with Jetpack Compose, Navigation Compose and one
 * screen still built with views, read by the skill without the Android SDK, and run end to end on the emulator once it is there.
 *
 *   node --test tool/tests/android-e2e.test.mjs                        the source checks: no SDK, seconds
 *   CANVAS_ANDROID_E2E=1 node --test tool/tests/android-e2e.test.mjs   then the run on the emulator (run alone: Gradle and the
 *                                                                      emulator for many minutes)
 *
 * The app: /trips (the list, with Upcoming and Past tabs, a search field that filters, a Sort sheet, a Clear past trips dialog and,
 * pinned `empty`, the no-trips page), /trips/{id} (one trip, with a disabled Check in button; also opened by the link
 * fixture://trips/{id}), /settings (two switches, a text field, and a Sign out button drawn by hand to look exactly like the app's
 * primary button) and Notification settings (LegacySettingsActivity, a views screen with an XML layout). Its parts: AppButton
 * (variant Primary or Secondary, size Medium or Small, enabled, loading), AppTextField, StatusBadge (tone), the views PillButton
 * (a MaterialButton subclass) and the TripsTheme theme. Data is plain and made up, kept in one object (no server).
 *
 * Its canvas seed (android-compose/.canvas-seed/, laid by fixtures/device-records/canvas-seed.mjs) is what a session writes after
 * the install: the pinned `empty` state, the question map of the `trips` canvas (a slot question on the list's header and a
 * standalone one, two options each) and the slot's two local lines.
 *
 * Source checks (no SDK). The adapter's files (tool/platforms/android.mjs, tool/lang/kotlin.mjs) are read when present; until they
 * are, those checks are skipped with that reason.
 *   - detection, the Kotlin index (parts, variant props, switches, uses, the views part used from a layout, the theme, the raw
 *     controls each file draws by hand), the routes, and the install plan
 *   - the seed: its slot line names the element once the lines are in, the map passes the map check, and every option passes
 *     the adapter's option check
 *   - the hand-made answers of the canvas's provider under fixtures/device-records/android-compose/ (written in its documented
 *     shape, to be replaced by recordings from this app on the emulator), read through the compose and UI Automator drivers'
 *     parsers: the words each frame claims, the tabs, the field, the dialog as an open surface, the pinned mark, the disabled
 *     button, and which part drew what, joined with the Kotlin index's names
 *
 * End to end (CANVAS_ANDROID_E2E=1). Needs a JDK 17 or 21 (JAVA_HOME), the Android SDK (ANDROID_HOME, with adb and emulator on
 * PATH), an AVD (CANVAS_ANDROID_AVD, else canvas-phone) and a Gradle to write the project's wrapper with (CANVAS_GRADLE, else
 * gradle on PATH). The run copies the app to ~/design-canvas-lab/fixtures/android-compose-<n>/ (CANVAS_ANDROID_E2E_DIR names
 * another folder), commits it, installs this skill into it, lays the seed, starts the AVD, and then:
 *   - the compose driver opens /trips pinned empty and reads "No trips yet" with the canvas-pinned mark, /trips/2 with Check in
 *     disabled, and /settings, whose `drew` names the Sign out button as a hand-drawn button
 *   - the UI Automator driver reads Notification settings, the views screen, with its PillButton
 *   - every provider answer it read is written to <copy>-records/ beside the hand-made ones' names, to replace them
 *   - snap photographs the app's pages and, asked for it, the Design System; snap --explore trips photographs both questions'
 *     options, the header options inside the real list
 * The emulator it started is stopped at the end; the copy, its logs and the records stay for reading.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { drawnPartNames } from "../drawn-parts.mjs";
import { composeDrew, composeTree, kotlinComposables, kotlinDeclarations } from "../drivers/compose.mjs";
import { findTarget, readTreeClaims } from "../drivers/tree.mjs";
import { parseDump, readDump } from "../drivers/uiautomator.mjs";
import { platformOf } from "../stack.mjs";
import { copyApp, laySeed, seedOf, slotLineAfter } from "./fixtures/device-records/canvas-seed.mjs";
import { withBeside, withGo } from "./plan-fixture.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.resolve(HERE, "..", "..");
const FIXTURE = path.join(HERE, "fixtures", "android-compose");
const RECORDS = path.join(HERE, "fixtures", "device-records", "android-compose");
const APP = "com.example.trips";
const SCREENS = "app/src/main/java/com/example/trips/screens";

/** The adapter's two files, when this copy of the skill has them. */
async function loadAdapter() {
  try {
    const [kotlin, android] = await Promise.all([import("../lang/kotlin.mjs"), import("../platforms/android.mjs")]);
    return { kotlin, android };
  } catch (error) {
    if (error?.code === "ERR_MODULE_NOT_FOUND") return null;
    throw error;
  }
}
const adapter = await loadAdapter();
const NO_ADAPTER = adapter ? false : "waits for the Android adapter (tool/platforms/android.mjs and tool/lang/kotlin.mjs)";

const scratch = [];
after(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});
const scratchDir = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "canvas-android-fixture-"));
  scratch.push(dir);
  return dir;
};
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const record = (name) => readJson(path.join(RECORDS, name));
const kotlinText = () =>
  readdirSync(path.join(FIXTURE, "app", "src", "main"), { recursive: true })
    .filter((one) => /\.(kt|xml)$/.test(one))
    .map((one) => readFileSync(path.join(FIXTURE, "app", "src", "main", one), "utf8"))
    .join("\n");

/* ------------------------------------------------------------------ source checks */

test("the fixture is an Android app: a Gradle module applies com.android.application", () => {
  const found = platformOf(FIXTURE);
  assert.equal(found?.platform, "android", JSON.stringify(found));
  assert.match(found.why, /app\/build\.gradle\.kts applies com\.android\.application/);
});

test("the Kotlin index finds the app's parts, their variants and switches, and nothing that is a screen", { skip: NO_ADAPTER }, () => {
  const index = adapter.kotlin.kotlinIndex(FIXTURE);
  const parts = Object.fromEntries(Object.values(index.components).flatMap((entry) => Object.entries(entry.kotlin.parts).filter(([, one]) => !one.local)));
  assert.deepEqual(Object.keys(parts).sort(), ["AppButton", "AppTextField", "PillButton", "StatusBadge"]);

  assert.equal(parts.AppButton.kind, "composable");
  assert.deepEqual(parts.AppButton.props, { variant: ["Primary", "Secondary"], size: ["Medium", "Small"] });
  assert.deepEqual(parts.AppButton.switches, ["enabled", "loading"]);
  assert.equal(parts.AppButton.uses, 7, "Sort, Settings, Clear past trips, Clear and Keep them on the list; Check in; Notification settings");
  assert.deepEqual(parts.StatusBadge.props, { tone: ["Neutral", "Success", "Warning"] });
  assert.deepEqual(parts.AppTextField.switches, ["enabled"]);

  assert.equal(parts.PillButton.kind, "view");
  assert.deepEqual(parts.PillButton.bases, ["MaterialButton"]);
  const pill = index.components["app/src/main/java/com/example/trips/legacy/PillButton.kt"];
  assert.deepEqual(pill.importedBy, ["app/src/main/res/layout/activity_legacy_settings.xml"], "the views part is used from its layout");

  assert.deepEqual(index.themes.map((one) => one.name), ["TripsTheme"]);
  for (const name of ["TripsApp", "TripsScreen", "TripDetailScreen", "SettingsScreen", "MainActivity", "LegacySettingsActivity", "TripsTheme"])
    assert.ok(!parts[name], `${name} is no part`);

  assert.deepEqual(index.raw[`${SCREENS}/SettingsScreen.kt`], { Button: 1, Switch: 1 }, "the settings screen draws its Sign out button and switch by hand");
  assert.deepEqual(index.raw[`${SCREENS}/TripsScreen.kt`], { AlertDialog: 1, ModalBottomSheet: 1 });
  assert.deepEqual(Object.keys(index.enums).sort(), ["ButtonSize", "ButtonVariant", "Tone", "TripSort", "TripStatus"]);
});

test("the routes, and the install plan: the canvas's files in the debug source set, two local lines, the compose driver", { skip: NO_ADAPTER }, () => {
  const { android } = adapter;
  assert.deepEqual(android.routeFiles(FIXTURE).map((one) => [one.route, one.dynamic]), [["/settings", false], ["/trips", false], ["/trips/{id}", true]]);

  const plan = android.installPlan({ root: FIXTURE, skill: SKILL, needs: { pin: true, explore: true, specimen: true }, fresh: true });
  assert.deepEqual(plan.settings, { emulator: { app: APP, driver: "compose" } });
  const files = plan.files.map((one) => one.path);
  for (const one of ["app/src/debug/AndroidManifest.xml", "app/src/debug/java/designcanvas/DesignCanvasProvider.kt", "app/src/debug/java/designcanvas/CanvasSlot.kt", "design-canvas/project/CanvasStates.kt"])
    assert.ok(files.includes(one), `the plan writes ${one}: ${files.join(", ")}`);
  assert.ok(!files.some((one) => /CanvasOkHttp/.test(one)), "the app has no OkHttp client, so no interceptor file");

  const lines = Object.fromEntries(plan.localLines.map((one) => [one.file, one]));
  assert.deepEqual(Object.keys(lines).sort(), ["app/build.gradle.kts", "app/src/main/java/com/example/trips/TripsApp.kt"], "no ui-tooling line: the module already has it");
  const gradle = lines["app/build.gradle.kts"].add(readFileSync(path.join(FIXTURE, "app/build.gradle.kts"), "utf8"));
  assert.match(gradle, /android\.sourceSets\.getByName\("debug"\)\.java\.srcDirs\("\.\.\/design-canvas\/project", "\.\.\/design-canvas\/generated\/android"\) \/\/ design-canvas:local\n$/);
  const nav = lines["app/src/main/java/com/example/trips/TripsApp.kt"].add(readFileSync(path.join(FIXTURE, "app/src/main/java/com/example/trips/TripsApp.kt"), "utf8"));
  assert.match(nav, /val navController = rememberNavController\(\)\n {4}designcanvas\.CanvasNav\.bind\(\{ navController\.navigate\(it\) \}\) \{ navController\.currentBackStackEntry\?\.let \{ designcanvas\.CanvasNav\.filled\(it\.destination\.route, it\.arguments\) \} \} \/\/ design-canvas:local\n/);
});

test("the seed: the slot line names the trips header once the local lines are in", () => {
  const map = readJson(path.join(FIXTURE, ".canvas-seed", "project", "explore", "trips", "map.json"));
  const [wrap] = seedOf(FIXTURE).wrap;
  const slot = map.questions.find((one) => one.id === "header").slot;
  assert.equal(slot, `${wrap.file}:${slotLineAfter(FIXTURE, wrap)}`);
  const root = copyApp(FIXTURE, path.join(scratchDir(), "app"));
  const laid = laySeed(FIXTURE, root);
  assert.deepEqual(laid.wrapped, [wrap.file]);
  const lines = readFileSync(path.join(root, wrap.file), "utf8").split("\n");
  const at = Number(slot.split(":").pop());
  assert.equal(lines[at - 1], wrap.line);
  assert.match(lines[at - 2], /designcanvas\.CanvasSlot\("trips\/header", props = mapOf\(.*\)\) \{ \/\/ design-canvas:local$/);
  assert.match(lines[at], /^\s*\} \/\/ design-canvas:local$/);
  assert.ok(existsSync(path.join(root, "design-canvas", "project", "CanvasStates.kt")));
  assert.ok(!existsSync(path.join(root, ".canvas-seed")), "the copy is the app alone");
});

test("the seed passes the map check and every option passes the Android option check", { skip: NO_ADAPTER }, async () => {
  const [{ adapterFor }, { mapProblems }, { lintCanvas }] = await Promise.all([import("../platforms/index.mjs"), import("../explore-map.mjs"), import("../option-lint.mjs")]);
  const root = copyApp(FIXTURE, path.join(scratchDir(), "app"));
  laySeed(FIXTURE, root);
  const canvasDir = path.join(root, "design-canvas");
  const map = readJson(path.join(canvasDir, "project", "explore", "trips", "map.json"));
  const platform = await adapterFor(root, { settings: {} });
  assert.equal(platform.platform, "android");
  assert.deepEqual(mapProblems(map, { root, slug: "trips", adapter: platform, settings: {} }), []);
  const linted = await lintCanvas({ root, canvasDir, slug: "trips", map, adapter: platform });
  assert.deepEqual(linted.problems, []);
  assert.deepEqual(linted.options.map((one) => `${one.question}/${one.id}: ${one.states.join(",")}`).sort(), [
    "first-trip/1-checklist: default",
    "first-trip/2-pick-a-city: default",
    "header/1-next-trip: default",
    "header/2-count-badges: default",
  ]);
  assert.deepEqual(linted.waiting, []);
});

test(
  "an option may import the product's extension property (TripStatus.label, declared in TripsScreen.kt)",
  { skip: NO_ADAPTER, todo: "the option check reads `val TripStatus.label` as declaring TripStatus, so importing com.example.trips.screens.label is refused as a name the package does not declare" },
  () => {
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
    const file = path.join(FIXTURE, "design-canvas", "project", "explore", "trips", "header", "1-next-trip.kt");
    const judged = adapter.android.lintOption(file, { root: FIXTURE, slug: "trips", question: { id: "header", states: [{ id: "default" }] }, text, inScreen: true });
    assert.deepEqual(judged.problems, []);
  },
);

test("the provider's answers on the list: the words its frames claim, the tabs, the search field, the rows", () => {
  const tree = composeTree(record("trips.tree.json"));
  assert.equal(tree.route, "/trips");
  assert.deepEqual(tree.surfaces, []);
  const claims = readTreeClaims(tree, { claims: ["Your trips", "3 upcoming, 2 past", "Lisbon, Portugal", "Kyoto, Japan", "Chicago, United States"] });
  assert.ok(claims.met, `claims seen: ${[...claims.seen].join(", ")}`);
  const tabs = tree.nodes.filter((one) => one.role === "tab");
  assert.deepEqual(tabs.map((one) => [one.label, one.selected]), [["Upcoming", true], ["Past", false]]);
  const field = findTarget(tree, { name: "Search trips", kind: "field" });
  assert.ok(field.node?.actions.includes("setText"), JSON.stringify(field));
  for (const name of ["Sort", "Settings", "Past"]) assert.ok(findTarget(tree, { name }).node, `a control named ${name}`);

  /* Every word of the app's own the hand-made answers print is the fixture's: the records describe this app, not another. */
  const source = kotlinText();
  for (const words of ["Your trips", "Upcoming", "Past", "Search trips", "Sort", "Settings", "Clear past trips?", "Keep them", "Check in", "Check-in opens 24 hours before departure", "No trips yet", "Trips you book or plan show up here", "Lisbon", "Casa do Rio, Alfama", "Gion guesthouse", "Notification settings", "Push notifications", "Sign out"])
    assert.ok(source.includes(words), `the fixture's source holds "${words}"`);
});

test("the provider's answers: the pinned empty list, the clear dialog as an open surface, the disabled Check in", () => {
  const empty = composeTree(record("trips-empty.tree.json"));
  assert.ok(empty.nodes.some((one) => one.tag === "canvas-pinned"), "the pinned mark");
  assert.ok(readTreeClaims(empty, { claims: ["No trips yet", "Trips you book or plan show up here"], selector: "[data-canvas-pinned]" }).met);

  const dialog = composeTree(record("trips-clear-dialog.tree.json"));
  assert.deepEqual(dialog.surfaces, [{ role: "dialog", title: "Clear past trips?" }]);
  const read = readTreeClaims(dialog, { claims: ["Clear past trips?", "2 past trips will be removed from this phone.", "Your trips"] });
  assert.deepEqual([...read.seen].sort(), ["2 past trips will be removed from this phone.", "Clear past trips?"]);
  assert.deepEqual([...read.covered], ["Your trips"], "the list behind the dialog is covered");
  assert.equal(findTarget(dialog, { name: "Clear" }).node?.surface, 0);
  assert.ok(findTarget(dialog, { name: "Clear past trips" }).error, "the button behind the dialog cannot be pressed");

  const detail = composeTree(record("trip-detail.tree.json"));
  assert.equal(detail.route, "/trips/{id}");
  const checkIn = detail.nodes.find((one) => one.label === "Check in");
  assert.equal(checkIn?.role, "button");
  assert.equal(checkIn.enabled, false);
});

/** The Design System's sets as their manifest names them: the button and the text field of the fixture. */
const SYSTEM = {
  sets: [
    { id: "app-button", name: "App Button", source: "app/src/main/java/com/example/trips/ui/AppButton.kt" },
    { id: "app-text-field", name: "App Text Field", source: "app/src/main/java/com/example/trips/ui/AppTextField.kt" },
  ],
};

test("what the settings screen drew, joined with the Kotlin index: AppButton with its variant, and Sign out as a hand-drawn button", { skip: NO_ADAPTER }, () => {
  const names = drawnPartNames(adapter.kotlin.kotlinIndex(FIXTURE), SYSTEM);
  /* The project's composables by file, screens included, as the driver reads them with no index (kotlinComposables), and
     where each is declared (kotlinDeclarations), as the driver hands them. */
  const shot = composeDrew(record("settings.drew.json"), { names: { declared: kotlinDeclarations(FIXTURE), ...names, fileOf: { ...kotlinComposables(FIXTURE), ...names.fileOf } } });
  assert.deepEqual(shot.drew.AppButton.v.map((one) => one.p), [{ text: "Notification settings", variant: { $enum: "com.example.trips.ui.ButtonVariant.Secondary" } }]);
  assert.deepEqual(shot.drew.AppTextField.v.map((one) => one.p), [{ value: "Portland", label: "Home city" }]);
  assert.deepEqual(Object.keys(shot.parts).sort(), ["app-button", "app-text-field"]);
  assert.deepEqual(shot.copies.button?.map((one) => one.by), ["SettingsScreen"], "Sign out, and not the button inside AppButton");
  assert.equal(shot.copies["text field"], undefined, "the field inside AppTextField is the part's own");
});

test(
  "with the Kotlin index's names alone, the hand-drawn Sign out button is still a copy",
  { skip: NO_ADAPTER, todo: "composeDrew keeps a raw control only when its file is a part's file; the Kotlin index names parts' files only, so a screen's hand-drawn button is dropped" },
  () => {
    const shot = composeDrew(record("settings.drew.json"), { names: drawnPartNames(adapter.kotlin.kotlinIndex(FIXTURE), SYSTEM) });
    assert.deepEqual(shot.copies.button?.map((one) => one.by), ["SettingsScreen"]);
  },
);

test("the views screen through UI Automator: the PillButton is a button named Save, the switches carry their state", () => {
  const dumped = readDump(readFileSync(path.join(RECORDS, "legacy-settings.uiautomator.xml"), "utf8"));
  assert.ok(dumped.ok, dumped.why);
  const tree = parseDump(dumped.xml, { scale: 2.625, screen: { w: 1080, h: 2424 } });
  const save = findTarget(tree, { name: "Save" }).node;
  assert.equal(save?.tag, "save");
  assert.equal(save.role, "button");
  assert.deepEqual(
    tree.nodes.filter((one) => one.role === "switch").map((one) => [one.label, one.value]),
    [["Email", "1"], ["Push notifications", "1"], ["Text messages", "0"]],
  );
  assert.ok(readTreeClaims(tree, { claims: ["Notification settings", "Choose how Trips reaches you before you leave"] }).met);
});

/* ------------------------------------------------------------------ end to end on the emulator */

const LAB = process.env.CANVAS_ANDROID_E2E_DIR ? path.resolve(process.env.CANVAS_ANDROID_E2E_DIR) : path.join(homedir(), "design-canvas-lab", "fixtures");
const AVD = process.env.CANVAS_ANDROID_AVD || "canvas-phone";
const which = (name) => spawnSync("/usr/bin/which", [name], { encoding: "utf8" }).stdout.trim() || null;
/** What the run needs that this Mac does not have, in one line, or false. */
function missingTools() {
  const missing = [];
  if (!process.env.JAVA_HOME) missing.push("JAVA_HOME (a JDK 17 or 21)");
  if (!process.env.ANDROID_HOME && !process.env.ANDROID_SDK_ROOT) missing.push("ANDROID_HOME (the Android SDK)");
  for (const tool of ["adb", "emulator"]) if (!which(tool)) missing.push(`${tool} on PATH`);
  if (!process.env.CANVAS_GRADLE && !which("gradle")) missing.push("CANVAS_GRADLE or gradle on PATH (writes the project's Gradle wrapper)");
  if (!adapter) missing.push("the Android adapter's files");
  return missing.length > 0 ? `needs ${missing.join(", ")}` : false;
}
const E2E = process.env.CANVAS_ANDROID_E2E === "1" ? missingTools() : "set CANVAS_ANDROID_E2E=1 to build and run the fixture on the emulator (run it alone)";

/** The next free `android-compose-<n>` folder under the lab. */
function nextCopy() {
  mkdirSync(LAB, { recursive: true });
  const taken = readdirSync(LAB)
    .map((name) => /^android-compose-(\d+)$/.exec(name)?.[1])
    .filter(Boolean)
    .map(Number);
  return path.join(LAB, `android-compose-${Math.max(0, ...taken) + 1}`);
}

/** Runs a command to its end without blocking this process, its output written to `log`. */
const run = (command, args, { cwd, log, env = process.env }) =>
  new Promise((resolve) => {
    const out = createWriteStream(log);
    let text = "";
    const child = spawn(command, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", (chunk) => {
        text += chunk;
        out.write(chunk);
      });
    child.on("close", (status) => out.end(() => resolve({ status, output: text })));
  });
const lastLines = (text, n = 5) => String(text).trim().split("\n").slice(-n).join("\n");

test("end to end on the emulator: install, the drivers on the real app, snap, the Design System and the exploration", { skip: E2E, timeout: 90 * 60_000 }, async (t) => {
  const root = nextCopy();
  const records = `${root}-records`;
  mkdirSync(records, { recursive: true });
  t.diagnostic(`the copy: ${root}; its logs beside it; the provider's real answers: ${records}`);

  /* The project as its team has it: its wrapper written, the SDK named, committed. */
  copyApp(FIXTURE, root);
  writeFileSync(path.join(root, "local.properties"), `sdk.dir=${process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT}\n`);
  const wrapper = spawnSync(process.env.CANVAS_GRADLE || "gradle", ["wrapper", "--gradle-version", "8.14.3", "--no-daemon"], { cwd: root, encoding: "utf8", timeout: 20 * 60_000 });
  assert.equal(wrapper.status, 0, `gradle wrapper failed: ${lastLines(wrapper.stderr || wrapper.stdout)}`);
  const git = (...args) => spawnSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.com", ...args], { cwd: root, encoding: "utf8" });
  git("init", "-q");
  git("add", "-A");
  assert.equal(git("commit", "-qm", "Trips").status, 0, "the copy is committed");

  /* This skill's installer, then the seed: the pinned state, the question map with its options, the slot's lines. */
  const installed = spawnSync(process.execPath, [path.join(SKILL, "scripts", "install-canvas.mjs"), "--target", root], { cwd: root, encoding: "utf8" });
  writeFileSync(`${root}-install.log`, `${installed.stdout}\n${installed.stderr}`);
  assert.equal(installed.status, 0, `the install failed: ${lastLines(installed.stderr || installed.stdout)}`);
  for (const one of ["app/src/debug/AndroidManifest.xml", "app/src/debug/java/designcanvas/DesignCanvasProvider.kt"]) assert.ok(existsSync(path.join(root, one)), `the install wrote ${one}`);
  assert.match(readFileSync(path.join(root, "app/src/main/java/com/example/trips/TripsApp.kt"), "utf8"), /designcanvas\.CanvasNav\.bind\(.*\/\/ design-canvas:local/);
  laySeed(FIXTURE, root);
  const settingsFile = path.join(root, "design-canvas", "settings.json");
  const settings = readJson(settingsFile);
  settings.emulator = { ...settings.emulator, app: APP, driver: "compose", device: AVD };
  /* The app keeps its trips on the phone and talks to no server: exploring it presses nothing that reaches a backend. */
  settings.backendSafe = true;
  writeFileSync(settingsFile, `${JSON.stringify(settings, null, 2)}\n`);
  t.diagnostic(`settings: ${JSON.stringify(settings)}`);

  const [{ deviceFor }, { adapterFor }] = await Promise.all([import("../device/index.mjs"), import("../platforms/index.mjs")]);
  const device = deviceFor(settings, "android");
  const booted = await device.boot(AVD);
  assert.ok(booted.ok, `the AVD ${AVD} did not start: ${booted.why}`);
  try {
    const platform = await adapterFor(root, { settings });
    const prepared = await platform.prepare({ root, settings, canvasDir: path.join(root, "design-canvas") });
    assert.ok(!prepared.error, `the debug build: ${prepared.error}`);

    await t.test("the compose driver on the real app: the pinned empty list, a trip, and what the settings screen drew", async () => {
      const driver = await platform.openDriver({ root, settings, device });
      try {
        await driver.prepare();
        const keep = (name, value) => writeFileSync(path.join(records, name), `${JSON.stringify(value, null, 2)}\n`);

        let opened = await driver.open({ address: "/trips?canvas=empty", network: [] });
        assert.ok(opened.ok, opened.why);
        await driver.idle({ ms: 500 });
        const empty = await driver.tree();
        keep("trips-empty.tree.json", empty);
        assert.ok(readTreeClaims(empty, { claims: ["No trips yet"], selector: "[data-canvas-pinned]" }).met, JSON.stringify(empty.nodes.map((one) => one.label)));

        opened = await driver.open({ address: "/trips/2", network: [] });
        assert.ok(opened.ok, opened.why);
        await driver.idle({ ms: 500 });
        const detail = await driver.tree();
        keep("trip-detail.tree.json", detail);
        assert.equal(detail.nodes.find((one) => one.label === "Check in")?.enabled, false);

        opened = await driver.open({ address: "/settings", network: [] });
        assert.ok(opened.ok, opened.why);
        await driver.idle({ ms: 500 });
        const drew = await driver.drew?.();
        keep("settings.drew.json", drew);
        assert.ok(drew, "Compose's inspection tables answered on the settings screen (else the capture reads parts from pictures)");
        assert.ok(drew.drew.AppButton, `AppButton is drawn: ${Object.keys(drew.drew).join(", ")}`);
      } finally {
        await driver.close();
      }
    });

    await t.test("the UI Automator driver reads Notification settings, the views screen", async () => {
      const driver = await platform.openDriver({ root, settings: { ...settings, emulator: { ...settings.emulator, driver: "uiautomator" } }, device });
      try {
        await driver.prepare();
        assert.ok((await driver.open({ address: "/settings", network: [] })).ok);
        const settingsTree = await driver.tree();
        const door = findTarget(settingsTree, { name: "Notification settings" });
        assert.ok(door.node, door.error?.message);
        assert.ok((await driver.act({ node: door.node, action: "tap" })).ok);
        await driver.idle({ ms: 1_000 });
        const tree = await driver.tree();
        writeFileSync(path.join(records, "legacy-settings.tree.json"), `${JSON.stringify(tree, null, 2)}\n`);
        assert.equal(findTarget(tree, { name: "Save" }).node?.tag, "save");
      } finally {
        await driver.close();
      }
    });

    const canvasDir = path.join(root, "design-canvas");
    const snaps = [
      ["snap", []],
      ["system", ["--system-scope", "all"]],
      ["explore", ["--explore", "trips"]],
    ];
    for (const [name, args] of snaps) {
      if (name === "explore") {
        withGo(root, "trips");
        withBeside(root, "trips");
      }
      const done = await run(process.execPath, [path.join(SKILL, "tool", "snap.mjs"), ...args, "--project", root], { cwd: root, log: `${root}-${name}.log` });
      t.diagnostic(`snap ${args.join(" ")} exited ${done.status}: ${lastLines(done.output, 1)}`);
    }
    const shots = (slug) => {
      try {
        const manifest = readJson(path.join(canvasDir, "shots", slug, "manifest.json"));
        return Array.isArray(manifest.shots) ? manifest.shots : Object.entries(manifest.shots ?? {}).map(([screenId, one]) => ({ screenId, ...one }));
      } catch {
        return [];
      }
    };
    const slugs = existsSync(path.join(canvasDir, "shots")) ? readdirSync(path.join(canvasDir, "shots")).filter((one) => !one.startsWith("_")) : [];
    const all = slugs.flatMap((slug) => shots(slug).map((one) => ({ slug, ...one, words: (one.words ?? []).join("\n") })));
    t.diagnostic(`frames photographed: ${all.length} on ${slugs.join(", ") || "no canvas"}`);

    await t.test("the app's pages are photographed: the list, a trip, the settings", () => {
      for (const words of [["Your trips", "Upcoming"], ["Check-in opens 24 hours before departure"], ["Trip reminders", "Sign out"]])
        assert.ok(all.some((one) => words.every((word) => one.words.includes(word))), `a frame shows ${words.join(" and ")}`);
    });

    await t.test("the Design System holds AppButton with both variants, and Cleanup names the hand-drawn Sign out button", () => {
      const file = path.join(canvasDir, "shots", "_system", "manifest.json");
      assert.ok(existsSync(file), "the Design System was photographed");
      const button = (readJson(file).sets ?? []).find((set) => /app ?button/i.test(set.name));
      assert.ok(button, "an App Button set");
      const rows = (button.blocks ?? []).flatMap((block) => (block.rows ?? []).map((row) => `${row.id} ${row.label}`)).join(", ");
      assert.match(rows, /primary/i);
      assert.match(rows, /secondary/i);
      const cleanup = path.join(canvasDir, "generated", "cleanup.json");
      assert.ok(existsSync(cleanup), "the cleanup ran");
      const items = [readJson(cleanup)].flat().flatMap((read) => (Array.isArray(read) ? read : (read.items ?? [])));
      assert.ok(items.some((one) => one.kind === "copies" && /button/i.test(one.title)), `a copies item for the hand-drawn button: ${items.map((one) => `${one.kind}: ${one.title}`).join("; ")}`);
    });

    await t.test("the exploration: the header options inside the real list, the first-trip options on their own page", () => {
      const options = shots("trips").filter((one) => /header-|first-trip-/.test(one.screenId));
      for (const id of ["header-1-next-trip", "header-2-count-badges", "first-trip-1-checklist", "first-trip-2-pick-a-city"])
        assert.ok(options.some((one) => one.screenId.startsWith(id)), `${id} is photographed: ${options.map((one) => one.screenId).join(", ")}`);
      const nextTrip = options.find((one) => one.screenId.startsWith("header-1-next-trip"));
      assert.ok(nextTrip.words.includes("Next up") && nextTrip.words.includes("Upcoming"), "the option sits inside the real list, its tabs below it");
    });
  } finally {
    /* Only the emulator this run started is stopped; one that was already running is left as it was. */
    if (booted.started) spawnSync("adb", ["-s", device.id, "emu", "kill"], { encoding: "utf8" });
  }
});
