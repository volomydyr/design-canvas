/**
 * Tests for the tools running from the skill against a project, with nothing of the skill copied into it:
 *
 *   - one rule finds the project (`project-root.mjs`): `--project`, else the git top of the working directory, else the working
 *     directory;
 *   - the screen list loads with the skill's core: a `project/flows.ts` that imports values from `../core/types` gets the skill's core
 *     even where the project has no core folder (or core files of its own), and the app code it imports resolves the project's own
 *     packages and path aliases;
 *   - the refresh an opened canvas starts, the Claude Code hook entry and the git hooks all name the skill's files by their path on
 *     this machine, and a command line that runs a tool from the skill is told apart as a canvas command.
 *
 *   node --test tool/tests/tools-from-skill.test.mjs
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

import { projectArg, projectFrom, toolCommand, TOOL_DIR, withoutProject, withProject } from "../project-root.mjs";
import { canvasCommandsIn } from "../reminders.mjs";
import { NO_SKILL_DEPS, SKILL, TOOL, toolArgs } from "./skill-tools.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-from-skill-")));
  made.push(dir);
  return dir;
};
const write = (root, rel, text) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), text);
};
const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const gitInit = (dir) => execFileSync("git", ["init", "-q"], { cwd: dir, env: GIT_ENV });

/* ------------------------------------------------------------------ which project */

test("the project is --project when given, else the git top of the working directory, else the working directory", () => {
  const dir = scratch();
  const repo = path.join(dir, "repo");
  mkdirSync(path.join(repo, "app", "deep"), { recursive: true });
  gitInit(repo);
  const other = path.join(dir, "other");
  mkdirSync(other);

  assert.deepEqual(projectFrom({ argv: ["node", "x", "--project", repo], cwd: other }), { root: repo, canvasDir: path.join(repo, "design-canvas"), from: "flag" });
  assert.equal(projectFrom({ argv: ["node", "x", `--project=${repo}`], cwd: other }).root, repo, "the = form too");
  assert.equal(projectFrom({ argv: ["node", "x", "--project", "repo"], cwd: dir }).root, repo, "relative to the working directory");
  assert.deepEqual(projectFrom({ argv: ["node", "x"], cwd: path.join(repo, "app", "deep") }), { root: repo, canvasDir: path.join(repo, "design-canvas"), from: "git" });
  assert.deepEqual(projectFrom({ argv: ["node", "x"], cwd: other }), { root: other, canvasDir: path.join(other, "design-canvas"), from: "cwd" });
});

test("the skill's own copy knows it is the skill, and prints its tools by their real path", () => {
  assert.equal(TOOL_DIR, TOOL);
  assert.equal(toolCommand("round.mjs"), `node ${path.join(TOOL, "round.mjs")}`);
  assert.deepEqual(withProject(["--canvas", "a"], "/p"), ["--canvas", "a", "--project", "/p"]);
  assert.deepEqual(withProject(["--project", "/q", "--canvas", "a"], "/p"), ["--project", "/q", "--canvas", "a"], "a project already named is kept");
  assert.deepEqual(withoutProject(["find", "--project", "/p", "a menu"]), ["find", "a menu"]);
  assert.equal(projectArg(["--canvas", "a"]), null);
});

test("a command line that runs a tool from the skill is a canvas command, and so is one an older text names", () => {
  assert.deepEqual(canvasCommandsIn(`${toolCommand("capture.mjs")} --canvas a --only x`), ["capture"]);
  assert.deepEqual(canvasCommandsIn("node ~/.claude/skills/design-canvas/tool/round.mjs --canvas a"), ["round"]);
  assert.deepEqual(canvasCommandsIn(`node "${path.join(TOOL, "check-canvas.mjs")}" --canvas a && node design-canvas/capture-run.mjs`), ["check-canvas", "capture-run"]);
  assert.deepEqual(canvasCommandsIn("node scripts/tool/round.mjs"), [], "a tools folder of another project is not the canvas");
});

/* ------------------------------------------------------------------ the screen list, with the skill's core */

test("a screen list that imports values from ../core/types loads with the skill's core, whatever core files the project holds", { skip: NO_SKILL_DEPS }, async () => {
  const root = scratch();
  write(root, "package.json", "{}\n");
  /* A value from the core (not only a type), as the starters' states file and many screen lists import. */
  write(
    root,
    "design-canvas/project/flows.ts",
    'import { CANVAS_STATE_PARAM } from "../core/types";\nimport type { CanvasRegistry } from "../core/types";\n' +
      'export const PARAM = CANVAS_STATE_PARAM;\nexport const CANVASES: CanvasRegistry = { main: { title: "Main", viewport: { w: 800, h: 600 }, flows: [{ id: "f", title: "F", screens: [{ id: "home", label: "Home", route: `/?${CANVAS_STATE_PARAM}=x`, kind: "Pages" }] }] } };\n',
  );
  const { loadDeclarations } = await import(pathToFileURL(path.join(TOOL, "declarations.mjs")).href);
  const loaded = await loadDeclarations(path.join(root, "design-canvas"));
  assert.equal(loaded.registry.main.flows[0].screens[0].route, "/?canvas=x", "the core's own value");
  assert.ok(!existsSync(path.join(root, "design-canvas", "core")), "no core in the project");
  const record = JSON.parse(readFileSync(path.join(root, "design-canvas", "rounds", "option-files.json"), "utf8"));
  assert.ok(Object.keys(record.inputs).some((one) => one.endsWith("core/types.ts")), "the record names the skill's core file it was read from");

  /* A core file in the project (the kit the app compiles, or one behind the skill): the skill's core is the one read. */
  write(root, "design-canvas/core/types.ts", 'export const CANVAS_STATE_PARAM = "older";\n');
  const again = await loadDeclarations(path.join(root, "design-canvas"));
  assert.equal(again.registry.main.flows[0].screens[0].route, "/?canvas=x");
});

test("app code a screen list imports resolves the project's own packages and path aliases", { skip: NO_SKILL_DEPS }, async () => {
  const root = scratch();
  write(root, "package.json", "{}\n");
  write(root, "tsconfig.json", JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@/*": ["./*"] } } }));
  /* A package of the project's own with only a `main` field, as most packages have. */
  write(root, "node_modules/route-names/package.json", JSON.stringify({ name: "route-names", version: "1.0.0", main: "index.js" }));
  write(root, "node_modules/route-names/index.js", 'module.exports = { HOME: "/from-the-package" };\n');
  write(root, "lib/routes.ts", 'import names from "route-names";\nexport const HOME_ROUTE: string = names.HOME;\n');
  write(
    root,
    "design-canvas/project/flows.ts",
    'import { HOME_ROUTE } from "@/lib/routes";\nimport type { CanvasRegistry } from "../core/types";\n' +
      'export const CANVASES: CanvasRegistry = { main: { title: "Main", viewport: { w: 800, h: 600 }, flows: [{ id: "f", title: "F", screens: [{ id: "home", label: "Home", route: HOME_ROUTE, kind: "Pages" }] }] } };\n',
  );
  const run = spawnSync(process.execPath, toolArgs("dump-screens.mjs", root, ["--canvas", "main"]), { cwd: scratch(), encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(JSON.parse(run.stdout).screens[0].url, "/from-the-package");
});

/* ------------------------------------------------------------------ what names the skill's files */

test("the git hooks call the skill's overlay by the path the install recorded, and fall back to their own refusal when it is gone", () => {
  const dir = scratch();
  const repo = path.join(dir, "repo");
  mkdirSync(path.join(repo, "design-canvas"), { recursive: true });
  gitInit(repo);
  /* A copy standing in for the skill's overlay, so it can be taken away. */
  const tools = path.join(dir, "skill", "tool");
  mkdirSync(tools, { recursive: true });
  copyFileSync(path.join(TOOL, "overlay.mjs"), path.join(tools, "overlay.mjs"));
  const installed = spawnSync(process.execPath, [path.join(tools, "overlay.mjs"), "install"], { cwd: repo, env: GIT_ENV, encoding: "utf8" });
  assert.equal(installed.status, 0, installed.stderr);
  const runner = path.join(repo, ".git", "design-canvas", "run");
  assert.match(readFileSync(runner, "utf8"), new RegExp(`\\nT='${path.join(tools, "overlay.mjs").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}'\\n`));
  assert.ok(!existsSync(path.join(repo, ".git", "design-canvas", "overlay.mjs")), "no copy of the overlay in the git folder");
  assert.equal(spawnSync(runner, ["--ok"]).status, 0);
  const check = () =>
    JSON.parse(
      execFileSync(process.execPath, ["--input-type=module", "-e", `const m = await import(${JSON.stringify(pathToFileURL(path.join(TOOL, "overlay.mjs")).href)}); console.log(JSON.stringify(m.overlayProblems()));`], { cwd: repo, env: GIT_ENV, encoding: "utf8" }),
    );
  assert.deepEqual(check().failures, []);
  rmSync(path.join(tools, "overlay.mjs"));
  assert.notEqual(spawnSync(runner, ["--ok"]).status, 0, "the hooks then refuse canvas lines on their own, as without node");
  assert.ok(check().failures.some((line) => line.includes("which is gone")), "and the install check names it");
});

test("a tool runs from the skill against a project from any folder, and leaves nothing of the skill in the project", { skip: NO_SKILL_DEPS }, () => {
  const root = scratch();
  write(root, "package.json", "{}\n");
  write(root, "design-canvas/project/flows.ts", 'export const CANVASES = { one: { title: "One", viewport: { w: 800, h: 600 }, flows: [] }, two: { title: "Two", viewport: { w: 800, h: 600 }, flows: [] } };\n');
  const listed = spawnSync(process.execPath, toolArgs("dump-screens.mjs", root, ["--list"]), { cwd: SKILL, encoding: "utf8" });
  assert.equal(listed.status, 0, listed.stderr);
  assert.deepEqual(JSON.parse(listed.stdout), ["one", "two"]);
  const files = execFileSync("find", [path.join(root, "design-canvas"), "-type", "f"], { encoding: "utf8" }).trim().split("\n").map((one) => path.relative(root, one)).sort();
  assert.deepEqual(files, ["design-canvas/project/flows.ts", "design-canvas/rounds/option-files.json"]);
});
