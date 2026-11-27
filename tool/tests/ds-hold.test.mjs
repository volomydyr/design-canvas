/**
 * The Design System is built only when it is asked for (`snap.mjs --system-scope canvas|all`). A snap or an exploration round on a
 * project without one never writes, photographs, estimates or checks it, never fails for lack of it, and serves the canvas's link
 * as soon as the screens are captured and checked. A project that already has one keeps it as it is, and a snap without the ask
 * leaves it alone, so nothing waits on it. The preflight raises no problem for a canvas without one.
 *
 *   node --test tool/tests/ds-hold.test.mjs
 *
 * The snap runs are real runs of `snap.mjs` in a copy of the skill whose spawned tools are stubs: each stub writes a line to a log
 * (which tool, its arguments, when) and does the least its step leaves behind (a manifest, a PASS, a link). No build, no browser.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { filesReachedFrom } from "../closure.mjs";
import { globalInputs } from "../live-pass.mjs";
import { PINS_FILE } from "../pin-stamp.mjs";
import { OPTION_REGISTRY } from "../explore-map.mjs";
import { declStamp, fileStamp } from "../recapture.mjs";
import * as snapModule from "../snap.mjs";

const systemWork = (...args) => snapModule.systemWork(...args);

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SKILL = path.dirname(TOOL);
const made = [];
const write = (root, rel, text) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), text);
};

/* ------------------------------------------------------------------ the stubbed skill */

/** What each stub does when run, beside its log line. `real` stubs also lend the real module's exports, which snap imports. */
const STUBS = {
  "scripts/check-install.mjs": { body: "" },
  "scripts/install-canvas.mjs": { body: "" },
  "tool/explore.mjs": { body: "" },
  "tool/capture.mjs": {
    body: `const slug = arg("--canvas"); put(\`shots/\${slug}/manifest.json\`, { shots: [{ screenId: "a" }, { screenId: "b" }] });`,
  },
  "tool/check-canvas.mjs": { real: true, body: `console.log("PASS");` },
  "tool/serve.mjs": { body: `console.log("the canvas: http://localhost:4999/design-canvas");` },
  "tool/system-generate.mjs": {
    real: true,
    body: `console.log(argv.includes("--estimate") ? "estimate" : argv.includes("--parts-in-place") && process.env.DS_NOTHING_PLACED ? "nothing to record: the Design System has no plain part, or no frame records what it draws" : "wrote the sets");`,
  },
  "tool/system-capture.mjs": { body: `put("shots/_system/manifest.json", { sets: [{ id: "button" }], builtAt: new Date().toISOString() });` },
  "tool/components.mjs": { body: "" },
};

function stubText(rel, { real = false, body }) {
  return `${real ? `export * from ${JSON.stringify(pathToFileURL(path.join(SKILL, rel)).href)};\n` : ""}import { appendFileSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const isMain = (() => { try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } })();
if (isMain) {
  const argv = process.argv.slice(2);
  const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : null);
  const root = arg("--project") ?? arg("--target");
  const put = (rel, data) => { const file = path.join(root, "design-canvas", rel); mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, JSON.stringify(data)); };
  appendFileSync(process.env.DS_HOLD_LOG, JSON.stringify({ tool: ${JSON.stringify(rel)}, args: argv.filter((one, at) => one !== "--project" && argv[at - 1] !== "--project"), at: Date.now() }) + "\\n");
  ${body}
  process.exit(0);
}
`;
}

/**
 * A copy of the skill: every tool linked to the real one, `snap.mjs` and `project-root.mjs` copied (so the tools snap spawns are
 * this copy's), and the spawned tools replaced by stubs.
 */
function stubbedSkill() {
  const dir = mkdtempSync(path.join(tmpdir(), "ds-hold-skill-"));
  made.push(dir);
  for (const sub of ["tool", "scripts"]) {
    mkdirSync(path.join(dir, sub));
    for (const name of readdirSync(path.join(SKILL, sub))) symlinkSync(path.join(SKILL, sub, name), path.join(dir, sub, name));
  }
  for (const rel of ["tool/snap.mjs", "tool/project-root.mjs"]) {
    rmSync(path.join(dir, rel));
    copyFileSync(path.join(SKILL, rel), path.join(dir, rel));
  }
  for (const [rel, stub] of Object.entries(STUBS)) {
    rmSync(path.join(dir, rel));
    writeFileSync(path.join(dir, rel), stubText(rel, stub));
  }
  return dir;
}

/* ------------------------------------------------------------------ the project, and the reviewer's app */

let app;
let appUrl;
before(async () => {
  app = http.createServer((_, res) => res.end("ok"));
  await new Promise((done) => app.listen(0, "127.0.0.1", done));
  appUrl = `http://127.0.0.1:${app.address().port}`;
});
after(() => {
  app?.close();
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/** A project with the canvas installed and one canvas, `tasks`, declared; never captured. */
function project() {
  const root = mkdtempSync(path.join(tmpdir(), "ds-hold-project-"));
  made.push(root);
  write(root, "package.json", JSON.stringify({ name: "tasks", private: true }));
  write(root, "components/ui/button.tsx", "export function Button() { return <button />; }\n");
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl }));
  write(root, "design-canvas/project/canvases/tasks.ts", 'import explored from "../../generated/tasks.json";\nexport const TasksCanvas = { title: "Tasks", flows: explored.flows };\n');
  write(root, "design-canvas/project/flows.ts", 'import { TasksCanvas } from "./canvases/tasks";\n\nexport const CANVASES = {\n  tasks: TasksCanvas,\n};\n');
  return root;
}

/** A real snap of that project with the stubbed skill. Not spawnSync: the reviewer's app answers from this process. */
function snap(root, extra = []) {
  const skill = stubbedSkill();
  const log = path.join(skill, "log.jsonl");
  writeFileSync(log, "");
  return new Promise((done) => {
    const child = spawn(process.execPath, [path.join(skill, "tool", "snap.mjs"), "--reuse", "--port", new URL(appUrl).port, "--together", "--canvas", "tasks", ...extra, "--project", root], {
      cwd: root,
      env: { ...process.env, DS_HOLD_LOG: log, CANVAS_SWAP_RATE_MB: "1000000", CANVAS_SERVER_LIMIT_GB: "1000" },
    });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (status) => {
      const steps = readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
      done({ status, output, steps, names: steps.map((one) => `${path.basename(one.tool)}${one.args.includes("--canvas") ? ` ${one.args[one.args.indexOf("--canvas") + 1]}` : ""}`) });
    });
  });
}

/** Every step of the Design System's: written, estimated, photographed, checked, cleaned up. */
const systemSteps = (run) =>
  run.steps.filter((one) => /system-generate|system-capture|components\.mjs/.test(one.tool) || (/check-canvas/.test(one.tool) && one.args.includes("design-system")));

/** The link is served right after the last screen step: the canvas's capture, then its check, then serve. */
function servedAfterScreens(run) {
  const names = run.names;
  assert.deepEqual(names.slice(-3), ["capture.mjs tasks", "check-canvas.mjs tasks", "serve.mjs"], run.output);
}

/* ------------------------------------------------------------------ the decision */

test("the Design System's work in a run: only when asked, never while on hold", () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  assert.equal(systemWork({ canvasDir }), "off", "nothing asked: no work");
  assert.equal(systemWork({ canvasDir, asked: "all" }), "asked");
  assert.equal(systemWork({ canvasDir, asked: "canvas" }), "asked");
  write(root, "design-canvas/project/system-scope.json", JSON.stringify({ scope: "all", canvases: [] }));
  assert.equal(systemWork({ canvasDir }), "off", "a scope kept from before is no ask");
  write(root, "design-canvas/shots/_system/manifest.json", JSON.stringify({ sets: [{ id: "button" }] }));
  assert.equal(systemWork({ canvasDir }), "off", "a Design System already built is kept, not refreshed unasked");
  write(root, "design-canvas/project/system-later.txt", "on hold\n");
  assert.equal(systemWork({ canvasDir, asked: "all" }), "hold", "the hold stays until --now");
});

/* ------------------------------------------------------------------ snap */

test("snap on a project with no Design System: none written, estimated, photographed or checked, the link right after the screens, READY", async () => {
  const root = project();
  const run = await snap(root);
  assert.equal(run.status, 0, run.output);
  assert.deepEqual(systemSteps(run), [], run.names.join("\n"));
  servedAfterScreens(run);
  assert.match(run.output, /READY FOR REVIEW/);
  assert.doesNotMatch(run.output, /scope question|--system-scope canvas or --system-scope all/, "no question about it reaches the agent");
  assert.ok(!existsSync(path.join(root, "design-canvas", "shots", "_system")), "nothing of it on disk");
});

test("snap with a scope kept from before and no Design System: still none built", async () => {
  const root = project();
  write(root, "design-canvas/project/system-scope.json", JSON.stringify({ scope: "all", canvases: [] }));
  const run = await snap(root);
  assert.equal(run.status, 0, run.output);
  assert.deepEqual(systemSteps(run), [], run.names.join("\n"));
  servedAfterScreens(run);
});

test("snap on a project that has a Design System keeps it as it is: nothing photographed again or checked, the link waits for none of it", async () => {
  const root = project();
  write(root, "design-canvas/project/system-scope.json", JSON.stringify({ scope: "all", canvases: [] }));
  const manifest = JSON.stringify({ sets: [{ id: "button" }], builtAt: "2026-11-01T10:00:00.000Z" });
  write(root, "design-canvas/shots/_system/manifest.json", manifest);
  const run = await snap(root);
  assert.equal(run.status, 0, run.output);
  assert.deepEqual(systemSteps(run), [], run.names.join("\n"));
  servedAfterScreens(run);
  assert.equal(readFileSync(path.join(root, "design-canvas", "shots", "_system", "manifest.json"), "utf8"), manifest, "its pictures untouched");
});

test("asked for (--system-scope) on a project whose screens are photographed, snap builds it: written, photographed before the screens, checked and cleaned up before the link", async () => {
  const root = project();
  /* A screen that already records the parts it draws, so nothing needs capturing first. */
  write(root, "design-canvas/shots/tasks/manifest.json", JSON.stringify({ shots: [{ screenId: "a", drew: { button: { shapes: [{ x: 0, y: 0, w: 10, h: 10 }] } } }] }));
  const run = await snap(root, ["--system-scope", "all"]);
  assert.equal(run.status, 0, run.output);
  const names = run.names;
  const at = (name) => names.indexOf(name);
  assert.ok(names.includes("system-generate.mjs tasks"), names.join("\n"));
  const written = run.steps.find((one) => /system-generate/.test(one.tool) && one.args.includes("--scope"));
  assert.deepEqual(written?.args.slice(0, 2), ["--scope", "all"], names.join("\n"));
  assert.ok(at("system-capture.mjs") !== -1 && at("system-capture.mjs") < at("capture.mjs tasks"), `a first Design System is photographed before the screens:\n${names.join("\n")}`);
  assert.ok(at("check-canvas.mjs design-system") !== -1 && at("check-canvas.mjs design-system") < at("serve.mjs"), names.join("\n"));
  assert.ok(at("components.mjs") !== -1 && at("components.mjs") < at("serve.mjs"), names.join("\n"));
  assert.ok(existsSync(path.join(root, "design-canvas", "shots", "_system", "manifest.json")));
});

/* ------------------------------------------------------------------ the exploration round */

test("an exploration round does no Design System work of its own: no sets written, nothing photographed, no scope question, no wait", () => {
  const source = readFileSync(path.join(TOOL, "explore-round.mjs"), "utf8");
  assert.ok(!/tool\("system-generate\.mjs"\)/.test(source), "no sets written or estimated");
  assert.ok(!/tool\("system-capture\.mjs"\)/.test(source), "nothing photographed");
  assert.ok(!/SCOPE_WAIT_LINE|systemScopeWait/.test(source), "no scope question");
  assert.ok(!/waiting for the Design System/.test(source), "no wait on it");
});

/* ------------------------------------------------------------------ the preflight */

const SCREEN = { id: "home", label: "Home", route: "/home", source: ["app/home/page.tsx"], expect: ["Welcome"] };

/** A captured canvas, every stamp current, with no Design System and no hold. */
function captured() {
  const root = mkdtempSync(path.join(tmpdir(), "ds-hold-preflight-"));
  made.push(root);
  write(root, "package.json", JSON.stringify({ name: "home", private: true }));
  write(root, "components/ui/button.tsx", "export function Button() { return <button>Welcome</button>; }\n");
  write(root, "app/home/page.tsx", 'import { Button } from "../../components/ui/button";\nexport default () => <Button />;\n');
  write(root, "design-canvas/settings.json", "{}");
  write(root, "design-canvas/project/canvases/main.ts", `export const MainCanvas = { title: "Main", flows: [{ id: "main-flow", title: "Home", screens: ${JSON.stringify([SCREEN])}, edges: [] }] };\n`);
  write(root, "design-canvas/project/flows.ts", 'import { MainCanvas } from "./canvases/main";\n\nexport const CANVASES = {\n  main: MainCanvas,\n};\n');
  const dumped = spawnSync(process.execPath, [path.join(TOOL, "dump-screens.mjs"), "--canvas", "main", "--project", root], { encoding: "utf8" });
  assert.equal(dumped.status, 0, dumped.stderr);
  const declaration = JSON.parse(dumped.stdout);
  const shots = declaration.screens.map((screen) => ({
    screenId: screen.id,
    capturedAt: "2026-11-10T10:00:00Z",
    hash: `h-${screen.id}`,
    claims: (screen.expect ?? []).map((claim) => ({ claim, met: true })),
    stamp: {
      decl: declStamp(screen, declaration),
      sources: Object.fromEntries(
        filesReachedFrom([...(screen.source ?? []), ...globalInputs(root)], root, { stopAt: [PINS_FILE, OPTION_REGISTRY] })
          .filter((rel) => !rel.startsWith("design-canvas/core/"))
          .map((rel) => [rel, fileStamp(root, rel)]),
      ),
    },
  }));
  write(root, "design-canvas/shots/main/manifest.json", JSON.stringify({ shots }, null, 2));
  return root;
}

test("the preflight raises no problem for a captured canvas whose project has no Design System", () => {
  const root = captured();
  const run = spawnSync(process.execPath, [path.join(TOOL, "preflight.mjs"), "--canvas", "main", "--project", root], { encoding: "utf8", timeout: 60_000 });
  const out = run.stdout + run.stderr;
  assert.doesNotMatch(out, /no Design System tab/, out);
  assert.equal(run.status, 0, out);
  assert.match(out, /PREFLIGHT PASS/, out);
});

test("a first run asked for the Design System writes it from that run's screens: explored and captured first, then written, photographed and checked, READY", async () => {
  /* A plain app places its parts from what the frames recorded; an app whose parts cannot be placed so is photographed again. */
  for (const [react, nothingPlaced, captures] of [[false, false, 1], [true, true, 2], [true, false, 1]]) {
    const root = project();
    if (react) write(root, "package.json", JSON.stringify({ name: "tasks", private: true, dependencies: { react: "18.3.1", "react-dom": "18.3.1" } }));
    if (nothingPlaced) process.env.DS_NOTHING_PLACED = "1";
    const run = await snap(root, ["--system-scope", "all"]).finally(() => delete process.env.DS_NOTHING_PLACED);
    const names = run.names;
    const context = `${react ? "react" : "plain"}:\n${names.join("\n")}\n${run.output.slice(-1500)}`;
    assert.equal(run.status, 0, context);
    assert.match(run.output, /READY FOR REVIEW/);
    assert.match(run.output, /no screen is photographed yet, so the Design System is written from this run's screens/);
    const at = (name) => names.indexOf(name);
    const written = run.steps.findIndex((one) => /system-generate/.test(one.tool) && one.args.includes("--scope"));
    assert.ok(at("capture.mjs tasks") !== -1 && at("capture.mjs tasks") < written, `the screens first, then the sets: ${context}`);
    assert.ok(written < at("system-capture.mjs"), context);
    const estimate = run.steps.findIndex((one) => /system-generate/.test(one.tool) && one.args.includes("--estimate"));
    assert.ok(estimate > at("capture.mjs tasks"), "no estimate from no screens");
    assert.ok(at("check-canvas.mjs design-system") > at("system-capture.mjs") && at("check-canvas.mjs design-system") < at("serve.mjs"), context);
    assert.ok(names.lastIndexOf("check-canvas.mjs tasks") > names.lastIndexOf("capture.mjs tasks"), "the canvas is checked after its last capture");
    assert.ok(names.lastIndexOf("capture.mjs tasks") > at("system-capture.mjs") || captures === 1, context);
    assert.equal(names.filter((one) => one === "capture.mjs tasks").length, captures, context);
  }
});
