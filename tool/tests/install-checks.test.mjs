/**
 * Tests for the installer's side of the canvas's Claude Code hooks: the entries it writes into the checkout's
 * `.claude/settings.local.json` on every install, and what `check-install.mjs` says about them.
 *
 *   node --test tool/tests/install-checks.test.mjs
 *
 * What these tests prove:
 *   - Every install merges the same entries (PreToolUse for Bash and for the edit tools, PostToolUse, all the skill's
 *     `tool/hook.mjs`), keeps every other key and hook of a file that is already there, and a second run adds nothing. An empty
 *     file, a whitespace-only file and a file with a byte-order mark are all read. A reinstall takes out an earlier version's
 *     Stop entry and its Read entry (tool/opened.mjs), and keeps the project's own hooks on those events.
 *   - Git is asked, not trusted: the ignore rule goes into the repository's exclude list when the file is not ignored, never into
 *     .gitignore, in a linked worktree and a subfolder project too (the same list the canvas's own lines go in).
 *   - A tracked file, a file that is not valid JSON and a `.claude` that is not a folder are left byte for byte alone, with one line.
 *   - `check-install.mjs` fails when an entry is missing or git does not ignore the file, and allows in project/ only the adapter
 *     files and the tools' own files (system-later.txt, cleanup-kept.json, parity-exceptions.json).
 *   - The hook's shell wrapper exits 0 whatever happens to the hook file, and still passes its stdout through.
 *
 * Every test builds throwaway projects in its own temp folder, with GIT_CONFIG_GLOBAL=/dev/null so this machine's global ignore
 * rules (Claude Code adds settings.local.json to one) cannot hide the cases. No project here has a declaration, so the installer's
 * declaration checks (which need esbuild) have nothing to read and these tests need no CANVAS_TEST_PROJECT.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { scratchSkill } from "./skill-tools.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.join(HERE, "..", "..");
const INSTALLER = path.join(SKILL, "scripts", "install-canvas.mjs");
const CHECKER = path.join(SKILL, "scripts", "check-install.mjs");

const LOCAL = path.join(".claude", "settings.local.json");
/* Every entry this version writes ends with this tag and runs the skill's own tool/hook.mjs (`hookCommand` in seams.mjs). */
const { HOOK_TAG: MARK, hookCommand, hookFileOf } = await import(path.join(SKILL, "scripts", "seams.mjs"));

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/** One scratch folder per test: the projects live under it, and so does that test's own answers file. */
function scratch() {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-install-checks-")));
  made.push(dir);
  return { dir, answers: path.join(dir, "answers.json") };
}

/* GIT_CONFIG_GLOBAL=/dev/null drops the global git config, but git also reads a default global ignore file, `$XDG_CONFIG_HOME/git/ignore`
   (`~/.config/git/ignore`), without any config naming it. That is where a machine keeps `.claude/settings.local.json`, so XDG_CONFIG_HOME
   points into the test's own folder as well. */
const envFor = (answers) => ({
  ...process.env,
  CANVAS_ANSWERS_FILE: answers,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  XDG_CONFIG_HOME: path.join(path.dirname(answers), "xdg-config-home"),
});

const git = (cwd, answers, ...args) =>
  execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    env: envFor(answers),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

/** A project folder with a package.json (the installer's one requirement); a git checkout unless `git: false`. */
function project(s, name = "repo", { git: asGit = true } = {}) {
  const repo = path.join(s.dir, name);
  mkdirSync(repo, { recursive: true });
  writeFileSync(path.join(repo, "package.json"), "{}\n");
  if (asGit) git(repo, s.answers, "init", "-q");
  return repo;
}

const install = (s, repo, ...flags) =>
  spawnSync(process.execPath, [INSTALLER, "--target", repo, ...flags], { cwd: repo, env: envFor(s.answers), encoding: "utf8" });
/** The installer of a scratch copy of the skill (`scratchSkill`), whose hook a test may break; returns its run and that hook file. */
const installFromCopy = (s, repo, ...flags) => {
  const tools = scratchSkill(s.dir, { installer: true });
  const run = spawnSync(process.execPath, [path.join(tools, "..", "scripts", "install-canvas.mjs"), "--target", repo, ...flags], { cwd: repo, env: envFor(s.answers), encoding: "utf8" });
  return { run, hookFile: path.join(tools, "hook.mjs") };
};
const checkInstall = (s, repo) => spawnSync(process.execPath, [CHECKER, "--target", repo], { cwd: repo, env: envFor(s.answers), encoding: "utf8" });

const localFile = (repo) => path.join(repo, LOCAL);
const readLocal = (repo) => JSON.parse(readFileSync(localFile(repo), "utf8"));
const writeLocal = (repo, text) => {
  mkdirSync(path.dirname(localFile(repo)), { recursive: true });
  writeFileSync(localFile(repo), text);
};
/** The canvas's entries for one event (the hooks that run the skill's tool/hook.mjs). */
const entriesOf = (settings, event) =>
  (settings.hooks?.[event] ?? []).filter((entry) => (entry.hooks ?? []).some((hook) => String(hook.command).includes(MARK)));
/* PreToolUse has two entries (Bash, given a minute for a long push scan, and the edit tools, ten seconds); PostToolUse has one. */
const both = (settings) => [entriesOf(settings, "PreToolUse").length, entriesOf(settings, "PostToolUse").length];
const ignored = (s, repo) => spawnSync("git", ["-C", repo, "check-ignore", "-q", LOCAL.split(path.sep).join("/")], { env: envFor(s.answers) }).status === 0;
const excludeFile = (repo) => path.join(repo, ".git", "info", "exclude");

test("a Tailwind content glob over all of design-canvas/ fails the install check, naming the narrow one; the narrow one passes", () => {
  const s = scratch();
  const repo = project(s);
  assert.equal(install(s, repo).status, 0);
  const config = (glob) => writeFileSync(path.join(repo, "tailwind.config.ts"), `export default { content: ["./app/**/*.{ts,tsx}", "${glob}"] };\n`);
  config("./design-canvas/**/*.{ts,tsx}");
  assert.match(checkInstall(s, repo).stdout + checkInstall(s, repo).stderr, /tailwind\.config\.ts lists "\.\/design-canvas\/\*\*\/\*\.\{ts,tsx\}".*write "\.\/design-canvas\/project\/\*\*\/\*\.\{ts,tsx\}" in its place/);
  config("./design-canvas/project/**/*.{ts,tsx}");
  assert.doesNotMatch(checkInstall(s, repo).stdout + checkInstall(s, repo).stderr, /dev server rebuild on every picture/);
});

/* ------------------------------------------------------------------ the entries */

test("the entries are merged into an existing settings.local.json, keeping every other key and hook", () => {
  const s = scratch();
  const repo = project(s);
  const before = {
    permissions: { allow: ["Bash(ls)"], deny: [] },
    env: { KEPT: "1" },
    hooks: {
      PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "echo unrelated" }] }],
      PostToolUse: [{ matcher: "Edit", hooks: [{ type: "command", command: "echo after" }] }],
    },
  };
  writeLocal(repo, JSON.stringify(before));
  const out = install(s, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  const after = readLocal(repo);
  assert.deepEqual(after.permissions, before.permissions);
  assert.deepEqual(after.env, before.env);
  assert.deepEqual(after.hooks.PostToolUse[0], before.hooks.PostToolUse[0], "the unrelated after-hook is first and unchanged");
  assert.equal(entriesOf(after, "PostToolUse").length, 1, "and the canvas's own after-hook is beside it: git commands and edits");
  assert.deepEqual(after.hooks.PreToolUse[0], before.hooks.PreToolUse[0], "the unrelated hook is first and unchanged");
  assert.deepEqual(both(after), [3, 1]);
  assert.deepEqual(entriesOf(after, "PreToolUse").map((entry) => [entry.matcher, entry.hooks[0].timeout]), [["Bash", 60], ["Write|Edit|MultiEdit", 10], ["Read|Agent|Task", 10]]);
  assert.deepEqual(entriesOf(after, "PostToolUse").map((entry) => entry.matcher), ["Bash|Write|Edit|MultiEdit|Read"], "after a git command, after an edit and after a picture is opened");
  assert.equal(after.hooks.Stop, undefined, "nothing at the end of a turn");
  for (const entry of [...entriesOf(after, "PreToolUse"), ...entriesOf(after, "PostToolUse")])
    assert.equal(hookFileOf(entry.hooks[0].command), path.join(SKILL, "tool", "hook.mjs"), "every entry runs the skill's own hook, by its path on this machine");
  assert.deepEqual(both(readLocal((install(s, repo), repo))), [3, 1], "a second run adds nothing");
});

test("the installer writes design-canvas/settings.json only when there is none, with the dev script's port", () => {
  const s = scratch();
  {
    const repo = project(s, "repo-none");
    const out = install(s, repo);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.deepEqual(JSON.parse(readFileSync(path.join(repo, "design-canvas", "settings.json"), "utf8")), { clock: `${new Date().toLocaleDateString("sv-SE")}T09:41:00` }, "no port named, no address");
    /* Nothing of this project is running, so nothing is found to name (install-finds-app.test.mjs). */
    assert.match(out.stdout, /^Settings: the dev script names no port and no server started from this folder answers, so design-canvas\/settings\.json has no app address yet\. Start the app the way it is normally run, then add "appUrl": "http:\/\/localhost:<the dev server's port>"\.$/m);
  }
  for (const [dev, port] of [["next dev -p 4555", "4555"], ["next dev --port=4556", "4556"], ["PORT=4557 node server.js", "4557"]]) {
    const repo = project(s, `repo-${port}`);
    writeFileSync(path.join(repo, "package.json"), JSON.stringify({ scripts: { dev } }));
    const out = install(s, repo);
    assert.deepEqual(JSON.parse(readFileSync(path.join(repo, "design-canvas", "settings.json"), "utf8")), { appUrl: `http://localhost:${port}`, clock: `${new Date().toLocaleDateString("sv-SE")}T09:41:00` });
    assert.match(out.stdout, new RegExp(`^Settings: the app's address is http://localhost:${port}, read from the dev script\\.`, "m"));
  }
  const repo = path.join(s.dir, "repo-4555");
  writeFileSync(path.join(repo, "design-canvas", "settings.json"), '{ "appUrl": "http://localhost:9999" }\n');
  const again = install(s, repo);
  assert.equal(readFileSync(path.join(repo, "design-canvas", "settings.json"), "utf8"), '{ "appUrl": "http://localhost:9999" }\n', "never overwritten");
  assert.doesNotMatch(again.stdout, /^Settings:/m);
});

test("a second install adds no duplicate entry and no duplicate exclude rule, and leaves the file as it was", () => {
  const s = scratch();
  const repo = project(s);
  assert.equal(install(s, repo).status, 0);
  const first = readFileSync(localFile(repo), "utf8");
  const exclude = readFileSync(excludeFile(repo), "utf8");
  const again = install(s, repo);
  assert.equal(again.status, 0, again.stdout + again.stderr);
  assert.equal(readFileSync(localFile(repo), "utf8"), first, "the second run changed nothing in the local file");
  assert.equal(readFileSync(excludeFile(repo), "utf8"), exclude, "the exclude list is unchanged by the second run");
});

test("a reinstall takes out the earlier version's end-of-turn entry and its picture-opened entry, and keeps the project's own end-of-turn hook", () => {
  const s = scratch();
  const own = { hooks: [{ type: "command", command: "echo the project's own end of turn" }] };
  const earlier = (extraStop) => ({
    hooks: {
      PreToolUse: [
        { matcher: "Bash", hooks: [{ type: "command", command: hookCommand(path.join(SKILL, "tool", "hook.mjs")), timeout: 60 }] },
        { matcher: "Write|Edit|MultiEdit", hooks: [{ type: "command", command: hookCommand(path.join(SKILL, "tool", "hook.mjs")), timeout: 10 }] },
      ],
      PostToolUse: [
        { matcher: "Bash|Write|Edit|MultiEdit", hooks: [{ type: "command", command: hookCommand(path.join(SKILL, "tool", "hook.mjs")), timeout: 60 }] },
        { matcher: "Read", hooks: [{ type: "command", command: hookCommand(path.join(SKILL, "tool", "opened.mjs")), timeout: 10 }] },
      ],
      Stop: [{ hooks: [{ type: "command", command: hookCommand(path.join(SKILL, "tool", "hook.mjs")), timeout: 10 }] }, ...extraStop],
    },
  });
  {
    const repo = project(s, "with-own-stop");
    writeLocal(repo, JSON.stringify(earlier([own])));
    const out = install(s, repo);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    const after = readLocal(repo);
    assert.deepEqual(after.hooks.Stop, [own], "the project's own end-of-turn hook stays, alone");
    assert.deepEqual(entriesOf(after, "PostToolUse").map((entry) => entry.matcher), ["Bash|Write|Edit|MultiEdit|Read"], "no separate picture-opened entry: the hook itself records a Read");
    assert.ok(!JSON.stringify(after.hooks).includes("opened.mjs"), JSON.stringify(after.hooks));
    assert.deepEqual(both(after), [3, 1]);
  }
  {
    const repo = project(s, "canvas-stop-only");
    writeLocal(repo, JSON.stringify(earlier([])));
    assert.equal(install(s, repo).status, 0);
    const after = readLocal(repo);
    assert.equal(after.hooks.Stop, undefined, "an end-of-turn list that held only the canvas's entry is gone");
    assert.ok(!JSON.stringify(after.hooks).includes("opened.mjs"), JSON.stringify(after.hooks));
    assert.deepEqual(both(after), [3, 1]);
  }
});

test("the exclude rule is written when git does not ignore the file, and .gitignore is not touched for it", () => {
  const s = scratch();
  const repo = project(s);
  writeFileSync(path.join(repo, ".gitignore"), "node_modules/\n");
  const gitignore = readFileSync(path.join(repo, ".gitignore"), "utf8");
  assert.equal(ignored(s, repo), false, "precondition: nothing ignores the local settings file yet");
  const out = install(s, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(ignored(s, repo), true, "git now ignores the file");
  const lines = readFileSync(excludeFile(repo), "utf8").split("\n").filter((line) => line.trim() === ".claude/settings.local.json");
  assert.equal(lines.length, 1, "the rule is in the exclude list exactly once");
  assert.equal(readFileSync(path.join(repo, ".gitignore"), "utf8"), gitignore, ".gitignore is byte for byte what it was");
  assert.match(out.stdout, /\.git\/info\/exclude/);
  assert.deepEqual(both(readLocal(repo)), [3, 1], "and the entries are in");
  assert.equal(install(s, repo).status, 0);
  assert.equal(readFileSync(excludeFile(repo), "utf8").split("\n").filter((line) => line.trim() === ".claude/settings.local.json").length, 1, "once");
});

test("an empty, a whitespace-only and a BOM-prefixed settings.local.json are read, not refused", () => {
  const s = scratch();
  for (const [name, text, expectedKeys] of [
    ["empty", "", []],
    ["blank", "  \n\t\n", []],
    ["bom", `﻿${JSON.stringify({ permissions: { allow: ["Bash(ls)"] } })}`, ["permissions"]],
  ]) {
    const repo = project(s, name);
    writeLocal(repo, text);
    const out = install(s, repo);
    assert.equal(out.status, 0, `${name}: ${out.stdout}${out.stderr}`);
    const settings = readLocal(repo);
    assert.deepEqual(both(settings), [3, 1], name);
    for (const key of expectedKeys) assert.ok(key in settings, `${name} kept ${key}`);
  }
});

test("a file that is not valid JSON, a tracked file and a .claude that is not a folder are left alone with one line", () => {
  const s = scratch();
  const broken = project(s, "broken");
  writeLocal(broken, "{ not json");
  const out = install(s, broken);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(readFileSync(localFile(broken), "utf8"), "{ not json");
  assert.match(out.stdout, /Canvas hooks: not added\. \.claude\/settings\.local\.json was left untouched because it is not valid JSON/);

  const tracked = project(s, "tracked");
  const original = `${JSON.stringify({ permissions: { allow: ["Bash(ls)"] } }, null, 2)}\n`;
  writeLocal(tracked, original);
  git(tracked, s.answers, "add", "-f", "--", ".claude/settings.local.json");
  const refused = install(s, tracked);
  assert.equal(refused.status, 0, refused.stdout + refused.stderr);
  assert.match(refused.stdout, /Canvas hooks: not added\. \.claude\/settings\.local\.json is tracked by git, so the hooks cannot be added privately/);
  assert.equal(readFileSync(localFile(tracked), "utf8"), original, "the tracked file is byte for byte untouched");
  assert.ok(!readFileSync(excludeFile(tracked), "utf8").includes("settings.local.json"), "no exclude rule was written");
  assert.equal(install(s, tracked).status, 0);
  assert.equal(readFileSync(localFile(tracked), "utf8"), original, "a second run does not slip the entries into a tracked file either");

  const file = project(s, "file");
  writeFileSync(path.join(file, ".claude"), "not a folder\n");
  const stopped = install(s, file);
  assert.equal(stopped.status, 0, stopped.stdout + stopped.stderr);
  assert.match(stopped.stdout, /Canvas hooks: not added\. \.claude exists in .* but is not a folder, so \.claude\/settings\.local\.json cannot be created/);
  assert.equal(readFileSync(path.join(file, ".claude"), "utf8"), "not a folder\n", ".claude is untouched");
  assert.ok(!readFileSync(excludeFile(file), "utf8").includes("settings.local.json"), "no exclude rule was written for the settings file");
});

test("a project that is not a git checkout needs no ignore rule: the entries go in", () => {
  const s = scratch();
  const repo = project(s, "plain", { git: false });
  const out = install(s, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.deepEqual(both(readLocal(repo)), [3, 1]);
});

/* ------------------------------------------------------------------ worktrees and subfolders */

test("a new linked worktree gets the entries on its own install", () => {
  const s = scratch();
  const main = project(s, "main");
  assert.equal(install(s, main).status, 0);
  git(main, s.answers, "add", "package.json");
  git(main, s.answers, "commit", "-q", "-m", "init");
  const wt = path.join(s.dir, "wt");
  git(main, s.answers, "worktree", "add", "-q", wt, "-b", "feature");
  assert.ok(!existsSync(localFile(wt)), "a new worktree has no local settings file");
  const out = install(s, wt);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.deepEqual(both(readLocal(wt)), [3, 1], "the worktree has the entries now");
});

test("in an unignored linked worktree the rule goes in the repository's exclude list, beside the canvas's lines, and the entries go in", () => {
  const s = scratch();
  const main = project(s, "main");
  git(main, s.answers, "add", "package.json");
  git(main, s.answers, "commit", "-q", "-m", "init");
  const wt = path.join(s.dir, "wt");
  git(main, s.answers, "worktree", "add", "-q", wt, "-b", "feature");
  const out = install(s, wt);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  const after = readFileSync(excludeFile(main), "utf8");
  assert.ok(after.split("\n").includes(".claude/settings.local.json"), "the rule is in the repository's list, the one git reads");
  assert.ok(after.includes("/design-canvas/\n"), "beside the canvas's own lines");
  assert.equal(ignored(s, wt), true);
  assert.deepEqual(both(readLocal(wt)), [3, 1]);
  assert.equal(git(wt, s.answers, "status", "--short").includes(".claude"), false, "git sees no new .claude path");
});

test("a project in a subfolder of a repo gets the rule anchored at its folder in the repository's exclude list", () => {
  const s = scratch();
  const top = path.join(s.dir, "top");
  mkdirSync(top, { recursive: true });
  git(top, s.answers, "init", "-q");
  const sub = path.join(top, "web");
  mkdirSync(sub, { recursive: true });
  writeFileSync(path.join(sub, "package.json"), "{}\n");
  const out = install(s, sub);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  const after = readFileSync(excludeFile(top), "utf8");
  assert.ok(after.split("\n").includes("web/.claude/settings.local.json"), after);
  assert.ok(after.includes("/web/design-canvas/\n"), "the canvas lines are anchored at the project's folder");
  assert.equal(ignored(s, sub), true);
  assert.deepEqual(both(readLocal(sub)), [3, 1]);
});

/* ------------------------------------------------------------------ check-install */

test("check-install fails when an entry is missing, and when git does not ignore the file", () => {
  const s = scratch();
  const repo = project(s);
  assert.equal(install(s, repo).status, 0);
  const healthy = checkInstall(s, repo);
  assert.doesNotMatch(healthy.stdout, /hook\.mjs|settings\.local/i, "with the entries in place and the file ignored it says nothing about them");

  writeLocal(repo, "{}\n");
  const missing = checkInstall(s, repo);
  assert.equal(missing.status, 1);
  assert.match(missing.stdout, /- \.claude\/settings\.local\.json has no PreToolUse entry for the canvas's hook \(tool\/hook\.mjs\): run install-canvas\.mjs in this checkout/);
  assert.match(missing.stdout, /has no PostToolUse entry for the canvas's hook \(tool\/hook\.mjs\)/);

  assert.equal(install(s, repo).status, 0, "another install puts the entries back");
  writeFileSync(excludeFile(repo), "");
  const unignored = checkInstall(s, repo);
  assert.equal(unignored.status, 1);
  assert.match(unignored.stdout, /git does not ignore \.claude\/settings\.local\.json/);
});

test("check-install allows the Design System's hold marker, the kept Cleanup items and the parity check's entries in project/, and still refuses any other file there", () => {
  const s = scratch();
  const repo = project(s);
  assert.equal(install(s, repo).status, 0);
  const projectDir = path.join(repo, "design-canvas", "project");
  const adapterLines = () => {
    const run = checkInstall(s, repo);
    return (run.stdout + run.stderr).split("\n").filter((line) => /is not one of the adapter files/.test(line));
  };
  assert.deepEqual(adapterLines(), [], "a fresh install has only adapter files in project/");
  writeFileSync(path.join(projectDir, "system-later.txt"), "on hold\n");
  writeFileSync(path.join(projectDir, "cleanup-kept.json"), "{}\n");
  writeFileSync(path.join(projectDir, "parity-exceptions.json"), "[]\n");
  writeFileSync(path.join(projectDir, "system-scope.json"), "{}\n");
  assert.deepEqual(adapterLines(), [], "system-later.txt, cleanup-kept.json, parity-exceptions.json and system-scope.json are the tools' own files");
  writeFileSync(path.join(projectDir, "notes.json"), "{}\n");
  const refused = adapterLines();
  assert.equal(refused.length, 1);
  assert.match(refused[0], /project\/notes\.json is not one of the adapter files/);
});

/* ------------------------------------------------------------------ the wrapper */

/** Run the installed hook command the way Claude Code does: a shell, the project dir in the environment, a hook payload on stdin. */
function runWrapper(s, repo, { projectDir = repo } = {}) {
  const command = entriesOf(readLocal(repo), "PreToolUse")[0].hooks[0].command;
  return spawnSync("sh", ["-c", command], {
    cwd: repo,
    env: { ...envFor(s.answers), CLAUDE_PROJECT_DIR: projectDir },
    input: JSON.stringify({ tool_name: "Write", tool_input: { file_path: path.join(repo, "a.tsx"), content: "x" } }),
    encoding: "utf8",
  });
}

test("the wrapper exits 0 when the hook file is missing, and when it is broken, and says nothing on stderr", () => {
  const s = scratch();
  const repo = project(s);
  const { run: installed, hookFile } = installFromCopy(s, repo);
  assert.equal(installed.status, 0, installed.stdout + installed.stderr);

  /* A hook that really runs on the payload exits 0 as well. */
  const real = runWrapper(s, repo);
  assert.equal(real.status, 0, real.stderr);

  /* A hook with a missing import: node exits 1 before any handler of the hook's own exists. */
  writeFileSync(hookFile, 'import "./nothing-here.mjs";\nconsole.log("never");\n');
  const missingImport = runWrapper(s, repo);
  assert.equal(missingImport.status, 0);
  assert.equal(missingImport.stderr, "", "node's error noise is dropped");
  assert.equal(missingImport.stdout, "");

  /* A hook with a syntax error. */
  writeFileSync(hookFile, "const = ;\n");
  const syntax = runWrapper(s, repo);
  assert.equal(syntax.status, 0);
  assert.equal(syntax.stderr, "");

  /* No hook file at all (the skill moved), a checkout the canvas is not installed in, and a project dir that does not exist. */
  rmSync(hookFile);
  assert.equal(runWrapper(s, repo).status, 0);
  rmSync(path.join(repo, "design-canvas"), { recursive: true, force: true });
  assert.equal(runWrapper(s, repo).status, 0);
  assert.equal(runWrapper(s, repo, { projectDir: path.join(s.dir, "does-not-exist") }).status, 0);
});

test("the wrapper still passes the hook's stdout through, and never lets its non-zero exit out", () => {
  const s = scratch();
  const repo = project(s);
  const { run: installed, hookFile } = installFromCopy(s, repo);
  assert.equal(installed.status, 0, installed.stdout + installed.stderr);
  writeFileSync(hookFile, 'process.stdout.write("refusal text");\nprocess.exit(3);\n');
  const out = runWrapper(s, repo);
  assert.equal(out.status, 0);
  assert.equal(out.stdout, "refusal text");
});

test("the wrapper ends in `node \"$f\" --project \"$d\" 2>/dev/null; exit 0`, with no exec", () => {
  const s = scratch();
  const repo = project(s);
  assert.equal(install(s, repo).status, 0);
  const command = entriesOf(readLocal(repo), "PreToolUse")[0].hooks[0].command;
  assert.ok(command.includes('node "$f" --project "$d" 2>/dev/null; exit 0'), command);
  assert.ok(!command.includes("exec node"), command);
});
