/**
 * Gradle built the app and then could not put it on the emulator. On the real emulator, under load, `./gradlew :app:installDebug`
 * compiled and packaged the app and then failed with "Failed to install on any devices" (gradle-install-failed.txt; Gradle's own
 * device connection timed out reading the phone's properties), while `adb install -r -t` of the same APK took a second. So when
 * only the install step failed and the variant's APK is there, prepare installs it through the device layer (`ctx.installApk`
 * here), on the emulator the run uses. A compile error is still the failure it was.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { prepare } from "../platforms/android.mjs";
import { record } from "./fixtures/device-records/fake-world.mjs";

const roots = [];
after(() => roots.forEach((one) => rmSync(one, { recursive: true, force: true })));
const FAILED = readFileSync(record("gradle-install-failed.txt"), "utf8");

function project({ apk = true } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "canvas-adb-install-"));
  roots.push(root);
  mkdirSync(path.join(root, "app"), { recursive: true });
  writeFileSync(path.join(root, "app", "build.gradle.kts"), 'plugins { id("com.android.application") }\nandroid { namespace = "com.example"; defaultConfig { applicationId = "com.example.app" } }\n');
  writeFileSync(path.join(root, "gradlew"), "#!/bin/sh\n");
  if (apk) {
    const out = path.join(root, "app", "build", "outputs", "apk", "debug");
    mkdirSync(out, { recursive: true });
    writeFileSync(path.join(out, "app-debug.apk"), "apk");
    writeFileSync(path.join(out, "output-metadata.json"), JSON.stringify({ version: 3, applicationId: "com.example.app", variantName: "debug", elements: [{ type: "SINGLE", outputFile: "app-debug.apk" }] }));
  }
  return root;
}

test("Gradle built the app but could not install it: the APK goes on through adb and the run carries on", async () => {
  const root = project();
  const installed = [];
  const done = await prepare({
    root,
    installed: async () => false,
    run: () => ({ status: 1, stdout: "> Task :app:packageDebug\n> Task :app:installDebug FAILED\n", stderr: FAILED }),
    installApk: async (file) => (installed.push(path.relative(root, file)), { ok: true }),
  });
  assert.deepEqual(installed, ["app/build/outputs/apk/debug/app-debug.apk"]);
  assert.equal(done.error, undefined, done.error);
  assert.equal(done.rebuilt, true);
  assert.match(done.why, /Failed to install on any devices/);
  assert.match(done.why, /adb/);
});

test("an adb install that fails too is the failure, with both reasons", async () => {
  const root = project();
  const done = await prepare({ root, installed: async () => false, run: () => ({ status: 1, stdout: "", stderr: FAILED }), installApk: async () => ({ ok: false, why: "INSTALL_FAILED_INSUFFICIENT_STORAGE" }) });
  assert.match(done.error, /Failed to install on any devices/);
  assert.match(done.error, /INSTALL_FAILED_INSUFFICIENT_STORAGE/);
});

test("a compile error is not an install failure: nothing is installed", async () => {
  const root = project();
  const installed = [];
  const stderr = "FAILURE: Build failed with an exception.\n\n* What went wrong:\nExecution failed for task ':app:compileDebugKotlin'.\n> Compilation error. See log for more details\n";
  const done = await prepare({ root, installed: async () => false, run: () => ({ status: 1, stdout: "e: file:///p/App.kt:3:1 Unresolved reference 'x'.\n", stderr }), installApk: async (file) => (installed.push(file), { ok: true }) });
  assert.deepEqual(installed, []);
  assert.match(done.error, /Unresolved reference/);
});
