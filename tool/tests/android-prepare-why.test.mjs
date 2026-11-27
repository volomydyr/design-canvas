/**
 * Why the debug build could not be installed, in the words Gradle gave. On the real emulator a snap stopped with only
 * "./gradlew :app:installDebug failed (exit 1): FAILURE: Build failed with an exception.", the first line of Gradle's report,
 * which names no cause. gradle-install-failed.txt is Gradle's real report from that run (stderr): the cause is the line under
 * "* What went wrong:" and the `>` lines after it.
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

function project() {
  const root = mkdtempSync(path.join(tmpdir(), "canvas-prepare-"));
  roots.push(root);
  mkdirSync(path.join(root, "app"), { recursive: true });
  writeFileSync(path.join(root, "app", "build.gradle.kts"), 'plugins { id("com.android.application") }\nandroid { namespace = "com.example" }\n');
  writeFileSync(path.join(root, "gradlew"), "#!/bin/sh\n");
  return root;
}

test("a failed install says what went wrong, not only that the build failed", async () => {
  const root = project();
  const stderr = readFileSync(record("gradle-install-failed.txt"), "utf8");
  const done = await prepare({ root, run: () => ({ status: 1, stdout: "> Task :app:installDebug FAILED\n", stderr }) });
  assert.match(done.error, /^\.\/gradlew :app:installDebug failed \(exit 1\)/);
  assert.match(done.error, /Execution failed for task ':app:installDebug'/);
  assert.match(done.error, /Failed to install on any devices/);
  assert.doesNotMatch(done.error, /FAILURE: Build failed with an exception/);
});

test("a Kotlin compile error is named by its first e: line", async () => {
  const root = project();
  const stdout = "> Task :app:compileDebugKotlin FAILED\ne: file:///p/app/src/main/java/App.kt:12:5 Unresolved reference 'Trip'.\n";
  const stderr = "FAILURE: Build failed with an exception.\n\n* What went wrong:\nExecution failed for task ':app:compileDebugKotlin'.\n> A failure occurred while executing org.jetbrains.kotlin.compilerRunner.GradleCompilerRunnerWithWorkers$GradleKotlinCompilerWorkAction\n   > Compilation error. See log for more details\n";
  const done = await prepare({ root, run: () => ({ status: 1, stdout, stderr }) });
  assert.match(done.error, /App\.kt:12:5 Unresolved reference 'Trip'/);
});
