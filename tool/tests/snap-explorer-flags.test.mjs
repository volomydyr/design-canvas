/**
 * snap takes the explorer's narrowing flags through (`--start`, `--ready`, `--skip`, `--depth`, `--presses`, `--per-page`,
 * `--load-seconds`), so a page whose surface is reached only by presses (a drawer behind a shutter) gets a declared canvas from
 * the one command, never from a hand-written canvas file. It proves:
 *
 *   - one list: the flags snap passes are named once (`EXPLORER_FLAGS`), and each is one the explorer reads (the device explorer
 *     too, except `--load-seconds`, which it does not read)
 *   - a value the explorer would ignore (a number that is not one) or refuse (steps that are not a JSON list) stops snap before
 *     anything is built, and so does a flag the device explorer would not read
 *   - the explorer's step carries them
 *   - they are remembered beside the canvas's last run (`generated/<slug>.snap.json`, where `--routes` is kept), so a later run of
 *     the same pages explores the same way; a run of other pages is told they are not used
 *
 *   node --test tool/tests/snap-explorer-flags.test.mjs
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

/* Read as a namespace, so each test fails on its own line while a rule is missing, not the whole file at its import. */
import * as snap from "../snap.mjs";
import { snapRunFile } from "../check-canvas.mjs";
import { TOOL, toolArgs } from "./skill-tools.mjs";

const { EXPLORER_FLAGS = [], explorerFlags, explorerStep, recordSnapRun, rememberedExplorer, runPlan } = snap;
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = (name) => {
  const dir = mkdtempSync(path.join(tmpdir(), `snap-flags-${name}-`));
  made.push(dir);
  return dir;
};

const START = '[{"waitFor":"Later","seconds":60},{"click":"Later"},{"click":"Open drawer"}]';
const GIVEN = ["--start", START, "--ready", "css=.shutter", "--skip", "Delete,Sign out", "--depth", "1", "--presses", "8", "--per-page", "12", "--load-seconds", "150"];

test("snap takes the explorer's narrowing flags through, each with its value, and nothing else", () => {
  assert.deepEqual(
    EXPLORER_FLAGS.map((one) => one.name),
    ["start", "ready", "skip", "press", "anchor", "depth", "presses", "per-page", "load-seconds"],
  );
  const argv = ["--canvas", "camera-workflows", "--routes", "/camera", "--no-tablet", "--no-phone", "--reuse", "--port", "3100", ...GIVEN];
  assert.deepEqual(explorerFlags(argv), { flags: GIVEN });
  assert.deepEqual(explorerFlags(["--canvas", "x", "--routes", "/a"]), { flags: [] });
  /* In the list's order, whatever order they were typed in. */
  assert.deepEqual(explorerFlags(["--depth", "1", "--skip", "Delete"]).flags, ["--skip", "Delete", "--depth", "1"]);
});

test("one list: every flag snap passes is one the explorer reads, and the device explorer reads all but --load-seconds", () => {
  const read = (file) => readFileSync(path.join(TOOL, file), "utf8");
  const parsed = (text, name) => new RegExp(`(?:argOf|numberOf)\\("${name}"`).test(text);
  const browser = read("explore.mjs");
  const device = read("explore-device.mjs");
  for (const one of EXPLORER_FLAGS) {
    if (one.browser !== false) assert.ok(parsed(browser, one.name), `explore.mjs reads --${one.name}`);
    assert.equal(parsed(device, one.name), one.device, `explore-device.mjs ${one.device ? "reads" : "does not read"} --${one.name}`);
  }
});

test("a value the explorer would ignore or refuse stops snap before anything is built", () => {
  assert.match(explorerFlags(["--depth"]).error, /^--depth needs a value/);
  assert.match(explorerFlags(["--skip", "--depth", "1"]).error, /^--skip needs a value/);
  assert.match(explorerFlags(["--depth", "abc"]).error, /^--depth takes a number above 0, not "abc"/);
  assert.match(explorerFlags(["--load-seconds", "0"]).error, /^--load-seconds takes a number above 0, not "0"/);
  assert.match(explorerFlags(["--start", "{click:Later}"]).error, /^--start takes the steps as a JSON list/);
  assert.match(explorerFlags(["--start", '{"click":"Later"}']).error, /^--start takes the steps as a JSON list/);
  assert.deepEqual(explorerFlags(["--start", "[]"]).flags, ["--start", "[]"]);
  /* The device explorer does not read a load time: the flag would be dropped without a word. */
  assert.match(explorerFlags(["--load-seconds", "90"], { device: true }).error, /^--load-seconds is not read on a device/);
  assert.deepEqual(explorerFlags(["--depth", "1"], { device: true }).flags, ["--depth", "1"]);
});

test("snap refuses such a value before it checks the install, builds or explores anything", () => {
  const root = scratch("refuse");
  spawnSync("git", ["init", "-q"], { cwd: root });
  const run = spawnSync(process.execPath, toolArgs("snap.mjs", root, ["--canvas", "camera", "--routes", "/camera", "--depth", "one"]), { cwd: root, encoding: "utf8" });
  assert.equal(run.status, 2, `${run.stdout}${run.stderr}`);
  assert.match(run.stderr, /snap: --depth takes a number above 0, not "one"/);
  assert.doesNotMatch(run.stdout, /checking the install/);
  assert.equal(existsSync(path.join(root, "design-canvas")), false, "nothing was written");
});

test("the explorer's step carries them, on the browser and on the device", () => {
  const web = runPlan(null, {});
  const base = { slug: "camera-workflows", appBase: "http://localhost:3055", routes: ["--routes", "/camera"], deviceFlags: ["--no-tablet"], explorerFlags: GIVEN };
  assert.deepEqual(explorerStep(web, base).args, ["--canvas", "camera-workflows", "--url", "http://localhost:3055", "--lanes", "8", "--routes", "/camera", "--no-tablet", ...GIVEN]);
  assert.deepEqual(explorerStep(web, { ...base, everything: true }).args.at(-1), "--all");
  const device = { kind: "device", explorer: "explore-device.mjs" };
  assert.deepEqual(explorerStep(device, { ...base, explorerFlags: ["--depth", "1"] }).args, ["--canvas", "camera-workflows", "--routes", "/camera", "--depth", "1"]);
});

test("a later run of the same pages explores with the flags the first run was given, and says so", () => {
  const canvasDir = scratch("remember");
  recordSnapRun(canvasDir, "camera-workflows", { ready: true, line: "PASS", route: "/camera", explorer: { flags: GIVEN, routes: "/camera" } });
  const record = JSON.parse(readFileSync(snapRunFile(canvasDir, "camera-workflows"), "utf8"));
  assert.deepEqual(record.explorer, { flags: GIVEN, routes: "/camera" }, "kept beside the route, in the run's record");
  const again = rememberedExplorer({ canvasDir, slugs: ["camera-workflows"], routes: "/camera" });
  assert.deepEqual(again.flags, GIVEN);
  assert.match(again.line, /^the explorer flags the last run of camera-workflows was given are used again: --start .* --load-seconds 150 \(give any explorer flag to replace them all; --start '\[\]' explores from the page itself\)$/);
  /* The route the check's own command names (the page's), in any order, is the same pages. */
  recordSnapRun(canvasDir, "two", { ready: true, route: "/b", explorer: { flags: ["--depth", "1"], routes: "/b,/a" } });
  assert.deepEqual(rememberedExplorer({ canvasDir, slugs: ["two"], routes: "/a,/b" }).flags, ["--depth", "1"]);
  assert.deepEqual(rememberedExplorer({ canvasDir, slugs: ["two"], routes: "/b" }).flags, ["--depth", "1"]);
});

test("a run of other pages does not take them, and is told so; a record without them gives none and says nothing", () => {
  const canvasDir = scratch("other");
  recordSnapRun(canvasDir, "camera-workflows", { ready: true, route: "/camera", explorer: { flags: ["--depth", "1"], routes: "/camera" } });
  const other = rememberedExplorer({ canvasDir, slugs: ["camera-workflows"], routes: "/settings" });
  assert.deepEqual(other.flags, []);
  assert.match(other.line, /^camera-workflows was last explored with --depth 1 \(for --routes \/camera\); this run explores other pages, so they are not used: give them again to keep them$/);
  recordSnapRun(canvasDir, "plain", { ready: true, route: "/plain" });
  assert.deepEqual(rememberedExplorer({ canvasDir, slugs: ["plain"], routes: "/plain" }), { flags: [], line: null });
  assert.deepEqual(rememberedExplorer({ canvasDir, slugs: ["never-run"], routes: null }), { flags: [], line: null });
});
