/**
 * The check's live Open pass waits for a clean capture, and on a device it visits only frames whose Open changed
 * (check-canvas.mjs `openPassWaits`, `openWaitsLine`, `deviceOpenOwed`), with the whole oracle run once on the fixture app.
 *
 *   node --test tool/tests/check-r26-open-waits.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { deviceOpenOwed, openPassWaits, openWaitsLine, stampDeviceProofs } from "../check-canvas.mjs";
import { runFile } from "../capture-gates.mjs";
import * as live from "../live-pass.mjs";
import { hasOpenDestination, markProven, openStamp, readOpenOf, readProvenHow, readProvenOn, readUnproven, unprovenFile } from "../live-pass.mjs";
import { NO_SKILL_DEPS, stopCanvasServer, toolArgs, TOOL } from "./skill-tools.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

test("the Open pass waits while anything else fails, and runs on a run with nothing else failing", () => {
  assert.equal(openPassWaits({ failures: [], visit: 39, mode: "changed" }), false, "a clean run opens its frames");
  assert.equal(openPassWaits({ failures: ["a: declared and never captured"], visit: 39, mode: "changed" }), true, "a failing run waits");
  assert.equal(openPassWaits({ failures: ["a: declared and never captured"], visit: 0, mode: "changed" }), false, "nothing owed, nothing to hold");
  /* A failure about a data state the run drops is removed before the verdict, so it does not hold the pass. */
  assert.equal(openPassWaits({ failures: ["filtered-empty: the page shows nothing"], dropping: ["filtered-empty"], visit: 3, mode: "changed" }), false);
  assert.equal(openPassWaits({ failures: ["filtered-empty: x", "other: y"], dropping: ["filtered-empty"], visit: 3, mode: "changed" }), true);
  /* An explicit ask opens them now. */
  assert.equal(openPassWaits({ failures: ["a: x"], visit: 3, mode: "only" }), false);
  assert.equal(openPassWaits({ failures: ["a: x"], visit: 3, mode: "all" }), false);
  const line = openWaitsLine({ visit: 39 });
  assert.match(line, /^open: the live Open pass waits for a clean capture: .* 39 frame\(s\) .* before READY FOR REVIEW/);
  assert.doesNotMatch(line, /\d+ of \d+ live Open destination\(s\) visited/, "never read as a measured Open pass");
});

test("on a device, a frame proved there is visited again only when its Open changed; one proved before stamps were kept adopts today's", () => {
  const address = "ios-simulator:com.example.app";
  const frame = (id, extra = {}) => ({ id, route: `/${id}`, url: `/${id}`, ...extra });
  const screens = [frame("same"), frame("moved", { steps: [{ click: "Next" }] }), frame("old"), frame("never"), frame("elsewhere"), frame("note", { explain: "A note", url: null })];
  const stampOf = (screen) => openStamp(screen, { network: [] });
  const openOf = new Map([
    ["same", stampOf(screens[0])],
    ["moved", stampOf(frame("moved"))],
    ["elsewhere", "x"],
  ]);
  const provenOn = new Map([
    ["same", address],
    ["moved", address],
    ["old", address],
    ["elsewhere", "android-emulator:com.example.app"],
  ]);
  const { owed, unstamped } = deviceOpenOwed({ screens, provenOn, openOf, address, stampOf, opens: hasOpenDestination });
  assert.deepEqual(owed, ["moved"], "only the frame whose steps changed since its proof");
  assert.deepEqual(unstamped, ["old"]);
});

test("on a device, the check keeps the stamp of every frame it proves, so its next run visits only the frame whose Open changed", () => {
  const canvasDir = mkdtempSync(path.join(tmpdir(), "canvas-r26-stamp-"));
  made.push(canvasDir);
  const address = "ios-simulator:com.example.app";
  const how = "v3 device tree";
  const frame = (id, extra = {}) => ({ id, route: `/${id}`, url: `/${id}`, ...extra });
  const screens = [frame("old"), frame("proved"), frame("failed")];
  /* "old" was proved before stamps were kept; "proved" passes this run; "failed" was visited and did not pass. */
  markProven(canvasDir, "fx", ["old"], { address, how: "v3 device older" });
  const owedFirst = deviceOpenOwed({ screens, provenOn: readProvenOn(canvasDir, "fx"), openOf: readOpenOf(canvasDir, "fx"), address, stampOf: (one) => openStamp(one, { network: [] }), opens: hasOpenDestination });
  assert.deepEqual(owedFirst, { owed: [], unstamped: ["old"] });
  stampDeviceProofs({ live, canvasDir, slug: "fx", screens, clean: ["proved"], adopted: owedFirst.unstamped, network: [], address });
  markProven(canvasDir, "fx", ["proved"], { address, how });
  assert.equal(readProvenOn(canvasDir, "fx").get("old"), address, "the adopted frame keeps its proof");
  assert.equal(readProvenHow(canvasDir, "fx").get("old"), "v3 device older", "and the way it was made");
  assert.deepEqual([...readUnproven(canvasDir, "fx")], [], "nothing left owed by the stamping");
  assert.deepEqual([...readOpenOf(canvasDir, "fx").keys()].sort(), ["old", "proved"], "the failed frame is not stamped");
  /* The next run: nothing changed, nothing owed; then the proved frame's steps change, and only it is owed. */
  const next = (list) => deviceOpenOwed({ screens: list, provenOn: readProvenOn(canvasDir, "fx"), openOf: readOpenOf(canvasDir, "fx"), address, stampOf: (one) => openStamp(one, { network: [] }), opens: hasOpenDestination });
  assert.deepEqual(next(screens), { owed: [], unstamped: [] });
  assert.deepEqual(next([frame("old"), frame("proved", { steps: [{ click: "Edit" }] })]).owed, ["proved"]);
});

/** One of the tools run for real against `root`: resolves to `{ code, out }`. */
function run(root, script, args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, toolArgs(script, root, args), { cwd: root });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    child.on("close", (code) => resolve({ code, out }));
  });
}

test("the whole oracle: a run that fails leaves the Open visits owed and says so; the next clean run makes them and passes", { skip: NO_SKILL_DEPS, timeout: 240_000 }, async () => {
  const app = spawn(process.execPath, [path.join(TOOL, "tests", "fixture-app.mjs"), "0"], { stdio: ["ignore", "pipe", "inherit"] });
  const port = await new Promise((resolve, reject) => {
    app.on("exit", () => reject(new Error("the fixture app ended before it was listening")));
    app.stdout.on("data", (chunk) => {
      const found = /fixture listening (\d+)/.exec(String(chunk));
      if (found) resolve(Number(found[1]));
    });
  });
  const url = `http://127.0.0.1:${port}`;
  const root = mkdtempSync(path.join(tmpdir(), "canvas-r26-open-"));
  made.push(root);
  try {
    const canvas = path.join(root, "design-canvas");
    mkdirSync(path.join(canvas, "project"), { recursive: true });
    writeFileSync(path.join(canvas, "settings.json"), JSON.stringify({ appUrl: url }));
    const screen = (id, route, expect) => ({ id, label: id[0].toUpperCase() + id.slice(1), note: "A frame of the fixture app", route, kind: "Fixture", expect, oneViewport: true });
    const declaration = {
      title: "Fixture",
      note: "The fixture canvas.",
      viewport: { w: 1440, h: 900 },
      frameScale: 0.8,
      flows: [{ id: "fixture", title: "Fixture", note: "Frames of the fixture app.", screens: [screen("plain", "/plain", ["Nothing else is on this page"]), screen("goals", "/goals", ["Goal Report"])], edges: [] }],
    };
    writeFileSync(path.join(canvas, "project", "flows.ts"), `export const CANVASES = ${JSON.stringify({ fx: declaration }, null, 2)};\n`);
    const captured = await run(root, "capture.mjs", ["--canvas", "fx", "--url", url, "--no-login-check", "--all", "--no-warm"]);
    assert.equal(captured.code, 0, captured.out);
    const owedBefore = readFileSync(unprovenFile(canvas, "fx"), "utf8");

    mkdirSync(path.dirname(runFile(canvas, "fx")), { recursive: true });
    writeFileSync(runFile(canvas, "fx"), JSON.stringify({ at: new Date().toISOString(), failed: ["goals"], why: { goals: 'claim "Goals" not found' } }));
    const failing = await run(root, "check-canvas.mjs", ["--canvas", "fx", "--url", url]);
    assert.equal(failing.code, 1, failing.out);
    assert.equal(failing.out.trim().split("\n").at(-1), "FAIL (1): failed frame 1", "no Open failure: nothing was opened");
    assert.match(failing.out, /open: the live Open pass waits for a clean capture: .* the \d+ frame\(s\) it owes a visit were not opened/);
    assert.doesNotMatch(failing.out, /live Open destination\(s\) visited/);
    assert.equal(readFileSync(unprovenFile(canvas, "fx"), "utf8"), owedBefore, "the frames stay owed, nothing recorded as proved");

    writeFileSync(runFile(canvas, "fx"), JSON.stringify({ at: new Date().toISOString(), failed: [] }));
    const clean = await run(root, "check-canvas.mjs", ["--canvas", "fx", "--url", url]);
    assert.equal(clean.code, 0, clean.out);
    assert.equal(clean.out.trim().split("\n").at(-1), "PASS");
    assert.match(clean.out, /open: [12] of 2 live Open destination\(s\) visited/, "the clean run makes the visits that waited");
  } finally {
    stopCanvasServer(root);
    app.kill("SIGTERM");
  }
});
