/**
 * An explore run whose page fails (a `--start` step that never finds its target) leaves a picture of the page as it failed, where
 * the capture leaves a failed step's (`rounds/<slug>/failed/`), and names it on its FAIL line; a target hidden by an open dialog
 * names that dialog. Needs tool/explore.mjs with the failed-picture change (out/platforms/r6/dismiss-work/explore-failed-picture.patch).
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/explore-failed-picture.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { serveLab } from "./dismiss-lab.mjs";
import { NO_SKILL_DEPS, toolArgs } from "./skill-tools.mjs";

const PROJECT = process.env.CANVAS_TEST_PROJECT;
const made = [];
let lab = null;
after(async () => {
  await lab?.close();
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const write = (root, rel, text) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), text);
};
const run = (command, args, options = {}) =>
  new Promise((resolve) => {
    let output = "";
    const child = spawn(command, args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (code) => resolve({ code, output }));
  });

const needsProject = (name, body) =>
  PROJECT && !NO_SKILL_DEPS ? test(name, { timeout: 300_000 }, body) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test" }, body);

needsProject("a failed explore page leaves its picture under rounds/<slug>/failed and names the dialog hiding the target", async () => {
  lab = await serveLab({ home: "hidden" });
  const root = mkdtempSync(path.join(tmpdir(), "explore-failed-picture-"));
  made.push(root);
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(root, "node_modules"));
  write(root, "index.html", "<!doctype html><p>Studio</p>\n");
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: lab.base, clock: "2026-11-16T09:41:00", pictureScale: 1 }));
  const explored = await run(process.execPath, toolArgs("explore.mjs", root, ["--canvas", "lab", "--no-pictures", "--no-tablet", "--no-phone", "--start", JSON.stringify([{ waitFor: "Later", seconds: 2 }])]), { cwd: root });
  const fail = explored.output.split("\n").find((line) => line.startsWith("FAIL"));
  assert.ok(fail, explored.output);
  assert.match(fail, /under the open dialog "Black Friday credits"/);
  const named = /What the page showed is in (\S+\.webp)/.exec(fail)?.[1];
  assert.ok(named, fail);
  assert.match(named, /^design-canvas\/rounds\/lab\/failed\/explore-/);
  assert.ok(existsSync(path.join(root, named)), `${named} was written`);
  assert.equal(readFileSync(path.join(root, named)).subarray(8, 12).toString(), "WEBP");
});
