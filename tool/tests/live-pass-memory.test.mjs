/**
 * Tests for the preflight's memory of its live pass (`live-pass.mjs`, used by `preflight.mjs --live` and `round.mjs`): a frame
 * proved clean is not opened again while its declaration entry, the files its capture stamp reaches, the canvas-wide rules, the
 * settings and the app address are unchanged; a frame that failed, or was never proved, is always opened; `--live-all` opens all.
 *
 *   node --test tool/tests/live-pass-memory.test.mjs
 *
 * The last test runs the real preflight against the fixture app, and needs Playwright and esbuild from a project:
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/live-pass-memory.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { codeHash, forgetProof, globalInputs, LIVE_TOOL_FILES, liveInputs, preflightFile, readMemory, rememberProof, saveMemory, stillProven } from "../live-pass.mjs";
import { startFixture } from "./fixture-app.mjs";
import { TOOL, toolArgs } from "./skill-tools.mjs";

const PROJECT = process.env.CANVAS_TEST_PROJECT;
const made = [];
const scratch = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "canvas-live-memory-"));
  made.push(dir);
  return dir;
};
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const context = { address: "http://localhost:3000", viewport: { w: 1440, h: 900 }, network: [{ writes: "abort" }], settings: {}, tool: "t1" };
const signup = { id: "signup", label: "Signup", note: "The signup", kind: "Pages", url: "/signup", expect: ["Create account"], source: ["app/signup.tsx"] };

test("a frame's inputs ignore its label, note and kind, and change with anything the visit depends on", () => {
  const was = liveInputs(signup, context);
  assert.equal(liveInputs({ ...signup, label: "Create", note: "Renamed", kind: "Other" }, context), was);
  for (const changed of [
    { ...signup, expect: ["Create"] },
    { ...signup, steps: [{ click: "Create account" }] },
    { ...signup, network: [{ hold: "PlanList" }] },
    { ...signup, url: "/signup?step=2" },
  ])
    assert.notEqual(liveInputs(changed, context), was);
  for (const other of [
    { ...context, address: "http://localhost:3001" },
    { ...context, network: [] },
    { ...context, viewport: { w: 390, h: 844 } },
    { ...context, settings: { browserChannel: "chrome" } },
    { ...context, tool: "t2" },
  ])
    assert.notEqual(liveInputs(signup, other), was);
});

test("a proved frame stays proved until its inputs or one of its files change, and a failure or a missing entry is never proved", () => {
  const files = { "app/signup.tsx": "a1", "components/button.tsx": "b1" };
  const hashOf = (rel) => files[rel] ?? "missing";
  const memory = { frames: {}, closures: {} };
  const inputs = liveInputs(signup, context);
  assert.equal(stillProven(memory, "signup", inputs, hashOf), false, "never proved");

  const list = Object.keys(files).sort();
  rememberProof(memory, "signup", { inputs, files: list, code: codeHash(list, hashOf) });
  assert.equal(stillProven(memory, "signup", inputs, hashOf), true);
  assert.equal(stillProven(memory, "signup", liveInputs({ ...signup, expect: ["Create"] }, context), hashOf), false, "its entry changed");

  files["components/button.tsx"] = "b2";
  assert.equal(stillProven(memory, "signup", inputs, hashOf), false, "a file it imports changed");
  files["components/button.tsx"] = "b1";
  assert.equal(stillProven(memory, "signup", inputs, hashOf), true, "the same contents again are the same proof");

  forgetProof(memory, "signup");
  assert.equal(stillProven(memory, "signup", inputs, hashOf), false, "a failed visit forgets the proof");
});

test("the memory is saved whole, shares file lists, drops frames that left the declaration, and reads back; unreadable is empty", () => {
  const canvasDir = path.join(scratch(), "design-canvas");
  assert.deepEqual(readMemory(canvasDir, "workspace"), { frames: {}, closures: {}, lastRemembered: [] });
  const memory = readMemory(canvasDir, "workspace");
  const list = ["app/signup.tsx"];
  rememberProof(memory, "signup", { inputs: "i1", files: list, code: "c1" });
  rememberProof(memory, "signup-error", { inputs: "i2", files: list, code: "c1" });
  rememberProof(memory, "settings", { inputs: "i3", files: ["app/settings.tsx"], code: "c2" });
  memory.lastRemembered = ["signup"];
  saveMemory(canvasDir, "workspace", memory, new Set(["signup", "signup-error"]));

  const back = readMemory(canvasDir, "workspace");
  assert.deepEqual(Object.keys(back.frames).sort(), ["signup", "signup-error"]);
  assert.equal(Object.keys(back.closures).length, 1, "one shared list, and the dropped frame's list went with it");
  assert.deepEqual(back.lastRemembered, ["signup"]);

  writeFileSync(preflightFile(canvasDir, "workspace"), "{ not json");
  assert.deepEqual(readMemory(canvasDir, "workspace"), { frames: {}, closures: {}, lastRemembered: [] });
});

test("the global inputs follow the App Router folder, and every tool file a proof depends on exists", () => {
  const root = scratch();
  assert.ok(globalInputs(root).includes("app/globals.css"));
  mkdirSync(path.join(root, "src", "app"), { recursive: true });
  assert.ok(globalInputs(root).includes("src/app/globals.css"));
  mkdirSync(path.join(root, "app"));
  assert.ok(globalInputs(root).includes("app/globals.css"), "a root app/ wins when both exist");
  for (const name of LIVE_TOOL_FILES) assert.ok(existsSync(path.join(TOOL, name)), `${name} is a tool file`);
});

/* ------------------------------------------------------------------ the real preflight, against the fixture app */

const needsProject = (name, run) =>
  PROJECT ? test(name, { timeout: 300_000 }, run) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test" }, run);

function runTool(dir, script, args) {
  return new Promise((resolve) => {
    let out = "";
    const child = spawn(process.execPath, toolArgs(script, dir, args), { cwd: dir, env: process.env });
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    child.on("close", (code) => resolve({ code, out }));
  });
}

const frame = (id, source, extra = {}) => ({ id, label: id, note: "A page of the fixture app", route: `/plain?frame=${id}`, kind: "Pages", expect: ["Fixture App"], oneViewport: true, source: [source], ...extra });

needsProject("the real preflight opens only the frames that failed, were never proved, or whose entry or code changed", async () => {
  const fixture = await startFixture({ host: "127.0.0.1" });
  try {
    const dir = scratch();
    symlinkSync(path.join(PROJECT, "node_modules"), path.join(dir, "node_modules"));
    mkdirSync(path.join(dir, "design-canvas", "project"), { recursive: true });
    mkdirSync(path.join(dir, "components"), { recursive: true });
    writeFileSync(path.join(dir, "components", "button.tsx"), "export const Button = () => null;\n");
    writeFileSync(path.join(dir, "components", "signup.tsx"), 'import { Button } from "./button";\nexport const Signup = () => Button;\n');
    writeFileSync(path.join(dir, "components", "settings.tsx"), "export const Settings = () => null;\n");
    const writeFlows = (screens) =>
      writeFileSync(
        path.join(dir, "design-canvas", "project", "flows.ts"),
        `export const CANVASES = ${JSON.stringify({ workspace: { title: "Workspace", note: "Fixture.", viewport: { w: 1280, h: 800 }, frameScale: 0.8, flows: [{ id: "workspace", title: "Workspace", note: "Pages.", screens, edges: [] }] } }, null, 2)};\n`,
      );
    const signupFrame = frame("signup", "components/signup.tsx");
    const settingsFrame = frame("settings", "components/settings.tsx");
    writeFlows([signupFrame, settingsFrame, frame("missing-claim", "components/settings.tsx", { expect: ["A line this page never shows"] })]);
    const preflight = (extra = []) => runTool(dir, "preflight.mjs", ["--canvas", "workspace", "--url", `http://127.0.0.1:${fixture.port}`, "--live", "--no-claims", ...extra]);
    const opened = (out) => (/live: opening (\d+) frame/.exec(out)?.[1] ?? "0") | 0;
    const okLines = (out) => out.split("\n").filter((line) => /^\s+ok\s{4}/.test(line)).map((line) => line.trim().split(/\s+/)[1]).sort();

    const first = await preflight();
    assert.equal(first.code, 1, first.out);
    assert.equal(opened(first.out), 3, first.out);
    assert.deepEqual(okLines(first.out), ["settings", "signup"]);
    assert.match(first.out, /missing-claim: the served page does not show "A line this page never shows"/);

    /* The retry after a failure: only the frame that failed is opened again. */
    const second = await preflight();
    assert.equal(second.code, 1, second.out);
    assert.equal(opened(second.out), 1, second.out);
    assert.match(second.out, /live: 2 frame\(s\) proved here before with nothing they depend on changed, not opened again \(--live-all opens them\)/);
    assert.match(second.out, /missing-claim: the served page does not show/);

    /* The failing frame is fixed in the declaration, and a file the signup imports changes: those two are opened. */
    writeFlows([signupFrame, settingsFrame, frame("missing-claim", "components/settings.tsx", { expect: ["Nothing else is on this page"] })]);
    writeFileSync(path.join(dir, "components", "button.tsx"), "export const Button = () => 'Pay';\n");
    const third = await preflight();
    assert.equal(third.code, 0, third.out);
    assert.equal(opened(third.out), 2, third.out);
    assert.deepEqual(okLines(third.out), ["missing-claim", "signup"]);
    assert.match(third.out, /PREFLIGHT PASS/);

    /* Nothing changed: nothing is opened, and no browser starts. */
    const fourth = await preflight();
    assert.equal(fourth.code, 0, fourth.out);
    assert.equal(opened(fourth.out), 0, fourth.out);
    assert.match(fourth.out, /live: 3 frame\(s\) proved here before/);
    assert.deepEqual(readMemory(path.join(dir, "design-canvas"), "workspace").lastRemembered.sort(), ["missing-claim", "settings", "signup"]);

    /* Another app address is another proof. */
    const elsewhere = await runTool(dir, "preflight.mjs", ["--canvas", "workspace", "--url", `http://localhost:${fixture.port}`, "--live", "--no-claims", "--only", "settings"]);
    assert.equal(opened(elsewhere.out), 1, elsewhere.out);

    /* --live-all opens every frame, remembered or not. */
    const all = await preflight(["--live-all"]);
    assert.equal(all.code, 0, all.out);
    assert.equal(opened(all.out), 3, all.out);
    assert.doesNotMatch(all.out, /proved here before/);
    assert.ok(JSON.parse(readFileSync(preflightFile(path.join(dir, "design-canvas"), "workspace"), "utf8")).frames.signup);
  } finally {
    fixture.close();
  }
});
