/**
 * Tests for the popup dismissals a new canvas starts with: an install into a checkout that has no `design-canvas/dismiss.json`
 * copies the one another installed canvas of the same repository (another worktree, same git common dir) already holds, so a
 * new worktree's first map does not photograph the app's first-visit popups again.
 *
 *   - Copied, byte for byte, when the target has none, from the most recently changed one, and said in one line.
 *   - Left alone when the target already has one.
 *   - Nothing copied and nothing said when no other worktree's canvas has one.
 *   - A worktree of another repository is never a source.
 *
 *   node --test tool/tests/popup-seeds.test.mjs
 *
 * Every test builds throwaway repositories in its own temp folder, with the machine's global git config kept out. No project
 * here has a declaration, so the installer's declaration checks have nothing to read.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const INSTALLER = path.join(HERE, "..", "..", "scripts", "install-canvas.mjs");

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

function scratch() {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-popup-seeds-")));
  made.push(dir);
  return dir;
}

const envFor = (dir) => ({
  ...process.env,
  CANVAS_ANSWERS_FILE: path.join(dir, "answers.json"),
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  XDG_CONFIG_HOME: path.join(dir, "xdg-config-home"),
});

const git = (dir, cwd, ...args) =>
  execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    env: envFor(dir),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

/** A repository with one commit (a package.json) and the named extra worktrees beside it. Returns their paths, main first. */
function repoWithWorktrees(dir, name, worktrees) {
  const main = path.join(dir, name);
  mkdirSync(main, { recursive: true });
  writeFileSync(path.join(main, "package.json"), "{}\n");
  git(dir, main, "init", "-q");
  git(dir, main, "add", "package.json");
  git(dir, main, "commit", "-q", "-m", "start");
  const paths = [main];
  for (const one of worktrees) {
    const at = path.join(dir, `${name}-${one}`);
    git(dir, main, "worktree", "add", "-q", "-b", one, at);
    paths.push(at);
  }
  return paths;
}

const SEEDS_OLD = `${JSON.stringify({ "*": [{ localStorage: { "welcome-seen-1": "true" } }] }, null, 2)}\n`;
const SEEDS_NEW = `${JSON.stringify({ "*": [{ localStorage: { "welcome-seen-2": "true", "promo-seen:2": "true" } }] }, null, 2)}\n`;

function seed(worktree, text, secondsAgo) {
  const file = path.join(worktree, "design-canvas", "dismiss.json");
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
  const when = new Date(Date.now() - secondsAgo * 1000);
  utimesSync(file, when, when);
  return file;
}

const install = (dir, target) => spawnSync(process.execPath, [INSTALLER, "--target", target], { cwd: target, env: envFor(dir), encoding: "utf8" });
const dismissLines = (run) => run.stdout.split("\n").filter((line) => line.includes("dismiss.json"));

test("a new worktree's canvas gets the most recently changed dismiss.json of another worktree, said in one line", () => {
  const dir = scratch();
  const [main, older, target] = repoWithWorktrees(dir, "app", ["older", "fresh"]);
  seed(main, SEEDS_OLD, 3600);
  const source = seed(older, SEEDS_NEW, 60);
  const run = install(dir, target);
  assert.equal(run.status, 0, run.stderr + run.stdout);
  assert.equal(readFileSync(path.join(target, "design-canvas", "dismiss.json"), "utf8"), SEEDS_NEW);
  const said = dismissLines(run);
  assert.equal(said.length, 1, `exactly one line names dismiss.json:\n${run.stdout}`);
  assert.ok(said[0].includes(source), `the line names where it came from: ${said[0]}`);
});

test("a dismiss.json the target already has is left exactly as it is", () => {
  const dir = scratch();
  const [main, target] = repoWithWorktrees(dir, "app", ["fresh"]);
  seed(main, SEEDS_NEW, 60);
  const own = seed(target, SEEDS_OLD, 3600);
  const run = install(dir, target);
  assert.equal(run.status, 0, run.stderr + run.stdout);
  assert.equal(readFileSync(own, "utf8"), SEEDS_OLD);
  assert.deepEqual(dismissLines(run), []);
});

test("nothing is copied or said when no other worktree's canvas has a dismiss.json", () => {
  const dir = scratch();
  const [main, target] = repoWithWorktrees(dir, "app", ["fresh"]);
  mkdirSync(path.join(main, "design-canvas"), { recursive: true });
  const run = install(dir, target);
  assert.equal(run.status, 0, run.stderr + run.stdout);
  assert.equal(existsSync(path.join(target, "design-canvas", "dismiss.json")), false);
  assert.deepEqual(dismissLines(run), []);
});

test("another repository's canvas is never a source", () => {
  const dir = scratch();
  const [otherMain] = repoWithWorktrees(dir, "other", []);
  seed(otherMain, SEEDS_NEW, 60);
  const [, target] = repoWithWorktrees(dir, "app", ["fresh"]);
  const run = install(dir, target);
  assert.equal(run.status, 0, run.stderr + run.stdout);
  assert.equal(existsSync(path.join(target, "design-canvas", "dismiss.json")), false);
  assert.deepEqual(dismissLines(run), []);
});
