/**
 * Tests for one open per retaken frame in a round:
 *
 *   1. The preflight's live pass runs in a round only when asked (`--live`, `--live-all`); the static checks, the stale claims
 *      among them, always run (`liveWanted` in round-prints.mjs).
 *   2. The check's Open test is owed again only by a frame whose Open depends on something that changed since its last proven
 *      Open: its route, its steps or its network rules (`openStamp`, `markRetaken` in live-pass.mjs). A frame retaken for its code
 *      or its claims keeps its proof; a frame never proven, or proven by a record that kept no stamp, is opened.
 *   3. The round's estimate counts what will run: the live pass only when asked, the capture, and the check's Open pass.
 *   4. On the fixture app (needs CANVAS_TEST_PROJECT): the page loads per retaken frame, counted by the fixture's API log, and a
 *      wrong step, which the live pass used to catch before the capture, ends the round with a clear line.
 *
 *   node --test tool/tests/one-open.test.mjs
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/one-open.test.mjs
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { chooseLive, markProven, markRetaken, openStamp, readUnproven, readProvenOn, checkToOpen, unprovenFile } from "../live-pass.mjs";
import { liveWanted, preflightArgs, recordRoundTimes, readRoundTimes, retakeEstimate, retakeLine, roundSystemWork, FIRST_ESTIMATE } from "../round-prints.mjs";
import { stopCanvasServer, toolArgs } from "./skill-tools.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const made = [];
const scratch = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "canvas-one-open-"));
  made.push(dir);
  return dir;
};
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/* ------------------------------------------------------------------ 1. the live pass only when asked */

test("a round runs the live pass only when asked: --live or --live-all, and never under --no-preflight", () => {
  assert.equal(liveWanted([]), false, "the default round opens nothing before the capture");
  assert.equal(liveWanted(["--canvas", "x", "--only", "a"]), false);
  assert.equal(liveWanted(["--no-live"]), false, "--no-live is still accepted, and changes nothing");
  assert.equal(liveWanted(["--live"]), true);
  assert.equal(liveWanted(["--live-all"]), true);
  assert.equal(liveWanted(["--live", "--no-preflight"]), false);
});

/* ------------------------------------------------------------------ 2. the check's Open test, only for a changed Open */

const APP = "http://127.0.0.1:3000";
const frame = (id, extra = {}) => ({ id, label: id, url: `/tasks?frame=${id}`, route: `/tasks?frame=${id}`, expect: ["Task 1"], ...extra });

test("openStamp follows the route, the steps and the network rules, and nothing a picture alone depends on", () => {
  const declaration = { network: [] };
  const base = frame("a");
  const stamp = openStamp(base, declaration);
  assert.equal(openStamp({ ...base, label: "Renamed", note: "n", kind: "k", expect: ["Other words"], viewport: { w: 1, h: 1 } }, declaration), stamp, "claims, words and size are proved by the capture");
  assert.notEqual(openStamp({ ...base, url: "/tasks?frame=moved", route: "/tasks?frame=moved" }, declaration), stamp, "a new route");
  assert.notEqual(openStamp({ ...base, state: "open" }, declaration), stamp, "a new pinned state");
  assert.notEqual(openStamp({ ...base, steps: [{ click: "Open" }] }, declaration), stamp, "new steps");
  assert.notEqual(openStamp({ ...base, network: [{ hold: "TaskList" }] }, declaration), stamp, "a new rule of its own");
  assert.notEqual(openStamp(base, { network: [{ fail: "TaskList" }] }), stamp, "a new canvas-wide rule");
  assert.equal(openStamp(base, { network: [{ writes: "abort" }] }), stamp, "blocking saves moves no Open");
});

test("a retaken frame owes the check's Open test only when it was never proven or its route, steps or rules changed", () => {
  const dir = scratch();
  const declaration = { network: [] };
  const screens = [frame("a"), frame("b"), frame("c")];
  const declared = new Set(screens.map((one) => one.id));
  /* The first capture: nothing was ever proven, so every frame is opened. */
  assert.deepEqual(markRetaken(dir, "demo", screens, declaration), ["a", "b", "c"]);
  markProven(dir, "demo", ["a", "b", "c"], { declared, address: APP, how: "v2 no camera clip" });
  assert.deepEqual([...readUnproven(dir, "demo")], []);

  /* A retake of all three: a for its code or claims, b for new steps, c for a new rule. */
  const now = [frame("a", { expect: ["Task 2"] }), frame("b", { steps: [{ waitText: "Task 2" }] }), frame("c", { network: [{ hold: "TaskList" }] })];
  assert.deepEqual(markRetaken(dir, "demo", now, declaration), ["b", "c"]);
  const choice = chooseLive({ screens: now, unproven: readUnproven(dir, "demo"), address: APP, provenOn: readProvenOn(dir, "demo"), how: null });
  assert.deepEqual(choice.visit.map((one) => one.id), ["b", "c"], "the check opens only the frames whose Open changed");

  /* A frame left unproven by a failed check stays owed, whatever the retake. */
  markProven(dir, "demo", ["b"], { declared, address: APP, how: "v2 no camera clip" });
  assert.deepEqual(markRetaken(dir, "demo", [now[2]], declaration), ["c"]);
  assert.deepEqual([...readUnproven(dir, "demo")], ["c"]);
});

test("a proof from a record that kept no Open stamp is proved once more, then kept", () => {
  const dir = scratch();
  const declaration = { network: [] };
  mkdirSync(path.dirname(unprovenFile(dir, "demo")), { recursive: true });
  writeFileSync(unprovenFile(dir, "demo"), JSON.stringify({ frames: [], provenOn: { a: APP }, provenHow: { a: "v2 no camera clip" } }));
  assert.deepEqual(markRetaken(dir, "demo", [frame("a")], declaration), ["a"]);
  markProven(dir, "demo", ["a"], { declared: new Set(["a"]), address: APP, how: "v2 no camera clip" });
  assert.deepEqual(markRetaken(dir, "demo", [frame("a")], declaration), []);
  /* A frame that leaves the declaration takes its stamp with it. */
  markProven(dir, "demo", [], { declared: new Set(), address: APP });
  assert.deepEqual(JSON.parse(readFileSync(unprovenFile(dir, "demo"), "utf8")).openOf ?? {}, {});
});

test("checkToOpen says before the capture which frames the check will open: the changed Opens, the owed ones, the ones proved elsewhere", () => {
  const dir = scratch();
  const declaration = { network: [] };
  const screens = [frame("a"), frame("b"), frame("c"), frame("d"), { id: "e", label: "e", explain: true }];
  markRetaken(dir, "demo", screens.slice(0, 4), declaration);
  markProven(dir, "demo", ["a", "b", "c"], { declared: new Set(["a", "b", "c", "d", "e"]), address: APP });
  const changed = [frame("a"), frame("b", { steps: [{ click: "Go" }] }), frame("c"), frame("d"), screens[4]];
  assert.deepEqual(checkToOpen({ canvasDir: dir, slug: "demo", screens: changed, retake: ["a", "b"], declaration, address: APP }), ["b", "d"], "b changed its steps, d is still owed");
  assert.deepEqual(checkToOpen({ canvasDir: dir, slug: "demo", screens: changed, retake: [], declaration, address: "http://127.0.0.1:4000" }), ["a", "b", "c", "d"], "proofs on another address are opened again");
});

/* ------------------------------------------------------------------ 3. the estimate counts what will run */

test("the estimate adds the check's Open pass, measured like the other parts, and leaves out a live pass nobody asked for", () => {
  const canvasDir = path.join(scratch(), "design-canvas");
  recordRoundTimes(canvasDir, "pd", { at: "2026-11-01T12:00:00.000Z", capture: { frames: 100, seconds: 480 }, check: { frames: 50, seconds: 200 } });
  const times = readRoundTimes(canvasDir, "pd");
  assert.deepEqual(times.records[0].check, { frames: 50, seconds: 200 });
  const estimate = retakeEstimate({ live: 0, capture: 100, check: 10, ...times });
  assert.equal(estimate.check.seconds, 40);
  assert.equal(estimate.seconds, 480 + 40);
  const first = retakeEstimate({ live: 0, capture: 2, check: 2, records: [], from: null });
  assert.equal(first.check.each, FIRST_ESTIMATE.check);
  const line = retakeLine({ count: 100, total: 200, estimate, reasons: { reach: [], declaration: 0, noPicture: 0, other: 0 }, liveAsked: false });
  assert.match(line, /capture 8 min, the check's Open pass 40 s/);
  assert.match(line, /no live pass/);
  assert.match(line, /check 4\.0 s a frame/);
  assert.doesNotMatch(line, /nothing for the live pass to open/);
});

/* ------------------------------------------------------------------ 3b. the static checks of the retaken frames, in every round */

test("a round always names its retaken frames to the preflight, and asks for the live pass only when the round was asked", () => {
  const base = { slug: "main", appUrl: APP };
  assert.deepEqual(preflightArgs({ ...base, planned: ["a", "b"], live: false }), ["--canvas", "main", "--url", APP, "--only", "a,b"]);
  assert.deepEqual(preflightArgs({ ...base, planned: ["a"], live: true }), ["--canvas", "main", "--url", APP, "--live", "--only", "a"]);
  assert.deepEqual(preflightArgs({ ...base, planned: ["a"], live: true, liveAll: true }), ["--canvas", "main", "--url", APP, "--live", "--only", "a", "--live-all"]);
  assert.deepEqual(preflightArgs({ ...base, planned: [], live: true }), ["--canvas", "main", "--url", APP], "nothing to retake: every frame's static checks");
});

/** A project the preflight can read with no app and no browser: one canvas, its Design System on hold. */
function staticProject(screens) {
  const root = scratch();
  const write = (rel, text) => {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  };
  write("package.json", JSON.stringify({ name: "one-open", private: true }));
  write("app/globals.css", "body { margin: 0; }\n");
  write("app/plain/page.tsx", "export default () => <p>Plain words</p>;\n");
  write("design-canvas/project/system-later.txt", "later\n");
  write(
    "design-canvas/project/flows.ts",
    `export const CANVASES = ${JSON.stringify({ main: { title: "Main", note: "The canvas.", viewport: { w: 1440, h: 900 }, frameScale: 0.8, flows: [{ id: "f", title: "F", note: "Frames.", screens, edges: [] }] } }, null, 2)};\n`,
  );
  return root;
}
const runPreflight = (root, args) => spawnSync(process.execPath, toolArgs("preflight.mjs", root, ["--canvas", "main", ...args]), { cwd: root, encoding: "utf8", timeout: 60_000 });

test("the renamed-control warning is a static lookup: the preflight gives it for the frames --only names, with no live pass", () => {
  const root = staticProject([
    { id: "renamed", label: "Renamed", note: "A frame.", route: "/plain", kind: "K", expect: ["Plain words"], source: ["app/plain/page.tsx"], steps: [{ click: "Open the gone panel" }] },
    { id: "other", label: "Other", note: "A frame.", route: "/plain?x=1", kind: "K", expect: ["Plain words"], source: ["app/plain/page.tsx"], steps: [{ click: "Another gone control" }] },
  ]);
  const named = runPreflight(root, ["--only", "renamed"]);
  assert.match(named.stdout, /1 press target\(s\) found nowhere in the source or the locale files.*renamed: click "Open the gone panel"/, named.stdout + named.stderr);
  assert.doesNotMatch(named.stdout, /Another gone control/, "only the frames about to be captured");
  assert.doesNotMatch(named.stdout, /^live: /m, "nothing was opened");
  assert.doesNotMatch(runPreflight(root, []).stdout, /press target/, "a preflight run with no frames named stays as it was");
});

/* ------------------------------------------------------------------ 3c. the Design System, only when the round is asked */

test("a round leaves the Design System as it is unless asked with --system, and never touches one on hold", () => {
  const canvasDir = path.join(scratch(), "design-canvas");
  assert.equal(roundSystemWork({ canvasDir, asked: true }), "none", "no Design System photographed yet: nothing to retake");
  mkdirSync(path.join(canvasDir, "shots", "_system"), { recursive: true });
  writeFileSync(path.join(canvasDir, "shots", "_system", "manifest.json"), "{}");
  assert.equal(roundSystemWork({ canvasDir, asked: false }), "off", "the default round: not photographed, not checked");
  assert.equal(roundSystemWork({ canvasDir, asked: true }), "asked");
  mkdirSync(path.join(canvasDir, "project"), { recursive: true });
  writeFileSync(path.join(canvasDir, "project", "system-later.txt"), "later\n");
  assert.equal(roundSystemWork({ canvasDir, asked: true }), "hold", "on hold even when asked");
});

/* ------------------------------------------------------------------ 4. on the fixture app */

const PROJECT = process.env.CANVAS_TEST_PROJECT;
const needsProject = (name, run) =>
  PROJECT ? test(name, { timeout: 400_000 }, run) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test" }, run);

async function startChild() {
  const child = spawn(process.execPath, [path.join(HERE, "fixture-app.mjs"), "0"], { stdio: ["ignore", "pipe", "inherit"] });
  const port = await new Promise((resolve, reject) => {
    child.on("exit", () => reject(new Error("the fixture process ended before it was listening")));
    child.stdout.on("data", (chunk) => {
      const found = /fixture listening (\d+)/.exec(String(chunk));
      if (found) resolve(Number(found[1]));
    });
  });
  const url = `http://127.0.0.1:${port}`;
  return {
    url,
    stop: () => child.kill("SIGTERM"),
    seen: async () => (await fetch(`${url}/__seen`)).json(),
    serve: (slug, json) => fetch(`${url}/__served?canvas=${slug}`, { method: "PUT", body: json }),
  };
}

function makeProject() {
  const dir = scratch();
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(dir, "node_modules"));
  const canvas = path.join(dir, "design-canvas");
  mkdirSync(path.join(canvas, "project"), { recursive: true });
  return { dir, canvas };
}
const screen = (id, route, extra = {}) => ({ id, label: id, note: "A frame of the fixture app", route, kind: "Fixture", expect: ["Fixture App"], oneViewport: true, ...extra });
const declaration = (screens) => ({
  title: "Fixture",
  note: "The fixture canvas.",
  viewport: { w: 1440, h: 900 },
  frameScale: 0.8,
  network: [{ writes: "abort" }],
  flows: [{ id: "fixture", title: "Fixture", note: "Frames of the fixture app.", screens, edges: [] }],
});
const writeFlows = (project, canvases) => writeFileSync(path.join(project.canvas, "project", "flows.ts"), `export const CANVASES = ${JSON.stringify(canvases, null, 2)};\n`);
async function serveDeclaration(project, child, slug) {
  const result = spawnSync(process.execPath, toolArgs("dump-screens.mjs", project.dir, ["--canvas", slug]), { cwd: project.dir, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  assert.equal(result.status, 0, `dump-screens failed: ${result.stderr}`);
  await child.serve(slug, result.stdout);
}
function runTool(project, script, args) {
  return new Promise((resolve) => {
    let out = "";
    const child = spawn(process.execPath, toolArgs(script, project.dir, args), { cwd: project.dir });
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    child.on("close", (code) => resolve({ code, out }));
  });
}

/**
 * Every load of a `/tasks?frame=<id>` page asks `TaskList` once, with the page's own address. The check opens a frame through the
 * canvas server, which adds `design-canvas-open` to that address; every other load (the live pass, the warm pass, the capture's
 * login probe and its shot) asks with the bare address.
 */
const loadsSince = (askedBy, from, ids) => {
  const lines = askedBy.slice(from).filter((line) => line.startsWith("TaskList "));
  const count = (id, opened) => lines.filter((line) => new RegExp(`frame=${id}${opened ? "&design-canvas-open=" : "$"}`).test(line)).length;
  return Object.fromEntries(ids.map((id) => [id, { bare: count(id, false), check: count(id, true) }]));
};

const ROUND_FRAMES = ["one", "two", "three"];
const roundFrames = ({ changed = false } = {}) => [
  screen("one", "/tasks?frame=one", { expect: changed ? ["Task 1", "Task 2"] : ["Task 1"] }),
  screen("two", "/tasks?frame=two", { repeats: "one", expect: changed ? ["Task 2", "Task 3"] : ["Task 2"] }),
  screen("three", "/tasks?frame=three", { repeats: "one", expect: ["Task 3"], steps: changed ? [{ waitText: "Task 1" }, { waitText: "Task 3" }] : [{ waitText: "Task 1" }] }),
];

needsProject("a round opens each retaken frame once; the check's Open test only where the route, steps or rules changed", async () => {
  const child = await startChild();
  const project = makeProject();
  try {
    writeFlows(project, { fixture: declaration(roundFrames()) });
    writeFileSync(path.join(project.canvas, "settings.json"), `${JSON.stringify({ appUrl: child.url })}\n`);
    await serveDeclaration(project, child, "fixture");
    const first = await runTool(project, "round.mjs", ["--canvas", "fixture"]);
    assert.equal(first.code, 0, first.out);

    /* A second round over all three: one and two changed their claims (code-like changes), three changed its steps. */
    writeFlows(project, { fixture: declaration(roundFrames({ changed: true })) });
    await serveDeclaration(project, child, "fixture");
    const from = (await child.seen()).askedBy.length;
    const second = await runTool(project, "round.mjs", ["--canvas", "fixture", "--only", ROUND_FRAMES.join(",")]);
    assert.equal(second.code, 0, second.out);
    const loads = loadsSince((await child.seen()).askedBy, from, ROUND_FRAMES);
    console.log(`page loads per retaken frame in the second round: ${JSON.stringify(loads)}`);
    assert.doesNotMatch(second.out, /^live: /m, "no live pass in a default round");
    assert.match(second.out, /warming 3 route\(s\)/, "with no live pass before it, the capture warms each route once");
    /* One warm visit of the route and one shot (the first frame's route is also the capture's sign-in probe, a load per run, not
       per frame); the check opens only the frame whose steps changed. */
    assert.deepEqual({ two: loads.two, three: loads.three }, { two: { bare: 2, check: 0 }, three: { bare: 2, check: 1 } });
    assert.equal(loads.one.check, 0);
    assert.match(second.out, /retake: 3 of 3 frames, about .*no live pass.*the check's Open pass/);
  } finally {
    stopCanvasServer(project.dir);
    child.stop();
  }
});

needsProject("a wrong step, which the live pass used to find before the capture, ends the round on a clear line", async () => {
  const child = await startChild();
  const project = makeProject();
  try {
    writeFlows(project, { wrong: declaration([screen("stale-step", "/plain", { steps: [{ click: "css=[data-testid=gone]" }] })]) });
    writeFileSync(path.join(project.canvas, "settings.json"), `${JSON.stringify({ appUrl: child.url })}\n`);
    await serveDeclaration(project, child, "wrong");
    const run = await runTool(project, "round.mjs", ["--canvas", "wrong"]);
    assert.equal(run.code, 1, run.out);
    assert.doesNotMatch(run.out, /^live: /m);
    assert.match(run.out, /press target\(s\) found nowhere in the source or the locale files.*stale-step: click "css=\[data-testid=gone\]"/, "the renamed-control warning, before the capture");
    assert.match(run.out, /^STEP stale-step\s+step 1 \(click "css=\[data-testid=gone\]"\): no visible element/m);
    assert.match(run.out, /ROUND FAIL: capture found problems$/m);
  } finally {
    stopCanvasServer(project.dir);
    child.stop();
  }
});
