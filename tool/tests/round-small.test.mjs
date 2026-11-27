/**
 * Two small things a round says or does at its edges:
 *
 *   1. The kit the app compiles (`KIT` in scripts/in-project.mjs: design-canvas/core/types.ts, system.ts, system-specimen.tsx) is
 *      compared with the skill's at the start of a round and of a capture run on its own, as snap and an exploration round do
 *      through check-install, and a kit that is behind is brought current by the installer before anything is photographed. A
 *      capture's `--plan` stays read-only, and a project that never had a kit installed is left as it was.
 *   2. A round whose capture failed only on exploration frames that failed in the capture before it too names, in its FAIL line,
 *      the command that takes those frames out with their notes (`explore-map.mjs --remove-frame`), as a hint for when the
 *      reviewer agrees to a hand-over without them. A first failure, a frame of the flows, or a run that could not start says
 *      nothing more than before.
 *
 *   node --test tool/tests/round-small.test.mjs
 *
 * Throwaway projects in a temp folder: the installer's own (as round-install.test.mjs makes them) with an app address where
 * nothing answers, and, for the verdict, the fixture app as the app and the canvas route, with the capture and the preflight
 * stubbed in a scratch copy of the skill. No browser.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { scratchSkill, SKILL, TOOL } from "./skill-tools.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const INSTALLER = path.join(SKILL, "scripts", "install-canvas.mjs");

const made = [];
const children = [];
after(() => {
  for (const child of children) child.kill("SIGTERM");
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-round-small-")));
  made.push(dir);
  return dir;
};

/** The environment every run here gets: the machine's git config and an agent session's capture gates kept out. */
const envFor = (dir) => {
  const env = {
    ...process.env,
    CANVAS_ANSWERS_FILE: path.join(dir, "answers.json"),
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    XDG_CONFIG_HOME: path.join(dir, "xdg-config-home"),
  };
  delete env.CLAUDECODE;
  delete env.CANVAS_STORAGE_STATE;
  return env;
};

/** A port nothing listens on: taken from the system, then let go. */
const deadPort = () =>
  new Promise((resolve) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

/* ------------------------------------------------------------------ 1. the kit, at the start of a round and a capture */

/** A git project the installer set up, its app address where nothing answers. */
async function installedProject() {
  const dir = scratch();
  const env = envFor(dir);
  const repo = path.join(dir, "repo");
  mkdirSync(repo, { recursive: true });
  writeFileSync(path.join(repo, "package.json"), "{}\n");
  const git = (...args) => execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: repo, env, stdio: "ignore" });
  git("init", "-q");
  git("add", "package.json");
  git("commit", "-qm", "start");
  const installed = spawnSync(process.execPath, [INSTALLER, "--target", repo], { cwd: repo, env, encoding: "utf8" });
  assert.equal(installed.status, 0, `${installed.stdout}${installed.stderr}`);
  writeFileSync(path.join(repo, "design-canvas", "settings.json"), `${JSON.stringify({ appUrl: `http://127.0.0.1:${await deadPort()}` })}\n`);
  const kitFile = path.join(repo, "design-canvas", "core", "types.ts");
  const run = (script, args = []) => {
    const done = spawnSync(process.execPath, [path.join(TOOL, script), ...args, "--project", repo], { cwd: repo, env, encoding: "utf8", timeout: 120_000 });
    return { status: done.status, out: `${done.stdout}${done.stderr}` };
  };
  return {
    repo,
    run,
    behind: () => appendFileSync(kitFile, "\n// an older line\n"),
    current: () => readFileSync(kitFile).equals(readFileSync(path.join(SKILL, "core", "types.ts"))),
  };
}

test("a round brings a kit that is behind the skill current before it starts, as snap and an exploration round do", async () => {
  const project = await installedProject();
  project.behind();
  assert.equal(project.current(), false);
  const round = project.run("round.mjs", ["--canvas", "main"]);
  assert.equal(project.current(), true, `the kit is the skill's again:\n${round.out}`);
  assert.match(round.out, /design-canvas\/core\/types\.ts differs from the skill's: installing the canvas, as snap and an exploration round do\n.*the kit in design-canvas\/core\/ is the skill's again/, round.out);
  /* Nothing answers at the app's address: the round goes on from the kit to its own first stop, as before. */
  assert.equal(round.status, 2, round.out);
  assert.match(round.out, /ROUND FAIL: server: the run could not start$/m, round.out);

  const again = project.run("round.mjs", ["--canvas", "main"]);
  assert.doesNotMatch(again.out, /installing the canvas/, "a current kit runs no installer");
});

test("a capture run on its own brings the kit current too, and its --plan leaves it as it is", async () => {
  const project = await installedProject();
  project.behind();
  const plan = project.run("capture.mjs", ["--canvas", "main", "--plan"]);
  assert.equal(project.current(), false, `--plan only reads:\n${plan.out}`);
  const capture = project.run("capture.mjs", ["--canvas", "main"]);
  assert.equal(project.current(), true, `the kit is the skill's again:\n${capture.out}`);
  assert.match(capture.out, /design-canvas\/core\/types\.ts differs from the skill's: installing the canvas, as snap and an exploration round do\n.*the kit in design-canvas\/core\/ is the skill's again/, capture.out);
});

test("a project with no kit at all, never set up by the installer, is left as it was", async () => {
  const dir = scratch();
  const root = path.join(dir, "bare");
  mkdirSync(path.join(root, "design-canvas"), { recursive: true });
  writeFileSync(path.join(root, "package.json"), "{}\n");
  writeFileSync(path.join(root, "design-canvas", "settings.json"), `${JSON.stringify({ appUrl: `http://127.0.0.1:${await deadPort()}` })}\n`);
  const run = spawnSync(process.execPath, [path.join(TOOL, "round.mjs"), "--canvas", "main", "--project", root], { cwd: root, env: envFor(dir), encoding: "utf8", timeout: 60_000 });
  assert.doesNotMatch(`${run.stdout}${run.stderr}`, /installing the canvas/);
  assert.equal(existsSync(path.join(root, "design-canvas", "core")), false);
});

/* ------------------------------------------------------------------ 2. the FAIL line names --remove-frame for frames failing again */

test("removeFrameHint: only exploration frames that failed before and failed again in this capture, and only when they are all it failed", async () => {
  const { removeFrameHint } = await import("../round-prints.mjs");
  assert.equal(typeof removeFrameHint, "function", "round-prints.mjs exports removeFrameHint");
  const explorations = [{ id: "q", screens: [{ id: "opt-a" }, { id: "opt-b" }, { id: "opt-c" }] }];
  const base = { slug: "pd", explorations, taken: ["opt-a", "opt-b", "home"] };
  const line = removeFrameHint({ ...base, before: ["opt-a"], after: ["opt-a"] });
  assert.match(line, /opt-a failed again after its retry/);
  assert.match(line, /explore-map\.mjs --canvas pd --remove-frame opt-a\b/);
  assert.match(line, /reviewer/, "the reviewer's word decides, the agent only asks");
  assert.equal(removeFrameHint({ ...base, before: [], after: ["opt-a"] }), null, "a first failure is fixed, never dropped");
  assert.equal(removeFrameHint({ ...base, before: ["home"], after: ["home"] }), null, "a frame of the flows is no exploration frame");
  assert.equal(removeFrameHint({ ...base, before: ["opt-a"], after: ["opt-a", "opt-b"] }), null, "opt-b failed for the first time: removing opt-a would not hand over");
  assert.equal(removeFrameHint({ ...base, before: ["opt-a", "home"], after: ["opt-a", "home"] }), null, "a failing flows frame stays in the way");
  assert.equal(removeFrameHint({ ...base, before: ["opt-c"], after: ["opt-c"] }), null, "a frame this capture did not take did not fail in it");
  assert.equal(removeFrameHint({ ...base, before: [], after: [] }), null, "nothing failed on a frame: the run stopped for another reason");
  assert.match(removeFrameHint({ ...base, before: ["opt-a", "opt-b"], after: ["opt-a", "opt-b"] }), /opt-a, opt-b failed again after their retry.*--remove-frame opt-a,opt-b\b/);
});

/** The fixture app, which also answers the canvas's frame list for the round. */
async function startFixture() {
  const child = spawn(process.execPath, [path.join(HERE, "fixture-app.mjs"), "0"], { stdio: ["ignore", "pipe", "inherit"] });
  children.push(child);
  const port = await new Promise((resolve, reject) => {
    child.on("exit", () => reject(new Error("the fixture process ended before it was listening")));
    child.stdout.on("data", (chunk) => {
      const found = /fixture listening (\d+)/.exec(String(chunk));
      if (found) resolve(Number(found[1]));
    });
  });
  const url = `http://127.0.0.1:${port}`;
  return { url, serve: (slug, json) => fetch(`${url}/__served?canvas=${slug}`, { method: "PUT", body: json }) };
}

/** A capture that records the frames `STUB_FAILED` names as failed, as the real one does at its end, and exits 1 when any did. */
const STUB_CAPTURE = `import { recordRun } from "./capture-gates.mjs";
import { projectFrom } from "./project-root.mjs";
const { canvasDir } = projectFrom();
const arg = (name) => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; };
const only = (arg("--only") ?? "").split(",").filter(Boolean);
const failed = (process.env.STUB_FAILED ?? "").split(",").filter(Boolean);
recordRun(canvasDir, arg("--canvas"), { captured: only, failed });
if (failed.length > 0) {
  console.log(\`\\n\${failed.length} PROBLEM(S):\\n\${failed.map((id) => \`  - \${id}: claim "Saved" not found\`).join("\\n")}\`);
  process.exit(1);
}
console.log("every capture proved its claims and came out identical twice");
`;

test("a round's FAIL line names --remove-frame for an exploration frame that failed again, and only then", async () => {
  const dir = scratch();
  const env = envFor(dir);
  const tool = scratchSkill(dir);
  writeFileSync(path.join(tool, "capture.mjs"), STUB_CAPTURE);
  writeFileSync(path.join(tool, "preflight.mjs"), "process.exit(0);\n");
  const fixture = await startFixture();
  const root = path.join(dir, "project");
  mkdirSync(path.join(root, "design-canvas", "project"), { recursive: true });
  writeFileSync(path.join(root, "package.json"), "{}\n");
  writeFileSync(path.join(root, "design-canvas", "settings.json"), `${JSON.stringify({ appUrl: fixture.url })}\n`);
  const screen = (id, route) => ({ id, label: id, note: "A frame of the fixture app", route, kind: "Fixture", expect: ["Fixture App"], oneViewport: true });
  const declaration = {
    title: "Fixture",
    note: "The fixture canvas.",
    viewport: { w: 1440, h: 900 },
    frameScale: 0.8,
    flows: [{ id: "fixture", title: "Fixture", note: "Frames of the fixture app.", screens: [screen("home", "/plain")], edges: [] }],
    explorations: [{ id: "q", title: "Where does the toast go?", note: "Two options.", screens: [screen("opt-a", "/plain?o=a"), screen("opt-b", "/plain?o=b")] }],
  };
  writeFileSync(path.join(root, "design-canvas", "project", "flows.ts"), `export const CANVASES = ${JSON.stringify({ fx: declaration }, null, 2)};\n`);
  const dumped = spawnSync(process.execPath, [path.join(tool, "dump-screens.mjs"), "--canvas", "fx", "--project", root], { cwd: root, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  assert.equal(dumped.status, 0, dumped.stderr);
  await fixture.serve("fx", dumped.stdout);

  const round = (only, failed) => {
    const done = spawnSync(process.execPath, [path.join(tool, "round.mjs"), "--canvas", "fx", "--only", only, "--canvas-url", fixture.url, "--project", root], {
      cwd: root,
      env: { ...env, STUB_FAILED: failed },
      encoding: "utf8",
      timeout: 120_000,
    });
    const out = `${done.stdout}${done.stderr}`;
    return { status: done.status, out, last: out.trim().split("\n").at(-1) };
  };

  const first = round("opt-a", "opt-a");
  assert.equal(first.status, 1, first.out);
  assert.equal(first.last, "ROUND FAIL: capture found problems", "a first failure is worked, the verdict as it was");

  const second = round("opt-a", "opt-a");
  assert.equal(second.status, 1, second.out);
  assert.match(second.last, /^ROUND FAIL: capture found problems; opt-a failed again after its retry: .*explore-map\.mjs --canvas fx --remove-frame opt-a\b/, second.out);

  const flows = [round("home", "home"), round("home", "home")].at(-1);
  assert.equal(flows.last, "ROUND FAIL: capture found problems", "a frame of the flows is never offered for removal");
});

/* ------------------------------------------------------------------ 3. every frame changed since its picture is retaken */

/**
 * A capture that writes, for each frame it takes and does not fail, the stamp the real one writes (each frame's files from
 * `STUB_SOURCES`, hashed, and its declaration's stamp), and logs the frames it was asked for, one run a line.
 */
const STAMPING_CAPTURE = `import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { recordRun } from "./capture-gates.mjs";
import { screensFor } from "./dump-screens.mjs";
import { projectFrom } from "./project-root.mjs";
import { loadSettings } from "./project-settings.mjs";
import { declStamp, fileStamp } from "./recapture.mjs";
const { root, canvasDir } = projectFrom();
const arg = (name) => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; };
const slug = arg("--canvas");
const only = (arg("--only") ?? "").split(",").filter(Boolean);
const failed = (process.env.STUB_FAILED ?? "").split(",").filter(Boolean);
appendFileSync(process.env.STUB_LOG, only.join(",") + "\\n");
if (process.env.STUB_STOP) {
  console.log("the capture stopped on one cause before it took a frame");
  process.exit(5);
}
const dumped = await screensFor(canvasDir, slug);
const settings = loadSettings(canvasDir, "capture");
const sources = JSON.parse(process.env.STUB_SOURCES);
const file = path.join(canvasDir, "shots", slug, "manifest.json");
let shots = [];
try { shots = JSON.parse(readFileSync(file, "utf8")).shots ?? []; } catch {}
for (const screen of dumped.screens.filter((one) => only.includes(one.id) && !failed.includes(one.id))) {
  const stamp = { sources: Object.fromEntries((sources[screen.id] ?? []).map((rel) => [rel, fileStamp(root, rel)])), decl: declStamp(screen, dumped, settings) };
  shots = [...shots.filter((one) => one.screenId !== screen.id), { screenId: screen.id, file: screen.id + ".webp", stamp }];
}
mkdirSync(path.dirname(file), { recursive: true });
writeFileSync(file, JSON.stringify({ shots }, null, 2));
recordRun(canvasDir, slug, { captured: only, failed, why: Object.fromEntries(failed.map((id) => [id, 'claim "Saved" not found'])) });
if (failed.length > 0) {
  console.log(\`\\n\${failed.length} PROBLEM(S):\\n\${failed.map((id) => \`  - \${id}: claim "Saved" not found\`).join("\\n")}\`);
  process.exit(1);
}
console.log("every capture proved its claims and came out identical twice");
`;

test("a round retakes every frame changed since its picture, named or not, never an unchanged one, and names what it could not retake", async () => {
  const dir = scratch();
  const env = envFor(dir);
  const tool = scratchSkill(dir);
  writeFileSync(path.join(tool, "capture.mjs"), STAMPING_CAPTURE);
  writeFileSync(path.join(tool, "preflight.mjs"), "process.exit(0);\n");
  /* The check's verdict without its browser: its exports stay the real ones, only a run of it says PASS. */
  renameSync(path.join(tool, "check-canvas.mjs"), path.join(tool, "check-canvas-real.mjs"));
  writeFileSync(
    path.join(tool, "check-canvas.mjs"),
    'import { pathToFileURL } from "node:url";\nexport * from "./check-canvas-real.mjs";\nif (import.meta.url === pathToFileURL(process.argv[1]).href) console.log("PASS");\n',
  );
  const fixture = await startFixture();
  const root = path.join(dir, "project");
  mkdirSync(path.join(root, "design-canvas", "project"), { recursive: true });
  mkdirSync(path.join(root, "src"), { recursive: true });
  writeFileSync(path.join(root, "package.json"), "{}\n");
  writeFileSync(path.join(root, "src", "shared.tsx"), "export const Shared = () => null;\n");
  writeFileSync(path.join(root, "src", "about.tsx"), "export const About = () => null;\n");
  writeFileSync(path.join(root, "design-canvas", "settings.json"), `${JSON.stringify({ appUrl: fixture.url })}\n`);
  const screen = (id, route) => ({ id, label: id, note: "A frame of the fixture app", route, kind: "Fixture", expect: ["Fixture App"], oneViewport: true });
  const declaration = {
    title: "Fixture",
    note: "The fixture canvas.",
    viewport: { w: 1440, h: 900 },
    frameScale: 0.8,
    flows: [{ id: "fixture", title: "Fixture", note: "Frames of the fixture app.", screens: [screen("home", "/plain"), screen("list", "/plain?v=list"), screen("about", "/plain?v=about"), screen("fresh", "/plain?v=fresh"), { ...screen("held", "/plain?v=held"), frozen: true }], edges: [] }],
  };
  writeFileSync(path.join(root, "design-canvas", "project", "flows.ts"), `export const CANVASES = ${JSON.stringify({ fx: declaration }, null, 2)};\n`);
  const dumped = spawnSync(process.execPath, [path.join(tool, "dump-screens.mjs"), "--canvas", "fx", "--project", root], { cwd: root, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  assert.equal(dumped.status, 0, dumped.stderr);
  await fixture.serve("fx", dumped.stdout);

  const log = path.join(dir, "capture-log.txt");
  const stubEnv = { ...env, STUB_LOG: log, STUB_SOURCES: JSON.stringify({ home: ["src/shared.tsx"], list: ["src/shared.tsx"], about: ["src/about.tsx"], fresh: ["src/about.tsx"] }) };
  const asked = () => readFileSync(log, "utf8").trim().split("\n").at(-1).split(",").sort();
  const edit = () => appendFileSync(path.join(root, "src", "shared.tsx"), `// ${Math.random()}\n`);
  const round = (args, failed = "", extra = {}) => {
    const done = spawnSync(process.execPath, [path.join(tool, "round.mjs"), "--canvas", "fx", ...args, "--canvas-url", fixture.url, "--project", root], { cwd: root, env: { ...stubEnv, STUB_FAILED: failed, ...extra }, encoding: "utf8", timeout: 120_000 });
    const out = `${done.stdout}${done.stderr}`;
    return { status: done.status, out, last: out.trim().split("\n").at(-1) };
  };
  /* Every frame photographed once but "fresh", declared and never photographed, and "held", kept out of every capture (frozen). */
  const seeded = spawnSync(process.execPath, [path.join(tool, "capture.mjs"), "--canvas", "fx", "--only", "home,list,about", "--project", root], { cwd: root, env: stubEnv, encoding: "utf8" });
  assert.equal(seeded.status, 0, `${seeded.stdout}${seeded.stderr}`);

  /* A shared file changes: the frame named, the other frame it draws and the frame with no picture yet are taken; the unchanged
     frame and the frozen one are not. */
  edit();
  const fixed = round(["--only", "home"]);
  assert.equal(fixed.status, 0, fixed.out);
  assert.deepEqual(asked(), ["fresh", "home", "list"], fixed.out);
  assert.match(fixed.out, /also retaking 1 frame\(s\) changed since their picture and 1 frame\(s\) with no picture yet that --only does not name: list, fresh/);
  assert.doesNotMatch(fixed.out, /not in --only|does not retake|still show the old one/);
  assert.match(fixed.last, /^ROUND PASS/);

  /* Nothing changed: --only takes exactly the frame it names. */
  const named = round(["--only", "about"]);
  assert.equal(named.status, 0, named.out);
  assert.deepEqual(asked(), ["about"]);
  assert.doesNotMatch(named.out, /also retaking/);

  /* A capture that stops before any frame leaves every changed frame with its old picture: named last, and no pass. */
  edit();
  const stopped = round(["--only", "home"], "", { STUB_STOP: "1" });
  assert.notEqual(stopped.status, 0, stopped.out);
  assert.match(stopped.out, /2 frame\(s\) changed since their picture and still show the old one: this round could not retake them \(the capture's lines above say why\): home, list\n\nROUND FAIL: capture/);

  /* A changed frame whose capture fails keeps its old picture: it is on the record with its reason, named in the last lines
     with the command that retakes exactly it, and the round does not pass. */
  const failing = round(["--only", "home"], "list");
  assert.equal(failing.status, 1, failing.out);
  assert.deepEqual(asked(), ["home", "list"]);
  assert.match(failing.out, /1 frame\(s\) failed their last capture and still show the picture from before it, so the canvas is not ready: list \(claim "Saved" not found\)\. Fix what failed, then retake exactly them: node \S*round\.mjs --canvas fx --only list\n\nROUND FAIL: capture found problems/);
  assert.doesNotMatch(failing.out, /changed since their picture and still show the old one/, "said once, on the record's line");
  /* The next round takes the changed frame again, and it passes: off the record. */
  const again = round(["--only", "home"]);
  assert.equal(again.status, 0, again.out);
  assert.deepEqual(asked(), ["home", "list"]);
  /* A frame that did not change fails its capture: a later round that names another frame captures that one, and still is not
     ready while the failed frame keeps its old picture. */
  assert.equal(round(["--only", "about"], "about").status, 1);
  const later = round(["--only", "home"]);
  assert.deepEqual(asked(), ["home"]);
  assert.equal(later.status, 1, later.out);
  assert.match(later.out, /so the canvas is not ready: about \(claim "Saved" not found\)\. Fix what failed, then retake exactly them: node \S*round\.mjs --canvas fx --only about\n\nROUND FAIL/);
  assert.equal(round(["--only", "about"]).status, 0, "taken again and passed: off the record");

  /* A long retake goes on: one line with the count and the time, no stop, and the old flag changes nothing. */
  const { recordRoundTimes } = await import("../round-prints.mjs");
  recordRoundTimes(path.join(root, "design-canvas"), "fx", { capture: { frames: 10, seconds: 10_000 } });
  edit();
  for (const args of [["--only", "home"], ["--only", "home", "--retake-ok"]]) {
    if (args.includes("--retake-ok")) edit();
    const long = round(args);
    assert.equal(long.status, 0, long.out);
    assert.deepEqual(asked(), ["home", "list"]);
    assert.match(long.out, /a long retake: 2 frames to photograph again, about \d+ min; tell the reviewer the count and the time, the round goes on/);
    assert.doesNotMatch(long.out, /ROUND WAITING|--retake-ok|cheaper:/);
    assert.match(long.last, /^ROUND PASS/);
  }
});
