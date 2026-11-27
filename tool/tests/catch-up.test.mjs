/**
 * A project catches up with an updated skill on a run of any kind, and refuses Windows in one line.
 *
 *   node --test tool/tests/catch-up.test.mjs
 *
 * A plugin install keeps each version of the skill in a folder named by its commit, so an update moves the skill and may remove the
 * old folder. Two copies of the skill tree stand for the old and the new version here, laid out as the plugin cache lays them out.
 *
 *   1. On Windows every entry tool stops at once with one line that says what is not supported and what is.
 *   2. What a project holds that names the skill's folder: the Claude Code hook entries and the git overlay's runner, both read here.
 *   3. With the old folder gone and before any catch-up: the hook entry does nothing and exits 0, `git add` still works (the filter
 *      passes the file through), and a commit that carries a marked canvas line is refused by the hook's own fallback.
 *   4. A run of an entry tool that builds nothing (here `verdicts.mjs list`) from the new folder repoints both, says so in a line, and
 *      the next run is quiet. Then git filters the marked line out again and the commit goes through.
 *   5. The same when the old folder is still there: the project follows the skill that runs it.
 *   6. A full catch-up checks first and installs only when the check fails; told the install is owed (`installFirst`, snap right
 *      after a project's first Design System sets), it installs at once and checks once.
 *
 * Throwaway projects in a temp folder, the machine's global git config kept out (as round-install.test.mjs does).
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { behind, catchUp, hookFiles, runnerTarget, unsupportedLine } from "../../scripts/catch-up.mjs";
import { NO_SKILL_DEPS } from "./skill-tools.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = (name) => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), `${name}-`)));
  made.push(dir);
  return dir;
};
const installTest = NO_SKILL_DEPS ? { skip: NO_SKILL_DEPS } : { timeout: 300_000 };

/* ------------------------------------------------------------------ 1. Windows */

test("the line for Windows says what is not supported and what is", () => {
  assert.match(unsupportedLine("win32"), /^Design Canvas does not run on Windows: .* It is built and tested on macOS; Linux should work for web apps but has not been tested yet$/);
  assert.doesNotMatch(unsupportedLine("win32"), /[–—]/);
  assert.equal(unsupportedLine("darwin"), null);
  assert.equal(unsupportedLine("linux"), null);
});

test("on Windows every entry tool stops at its start with that one line", () => {
  const dir = scratch("canvas-windows");
  const pretend = path.join(dir, "windows.mjs");
  writeFileSync(pretend, `Object.defineProperty(process, "platform", { value: "win32" });\n`);
  mkdirSync(path.join(dir, "design-canvas"), { recursive: true });
  const tools = [
    ["round.mjs", ["--canvas", "main"]],
    ["drain.mjs", ["--canvas", "main", "--list"]],
    ["verdicts.mjs", ["list", "--canvas", "main"]],
    ["check-canvas.mjs", ["--canvas", "main"]],
    ["serve.mjs", []],
    ["preflight.mjs", ["--canvas", "main"]],
    ["explore-map.mjs", ["--canvas", "main", "--check"]],
    ["sign-in.mjs", ["--url", "http://localhost:3000"]],
    ["wait-handoff.mjs", ["--canvas", "main", "--now"]],
    ["../scripts/install-canvas.mjs", ["--target", dir]],
  ];
  for (const [tool, args] of tools) {
    const done = spawnSync(process.execPath, ["--import", pretend, path.join(SKILL, "tool", tool), ...args, ...(tool.includes("install") ? [] : ["--project", dir])], { cwd: dir, encoding: "utf8", timeout: 60_000 });
    const who = path.basename(tool).replace(/\.mjs$/, "");
    assert.equal(done.status, 2, `${tool}: ${done.stdout}${done.stderr}`);
    assert.equal(`${done.stdout}${done.stderr}`.trim(), `${who}: ${unsupportedLine("win32")}`, tool);
  }
});

/* ------------------------------------------------------------------ 2 to 5. an update moves the skill */

/** A copy of the skill tree as a plugin cache holds one version: `<cache>/design-canvas/design-canvas/<12-character id>/`. */
function skillCopy(cache, id) {
  const at = path.join(cache, "design-canvas", "design-canvas", id);
  mkdirSync(at, { recursive: true });
  for (const name of ["SKILL.md", "package.json", "package-lock.json", "core", "scripts", "stubs", "tool"])
    cpSync(path.join(SKILL, name), path.join(at, name), {
      recursive: true,
      filter: (source) => !/[/\\](?:tests|node_modules|design-ref)(?:[/\\]|$)/.test(path.relative(SKILL, source).replace(/^/, "/")),
    });
  symlinkSync(realpathSync(path.join(SKILL, "node_modules")), path.join(at, "node_modules"));
  return at;
}

function project(dir) {
  const env = {
    ...process.env,
    CANVAS_ANSWERS_FILE: path.join(dir, "answers.json"),
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    XDG_CONFIG_HOME: path.join(dir, "xdg-config-home"),
  };
  const root = path.join(dir, "ledger");
  mkdirSync(root, { recursive: true });
  writeFileSync(path.join(root, "package.json"), `${JSON.stringify({ name: "ledger", private: true }, null, 2)}\n`);
  const git = (...args) =>
    spawnSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: root, env, encoding: "utf8" });
  git("init", "-q");
  git("add", "package.json");
  git("commit", "-qm", "start");
  const node = (file, args) => spawnSync(process.execPath, [file, ...args], { cwd: root, env, encoding: "utf8", timeout: 240_000 });
  return { root, env, git, node };
}

/** Install from `skill`, then put one marked canvas line in an app file under the overlay's filter. */
function installFrom(p, skill) {
  const installed = p.node(path.join(skill, "scripts", "install-canvas.mjs"), ["--target", p.root]);
  assert.equal(installed.status, 0, `${installed.stdout}${installed.stderr}`);
  /* A project in use declares its canvases: the starter list becomes an empty one, as a first snap.mjs run leaves it. */
  writeFileSync(path.join(p.root, "design-canvas", "project", "flows.ts"), 'import type { CanvasRegistry } from "../core/types";\n\nexport const CANVASES: CanvasRegistry = {\n};\n');
  writeFileSync(path.join(p.root, "app.js"), "export const a = 1;\nexport const b = 2; // design-canvas:local\n");
  const synced = spawnSync(process.execPath, [path.join(skill, "tool", "overlay.mjs"), "sync"], { cwd: p.root, env: p.env, encoding: "utf8" });
  assert.equal(synced.status, 0, `${synced.stdout}${synced.stderr}`);
  const checked = p.node(path.join(skill, "scripts", "check-install.mjs"), ["--target", p.root, "--working"]);
  assert.equal(checked.status, 0, `${checked.stdout}${checked.stderr}`);
}

/** The project's hook entry, run as Claude Code runs it, on an edit. */
function runHook(p) {
  const settings = JSON.parse(readFileSync(path.join(p.root, ".claude", "settings.local.json"), "utf8"));
  const command = settings.hooks.PreToolUse.flatMap((entry) => entry.hooks).find((hook) => /design-canvas hook/.test(hook.command)).command;
  return spawnSync("sh", ["-c", command], {
    cwd: p.root,
    env: { ...p.env, CLAUDE_PROJECT_DIR: p.root },
    input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Edit", tool_input: { file_path: path.join(p.root, "app.js"), old_string: "a", new_string: "b" } }),
    encoding: "utf8",
  });
}

const inSkill = (file, skill) => realpathSync(path.dirname(path.dirname(file))) === realpathSync(skill);

test("after an update removed the old folder: nothing breaks before the catch-up, and any entry tool repoints the project", installTest, () => {
  const dir = scratch("canvas-catch-up");
  const cache = path.join(dir, "plugins", "cache");
  const old = skillCopy(cache, "0a1b2c3d4e5f");
  const now = skillCopy(cache, "6a7b8c9d0e1f");
  const p = project(dir);
  installFrom(p, old);

  /* 2. What names the skill's folder. */
  assert.ok(hookFiles(p.root).length > 0 && hookFiles(p.root).every((file) => inSkill(file, old)), JSON.stringify(hookFiles(p.root)));
  assert.ok(inSkill(runnerTarget(p.root), old));
  assert.deepEqual(behind({ root: p.root, skill: old }), []);
  const reasons = behind({ root: p.root, skill: now });
  assert.match(reasons[0], /its Claude Code hook runs \S+0a1b2c3d4e5f\/tool\/hook\.mjs, another copy of the skill/);
  assert.match(reasons[1], /its git overlay runs \S+0a1b2c3d4e5f\/tool\/overlay\.mjs, another copy of the skill/);

  /* 3. The old folder goes, as an update may remove it. */
  renameSync(old, path.join(dir, "removed"));
  rmSync(path.join(dir, "removed"), { recursive: true, force: true });
  assert.match(behind({ root: p.root, skill: now })[0], /0a1b2c3d4e5f\/tool\/hook\.mjs, which is gone/);
  const hook = runHook(p);
  assert.equal(hook.status, 0, "the hook never blocks the person's session");
  assert.equal(`${hook.stdout}${hook.stderr}`, "");
  const added = p.git("add", "app.js");
  assert.equal(added.status, 0, `git add still works: ${added.stderr}`);
  assert.match(added.stderr, /external filter .* failed/, "git names the filter that failed");
  assert.match(p.git("show", ":app.js").stdout, /design-canvas:local/, "the filter passed the file through unfiltered");
  const refused = p.git("commit", "-qm", "with a canvas line");
  assert.notEqual(refused.status, 0, "the commit is refused");
  assert.match(refused.stderr, /design-canvas: commit stopped, local canvas lines are staged and node is missing to keep them out/);
  p.git("rm", "-q", "--cached", "app.js");

  /* 4. Any entry tool from the new folder catches the project up. */
  const first = p.node(path.join(now, "tool", "verdicts.mjs"), ["list", "--canvas", "main", "--project", p.root]);
  assert.match(first.stderr, /^verdicts: the skill was updated or moved \(its Claude Code hook runs \S+0a1b2c3d4e5f\/tool\/hook\.mjs, which is gone\), so this project catches up first/m, first.stderr);
  assert.match(first.stderr, /^verdicts: the project is caught up with the skill$/m, first.stderr);
  assert.ok(hookFiles(p.root).every((file) => inSkill(file, now)), JSON.stringify(hookFiles(p.root)));
  assert.ok(inSkill(runnerTarget(p.root), now));
  assert.deepEqual(behind({ root: p.root, skill: now }), []);
  const second = p.node(path.join(now, "tool", "verdicts.mjs"), ["list", "--canvas", "main", "--project", p.root]);
  assert.doesNotMatch(second.stderr, /catch/, "a current project is quiet");
  assert.equal(runHook(p).status, 0);
  assert.equal(p.git("add", "app.js").status, 0);
  assert.doesNotMatch(p.git("show", ":app.js").stdout, /design-canvas:local/, "the filter keeps the marked line out again");
  const committed = p.git("commit", "-qm", "app");
  assert.equal(committed.status, 0, committed.stderr);
});

test("with the old folder still there, the project follows the skill that runs it", installTest, () => {
  const dir = scratch("canvas-catch-up-kept");
  const cache = path.join(dir, "plugins", "cache");
  const old = skillCopy(cache, "1a1b1c1d1e1f");
  const now = skillCopy(cache, "2a2b2c2d2e2f");
  const p = project(dir);
  installFrom(p, old);
  const at = Date.now();
  assert.equal(behind({ root: p.root, skill: old }).length, 0);
  assert.ok(Date.now() - at < 1000, "the quiet path is a few file reads");
  const run = p.node(path.join(now, "tool", "verdicts.mjs"), ["list", "--canvas", "main", "--project", p.root]);
  assert.match(run.stderr, /^verdicts: the skill was updated or moved \(its Claude Code hook runs \S+1a1b1c1d1e1f\/tool\/hook\.mjs, another copy of the skill\)/m, run.stderr);
  assert.ok(hookFiles(p.root).every((file) => inSkill(file, now)));
  assert.ok(inSkill(runnerTarget(p.root), now));
  assert.ok(existsSync(old), "the other copy is left as it is");
});

/* ------------------------------------------------------------------ 6. the full catch-up's order */

test("a full catch-up checks first; told the install is owed, it installs at once and checks once after", async () => {
  const steps = (answers) => {
    const names = [];
    const run = async (name) => {
      names.push(name);
      return { status: answers[name] ?? 0, output: "" };
    };
    return { names, run };
  };
  const passing = steps({});
  assert.deepEqual(await catchUp({ root: scratch("catch-up-order"), full: true, run: passing.run }), { ran: false, ok: true });
  assert.deepEqual(passing.names, ["checking the install"], "a passing check is all");
  const failing = steps({ "checking the install": 1 });
  await catchUp({ root: scratch("catch-up-order"), full: true, run: failing.run });
  assert.deepEqual(failing.names, ["checking the install", "installing the canvas", "checking the install again"]);
  const owed = steps({});
  assert.deepEqual(await catchUp({ root: scratch("catch-up-order"), full: true, installFirst: true, run: owed.run }), { ran: true, ok: true });
  assert.deepEqual(owed.names, ["installing the canvas", "checking the install again"], "no check that would only fail");
});
