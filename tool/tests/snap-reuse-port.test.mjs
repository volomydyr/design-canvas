/**
 * snap with `--reuse` photographs the server on `--port`, while every Open button on the canvas lands on the reviewer's app at
 * settings `appUrl`. When the two ports differ, snap stops before it does anything, with one line naming both addresses and what
 * to run instead (`reuseMismatch`). It proves:
 *
 *   - another port than appUrl's is refused, with the line; the default port (3055) counts as the port given
 *   - the same port is allowed, whatever the host is called; an https address without a port is compared as 443
 *   - without --reuse, without an appUrl to compare, or on a device, nothing is refused here
 *   - the whole command: a mismatch exits 2 with that one line, before the server line and the install check, writing nothing
 *
 * The allowed case end to end is snap-dev-server.test.mjs's run on the dev server (`--reuse --port` the appUrl's port).
 *
 *   node --test tool/tests/snap-reuse-port.test.mjs
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import * as snap from "../snap.mjs";
import { TOOL } from "./skill-tools.mjs";

const { reuseMismatch, runPlan } = snap;
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const nextPlan = runPlan(null, {});
const LINE =
  /^--reuse would photograph http:\/\/localhost:3055, but every Open button lands on the reviewer's app at http:\/\/localhost:3100 \("appUrl" in design-canvas\/settings\.json\): run with --reuse --port 3100, or, if the reviewer's app now runs on :3055, change "appUrl" to that address$/;

test("--reuse on another port than appUrl's is refused, with both addresses and what to run", () => {
  assert.equal(typeof reuseMismatch, "function", "snap names the refusal");
  assert.match(reuseMismatch({ plan: nextPlan, reuse: true, port: "3055", appUrl: "http://localhost:3100/" }), LINE);
  assert.match(reuseMismatch({ plan: nextPlan, reuse: true, appUrl: "http://localhost:3100" }), LINE, "no --port is the default port, 3055");
  assert.match(reuseMismatch({ plan: nextPlan, reuse: true, port: "4000", appUrl: "https://app.test" }) ?? "", /run with --reuse --port 443,/);
});

test("--reuse on appUrl's own port is allowed", () => {
  assert.equal(reuseMismatch({ plan: nextPlan, reuse: true, port: "3100", appUrl: "http://localhost:3100" }), null);
  assert.equal(reuseMismatch({ plan: nextPlan, reuse: true, port: "3100", appUrl: "http://127.0.0.1:3100/" }), null, "the port decides, not the host's name");
  assert.equal(reuseMismatch({ plan: nextPlan, reuse: true, appUrl: "http://localhost:3055" }), null);
});

test("without --reuse, without an appUrl, or on a device, nothing is refused here", () => {
  assert.equal(reuseMismatch({ plan: nextPlan, reuse: false, port: "3055", appUrl: "http://localhost:3100" }), null, "a build of its own on its own port");
  assert.equal(reuseMismatch({ plan: nextPlan, reuse: true, port: "3055", appUrl: null }), null, "no appUrl: the check's own line names it");
  assert.equal(reuseMismatch({ plan: { kind: "device", explorer: "explore-device.mjs" }, reuse: true, port: "3055", appUrl: "http://localhost:3100" }), null);
});

test("the whole command: a mismatch stops snap with that one line before anything is done", () => {
  const root = mkdtempSync(path.join(tmpdir(), "snap-reuse-port-"));
  made.push(root);
  spawnSync("git", ["init", "-q"], { cwd: root });
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "camera-app", scripts: { dev: "next dev -p 3100" }, dependencies: { next: "14.2.0", react: "18.3.1" } }));
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(canvasDir, { recursive: true });
  writeFileSync(path.join(canvasDir, "settings.json"), JSON.stringify({ appUrl: "http://localhost:3100" }));
  const run = spawnSync(process.execPath, [path.join(TOOL, "snap.mjs"), "--reuse", "--port", "3055", "--canvas", "camera", "--routes", "/camera", "--project", root], {
    cwd: root,
    encoding: "utf8",
    timeout: 60_000,
  });
  const output = `${run.stdout}${run.stderr}`;
  assert.equal(run.status, 2, output);
  assert.equal(run.stdout, "", "nothing said before the refusal: no server line, no install check");
  const lines = run.stderr.trim().split("\n");
  assert.equal(lines.length, 1, output);
  assert.match(lines[0].replace(/^snap: /, ""), LINE);
  assert.ok(lines[0].startsWith("snap: "));
  assert.deepEqual(readdirSync(canvasDir), ["settings.json"], "nothing written");
});
