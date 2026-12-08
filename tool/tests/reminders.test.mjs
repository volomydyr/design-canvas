/**
 * Tests for the words shared by the canvas's commands and its hook (`reminders.mjs`), the hook's refusal of a canvas command in a
 * session that never loaded the skill (the Bash branch of `hook.mjs`), and the installer's entries for that hook.
 *
 *   node --test tool/tests/reminders.test.mjs
 *
 * What these tests prove:
 *   - Only a command that runs a canvas command is recognized: capture, capture-run, round, check-canvas, and a hand-written PATCH
 *     of the comments route. Reading those files, other canvas tools and ordinary commands say nothing.
 *   - The hook refuses a canvas command when the transcript shows no load of the skill, finds a load anywhere in a long transcript,
 *     and otherwise prints nothing for it; it prints nothing for anything else, and exits 0 with nothing on stdout for garbage.
 *   - The installer merges the hook's entries once, keeps other hooks, replaces an older install's reminder entry, and skips
 *     them with one line (exit 0) when git tracks the file or does not ignore it.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { canvasCommandsIn, isRouteFile, SKILL_LINE, skillLoadedIn, undrainedIn } from "../reminders.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.join(HERE, "..", "..");
const HOOK = path.join(SKILL, "tool", "hook.mjs");
const INSTALLER = path.join(SKILL, "scripts", "install-canvas.mjs");
/* Every entry this version writes ends with this tag and runs the skill's own tool/hook.mjs (`hookCommand` in seams.mjs). */
const { HOOK_TAG: MARK, hookFileOf } = await import(path.join(SKILL, "scripts", "seams.mjs"));

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-reminders-")));
  made.push(dir);
  return dir;
};
const bash = (command, extra = {}) => ({ tool_name: "Bash", tool_input: { command }, ...extra });

/* ------------------------------------------------------------------ the words */

test("only commands that run a canvas command are recognized", () => {
  assert.deepEqual(canvasCommandsIn("node design-canvas/capture.mjs --canvas library --only a,b 2>&1 | tail -8"), ["capture"]);
  assert.deepEqual(canvasCommandsIn("CANVAS_LANES=2 node ./design-canvas/capture-run.mjs --canvas main"), ["capture-run"]);
  assert.deepEqual(canvasCommandsIn("cd /x && node /x/design-canvas/round.mjs --canvas s --only a --drain c1"), ["round"]);
  assert.deepEqual(
    canvasCommandsIn("node design-canvas/capture.mjs --canvas s && node design-canvas/check-canvas.mjs --canvas s"),
    ["capture", "check-canvas"],
  );
  assert.deepEqual(
    canvasCommandsIn(`curl -s -X PATCH "http://localhost:3000/api/design-canvas/comments?canvas=s" -d '{"id":"c1","consumed":true}'`),
    ["comment-patch"],
  );
  for (const quiet of [
    "grep -n changed design-canvas/capture.mjs",
    "sed -n 1,40p design-canvas/round.mjs",
    "node design-canvas/drain.mjs --canvas s --ids c1",
    "node design-canvas/dump-screens.mjs --canvas s",
    "curl -s http://localhost:3000/api/design-canvas/comments?canvas=s",
    "npm test",
  ])
    assert.deepEqual(canvasCommandsIn(quiet), [], quiet);
});

test("a load is recognized in each form, and the refusal itself never counts as one", () => {
  /* A load counts for the skill folder it names (this one here, or the one given), never by the folder's name. */
  const own = path.resolve(SKILL);
  assert.ok(skillLoadedIn(`{"type":"text","text":"Base directory for this skill: ${own}\\n\\n# Design canvas"}`));
  assert.ok(skillLoadedIn("Base directory for this skill: /p/plugins/cache/kit/skills/design-canvas", "/p/plugins/cache/kit/skills/design-canvas"));
  /* A Read of SKILL.md counts by the lines its results show, across the transcript (skill-read-rule.test.mjs), never by its input. */
  assert.ok(!skillLoadedIn(`{"input":{"file_path":"${own}/SKILL.md"}}`));
  assert.ok(!skillLoadedIn("Base directory for this skill: /Users/x/.claude/skills/design-canvas"), "another copy, though named design-canvas");
  assert.ok(!skillLoadedIn(`Base directory for this skill: ${own}-extra`), "another skill");
  assert.ok(
    !skillLoadedIn(`{"text":"Base directory for this skill: /Users/x/.claude/skills/other\\n\\nSee /x/design-canvas for more"}`),
    "another skill whose text mentions the canvas",
  );
  assert.ok(
    !skillLoadedIn(`{"name":"Skill","input":{"skill":"design-canvas"}} {"type":"tool_result","content":"Unknown skill: design-canvas"}`),
    "a call that failed is not a load",
  );
  assert.ok(!skillLoadedIn(JSON.stringify(SKILL_LINE)), "the refusal in the transcript is not a load");
});

test("a route file is a page", () => {
  assert.ok(isRouteFile("app/tasks/page.tsx") && isRouteFile("app/layout.tsx") && !isRouteFile("components/page-header.tsx"));
});

test("undrained means a stale note that is not consumed", () => {
  const ids = undrainedIn([
    { id: "c1", stale: true },
    { id: "c2", stale: true, kind: "note" },
    { id: "c3", stale: true, consumedAt: "2026-01-01T00:00:00Z" },
    { id: "c4", stale: false },
    { id: "c5", stale: true, kind: "verdict" },
    { id: "c6", stale: true, kind: "like" },
    { id: "c7", stale: true, kind: "dislike" },
  ]);
  assert.deepEqual(ids, ["c1", "c2"]);
  assert.deepEqual(undrainedIn(undefined), []);
});

test("the round and the oracle's drain gate share one list, so neither asks to drain a verdict", () => {
  /* Draining a verdict deletes it: every tool that names comments to drain must read them through `undrainedIn`. */
  for (const tool of ["round.mjs", "check-canvas.mjs"]) {
    const source = readFileSync(path.join(SKILL, "tool", tool), "utf8");
    assert.match(source, /undrained(?:In|ByCause)\(/, `${tool} reads the drain list through undrainedIn`);
    assert.doesNotMatch(source, /stale === true && !\w+\.consumedAt/, `${tool} keeps no list of its own`);
  }
});

/* ------------------------------------------------------------------ the hook, as Claude Code runs it */

/* A project with a canvas folder for the hook to work on, as the hook entry names it. */
const hookProject = (() => {
  let made = null;
  return () => {
    if (!made) {
      made = scratch();
      mkdirSync(path.join(made, "design-canvas"), { recursive: true });
    }
    return made;
  };
})();
const runHook = (stdin) => spawnSync(process.execPath, [HOOK, "--project", hookProject()], { input: stdin, encoding: "utf8" });

test("the hook refuses a canvas command until the skill is loaded, and prints nothing for anything else", () => {
  const dir = scratch();
  const transcript = path.join(dir, "session.jsonl");
  writeFileSync(transcript, `{"type":"user","message":{"content":"recapture the library canvas"}}\n`);
  const out = runHook(JSON.stringify(bash("node design-canvas/capture.mjs --canvas library --only a", { transcript_path: transcript })));
  assert.equal(out.status, 0);
  const json = JSON.parse(out.stdout);
  assert.equal(json.hookSpecificOutput.hookEventName, "PreToolUse");
  /* Without the skill in the session the command is refused, never only reminded. */
  assert.equal(json.hookSpecificOutput.permissionDecision, "deny");
  assert.match(json.hookSpecificOutput.permissionDecisionReason, /The design-canvas skill has not been loaded/);
  /* With it, the first attempt of the kind goes through carrying the round's checklist as context (action-checklists.test.mjs),
     and the same command again goes through with nothing said. */
  writeFileSync(transcript, `{"type":"user","message":{"content":"Base directory for this skill: ${path.resolve(SKILL)}"}}\n`);
  const shown = runHook(JSON.stringify(bash("node design-canvas/capture.mjs --canvas library --only a", { transcript_path: transcript })));
  assert.equal(shown.status, 0);
  assert.match(JSON.parse(shown.stdout).hookSpecificOutput.additionalContext, /^design-canvas checklist for this action \(references\/actions\/round\.md\)/);
  const loaded = runHook(JSON.stringify(bash("node design-canvas/capture.mjs --canvas library --only a", { transcript_path: transcript })));
  assert.equal(loaded.status, 0);
  assert.equal(loaded.stdout, "", "never a decision once the skill is loaded and the checklist was shown");

  for (const input of [bash("git status", { transcript_path: transcript }), { tool_name: "Write", tool_input: { file_path: "a", content: "" } }]) {
    const quiet = runHook(JSON.stringify(input));
    assert.equal(quiet.status, 0);
    assert.equal(quiet.stdout, "");
  }
  const garbage = runHook("not json");
  assert.equal(garbage.status, 0);
  assert.equal(garbage.stdout, "");
});

test("the hook finds a load anywhere in a long transcript, quickly, and says nothing about the skill without a transcript", () => {
  const dir = scratch();
  const transcript = path.join(dir, "long.jsonl");
  const load = `Base directory for this skill: ${path.resolve(SKILL)}\\n`;
  const answer = (input) => {
    const out = runHook(JSON.stringify(input)).stdout;
    return out === "" ? {} : JSON.parse(out).hookSpecificOutput;
  };
  /* A load in the last eight megabytes is seen. */
  writeFileSync(transcript, `${"x".repeat(10 * 1024 * 1024)}${load}\n${"y".repeat(1000)}\n`);
  const near = answer(bash("node design-canvas/round.mjs --canvas s > /dev/null 2>&1 &", { transcript_path: transcript }));
  assert.equal(near.permissionDecision, undefined);
  /* One further back than that is found by one search through the whole file (Claude Code never puts an already loaded skill in
     again), and a transcript with none is refused, both in seconds. */
  const far = path.join(dir, "far.jsonl");
  writeFileSync(far, `${load}\n${"y".repeat(9 * 1024 * 1024)}\n`);
  const started = Date.now();
  assert.equal(answer(bash("node design-canvas/round.mjs --canvas s > /dev/null 2>&1 &", { transcript_path: far })).permissionDecision, undefined);
  const never = path.join(dir, "never.jsonl");
  writeFileSync(never, `${"y".repeat(9 * 1024 * 1024)}\n`);
  const refused = answer(bash("node design-canvas/round.mjs --canvas s > /dev/null 2>&1 &", { transcript_path: never }));
  assert.equal(refused.permissionDecision, "deny");
  assert.match(refused.permissionDecisionReason, /The design-canvas skill has not been loaded/);
  assert.ok(Date.now() - started < 5000);
  const none = answer(bash("node design-canvas/round.mjs --canvas s > /dev/null 2>&1 &"));
  assert.equal(none.permissionDecision, undefined);
});

/* ------------------------------------------------------------------ the installer's entry */

const envFor = (dir) => ({
  ...process.env,
  CANVAS_ANSWERS_FILE: path.join(dir, "answers.json"),
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  XDG_CONFIG_HOME: path.join(dir, "xdg"),
});
function repoIn(dir, { ignore = true } = {}) {
  const repo = path.join(dir, "repo");
  mkdirSync(repo, { recursive: true });
  writeFileSync(path.join(repo, "package.json"), "{}\n");
  execFileSync("git", ["init", "-q"], { cwd: repo, env: envFor(dir) });
  if (ignore) writeFileSync(path.join(repo, ".git", "info", "exclude"), ".claude/settings.local.json\n");
  return repo;
}
const install = (dir, repo) =>
  spawnSync(process.execPath, [INSTALLER, "--target", repo], { cwd: repo, env: envFor(dir), encoding: "utf8" });
const hookEntries = (repo, event) =>
  (JSON.parse(readFileSync(path.join(repo, ".claude", "settings.local.json"), "utf8")).hooks?.[event] ?? []).filter((entry) =>
    (entry.hooks ?? []).some((hook) => String(hook.command).includes(MARK)),
  );

test("the installer merges its hook entries once, beside the hooks already there, replaces an older reminder entry, and copies no tool", () => {
  const dir = scratch();
  const repo = repoIn(dir);
  mkdirSync(path.join(repo, ".claude"));
  const older = { type: "command", command: "sh -c 'f=\"$d/design-canvas/reminder-hook.mjs\"; node \"$f\"'", timeout: 5 };
  writeFileSync(
    path.join(repo, ".claude", "settings.local.json"),
    JSON.stringify({ hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "echo mine" }] }, { matcher: "Bash", hooks: [older] }] } }),
  );
  assert.equal(install(dir, repo).status, 0);
  assert.equal(install(dir, repo).status, 0);
  const entries = hookEntries(repo, "PreToolUse");
  assert.deepEqual(entries.map((entry) => entry.matcher), ["Bash", "Write|Edit|MultiEdit", "Read|Agent|Task"], "the same three entries however many installs");
  assert.equal(hookEntries(repo, "PostToolUse").length, 1, "and one after a tool");
  const all = JSON.parse(readFileSync(path.join(repo, ".claude", "settings.local.json"), "utf8")).hooks.PreToolUse;
  assert.equal(all.length, 4, "the older reminder entry is gone");
  assert.equal(all[0].hooks[0].command, "echo mine", "the project's own hook is kept, first");
  for (const file of ["reminders.mjs", "hook.mjs", "checks-answer.mjs"]) assert.ok(!existsSync(path.join(repo, "design-canvas", file)), `${file} stays in the skill`);
  for (const entry of entries) assert.equal(hookFileOf(entry.hooks[0].command), HOOK, "the entries run the skill's own hook");
});

test("a local settings file git does not ignore gets the exclude rule and its entries; a tracked one gets no entry and one line; the install exits 0", () => {
  const dir = scratch();
  const repo = repoIn(dir, { ignore: false });
  const out = install(dir, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.match(out.stdout, /Canvas hooks: \.claude\/settings\.local\.json was not ignored by git, so the rule is now in /);
  assert.equal(hookEntries(repo, "PreToolUse").length, 3);
  assert.equal(spawnSync("git", ["-C", repo, "status", "--short"], { encoding: "utf8", env: envFor(dir) }).stdout.includes(".claude"), false);

  const dir2 = scratch();
  const tracked = repoIn(dir2, { ignore: false });
  mkdirSync(path.join(tracked, ".claude"));
  writeFileSync(path.join(tracked, ".claude", "settings.local.json"), "{}\n");
  execFileSync("git", ["add", "-f", ".claude/settings.local.json"], { cwd: tracked, env: envFor(dir2) });
  const second = install(dir2, tracked);
  assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.match(second.stdout, /Canvas hooks: not added\. \.claude\/settings\.local\.json is tracked by git/);
  assert.equal(readFileSync(path.join(tracked, ".claude", "settings.local.json"), "utf8"), "{}\n", "byte for byte as it was");
});

test("an undrained note is this work's when its screen was photographed after it was written, and inherited otherwise", async () => {
  const { undrainedByCause } = await import("../reminders.mjs");
  const comments = [
    { id: "c1", screenId: "home", stale: true, consumedAt: null, createdAt: "2026-01-01T10:00:00.000Z" },
    { id: "c4", screenId: "list", stale: true, consumedAt: null, createdAt: "2026-01-03T10:00:00.000Z" },
    { id: "c5", screenId: "gone", stale: true, consumedAt: null, createdAt: "2026-01-03T10:00:00.000Z" },
    { id: "c6", screenId: "home", stale: true, consumedAt: "2026-01-02T00:00:00.000Z", createdAt: "2026-01-01T10:00:00.000Z" },
    { id: "c7", screenId: "home", kind: "like", stale: true, consumedAt: null, createdAt: "2026-01-01T10:00:00.000Z" },
  ];
  const shots = [
    { screenId: "home", capturedAt: "2026-01-02T10:00:00.000Z" },
    { screenId: "list", capturedAt: "2026-01-02T10:00:00.000Z" },
  ];
  assert.deepEqual(undrainedByCause(comments, shots), { recaptured: ["c1"], inherited: ["c4", "c5"] });
});
