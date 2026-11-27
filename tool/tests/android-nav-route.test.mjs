/**
 * The route an Android app reports to the canvas, as the emulator showed it. Navigation Compose's
 * `currentBackStackEntry?.destination?.route` is the destination's pattern ("trips/{id}"), not the screen the app shows
 * ("trips/2"): on a real emulator the explorer pressed a trip row, read the route "trips/{id}", and then failed to open the
 * page at /trips/{id} ("Navigation destination that matches route trips/{id} cannot be found in the navigation graph").
 *
 * So the line the install puts beside rememberNavController() reports the route with the entry's arguments filled in
 * (`CanvasNav.filled` in stubs/android/designcanvas/CanvasState.kt), and the stub fills each `{name}` from the arguments,
 * dropping a query pair whose argument is absent.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { installPlan } from "../platforms/android.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.resolve(HERE, "..", "..");
const STUB = readFileSync(path.join(SKILL, "stubs", "android", "designcanvas", "CanvasState.kt"), "utf8");

const roots = [];
after(() => roots.forEach((one) => rmSync(one, { recursive: true, force: true })));

function app() {
  const root = mkdtempSync(path.join(tmpdir(), "canvas-nav-"));
  roots.push(root);
  mkdirSync(path.join(root, "app", "src", "main", "java", "com", "example"), { recursive: true });
  writeFileSync(
    path.join(root, "app", "build.gradle.kts"),
    'plugins { id("com.android.application") }\nandroid { namespace = "com.example"; defaultConfig { applicationId = "com.example" }; buildFeatures { compose = true } }\ndependencies { implementation(platform("androidx.compose:compose-bom:2025.09.00")) }\n',
  );
  writeFileSync(
    path.join(root, "app", "src", "main", "java", "com", "example", "App.kt"),
    'package com.example\n\n@Composable\nfun App() {\n    val navController = rememberNavController()\n    NavHost(navController, "trips") {}\n}\n',
  );
  return root;
}

test("the nav line reports the route the app shows, the entry's arguments filled in, not the destination's pattern", () => {
  const root = app();
  const plan = installPlan({ root, skill: SKILL, fresh: true });
  const nav = plan.localLines.find((one) => one.file.endsWith("App.kt"));
  assert.ok(nav, "a line beside rememberNavController()");
  const text = nav.add(readFileSync(path.join(root, nav.file), "utf8"));
  const line = text.split("\n").find((one) => /CanvasNav\.bind/.test(one));
  assert.match(line, /^ {4}designcanvas\.CanvasNav\.bind\(\{ navController\.navigate\(it\) \}\) \{ navController\.currentBackStackEntry\?\.let \{ designcanvas\.CanvasNav\.filled\(it\.destination\.route, it\.arguments\) \} \} \/\/ design-canvas:local$/);
  assert.ok(!/destination\?\.route \}/.test(line), "never the bare pattern");
});

test("the stub fills each {name} from the entry's arguments and drops a query pair whose argument is absent", () => {
  assert.match(STUB, /fun filled\(route: String\?, arguments: android\.os\.Bundle\?\): String\?/);
  /* A path argument is written as the app would navigate to it; an absent one keeps the pattern, so nothing is made up. */
  assert.match(STUB, /Uri\.encode/);
  assert.match(STUB, /arguments\?\.get\(/);
});
