/**
 * The debug build is reinstalled when the emulator no longer has the app. On the real emulator the install record
 * (design-canvas/rounds/gradle-install.json) said the build was current while a restarted or wiped emulator had lost the app, so
 * the run skipped the install and every open failed. Before trusting the record, prepare asks the emulator whether the app is
 * there (`pm path <package>`, through `ctx.installed` here); a phone that cannot be asked keeps the record's word.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { prepare } from "../platforms/android.mjs";

const roots = [];
after(() => roots.forEach((one) => rmSync(one, { recursive: true, force: true })));

function project() {
  const root = mkdtempSync(path.join(tmpdir(), "canvas-installed-"));
  roots.push(root);
  mkdirSync(path.join(root, "app"), { recursive: true });
  writeFileSync(path.join(root, "app", "build.gradle.kts"), 'plugins { id("com.android.application") }\nandroid { namespace = "com.example"; defaultConfig { applicationId = "com.example.app" } }\n');
  writeFileSync(path.join(root, "gradlew"), "#!/bin/sh\n");
  mkdirSync(path.join(root, "design-canvas", "rounds"), { recursive: true });
  writeFileSync(path.join(root, "design-canvas", "rounds", "gradle-install.json"), JSON.stringify({ task: ":app:installDebug", at: Date.now() + 60_000 }));
  return root;
}

test("a current record with the app gone from the emulator installs again", async () => {
  const root = project();
  const runs = [];
  const asked = [];
  const done = await prepare({
    root,
    installed: async (app) => (asked.push(app), false),
    run: (file, args) => (runs.push(args[0]), { status: 0, stdout: "", stderr: "" }),
  });
  assert.deepEqual(asked, ["com.example.app"]);
  assert.deepEqual(runs, [":app:installDebug"]);
  assert.equal(done.rebuilt, true);
});

test("a current record with the app on the emulator skips the build, as before", async () => {
  const root = project();
  const runs = [];
  const done = await prepare({ root, installed: async () => true, run: (file, args) => (runs.push(args[0]), { status: 0 }) });
  assert.deepEqual(runs, []);
  assert.equal(done.rebuilt, false);
});

test("an emulator that cannot be asked keeps the record's word", async () => {
  const root = project();
  const runs = [];
  const done = await prepare({ root, installed: async () => null, run: (file, args) => (runs.push(args[0]), { status: 0 }) });
  assert.deepEqual(runs, []);
  assert.equal(done.rebuilt, false);
});
