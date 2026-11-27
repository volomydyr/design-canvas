/**
 * The oracle held to some frames (`check-canvas.mjs --within <ids>`), as an exploration round runs it: the frames named are checked
 * as always, and the canvas's other screens, failing or never captured, neither fail the run nor are opened. Run for real against
 * the fixture app and the skill's own canvas server.
 *
 *   node --test tool/tests/check-within.test.mjs
 *
 * The browser parts need the skill's own node_modules (`npm install` at the skill root); without them they are skipped by name.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { runFile } from "../capture-gates.mjs";
import { NO_SKILL_DEPS, stopCanvasServer, toolArgs, TOOL } from "./skill-tools.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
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

test("--within: the frames it names are checked, and the canvas's older screens that fail or were never captured are left out", { skip: NO_SKILL_DEPS, timeout: 240_000 }, async () => {
  const app = spawn(process.execPath, [path.join(TOOL, "tests", "fixture-app.mjs"), "0"], { stdio: ["ignore", "pipe", "inherit"] });
  const port = await new Promise((resolve, reject) => {
    app.on("exit", () => reject(new Error("the fixture app ended before it was listening")));
    app.stdout.on("data", (chunk) => {
      const found = /fixture listening (\d+)/.exec(String(chunk));
      if (found) resolve(Number(found[1]));
    });
  });
  const url = `http://127.0.0.1:${port}`;
  const root = mkdtempSync(path.join(tmpdir(), "check-within-"));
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

    /* An older screen of the canvas whose last capture failed, and one declared since and never captured. */
    writeFileSync(
      path.join(canvas, "project", "flows.ts"),
      `export const CANVASES = ${JSON.stringify({ fx: { ...declaration, flows: [{ ...declaration.flows[0], screens: [...declaration.flows[0].screens, screen("later", "/plain?later=1", ["Nothing else is on this page"])] }] } }, null, 2)};\n`,
    );
    mkdirSync(path.dirname(runFile(canvas, "fx")), { recursive: true });
    writeFileSync(runFile(canvas, "fx"), JSON.stringify({ at: new Date().toISOString(), failed: ["goals"] }));

    const whole = await run(root, "check-canvas.mjs", ["--canvas", "fx", "--url", url]);
    assert.equal(whole.code, 1, whole.out);
    assert.match(whole.out, /still show the picture from before it, so the canvas is not ready: goals\. .*round\.mjs --canvas fx --only goals/);
    assert.match(whole.out, /later: declared and never captured/);

    const held = await run(root, "check-canvas.mjs", ["--canvas", "fx", "--url", url, "--within", "plain", "--live-all"]);
    assert.equal(held.code, 0, held.out);
    assert.equal(held.out.trim().split("\n").at(-1), "PASS");
    assert.match(held.out, /only the 1 frame\(s\) --within names were checked; the canvas's 2 other frame\(s\) were not \(.*check-canvas\.mjs --canvas fx checks them\)/);
    assert.match(held.out, /1 of 1 live Open destination\(s\) visited/, "only the frame named is opened");
    assert.doesNotMatch(held.out, /goals:|later:|not ready: goals/);

    /* A frame it names that fails still fails it. */
    const named = await run(root, "check-canvas.mjs", ["--canvas", "fx", "--url", url, "--within", "plain,goals"]);
    assert.equal(named.code, 1, named.out);
    assert.match(named.out, /still show the picture from before it, so the canvas is not ready: goals\. .*round\.mjs --canvas fx --only goals/);
    assert.doesNotMatch(named.out, /later:/);
  } finally {
    stopCanvasServer(root);
    app.kill("SIGTERM");
  }
});
