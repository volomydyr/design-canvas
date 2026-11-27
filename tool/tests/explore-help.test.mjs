/**
 * The explorer's arguments (`explore.mjs`), checked before anything is reached:
 *   - `--help` and `-h` print the usage and stop with 0, reaching no app and writing nothing;
 *   - a run with neither `--canvas` nor `--routes` is refused in one line naming both, since the bare default would explore
 *     every page of the app and overwrite the canvas `product`;
 *   - a run that names either one still goes on to the app (a whole-app run names its canvas, as snap.mjs does).
 * The project's app address is a closed port, so a run that gets past the arguments stops at once at the app check, with no
 * browser and no app.
 *
 *   node --test tool/tests/explore-help.test.mjs
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

import { NO_SKILL_DEPS, toolArgs } from "./skill-tools.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/** A port nothing listens on: taken from the system, then released. */
let closedPort;
before(async () => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  closedPort = server.address().port;
  await new Promise((resolve) => server.close(resolve));
});

function workspace() {
  const root = mkdtempSync(path.join(tmpdir(), "explore-help-"));
  made.push(root);
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "workspace", private: true }));
  mkdirSync(path.join(root, "design-canvas"), { recursive: true });
  writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify({ appUrl: `http://127.0.0.1:${closedPort}` }));
  return root;
}
const explore = (root, args) => {
  const run = spawnSync(process.execPath, toolArgs("explore.mjs", root, args), { cwd: root, encoding: "utf8", timeout: 30_000 });
  return { status: run.status, output: `${run.stdout}${run.stderr}` };
};
const generated = (root) => path.join(root, "design-canvas", "generated");

for (const flag of ["--help", "-h"]) {
  test(`${flag} prints the usage and stops, reaching no app and writing nothing`, { skip: NO_SKILL_DEPS }, () => {
    const root = workspace();
    const run = explore(root, [flag]);
    assert.equal(run.status, 0, run.output);
    assert.match(run.output, /explore\.mjs --canvas <slug>/, run.output);
    assert.match(run.output, /--routes/, run.output);
    assert.doesNotMatch(run.output, /nothing answers at/, run.output);
    assert.ok(!existsSync(generated(root)), "nothing is written");
  });
}

test("--help after other flags still only prints the usage", { skip: NO_SKILL_DEPS }, () => {
  const root = workspace();
  const run = explore(root, ["--canvas", "tasks", "--routes", "/tasks", "--help"]);
  assert.equal(run.status, 0, run.output);
  assert.doesNotMatch(run.output, /nothing answers at/, run.output);
});

test("a run with neither --canvas nor --routes is refused, naming both", { skip: NO_SKILL_DEPS }, () => {
  const root = workspace();
  const run = explore(root, []);
  assert.equal(run.status, 2, run.output);
  assert.match(run.output, /--canvas/, run.output);
  assert.match(run.output, /--routes/, run.output);
  assert.doesNotMatch(run.output, /nothing answers at/, run.output);
  assert.ok(!existsSync(generated(root)), "nothing is written");
});

test("a run that names its canvas, or its pages, goes on to the app", { skip: NO_SKILL_DEPS }, () => {
  for (const args of [["--canvas", "tasks"], ["--routes", "/tasks"], ["--canvas", "tasks", "--routes", "/tasks"]]) {
    const run = explore(workspace(), args);
    assert.equal(run.status, 2, run.output);
    assert.match(run.output, /nothing answers at/, `${args.join(" ")}:\n${run.output}`);
  }
});
