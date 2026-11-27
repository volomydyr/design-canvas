/**
 * The Android adapter (`tool/platforms/android.mjs`) and the Kotlin reader it indexes parts with (`tool/lang/kotlin.mjs`): the
 * parts, uses and raw controls of a Compose project, its install plan (the debug files, the Gradle and navigation lines, the
 * OkHttp interceptor), its options and their check, the option registry, the Design System registry, its prepare step and the
 * driver it opens. Source fixtures only: nothing here runs Gradle, Kotlin or an emulator.
 *
 *   node --test tool/tests/android-adapter.test.mjs
 *
 * The projects are small scratch folders written by the test. The end-to-end install needs the skill's packages (`NO_SKILL_DEPS`).
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { installPlanOf } from "../../scripts/in-project.mjs";
import { addedLinesProblem, writeLocalLines } from "../../scripts/seams.mjs";
import { buildIndex } from "../components.mjs";
import { drawnPartNames } from "../drawn-parts.mjs";
import { ANDROID_STUBS } from "../drivers/compose.mjs";
import { writeOptionRegistry } from "../explore-map.mjs";
import { optionChecker } from "../option-lint.mjs";
import { adapterFor } from "../platforms/index.mjs";
import { runPlan } from "../snap.mjs";
import { generateSystem } from "../system-generate.mjs";
import { NO_SKILL_DEPS } from "./skill-tools.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.dirname(HERE);
const SKILL = path.dirname(TOOL);
const DETECT = path.join(HERE, "fixtures", "detect");

const android = await import("../platforms/android.mjs");
const kotlin = await import("../lang/kotlin.mjs");

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
function scratch(prefix = "android-adapter-") {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
  made.push(dir);
  return dir;
}
/** A scratch project holding `files` (`rel` -> text). */
function project(files) {
  const root = path.join(scratch(), "repo");
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  if (files.gradlew !== undefined) chmodSync(path.join(root, "gradlew"), 0o755);
  return root;
}
const read = (root, rel) => readFileSync(path.join(root, rel), "utf8");
const write = (root, rel, text) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), text);
};

/* ------------------------------------------------------------------ the app, as a small Compose project */

const UI = "app/src/main/java/com/example/trips/ui";
const MAIN = "app/src/main/java/com/example/trips";

const APP_BUILD = `plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
}

android {
    namespace = "com.example.trips"
    defaultConfig { applicationId = "com.example.trips.app" }
    buildFeatures { compose = true }
}

dependencies {
    implementation(platform("androidx.compose:compose-bom:2025.01.00"))
    implementation("androidx.activity:activity-compose:1.9.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
}
`;

const BUTTON = `package com.example.trips.ui

import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.material3.Button
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.tooling.preview.Preview

enum class ButtonVariant { Primary, Secondary }

/** The app's button, in its two looks. Every action is one. */
@Composable
fun AppButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    variant: ButtonVariant = ButtonVariant.Primary,
    enabled: Boolean = true,
    loading: Boolean = false,
    interactionSource: MutableInteractionSource? = null,
) {
    Button(onClick = onClick, enabled = enabled && !loading, modifier = modifier) { Text(text) }
}

@Preview(showBackground = true)
@Composable
private fun AppButtonPreview() {
    AppButton("Book", onClick = {})
}

@Composable
private fun Spacing() {}
`;

const FIELD = `package com.example.trips.ui

import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier

@Composable
fun AppTextField(value: String, onValueChange: (String) -> Unit, label: String, modifier: Modifier = Modifier, enabled: Boolean = true) {
    OutlinedTextField(value = value, onValueChange = onValueChange, label = { Text(label) }, modifier = modifier, enabled = enabled)
}
`;

const BADGE = `package com.example.trips.ui

import androidx.compose.foundation.layout.RowScope
import androidx.compose.runtime.Composable

sealed interface Tone
data object Good : Tone
data object Bad : Tone

enum class Size { Small, Large }

@Composable
internal fun StatusBadge(size: Size, content: @Composable () -> Unit) {
    content()
}

@Composable
fun RowScope.Chip(label: String) {}

@Composable
fun TripCard(trip: Trip) {}

data class Trip(val id: String)
`;

const THEME = `package com.example.trips.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable

@Composable
fun TripsTheme(darkTheme: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    MaterialTheme(content = content)
}
`;

const SCREEN = `package com.example.trips

import androidx.compose.material3.Button
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import com.example.trips.ui.AppButton
import com.example.trips.ui.AppTextField
import com.example.trips.ui.ButtonVariant
import com.example.trips.ui.Size
import com.example.trips.ui.StatusBadge

@Composable
fun TripsScreen(onOpen: (String) -> Unit) {
    AppButton(text = "Book a trip", onClick = {}, variant = ButtonVariant.Secondary)
    AppButton("Save", onClick = { onOpen("x") })
    AppTextField(value = "", onValueChange = {}, label = "Search trips")
    StatusBadge(Size.Small) { Text("Paid") }
    Button(onClick = {}) { Text("Raw") }
    // AppButton(text = "in a comment", onClick = {})
    val words = "AppButton(text = \\"in a string\\")"
}
`;

const APP = `package com.example.trips

import androidx.compose.runtime.Composable
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.dialog
import androidx.navigation.compose.rememberNavController

@Composable
fun TripsApp() {
    val navController = rememberNavController()
    NavHost(navController, startDestination = "trips") {
        composable("trips") { TripsScreen {} }
        composable("trips/{id}") { }
        composable(route = "settings?tab={tab}") { }
        dialog("confirm") { }
    }
}
`;

const API = `package com.example.trips.data

import okhttp3.OkHttpClient

val client = OkHttpClient.Builder()
    .build()
`;

const LEGACY = `package com.example.trips.legacy

import android.content.Context
import android.util.AttributeSet
import com.google.android.material.button.MaterialButton

class PrimaryButton @JvmOverloads constructor(context: Context, attrs: AttributeSet? = null) : MaterialButton(context, attrs)

class DangerButton(context: Context) : PrimaryButton(context)

class SettingsActivity : AppCompatActivity()
`;

/** The small Compose app every test reads (pass `more` to add or replace files). */
function tripsApp(more = {}) {
  return project({
    "settings.gradle.kts": 'rootProject.name = "Trips"\ninclude(":app")\n',
    "build.gradle.kts": "plugins {\n    alias(libs.plugins.android.application) apply false\n    alias(libs.plugins.kotlin.compose) apply false\n}\n",
    "gradle/libs.versions.toml": '[versions]\nagp = "8.13.0"\nkotlin = "2.2.0"\n\n[plugins]\nandroid-application = { id = "com.android.application", version.ref = "agp" }\nkotlin-compose = { id = "org.jetbrains.kotlin.plugin.compose", version.ref = "kotlin" }\n',
    gradlew: "#!/bin/sh\nexit 0\n",
    "app/build.gradle.kts": APP_BUILD,
    "app/src/main/AndroidManifest.xml": '<manifest xmlns:android="http://schemas.android.com/apk/res/android" />\n',
    [`${UI}/AppButton.kt`]: BUTTON,
    [`${UI}/AppTextField.kt`]: FIELD,
    [`${UI}/StatusBadge.kt`]: BADGE,
    [`${UI}/theme/Theme.kt`]: THEME,
    [`${MAIN}/TripsScreen.kt`]: SCREEN,
    [`${MAIN}/TripsApp.kt`]: APP,
    [`${MAIN}/data/Api.kt`]: API,
    [`${MAIN}/legacy/Buttons.kt`]: LEGACY,
    "app/src/main/res/layout/settings.xml": '<LinearLayout>\n  <com.example.trips.legacy.PrimaryButton android:text="@string/save" />\n</LinearLayout>\n',
    "app/src/main/res/values/strings.xml": '<resources>\n  <string name="save">Save changes</string>\n</resources>\n',
    "app/src/test/java/com/example/trips/AppButtonTest.kt": 'package com.example.trips\n\nfun check() { AppButton("Test", onClick = {}) }\n',
    "app/src/debug/java/designcanvas/CanvasSlot.kt": "package designcanvas\n\n@Composable\nfun CanvasSlot(name: String, content: @Composable () -> Unit) { content() }\n",
    ...more,
  });
}

/* ------------------------------------------------------------------ the Kotlin reader */

test("valueOf reads what an argument is: words, numbers, switches, sizes, enum constants, lambdas", () => {
  assert.deepEqual(kotlin.valueOf('"Book a trip"'), { kind: "string", value: "Book a trip" });
  assert.deepEqual(kotlin.valueOf('"say \\"hi\\""'), { kind: "string", value: 'say "hi"' });
  assert.equal(kotlin.valueOf('"Hi $name"').kind, "expr", "a template is the caller's code");
  assert.deepEqual(kotlin.valueOf("12"), { kind: "number", type: "int", value: 12 });
  assert.deepEqual(kotlin.valueOf("1.5f"), { kind: "number", type: "float", value: 1.5 });
  assert.deepEqual(kotlin.valueOf("true"), { kind: "bool", value: true });
  assert.deepEqual(kotlin.valueOf("16.dp"), { kind: "unit", unit: "dp", value: 16 });
  assert.deepEqual(kotlin.valueOf("ButtonVariant.Secondary"), { kind: "case", type: "ButtonVariant", value: "Secondary" });
  assert.deepEqual(kotlin.valueOf("{ a, b -> }"), { kind: "lambda", params: 2, text: "{ a, b -> }" });
  assert.equal(kotlin.valueOf("{}").params, 0);
  assert.equal(kotlin.valueOf("MaterialTheme.colorScheme.primary").kind, "expr");
  assert.equal(kotlin.valueOf("trip.title").kind, "expr");
});

test("one file read alone: composables with their parameters, previews, themes, enums and sealed cases, View classes", () => {
  const read = kotlin.readKotlin(BUTTON);
  assert.equal(read.package, "com.example.trips.ui");
  assert.deepEqual(read.enums, { ButtonVariant: ["Primary", "Secondary"] });
  assert.deepEqual(
    read.parts.map((one) => [one.name, one.local]),
    [
      ["AppButton", false],
      ["Spacing", true],
    ],
    "the preview is no part; a private composable is the file's own",
  );
  const button = read.parts[0];
  assert.deepEqual(
    button.params.map((one) => [one.name, one.type, one.default]),
    [
      ["text", "String", null],
      ["onClick", "() -> Unit", null],
      ["modifier", "Modifier", "Modifier"],
      ["variant", "ButtonVariant", "ButtonVariant.Primary"],
      ["enabled", "Boolean", "true"],
      ["loading", "Boolean", "false"],
      ["interactionSource", "MutableInteractionSource?", "null"],
    ],
  );
  assert.ok(read.functions.find((one) => one.name === "AppButtonPreview").preview);
  const badge = kotlin.readKotlin(BADGE);
  assert.deepEqual(badge.enums, { Size: ["Small", "Large"], Tone: ["Good", "Bad"] }, "a sealed type's objects are its cases");
  assert.deepEqual(badge.parts.map((one) => one.name).sort(), ["StatusBadge", "TripCard"], "a composable with a receiver is callable only in its scope");
  assert.deepEqual(kotlin.readKotlin(THEME).themes.map((one) => one.name), ["TripsTheme"]);
  assert.deepEqual(kotlin.readKotlin(SCREEN).parts, [], "a screen is no part");
  const legacy = kotlin.readKotlin(LEGACY);
  assert.deepEqual(
    legacy.parts.map((one) => [one.name, one.kind, one.bases]),
    [
      ["PrimaryButton", "view", ["MaterialButton"]],
      ["DangerButton", null, ["PrimaryButton"]],
    ],
    "an Activity is never a part; a subclass of a project View is settled by the index",
  );
  assert.deepEqual(legacy.parts[0].params.map((one) => [one.name, one.type, one.default]), [
    ["context", "Context", null],
    ["attrs", "AttributeSet?", "null"],
  ]);
});

test("the Kotlin index: parts by file, variant props, uses outside comments, strings, tests and the canvas's own files, raw controls", () => {
  const root = tripsApp();
  const index = kotlin.kotlinIndex(root);
  assert.ok(!index.files.some((file) => file.includes("/src/test/")), "a test source set is never read");
  assert.ok(!index.files.some((file) => file.includes("designcanvas")), "the canvas's files in the debug source set are never read");
  assert.deepEqual(Object.keys(index.components).sort(), [`${MAIN}/legacy/Buttons.kt`, `${UI}/AppButton.kt`, `${UI}/AppTextField.kt`, `${UI}/StatusBadge.kt`]);
  const button = index.components[`${UI}/AppButton.kt`];
  assert.deepEqual(button.exports, ["AppButton"]);
  assert.deepEqual(button.props, { variant: ["Primary", "Secondary"] });
  assert.equal(button.language, "kotlin");
  assert.equal(button.doc, "The app's button, in its two looks.");
  assert.deepEqual(button.importedBy, [`${MAIN}/TripsScreen.kt`]);
  assert.deepEqual(button.draws, ["Button"], "the raw control its body draws");
  const part = button.kotlin.parts.AppButton;
  assert.deepEqual(part.switches, ["enabled", "loading"]);
  assert.equal(part.uses, 2, "the comment, the string and the test file are no uses");
  assert.deepEqual(
    part.sites.map((one) => [one.in, one.args.map((arg) => [arg.label, arg.value.kind])]),
    [
      [
        "TripsScreen",
        [
          ["text", "string"],
          ["onClick", "lambda"],
          ["variant", "case"],
        ],
      ],
      [
        "TripsScreen",
        [
          [null, "string"],
          ["onClick", "lambda"],
        ],
      ],
    ],
  );
  assert.deepEqual(part.previews.map((one) => one.in), ["AppButtonPreview"]);
  assert.deepEqual(index.components[`${UI}/StatusBadge.kt`].exports, ["StatusBadge", "TripCard"], "an internal composable is shared inside the module");
  assert.deepEqual(index.components[`${UI}/StatusBadge.kt`].kotlin.parts.StatusBadge.sites[0].trailing.map((one) => one.text), ['{ Text("Paid") }']);
  const legacy = index.components[`${MAIN}/legacy/Buttons.kt`];
  assert.deepEqual(legacy.exports, ["DangerButton", "PrimaryButton"], "a subclass of a project View is a View part");
  assert.deepEqual(legacy.importedBy, ["app/src/main/res/layout/settings.xml"], "a layout that names the class uses it");
  assert.deepEqual(index.raw[`${MAIN}/TripsScreen.kt`], { Button: 1 });
  assert.deepEqual(index.enums.ButtonVariant, { package: "com.example.trips.ui", constants: ["Primary", "Secondary"] });
  assert.deepEqual(index.themes.map((one) => `${one.package}.${one.name}`), ["com.example.trips.ui.theme.TripsTheme"]);
});

/* ------------------------------------------------------------------ the registry and the component index */

test("adapterFor loads the Android adapter for a Gradle app; the component index and the drew names read Kotlin parts through it", async () => {
  const adapter = await adapterFor(path.join(DETECT, "android-compose"), { settings: null });
  assert.equal(adapter.file, path.join(TOOL, "platforms", "android.mjs"));
  assert.equal(adapter.platform, "android");
  assert.deepEqual(
    { ...adapter.capabilities },
    { capture: "device", explorer: "device", slot: true, page: true, specimen: true, system: true, openProof: "device", network: "runtime", abortsWrites: false, address: "route" },
  );
  assert.equal(adapter.option.ext, ".kt");
  assert.equal(typeof adapter.prepare, "function");
  const plan = runPlan(adapter, {});
  assert.equal(plan.kind, "device");
  assert.equal(plan.explorer, "explore-device.mjs");
  assert.equal(plan.capture, "capture-device.mjs");
  assert.equal(typeof plan.prepare, "function", "the Gradle install runs before a round");

  const root = tripsApp();
  const own = await adapterFor(root, { settings: null });
  const index = buildIndex({ root, registry: null, adapter: own });
  assert.deepEqual(index.components[`${UI}/AppButton.kt`].exports, ["AppButton"]);
  assert.equal(index.components[`${UI}/AppButton.kt`].importers, 1);
  assert.deepEqual(index.raw[`${MAIN}/TripsScreen.kt`], { Button: 1 });
  const names = drawnPartNames(index, null);
  assert.deepEqual(names.fileOf.AppButton, [`${UI}/AppButton.kt`], "the Kotlin index is the compose driver's names");
});

test("routes are the app's Navigation Compose destinations", () => {
  assert.deepEqual(android.routeFiles(tripsApp()), [
    { route: "/confirm", file: `${MAIN}/TripsApp.kt`, dynamic: false },
    { route: "/settings", file: `${MAIN}/TripsApp.kt`, dynamic: false },
    { route: "/trips", file: `${MAIN}/TripsApp.kt`, dynamic: false },
    { route: "/trips/{id}", file: `${MAIN}/TripsApp.kt`, dynamic: true },
  ]);
});

/* ------------------------------------------------------------------ the install plan */

test("a Compose app's plan: the stubs into src/debug, the source set, ui-tooling, the navigation and OkHttp lines, the states starter", async () => {
  const root = tripsApp();
  const { plan, problems, label } = await installPlanOf(root, SKILL, { needs: { pin: true, specimen: true, explore: true } });
  assert.deepEqual(problems, []);
  assert.equal(label, "Android");
  assert.deepEqual(
    plan.files.filter((one) => one.from).map((one) => [one.path, path.relative(SKILL, one.from)]),
    ANDROID_STUBS.map((one) => [`app/${one.to}`, path.join("stubs", "android", one.from)]),
    "every stub, the OkHttp one too: this app uses OkHttp",
  );
  assert.deepEqual(plan.files.filter((one) => one.text !== undefined).map((one) => [one.path, one.overwrite]), [[android.STATES_FILE, false]]);
  assert.deepEqual(plan.kit, ["types.ts", "system.ts"]);
  assert.deepEqual(plan.settings, { emulator: { app: "com.example.trips.app", driver: "compose" } });
  assert.deepEqual(plan.localLines.map((one) => one.file), ["app/build.gradle.kts", "app/build.gradle.kts", `${MAIN}/TripsApp.kt`, `${MAIN}/data/Api.kt`]);

  /* Every line is added, marked, and found again: a second install writes nothing. */
  const out = writeLocalLines(root, plan.localLines, { label: "Android" });
  assert.deepEqual(out.refused, []);
  assert.deepEqual(out.todo, []);
  assert.deepEqual(out.written, ["app/build.gradle.kts", "app/build.gradle.kts", `${MAIN}/TripsApp.kt`, `${MAIN}/data/Api.kt`]);
  assert.equal(addedLinesProblem(APP_BUILD, read(root, "app/build.gradle.kts")), null);
  assert.match(read(root, "app/build.gradle.kts"), /^android\.sourceSets\.getByName\("debug"\)\.java\.srcDirs\("\.\.\/design-canvas\/project", "\.\.\/design-canvas\/generated\/android"\) \/\/ design-canvas:local$/m);
  assert.match(read(root, "app/build.gradle.kts"), /^dependencies \{ debugImplementation\("androidx\.compose\.ui:ui-tooling"\) \} \/\/ design-canvas:local$/m, "versionless under the Compose BOM");
  assert.match(
    read(root, `${MAIN}/TripsApp.kt`),
    /val navController = rememberNavController\(\)\n {4}designcanvas\.CanvasNav\.bind\(\{ navController\.navigate\(it\) \}\) \{ navController\.currentBackStackEntry\?\.let \{ designcanvas\.CanvasNav\.filled\(it\.destination\.route, it\.arguments\) \} \} \/\/ design-canvas:local\n/,
  );
  assert.match(read(root, `${MAIN}/data/Api.kt`), /OkHttpClient\.Builder\(\)\n {4}\.addInterceptor\(designcanvas\.CanvasOkHttp\.interceptor\) \/\/ design-canvas:local\n {4}\.build\(\)/);
  assert.equal(writeLocalLines(root, plan.localLines).written.length, 0, "found again");
  assert.ok(plan.todo.some((line) => /CanvasStates\.kt: write what each declared state sets up/.test(line)), plan.todo.join("\n"));
  assert.ok(plan.todo.some((line) => /release of this working copy/.test(line)), "the release-build note");
  assert.equal(android.abortsWritesFor(root), true, "its saves are stopped once the interceptor line is in");
  assert.equal(android.abortsWritesFor(tripsApp()), false, "not before");
});

test("a team's own debug manifest takes the canvas's block inside its <application>; the canvas's own copy stays a file", async () => {
  const team = '<?xml version="1.0" encoding="utf-8"?>\n<manifest xmlns:android="http://schemas.android.com/apk/res/android">\n    <application>\n        <meta-data android:name="x" android:value="y" />\n    </application>\n</manifest>\n';
  const root = tripsApp({ "app/src/debug/AndroidManifest.xml": team });
  const { plan } = await installPlanOf(root, SKILL, { needs: {} });
  assert.ok(!plan.files.some((one) => one.path.endsWith("AndroidManifest.xml")), "the team's file is never replaced");
  const entry = plan.localLines.find((one) => one.file === "app/src/debug/AndroidManifest.xml");
  const after = entry.add(team);
  assert.equal(addedLinesProblem(team, after), null, "only added lines, each kept local by the block");
  assert.match(after, /<meta-data android:name="x" android:value="y" \/>\n {8}<!-- design-canvas:local begin -->\n {8}<provider\n {12}android:name="designcanvas\.DesignCanvasProvider"/);
  assert.match(after, /<!-- design-canvas:local end -->\n {4}<\/application>/);
  const bare = '<manifest xmlns:android="http://schemas.android.com/apk/res/android">\n</manifest>\n';
  const added = entry.add(bare);
  assert.equal(addedLinesProblem(bare, added), null);
  assert.match(added, /<!-- design-canvas:local begin -->\n {4}<application>\n {8}<provider/);

  const ours = tripsApp({ "app/src/debug/AndroidManifest.xml": read(SKILL, "stubs/android/AndroidManifest.xml") });
  const again = (await installPlanOf(ours, SKILL, { needs: {} })).plan;
  assert.ok(again.files.some((one) => one.path === "app/src/debug/AndroidManifest.xml"), "an earlier install's copy is the canvas's own");
});

test("an app built with Views only gets no files: its pieces are to-dos and its driver is UI Automator", async () => {
  const root = project({
    "settings.gradle": "include ':app'\n",
    "app/build.gradle": "plugins { id 'com.android.application' }\nandroid { namespace 'com.example.legacy' }\n",
    "app/src/main/java/com/example/legacy/Main.kt": "package com.example.legacy\n\nclass MainActivity : AppCompatActivity()\n",
  });
  const { plan, problems } = await installPlanOf(root, SKILL, { needs: { pin: true, specimen: true, explore: true } });
  assert.deepEqual(problems, []);
  assert.deepEqual(plan.files, []);
  assert.deepEqual(plan.localLines, []);
  assert.deepEqual(plan.settings, { emulator: { app: "com.example.legacy", driver: "uiautomator" } });
  assert.equal(plan.todo.filter((line) => /does not use Jetpack Compose/.test(line)).length, 3, plan.todo.join("\n"));
});

test("Groovy build files get Groovy lines; ui-tooling takes the module's Compose version when there is no BOM, a to-do when neither", () => {
  const groovy = { dir: "app", kts: false, text: 'dependencies { implementation "androidx.compose.ui:ui:1.7.5" }' };
  assert.equal(android.sourceSetLine(groovy), 'android.sourceSets.debug.java.srcDirs += ["../design-canvas/project", "../design-canvas/generated/android"] // design-canvas:local');
  const root = project({});
  assert.equal(android.toolingLine(groovy, root), 'dependencies { debugImplementation "androidx.compose.ui:ui-tooling:1.7.5" } // design-canvas:local');
  assert.equal(android.toolingLine({ ...groovy, text: "" }, root), null);
  assert.equal(android.sourceSetLine({ dir: ".", kts: true }), 'android.sourceSets.getByName("debug").java.srcDirs("design-canvas/project", "design-canvas/generated/android") // design-canvas:local');
});

test("the installer writes the plan into a Compose app: the stubs, the marked lines, the exclude list, and the check passes", { skip: NO_SKILL_DEPS }, () => {
  const root = tripsApp();
  /* The debug source set holds no team file here: the canvas's own files are what the install puts there. */
  rmSync(path.join(root, "app", "src", "debug"), { recursive: true, force: true });
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", CANVAS_ANSWERS_FILE: path.join(path.dirname(root), "answers.json") };
  const git = (...args) => execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
  git("init", "-q");
  git("add", "-A");
  git("commit", "-qm", "the team's project", "--no-verify");
  const run = (script) => spawnSync(process.execPath, [path.join(SKILL, "scripts", script), "--target", root], { cwd: root, env, encoding: "utf8" });
  const first = run("install-canvas.mjs");
  assert.equal(first.status, 0, `${first.stdout}${first.stderr}`);
  for (const stub of ANDROID_STUBS) assert.equal(read(root, `app/${stub.to}`), read(SKILL, path.join("stubs", "android", stub.from)), stub.to);
  assert.deepEqual(JSON.parse(read(root, "design-canvas/settings.json")).emulator, { app: "com.example.trips.app", driver: "compose" });
  const exclude = read(root, ".git/info/exclude");
  for (const stub of ANDROID_STUBS) assert.match(exclude, new RegExp(`^/app/${stub.to.replace(/[.]/g, "\\.")}$`, "m"), stub.to);
  assert.match(read(root, "app/build.gradle.kts"), /design-canvas\/generated\/android"\) \/\/ design-canvas:local$/m);
  const status = spawnSync("git", ["status", "--porcelain"], { cwd: root, env, encoding: "utf8" }).stdout;
  assert.doesNotMatch(status, /src\/debug/, "the stubs never show as the team's changes");
  const checked = run("check-install.mjs");
  const failures = `${checked.stdout}${checked.stderr}`
    .split("\n")
    .filter((line) => line.startsWith("  - "))
    .filter((line) => !/project\/flows\.ts is still the starter/.test(line));
  assert.deepEqual(failures, [], `${checked.stdout}${checked.stderr}`);
});

/* ------------------------------------------------------------------ options */

const MAP = { questions: [{ id: "header", states: [{ id: "default" }, { id: "empty" }], today: { route: "/trips" }, slot: `${MAIN}/TripsScreen.kt:14` }] };

/** An option file as the adapter wants it, with `body` inside its states map. */
const optionFile = ({ id = "1-grouped", jvm = android.jvmNameOf(id), pkg = android.optionPackage("trips", "header", id), body = '    "default" to { props -> AppButton(text = "Book a trip", onClick = {}) },', extra = "" } = {}) => `@file:JvmName("${jvm}")
package ${pkg}

import androidx.compose.runtime.Composable
import com.example.trips.ui.AppButton
import designcanvas.OptionInfo
${extra}
val option = OptionInfo(label = "Grouped by month", note = "Trips under a heading per month")

val states: Map<String, @Composable (Map<String, Any?>) -> Unit> = mapOf(
${body}
)
`;

test("option files: <n>-<name>.kt in a package of their own, and the registry Explore.kt that names each one", async () => {
  assert.equal(android.option.file(2, "by-city"), "2-by-city.kt");
  assert.ok(android.option.pattern.test("2-by-city.kt") && !android.option.pattern.test("2_by_city.kt"));
  assert.equal(android.option.idOf("/x/2-by-city.kt"), "2-by-city");
  assert.equal(android.jvmNameOf("2-by-city"), "Option2ByCity");
  assert.equal(android.optionPackage("trips-list", "in", "1-grouped"), "designcanvas.explore.trips_list.in_.o1_grouped", "a hyphen and a keyword are written out of the way");
  assert.equal(android.questionPackage("trips", "header"), "designcanvas.explore.trips.header");

  const root = tripsApp();
  const canvasDir = path.join(root, "design-canvas");
  write(canvasDir, "project/explore/trips/map.json", JSON.stringify(MAP));
  write(canvasDir, "project/explore/trips/header/1-grouped.kt", optionFile());
  write(canvasDir, "project/explore/trips/header/2-by-city.kt", optionFile({ id: "2-by-city" }));
  const adapter = await adapterFor(root, { settings: null });
  assert.equal(writeOptionRegistry(canvasDir, { option: adapter.option }), true);
  const text = read(canvasDir, android.EXPLORE_FILE);
  assert.match(text, /^package designcanvas\.generated$/m);
  assert.match(text, /^object CanvasExplore : CanvasOptionSource \{$/m, "the class name the provider loads (designcanvas.generated.CanvasExplore)");
  assert.match(text, /"trips\/header\/1-grouped" to CanvasOption\(designcanvas\.explore\.trips\.header\.o1_grouped\.option, designcanvas\.explore\.trips\.header\.o1_grouped\.states\),/);
  assert.match(text, /"trips\/header\/2-by-city" to CanvasOption\(designcanvas\.explore\.trips\.header\.o2_by_city\.option/);
  assert.equal(writeOptionRegistry(canvasDir, { option: adapter.option }), false, "written only when it changes");
  assert.match(android.exploreRegistry([]).text, /override val options: Map<String, CanvasOption> = emptyMap\(\)/);
});

test("the option check reads a Kotlin option without a compiler", async () => {
  const root = tripsApp();
  const canvasDir = path.join(root, "design-canvas");
  const adapter = await adapterFor(root, { settings: null });
  const checker = optionChecker({ root, canvasDir, slug: "trips", adapter });
  assert.equal(checker.problem, undefined, "no typescript needed");
  const question = MAP.questions[0];
  const file = path.join(canvasDir, "project/explore/trips/header/1-grouped.kt");
  const check = (text, more = {}) => checker.check({ file, text, question, ...more });

  const good = check(optionFile());
  assert.deepEqual(good.problems, []);
  assert.deepEqual(good.states, ["default"]);
  assert.deepEqual(good.fields, { label: "Grouped by month", note: "Trips under a heading per month" });
  assert.deepEqual(good.newCopy, [], "the product says Book a trip already");

  const said = (text, more) => check(text, more).problems.join("\n");
  assert.match(said(optionFile({ jvm: "Grouped" })), /names itself Grouped on the JVM: write `@file:JvmName\("Option1Grouped"\)`/);
  assert.match(said(optionFile({ pkg: "com.example.trips" })), /declares package com\.example\.trips: write `package designcanvas\.explore\.trips\.header\.o1_grouped`/);
  assert.match(said(optionFile({ body: '    "empty" to { _ -> },' })), /draws no "default", the main state every option is drawn in first/);
  assert.match(said(optionFile({ body: '    "default" to { _ -> },\n    "loading" to { _ -> },' })), /draws "loading", which the question map does not name/);
  assert.match(said(optionFile({ body: '    "default" to { _ -> Button(onClick = {}) { Text("Go") } },' })), /a raw Button\(: the product draws the button job with its own part \(AppButton\)/);
  assert.equal(said(optionFile({ body: '    // design-canvas:bespoke the map pin is a one-off control\n    "default" to { _ -> Button(onClick = {}) { Text("Go") } },' })), "");
  assert.match(said(optionFile({ extra: "import com.example.trips.ui.AppChip\n" })), /imports com\.example\.trips\.ui\.AppChip, which com\.example\.trips\.ui does not declare/);
  assert.match(said(optionFile({ extra: "import designcanvas.generated.CanvasExplore\n" })), /from the canvas's own files/);
  assert.match(said(optionFile({ body: '    "default" to { _ -> TripsScreen {} },' }), { inScreen: true }), /draws TripsScreen, a whole screen/);
  assert.deepEqual(check(optionFile({ body: '    "default" to { _ -> Text("Your next trip") },' })).newCopy, ["Your next trip"]);
  assert.match(check("package designcanvas.explore.trips.header\n", { shared: true, inScreen: true }).problems.join("\n"), /delete this file/);
});

/* ------------------------------------------------------------------ the Design System */

/** The plan's sets for the trips app, as system-generate.mjs hands them to `specimenSource`. */
const SETS = [
  {
    id: "app-button",
    part: "AppButton",
    source: `${UI}/AppButton.kt`,
    columns: ["default", "pressed", "disabled", "busy"],
    busy: "loading",
    variants: [
      { id: "secondary", replay: true, look: { variant: "Secondary" }, props: { text: "Book a trip", variant: { $enum: "com.example.trips.ui.ButtonVariant.Secondary" } }, children: [] },
      { id: "default", replay: true, look: {}, props: {}, children: [] },
      { id: "cut", replay: false, props: {}, children: [] },
    ],
  },
  { id: "app-text-field", part: "AppTextField", source: `${UI}/AppTextField.kt`, columns: ["default", "focus", "disabled"], busy: null, variants: [{ id: "default", replay: true, props: {}, children: [] }] },
  { id: "status-badge", part: "StatusBadge", source: `${UI}/StatusBadge.kt`, columns: ["default"], busy: null, variants: [{ id: "small", replay: true, props: { size: { $enum: "com.example.trips.ui.Size.Small" } }, children: ["Paid"] }] },
  { id: "primary-button", part: "PrimaryButton", source: `${MAIN}/legacy/Buttons.kt`, columns: ["default", "pressed", "disabled", "focus"], busy: null, variants: [{ id: "default", replay: true, props: {}, children: [] }] },
  { id: "trip-card", part: "TripCard", source: `${UI}/StatusBadge.kt`, columns: ["default"], busy: null, variants: [{ id: "default", replay: true, props: {}, children: [] }] },
];

test("System.kt: each cell a part drawn alone from what the screens handed it, in the app's theme; what cannot be written is left to the cuts", () => {
  const root = tripsApp();
  const out = android.systemKotlin(SETS, kotlin.kotlinIndex(root));
  const cell = (id) => out.cells.find((one) => one.id === `canvas-cell:${id}`)?.code ?? null;
  assert.equal(cell("app-button/secondary/default"), 'com.example.trips.ui.AppButton(text = "Book a trip", onClick = {}, variant = com.example.trips.ui.ButtonVariant.Secondary)');
  assert.equal(cell("app-button/secondary/pressed"), 'com.example.trips.ui.AppButton(text = "Book a trip", onClick = {}, variant = com.example.trips.ui.ButtonVariant.Secondary, interactionSource = designcanvas.canvasPressed())');
  assert.equal(cell("app-button/secondary/disabled"), 'com.example.trips.ui.AppButton(text = "Book a trip", onClick = {}, variant = com.example.trips.ui.ButtonVariant.Secondary, enabled = false)');
  assert.equal(cell("app-button/secondary/busy"), 'com.example.trips.ui.AppButton(text = "Book a trip", onClick = {}, variant = com.example.trips.ui.ButtonVariant.Secondary, loading = true)');
  assert.equal(cell("app-button/default/default"), 'com.example.trips.ui.AppButton(text = "Book", onClick = {})', "the preview's words, when the screens recorded none");
  assert.equal(cell("app-button/cut/default"), null, "a variant the app does not draw again is cut from its screen");
  assert.equal(cell("app-text-field/default/focus"), 'com.example.trips.ui.AppTextField(value = "", onValueChange = {}, label = "Search trips", modifier = canvasFocused())');
  assert.equal(cell("status-badge/small/default"), 'com.example.trips.ui.StatusBadge(size = com.example.trips.ui.Size.Small, content = { androidx.compose.material3.Text("Paid") })');
  assert.equal(cell("primary-button/default/default"), "androidx.compose.ui.viewinterop.AndroidView(factory = { com.example.trips.legacy.PrimaryButton(it) })");
  assert.equal(cell("primary-button/default/disabled"), "androidx.compose.ui.viewinterop.AndroidView(factory = { com.example.trips.legacy.PrimaryButton(it).apply { isEnabled = false } })");
  assert.deepEqual(
    out.left.map((one) => [one.set, one.state ?? null, one.why]),
    [
      ["primary-button", "focus", "a View part is not drawn focus from outside"],
      ["trip-card", null, "no preview or call site gives its trip as a literal"],
    ],
  );
  assert.match(out.text, /^package designcanvas\.generated$/m);
  assert.match(out.text, /^object CanvasSystem : CanvasSystemSource \{$/m, "the class name the provider loads (designcanvas.generated.CanvasSystem)");
  assert.match(out.text, /^ {8}CanvasCell\("app-button", "secondary", "default"\) \{ com\.example\.trips\.ui\.AppButton\(/m);
  assert.match(out.text, /override fun Theme\(content: @Composable \(\) -> Unit\) \{\n {8}com\.example\.trips\.ui\.theme\.TripsTheme \{ content\(\) \}/);
  assert.match(out.text, /private fun canvasFocused\(\): Modifier \{/);
  assert.match(out.text, /^import androidx\.compose\.ui\.focus\.focusRequester$/m);
  const plain = android.systemKotlin(SETS.slice(0, 1), kotlin.kotlinIndex(root)).text;
  assert.doesNotMatch(plain, /FocusRequester/, "no focus helper, and none of its imports, when no cell takes the focus");
});

test("generateSystem writes System.kt through the adapter and names it in the plan", async () => {
  const root = tripsApp();
  const canvasDir = path.join(root, "design-canvas");
  const adapter = await adapterFor(root, { settings: null });
  const done = await generateSystem({ root, canvasDir, adapter, sets: SETS.slice(0, 2) });
  assert.equal(done.specimen, "native");
  assert.deepEqual(done.files.map((one) => path.relative(canvasDir, one.file)), [path.join("generated", "android", "System.kt"), path.join("generated", "system-plan.json")]);
  assert.equal(JSON.parse(done.files[1].text).registry, "generated/android/System.kt");
  assert.match(done.files[0].text, /CanvasCell\("app-text-field", "default", "focus"\)/);
});

/* ------------------------------------------------------------------ prepare */

test("prepare installs the debug build with the Gradle wrapper, again only when something it is made of changed", async () => {
  const root = tripsApp();
  const calls = [];
  let answer = { status: 0, stdout: "BUILD SUCCESSFUL", stderr: "" };
  const run = (file, args, opts) => {
    calls.push([path.relative(root, file), args, path.relative(root, opts.cwd)]);
    return answer;
  };
  const first = await android.prepare({ root, settings: {}, run });
  assert.deepEqual(first, { rebuilt: true, why: "ran ./gradlew :app:installDebug" });
  assert.deepEqual(calls, [["gradlew", [":app:installDebug", "--console=plain"], ""]]);
  const second = await android.prepare({ root, settings: {}, run });
  assert.equal(second.rebuilt, false);
  assert.match(second.why, /nothing the debug build is made of changed since the last \.\/gradlew :app:installDebug/);
  assert.equal(calls.length, 1);

  /* An option written by the round is part of the debug build. */
  write(root, "design-canvas/project/explore/trips/header/1-grouped.kt", optionFile());
  const later = (Date.now() + 60_000) / 1000;
  utimesSync(path.join(root, "design-canvas/project/explore/trips/header/1-grouped.kt"), later, later);
  assert.equal((await android.prepare({ root, settings: {}, run })).rebuilt, true);
  assert.equal(calls.length, 2);

  answer = { status: 1, stdout: "", stderr: "e: file.kt:3:1 Unresolved reference: AppChip\n\nFAILURE: Build failed with an exception.\n" };
  const failed = await android.prepare({ root, settings: { gradle: { module: ":mobile", variant: "stagingDebug" } }, run, force: true });
  assert.equal(failed.error, "./gradlew :mobile:installStagingDebug failed (exit 1): e: file.kt:3:1 Unresolved reference: AppChip");
  assert.match((await android.prepare({ root: project({ "app/build.gradle": "plugins { id 'com.android.application' }\n" }), settings: {}, run })).error, /no Gradle wrapper \(gradlew\)/);
});

/* ------------------------------------------------------------------ the driver */

test("openDriver hands the driver the app's package from Gradle and, for Compose, the Kotlin index as its names", async () => {
  const root = tripsApp();
  const driversDir = scratch("android-drivers-");
  const fake = `export function createDriver(ctx) { globalThis.__androidCtx = ctx; const ok = async () => ({ ok: true }); return { name: "fake", prepare: ok, open: ok, tree: async () => null, act: ok, idle: ok, close: ok }; }\n`;
  writeFileSync(path.join(driversDir, "compose.mjs"), fake);
  writeFileSync(path.join(driversDir, "uiautomator.mjs"), fake);
  const device = { platform: "android" };

  await android.openDriver({ root, settings: { emulator: { driver: "compose" } }, device, driversDir });
  const ctx = globalThis.__androidCtx;
  assert.equal(ctx.appId, "com.example.trips.app");
  assert.equal(ctx.platform, "android");
  assert.equal(typeof ctx.namesOf, "function");
  const names = await ctx.namesOf();
  assert.deepEqual(names.fileOf.AppButton, [`${UI}/AppButton.kt`]);

  await android.openDriver({ root, settings: { emulator: { driver: "uiautomator", app: "com.example.other" } }, device, driversDir });
  assert.equal(globalThis.__androidCtx.appId, undefined, "the settings' package wins");
  assert.equal(globalThis.__androidCtx.namesOf, undefined, "UI Automator reads no owners");
  delete globalThis.__androidCtx;
});

test("the detection fixture's module: its package from the namespace, Compose on, no OkHttp, the default task", () => {
  const mod = android.moduleOf(path.join(DETECT, "android-compose"));
  assert.deepEqual(
    { dir: mod.dir, buildFile: mod.buildFile, kts: mod.kts, gradlePath: mod.gradlePath, appId: mod.appId, compose: mod.compose, okhttp: mod.okhttp },
    { dir: "app", buildFile: "app/build.gradle.kts", kts: true, gradlePath: ":app", appId: "com.example.trips", compose: true, okhttp: false },
  );
  assert.equal(android.installTask({}, mod), ":app:installDebug");
  assert.ok(existsSync(path.join(SKILL, "stubs", "android", "designcanvas", "CanvasState.kt")));
  assert.match(read(SKILL, "stubs/android/designcanvas/CanvasState.kt"), /"designcanvas\.project\.CanvasStates"[\s\S]*"designcanvas\.generated\.CanvasExplore"[\s\S]*"designcanvas\.generated\.CanvasSystem"/, "the class names the generated files declare");
  assert.match(android.STATES_STARTER, /^package designcanvas\.project$/m);
  assert.match(android.STATES_STARTER, /^object CanvasStates : CanvasStateSource \{$/m);
});
