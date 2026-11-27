/**
 * What a round's install check stops on (`check-install.mjs --working`, run by snap.mjs and explore-round.mjs): only what keeps the
 * canvas from working. What git would take on a commit or a push is a note there, and the push scan is a note everywhere.
 *
 *   - A node_modules that is a link to a folder, which git lists as untracked, never crashes the install or the check.
 *   - Canvas files git tracks fail the plain check and are a note for a round.
 *   - A committed canvas reference is a note about the push, never a failure, and a checkout with no remote is not scanned.
 *
 *   node --test tool/tests/round-install.test.mjs
 *
 * Throwaway projects in a temp folder, the machine's global git config kept out (as install-ignore.test.mjs does).
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const SKILL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const INSTALLER = path.join(SKILL, "scripts", "install-canvas.mjs");
const CHECKER = path.join(SKILL, "scripts", "check-install.mjs");

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

function scratch() {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-round-install-")));
  made.push(dir);
  const env = {
    ...process.env,
    CANVAS_ANSWERS_FILE: path.join(dir, "answers.json"),
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    XDG_CONFIG_HOME: path.join(dir, "xdg-config-home"),
  };
  const git = (cwd, ...args) =>
    execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const repo = path.join(dir, "repo");
  mkdirSync(repo, { recursive: true });
  writeFileSync(path.join(repo, "package.json"), "{}\n");
  git(repo, "init", "-q");
  git(repo, "add", "package.json");
  git(repo, "commit", "-qm", "start");
  const run = (file, ...args) => {
    const done = spawnSync(process.execPath, [file, "--target", repo, ...args], { cwd: repo, env, encoding: "utf8" });
    return { status: done.status, out: `${done.stdout}${done.stderr}` };
  };
  return { dir, repo, git, install: () => run(INSTALLER), check: (...args) => run(CHECKER, ...args) };
}

/** The lines under the first heading line `heading` matches: a check's FAILURE(S) block, or its notes block. */
const block = (out, heading) => {
  const lines = out.split("\n");
  const at = lines.findIndex((line) => heading.test(line));
  if (at < 0) return [];
  const rest = lines.slice(at + 1);
  const end = rest.findIndex((line) => !line.startsWith("  - "));
  return rest.slice(0, end < 0 ? rest.length : end);
};
const failuresOf = (out) => block(out, / FAILURE\(S\):$/);
const notesOf = (out) => block(out, /^notes:$/);

test("a node_modules linked to a folder crashes neither the install nor the check", () => {
  const s = scratch();
  const deps = path.join(s.dir, "shared-deps");
  mkdirSync(deps);
  writeFileSync(path.join(deps, "x.js"), "module.exports = 1;\n");
  symlinkSync(deps, path.join(s.repo, "node_modules"));
  const installed = s.install();
  assert.doesNotMatch(installed.out, /EISDIR/, installed.out);
  assert.equal(installed.status, 0, installed.out);
  const checked = s.check();
  assert.doesNotMatch(checked.out, /EISDIR/, checked.out);
  assert.match(checked.out, / FAILURE\(S\):|the canvas runs from the skill/, "the check reaches its verdict");
});

test("canvas files git tracks fail the plain check, and are a note for a round", () => {
  const s = scratch();
  s.install();
  s.git(s.repo, "add", "-f", "design-canvas");
  s.git(s.repo, "commit", "-qm", "canvas", "--no-verify");
  const plain = s.check();
  assert.equal(plain.status, 1, plain.out);
  assert.ok(failuresOf(plain.out).some((line) => /git tracks \d+ canvas file/.test(line)), plain.out);
  const working = s.check("--working");
  assert.ok(!failuresOf(working.out).some((line) => /git tracks/.test(line)), working.out);
  assert.ok(notesOf(working.out).some((line) => /git tracks \d+ canvas file/.test(line)), working.out);
  assert.ok(!failuresOf(working.out).some((line) => /git tracks|git status shows/.test(line)), working.out);
});

test("a committed canvas reference is a note about the push, and a checkout with no remote is not scanned", () => {
  const s = scratch();
  s.install();
  mkdirSync(path.join(s.repo, "lib"), { recursive: true });
  writeFileSync(path.join(s.repo, "lib", "data.ts"), 'export const x = "design-canvas/project/flows";\n');
  s.git(s.repo, "add", "lib/data.ts");
  s.git(s.repo, "commit", "-qm", "a reference", "--no-verify");
  const alone = s.check("--working");
  assert.doesNotMatch(alone.out, /push will be refused/, "no remote: history is not scanned");
  const remote = path.join(s.dir, "remote.git");
  s.git(s.dir, "init", "-q", "--bare", remote);
  s.git(s.repo, "remote", "add", "origin", remote);
  for (const args of [["--working"], []]) {
    const checked = s.check(...args);
    assert.ok(!failuresOf(checked.out).some((line) => /push will be refused/.test(line)), checked.out);
    const pushNotes = notesOf(checked.out).filter((line) => /a push will be refused/.test(line));
    assert.equal(pushNotes.length, 1, "one line for the whole history");
    assert.match(pushNotes[0], /lib\/data\.ts/, checked.out);
  }
});

test("the check names the missing overlay instead of crashing on it", () => {
  const s = scratch();
  s.install();
  s.git(s.repo, "config", "--remove-section", "filter.design-canvas-local");
  for (const args of [[], ["--working"]]) {
    const checked = s.check(...args);
    assert.doesNotMatch(checked.out, /TypeError|at file:/, checked.out);
    assert.ok(failuresOf(checked.out).some((line) => /the overlay is not installed in this checkout/.test(line)), checked.out);
  }
});

test("the reviewer's comments and the saved session, tracked, fail a round too", () => {
  const s = scratch();
  s.install();
  mkdirSync(path.join(s.repo, "design-canvas", "comments"), { recursive: true });
  writeFileSync(path.join(s.repo, "design-canvas", "auth-state.json"), "{}\n");
  s.git(s.repo, "add", "-f", "design-canvas/auth-state.json");
  s.git(s.repo, "commit", "-qm", "a session", "--no-verify");
  const working = s.check("--working");
  assert.ok(failuresOf(working.out).some((line) => /git tracks design-canvas\/auth-state\.json.*live tokens/.test(line)), working.out);
  assert.equal(working.status, 1);
});

test("what a commit would carry fails the plain check and is a note for a round", () => {
  const s = scratch();
  s.install();
  mkdirSync(path.join(s.repo, "lib"), { recursive: true });
  writeFileSync(path.join(s.repo, "lib", "new.ts"), 'export const where = "design-canvas/project/flows";\n');
  const carried = /lib\/new\.ts" is a new file that mentions the canvas/;
  assert.ok(failuresOf(s.check().out).some((line) => carried.test(line)), "a failure without --working");
  const working = s.check("--working").out;
  assert.ok(!failuresOf(working).some((line) => carried.test(line)), working);
  assert.ok(notesOf(working).some((line) => carried.test(line)), working);
});

test("a Tailwind glob over the whole canvas folder is named by the installer, before a round stops on it", () => {
  const s = scratch();
  /* The team's own config, committed, as in a real project. */
  writeFileSync(path.join(s.repo, "tailwind.config.ts"), 'export default { content: ["./app/**/*.{ts,tsx}", "./design-canvas/**/*.{ts,tsx}"] };\n');
  s.git(s.repo, "add", "tailwind.config.ts");
  s.git(s.repo, "commit", "-qm", "tailwind", "--no-verify");
  const installed = s.install();
  assert.doesNotMatch(installed.out, /Nothing: every piece is in place/, installed.out);
  assert.match(installed.out, /In tailwind\.config\.ts, replace "\.\/design-canvas\/\*\*\/\*\.\{ts,tsx\}" with "\.\/design-canvas\/project\/\*\*\/\*\.\{ts,tsx\}"/);
  assert.ok(failuresOf(s.check("--working").out).some((line) => /tailwind\.config\.ts lists/.test(line)), "the round still stops on it");
});
