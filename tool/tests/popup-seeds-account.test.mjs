/**
 * Tests for the popup dismissals an install copies from another worktree of the repository, when the keys are per account:
 *
 *   - The worktree whose canvas uses the same saved session (storageState, compared by path) is preferred, and the line says so.
 *   - Otherwise the copy names its source and says its keys may belong to another account, naming the id its keys end in.
 *   - A saved session whose file name carries another id is named as a mismatch, from the path alone: the file is never read.
 *
 *   node --test tool/tests/popup-seeds-account.test.mjs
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

function seed(worktree, text, secondsAgo) {
  const file = path.join(worktree, "design-canvas", "dismiss.json");
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
  const when = new Date(Date.now() - secondsAgo * 1000);
  utimesSync(file, when, when);
  return file;
}

/* Two accounts' seeds: the app keys its first-visit dismissals by the signed-in account's id. */
const seedsOf = (id) => `${JSON.stringify({ "*": [{ localStorage: { [`user-welcomed-${id}`]: "true", [`promoSeen:black_friday:${id}`]: "true" } }] }, null, 2)}\n`;

function settingsWith(worktree, storageState) {
  const file = path.join(worktree, "design-canvas", "settings.json");
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ appUrl: "http://localhost:3100", ...(storageState ? { storageState } : {}) }, null, 2)}\n`);
}

const install = (dir, target) => spawnSync(process.execPath, [INSTALLER, "--target", target], { cwd: target, env: envFor(dir), encoding: "utf8" });
const copied = (target) => readFileSync(path.join(target, "design-canvas", "dismiss.json"), "utf8");

test("the worktree whose canvas logs in with the same saved session is preferred over a newer one, and the line says why", () => {
  const dir = scratch();
  const [main, same, other, target] = repoWithWorktrees(dir, "app", ["same", "other", "fresh"]);
  mkdirSync(path.join(main, "design-canvas"), { recursive: true });
  /* The saved login lives in the main worktree; the target and one other canvas point at it, a third canvas has its own. */
  const shared = "../app/design-canvas/auth-state.json";
  settingsWith(same, shared);
  seed(same, seedsOf(693), 3600);
  settingsWith(other, "design-canvas/auth-state.json");
  seed(other, seedsOf(908), 60);
  settingsWith(target, shared);
  const run = install(dir, target);
  assert.equal(run.status, 0, run.stderr + run.stdout);
  assert.equal(copied(target), seedsOf(693));
  const said = run.stdout.split("\n").filter((line) => line.includes("dismiss.json"));
  assert.equal(said.length, 1, run.stdout);
  assert.ok(said[0].includes(path.join(same, "design-canvas", "dismiss.json")), said[0]);
  assert.match(said[0], /same saved session/);
  assert.doesNotMatch(run.stdout, /another account/, "nothing to warn about");
});

test("with no saved session known, the copy says which file it is and that its keys belong to the account ending 908", () => {
  const dir = scratch();
  const [, other, target] = repoWithWorktrees(dir, "app", ["other", "fresh"]);
  settingsWith(other, "design-canvas/auth-state.json");
  seed(other, seedsOf(908), 60);
  const run = install(dir, target);
  assert.equal(run.status, 0, run.stderr + run.stdout);
  assert.equal(copied(target), seedsOf(908));
  const out = run.stdout;
  assert.ok(out.includes(path.join(other, "design-canvas", "dismiss.json")), out);
  assert.match(out, /another account/);
  assert.match(out, /908/);
});

test("a saved session whose file name carries another account id is warned about, from the path alone", () => {
  const dir = scratch();
  const [, other, target] = repoWithWorktrees(dir, "app", ["other", "fresh"]);
  settingsWith(other, "design-canvas/auth-908.json");
  seed(other, seedsOf(908), 60);
  settingsWith(target, "design-canvas/auth-693.json");
  /* A file the installer must never open: its name is all it may use. */
  mkdirSync(path.join(target, "design-canvas"), { recursive: true });
  writeFileSync(path.join(target, "design-canvas", "auth-693.json"), '{"cookies":[{"name":"session","value":"SHOULD-NEVER-PRINT"}],"origins":[]}');
  const run = install(dir, target);
  assert.equal(run.status, 0, run.stderr + run.stdout);
  assert.ok(!run.stdout.includes("SHOULD-NEVER-PRINT") && !run.stderr.includes("SHOULD-NEVER-PRINT"));
  assert.match(run.stdout, /908/);
  assert.match(run.stdout, /693/);
  assert.match(run.stdout, /another account/);
});

test("seeds whose keys carry no account id still come with the plain note that they are per account", () => {
  const dir = scratch();
  const [, other, target] = repoWithWorktrees(dir, "app", ["other", "fresh"]);
  seed(other, `${JSON.stringify([{ localStorage: { "welcome-seen": "true" } }])}\n`, 60);
  const run = install(dir, target);
  assert.equal(run.status, 0, run.stderr + run.stdout);
  assert.match(run.stdout, /another account/);
});
