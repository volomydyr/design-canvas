/**
 * Tests for the action checklists: the first run of each kind of important canvas action in a session gets that action's short
 * checklist (`references/actions/<action>.md`) from the hook as context, and goes through; it is never refused.
 *
 *   node --test tool/tests/action-checklists.test.mjs
 *
 * What these tests prove:
 *   - Each important action is recognized from its shell command (a round or capture, snap, an exploration round, drain marking
 *     or answering, explore-map's round, removal and fold-in steps, the team page) or from the file an edit writes (a canvas
 *     file or the canvases list, a question map, an option file); read-only runs (--list, --print, --check, --plan, --dry-run)
 *     and every other command or file are not.
 *   - Every checklist file exists, is 15 to 40 lines, names the SKILL.md section it comes from, and carries no em or en dash.
 *   - The hook hands a round's first run in a session the round checklist as context, beside the context it already gives, and
 *     never refuses it; the same command again carries no checklist; a new message from the person shows nothing again,
 *     another session is shown its own; each kind of action is shown once on its own, and a command of several shows each
 *     kind not yet shown, once; the first edit of a canvas file gets the declaration checklist. (Compactions:
 *     checklist-context.test.mjs.)
 *   - A refusal that exists already wins. It fails open: a broken file, a record it cannot keep or no readable turn hands the
 *     checklist as context and never stops the action. Unrelated commands, edits and read-only runs carry nothing.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { ACTION_CHECKLISTS, actionsForEdit, actionsInCommand } from "../reminders.mjs";
import { scratchSkill } from "./skill-tools.mjs";

const SKILL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const ACTIONS = path.join(SKILL, "references", "actions");
const HOOK = path.join(SKILL, "tool", "hook.mjs");

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-checklists-")));
  made.push(dir);
  return dir;
};

/* ------------------------------------------------------------------ detection */

const T = "node /home/x/.claude/skills/design-canvas/tool";

test("each important command is recognized as its action", () => {
  const cases = [
    [`${T}/round.mjs --canvas tasks --only a,b --drain c1 --shown-on c1:a`, ["round"]],
    ["node design-canvas/capture.mjs --canvas tasks --only a 2>&1 | tail -8", ["round"]],
    [`cd /p && ${T}/capture.mjs --canvas tasks`, ["round"]],
    [`${T}/snap.mjs --routes /tasks,/tasks/7`, ["snap"]],
    [`${T}/snap.mjs`, ["snap"]],
    [`${T}/snap.mjs --explore tasks --drain c4 --shown-on c4:tasks-start-1`, ["explore-round"]],
    [`${T}/explore-round.mjs --canvas tasks`, ["explore-round"]],
    [`${T}/drain.mjs --canvas tasks --ids c40,c41 --shown-on c40:a,c41:b+c`, ["drain"]],
    [`${T}/drain.mjs --canvas tasks --ids c32 --question-file q.txt --answer-file a.txt`, ["drain"]],
    [`${T}/drain.mjs --canvas tasks --all`, ["drain"]],
    [`${T}/explore-map.mjs --canvas tasks --next-round start --keep 2 --options 3`, ["explore-map"]],
    [`${T}/explore-map.mjs --canvas tasks --remove start`, ["explore-map"]],
    [`${T}/explore-map.mjs --canvas tasks --remove-frame tasks-start-2`, ["explore-map"]],
    [`${T}/explore-map.mjs --canvas tasks --done`, ["explore-done"]],
    [`${T}/explore-map.mjs --canvas tasks --retire --remove-canvas`, ["explore-done"]],
    [`${T}/review-build.mjs --canvas tasks --view flows --live review.json`, ["review-build"]],
    ['node "${CLAUDE_SKILL_DIR}/tool/round.mjs" --canvas tasks', ["round"]],
    ["node $CLAUDE_SKILL_DIR/tool/drain.mjs --canvas tasks --ids c1 --shown-on c1:a", ["drain"]],
  ];
  for (const [command, expected] of cases) assert.deepEqual(actionsInCommand(command), expected, command);
});

test("a command naming several actions names each once, in order", () => {
  assert.deepEqual(
    actionsInCommand(`${T}/drain.mjs --canvas s --ids c1 --shown-on c1:a && ${T}/round.mjs --canvas s --only a && ${T}/capture.mjs --canvas s`),
    ["drain", "round"],
  );
  assert.deepEqual(actionsInCommand(`${T}/explore-map.mjs --canvas s --done; ${T}/explore-map.mjs --canvas s --retire`), ["explore-done"]);
});

test("read-only runs and other commands carry no checklist", () => {
  for (const quiet of [
    `${T}/drain.mjs --canvas tasks --list`,
    `${T}/drain.mjs --canvas tasks`,
    `${T}/drain.mjs --canvas tasks --orphans`,
    `${T}/explore-map.mjs --canvas tasks --print`,
    `${T}/explore-map.mjs --canvas tasks --check`,
    `${T}/capture.mjs --canvas tasks --plan`,
    `${T}/round.mjs --canvas tasks --plan`,
    `${T}/explore-round.mjs --canvas tasks --check`,
    `${T}/snap.mjs --dry-run`,
    `${T}/check-canvas.mjs --canvas tasks`,
    `${T}/capture-run.mjs --canvas tasks`,
    `${T}/serve.mjs`,
    "grep -n round design-canvas/round.mjs",
    "sed -n 1,40p /home/x/.claude/skills/design-canvas/tool/snap.mjs",
    "git status",
    "npm test",
  ])
    assert.deepEqual(actionsInCommand(quiet), [], quiet);
  /* A read-only flag counts only for its own command. */
  assert.deepEqual(actionsInCommand(`${T}/drain.mjs --canvas s --list; ${T}/round.mjs --canvas s --only a`), ["round"]);
});

test("an edit is recognized by the file it writes", () => {
  const cases = [
    ["design-canvas/project/canvases/tasks.ts", ["declaration"]],
    ["design-canvas/project/flows.ts", ["declaration"]],
    ["design-canvas/project/explore/tasks/map.json", ["question-map"]],
    ["design-canvas/project/explore/tasks/start/1-header-button.tsx", ["option"]],
    ["design-canvas/project/explore/tasks/start/inside.tsx", ["option"]],
    ["app/tasks/page.tsx", []],
    ["design-canvas/project/states.ts", []],
    ["design-canvas/generated/tasks.json", []],
    ["design-canvas/comments/tasks.json", []],
    ["design-canvas/project/canvases/nested/tasks.ts", []],
    ["", []],
  ];
  for (const [rel, expected] of cases) assert.deepEqual(actionsForEdit(rel), expected, rel);
  assert.deepEqual(actionsForEdit(null), []);
});

/* ------------------------------------------------------------------ the checklist files */

test("every checklist exists, is 15 to 40 lines, names its SKILL.md section and has no em or en dash", () => {
  const skill = readFileSync(path.join(SKILL, "SKILL.md"), "utf8");
  const headings = new Set([...skill.matchAll(/^#{2,3} (.+)$/gm)].map((one) => one[1].trim()));
  const files = Object.values(ACTION_CHECKLISTS);
  assert.deepEqual(new Set(files), new Set(readdirSync(ACTIONS).filter((one) => one.endsWith(".md"))), "one file per action, no other");
  for (const file of files) {
    const text = readFileSync(path.join(ACTIONS, file), "utf8");
    const lines = text.trimEnd().split("\n");
    assert.ok(lines.length >= 15 && lines.length <= 40, `${file} has ${lines.length} lines`);
    const cited = [...lines.slice(0, 3).join("\n").matchAll(/SKILL\.md, "([^"]+)"/g)].map((one) => one[1]);
    assert.ok(cited.length > 0, `${file} names the SKILL.md section it comes from`);
    for (const heading of cited) assert.ok(headings.has(heading), `${file} cites "${heading}", a SKILL.md heading`);
    assert.doesNotMatch(text, /[\u2013\u2014]/, `${file} has no em or en dash`);
  }
});

/* ------------------------------------------------------------------ the hook */

const ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", ["-c", "commit.gpgsign=false", ...args], { cwd, env: ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const write = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};
const answer = (hookFile, root, event) => {
  const out = spawnSync(process.execPath, [hookFile, "--project", root], { cwd: root, env: ENV, encoding: "utf8", input: JSON.stringify(event) });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout === "" ? {} : JSON.parse(out.stdout).hookSpecificOutput;
};
const checklist = (file) => readFileSync(path.join(ACTIONS, file), "utf8").trim();
const header = (file) => new RegExp(`^design-canvas checklist for this action \\(references/actions/${file.replace(".", "\\.")}\\)`, "m");
const HEADER = /design-canvas checklist for this action/g;

/* A session's transcript: the skill loaded, then the person's message (one turn), then a tool call and its result. */
/* The load names the skill folder whose hook runs: a load counts for that copy only (reminders.mjs). */
const loadOf = (base) => ({ type: "user", isMeta: true, message: { content: [{ type: "text", text: `Base directory for this skill: ${base}` }] } });
const LOADED = loadOf(SKILL);
const said = (uuid, text = "work the notes on the canvas") => ({ type: "user", uuid, message: { role: "user", content: text } });
const toolTurn = (id) => [
  { type: "assistant", uuid: `a-${id}`, message: { role: "assistant", content: [{ type: "tool_use", id, name: "Bash", input: { command: "ls" } }] } },
  { type: "user", uuid: `r-${id}`, message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] } },
];
function transcript(dir, entries) {
  const file = path.join(dir, "session.jsonl");
  writeFileSync(file, entries.map((one) => JSON.stringify(one)).join("\n") + "\n");
  return file;
}
const append = (file, entries) => writeFileSync(file, readFileSync(file, "utf8") + entries.map((one) => JSON.stringify(one)).join("\n") + "\n");
const bashEvent = (command, file, extra = {}) => ({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, transcript_path: file, session_id: "s1", ...extra });

/**
 * A designer's clone whose exploration base is behind the developers' pushed commit, so the hook already has context to give
 * before a round (the base moved); the tools run from a scratch copy of the skill that holds its references.
 */
function behindProject() {
  const dir = scratch();
  git(dir, "init", "-q", "--bare", "-b", "main", "remote.git");
  const dev = path.join(dir, "developer");
  write(dev, "app/tasks/page.tsx", "export default function Page() {\n  return null;\n}\n");
  git(dev, "init", "-q", "-b", "main");
  git(dev, "add", "-A");
  git(dev, "commit", "-qm", "project");
  git(dev, "remote", "add", "origin", "../remote.git");
  git(dev, "push", "-q", "-u", "origin", "main");
  git(dir, "clone", "-q", "remote.git", "designer");
  const des = path.join(dir, "designer");
  const tools = scratchSkill(dir);
  cpSync(path.join(SKILL, "references"), path.join(dir, "skill", "references"), { recursive: true });
  write(des, ".git/info/exclude", "/design-canvas/\n");
  const base = git(des, "rev-parse", "HEAD");
  write(des, "design-canvas/shots/one/manifest.json", JSON.stringify({ shots: [], bases: { tasks: { exploration: "tasks", mode: "real-code", original: "tasks-today", commit: base, files: ["app/tasks/page.tsx"] } } }));
  write(dev, "app/tasks/page.tsx", "export default function Page() {\n  return 1;\n}\n");
  git(dev, "commit", "-qam", "change the page");
  git(dev, "push", "-q");
  git(des, "pull", "-q", "origin", "main");
  return { dir, des, tools, hookFile: path.join(tools, "hook.mjs") };
}

/* A project with a canvas folder and nothing else, the hook run from the skill itself. */
function plainProject() {
  const root = scratch();
  write(root, "design-canvas/project/canvases/tasks.ts", 'export const tasks = { slug: "tasks", flows: [] };\n');
  write(root, "app/tasks/page.tsx", "export default function Page() {\n  return null;\n}\n");
  return root;
}

test("a round's first run goes through with its checklist as context, beside the context the hook gives; the same command again carries none", () => {
  const { dir, des, hookFile } = behindProject();
  const file = transcript(dir, [loadOf(path.join(dir, "skill")), said("u1"), ...toolTurn("t1")]);
  const command = "node design-canvas/round.mjs --canvas one --only a > /dev/null 2>&1 &";
  const first = answer(hookFile, des, bashEvent(command, file));
  assert.equal(first.hookEventName, "PreToolUse");
  assert.equal(first.permissionDecision, undefined, "never a refusal");
  assert.match(first.additionalContext, header("round.md"));
  assert.ok(first.additionalContext.includes(checklist("round.md")), "the whole checklist, as the file says it");
  assert.match(first.additionalContext, /base of exploration "tasks" on one moved/, "beside the context the hook already gives");
  assert.equal(first.additionalContext.match(HEADER).length, 1);
  const second = answer(hookFile, des, bashEvent(command, file));
  assert.equal(second.permissionDecision, undefined, "the same command again goes through");
  assert.equal(second.additionalContext, undefined, "the base moved with the first run");
  assert.doesNotMatch(second.additionalContext ?? "", HEADER, "and no checklist again");
  append(file, toolTurn("t2"));
  assert.equal(answer(hookFile, des, bashEvent(command, file)).permissionDecision, undefined, "later in the same turn too");
});

test("a new message from the person shows no kind again; another session is shown its own", () => {
  const root = plainProject();
  const file = transcript(root, [LOADED, said("u1"), ...toolTurn("t1")]);
  const command = "node design-canvas/drain.mjs --canvas tasks --ids c1 --shown-on c1:a";
  assert.match(answer(HOOK, root, bashEvent(command, file)).additionalContext, header("drain.md"));
  assert.deepEqual(answer(HOOK, root, bashEvent(command, file)), {});
  append(file, [said("u2", "now the next one"), ...toolTurn("t2")]);
  const next = answer(HOOK, root, bashEvent(command, file));
  assert.deepEqual(next, {}, "a new message is no compaction");
  /* Another session on the same transcript is shown its own. */
  assert.match(answer(HOOK, root, bashEvent(command, file, { session_id: "s2" })).additionalContext, header("drain.md"));
});

test("each kind of action is shown once on its own; a command of several shows each not yet shown, once", () => {
  const root = plainProject();
  const file = transcript(root, [LOADED, said("u1")]);
  const round = "node design-canvas/round.mjs --canvas tasks --only a > /dev/null 2>&1 &";
  const drain = "node design-canvas/drain.mjs --canvas tasks --ids c1 --shown-on c1:a";
  const snap = "node design-canvas/snap.mjs --routes /tasks";
  assert.match(answer(HOOK, root, bashEvent(round, file)).additionalContext, header("round.md"));
  const other = answer(HOOK, root, bashEvent(drain, file));
  assert.equal(other.permissionDecision, undefined, "another kind is shown once too, never refused");
  assert.match(other.additionalContext, header("drain.md"));
  assert.doesNotMatch(other.additionalContext, header("round.md"));
  const both = answer(HOOK, root, bashEvent(`${drain} && ${snap} && ${round}`, file));
  assert.equal(both.permissionDecision, undefined, "snap is new in this session");
  assert.equal(both.additionalContext.match(HEADER).length, 1, "only snap's checklist");
  assert.match(both.additionalContext, header("snap.md"));
  assert.deepEqual(answer(HOOK, root, bashEvent(`${drain} && ${snap} && ${round}`, file)), {}, "all shown: it goes through");

  const fresh = plainProject();
  const many = answer(HOOK, fresh, bashEvent(`${drain} && node design-canvas/capture.mjs --canvas tasks && ${round}`, transcript(fresh, [LOADED, said("u1")])));
  assert.equal(many.additionalContext.match(HEADER).length, 2, "drain and round, each once");
});

test("the first edit of a canvas file goes through with the declaration checklist as context; the same edit again carries none", () => {
  const root = plainProject();
  const file = transcript(root, [LOADED, said("u1")]);
  const edit = {
    hook_event_name: "PreToolUse",
    tool_name: "Edit",
    tool_input: { file_path: path.join(root, "design-canvas/project/canvases/tasks.ts"), old_string: "flows: []", new_string: "flows: [], kinds: []" },
    transcript_path: file,
    session_id: "s1",
  };
  const first = answer(HOOK, root, edit);
  assert.equal(first.permissionDecision, undefined);
  assert.match(first.additionalContext, header("declaration.md"));
  assert.ok(first.additionalContext.includes(checklist("declaration.md")));
  assert.doesNotMatch(first.additionalContext, /again to go ahead/);
  assert.deepEqual(answer(HOOK, root, edit), {});
  const map = { ...edit, tool_name: "Write", tool_input: { file_path: path.join(root, "design-canvas/project/explore/tasks/map.json"), content: "{}\n" } };
  assert.match(answer(HOOK, root, map).additionalContext, header("question-map.md"), "a map is its own kind");
});

test("a refusal that exists already wins over the checklist", () => {
  const root = plainProject();
  const file = transcript(root, [said("u1", "recapture the canvas"), ...toolTurn("t1")]);
  const refused = answer(HOOK, root, bashEvent("node design-canvas/round.mjs --canvas tasks --only a > /dev/null 2>&1 &", file));
  assert.equal(refused.permissionDecision, "deny");
  assert.match(refused.permissionDecisionReason, /The design-canvas skill has not been loaded/);
  assert.doesNotMatch(refused.permissionDecisionReason, HEADER);
  /* That attempt showed no checklist, so the first one after the skill is loaded still gets it. */
  append(file, [LOADED]);
  assert.match(answer(HOOK, root, bashEvent("node design-canvas/round.mjs --canvas tasks --only a > /dev/null 2>&1 &", file)).additionalContext, header("round.md"));
});

test("it fails open: a broken hook file, a record it cannot keep, or no transcript never stops the action", () => {
  const { dir, des, tools, hookFile } = behindProject();
  const file = transcript(dir, [loadOf(path.dirname(tools)), said("u1")]);
  const command = "node design-canvas/round.mjs --canvas one --only a > /dev/null 2>&1 &";
  /* A record that cannot be written: the checklist goes along as context. */
  mkdirSync(path.join(des, "design-canvas/rounds/checklists-shown.json"), { recursive: true });
  const unkept = answer(hookFile, des, bashEvent(command, file));
  assert.equal(unkept.permissionDecision, undefined);
  assert.match(unkept.additionalContext, header("round.md"));
  rmSync(path.join(des, "design-canvas/rounds/checklists-shown.json"), { recursive: true });
  /* A broken reminders file: nothing stops. */
  writeFileSync(path.join(tools, "reminders.mjs"), "export const broken = ;\n");
  assert.equal(answer(hookFile, des, bashEvent(command, file)).permissionDecision, undefined);
  /* No transcript, or one with no message from the person: the checklist as context, never a refusal. */
  const root = plainProject();
  for (const event of [bashEvent(command, undefined), bashEvent(command, transcript(root, [LOADED]))]) {
    const out = answer(HOOK, root, event);
    assert.equal(out.permissionDecision, undefined);
    assert.match(out.additionalContext, header("round.md"));
  }
});

test("an unrelated command or edit, and a read-only run, carry nothing", () => {
  const root = plainProject();
  const file = transcript(root, [LOADED, said("u1")]);
  for (const command of ["ls", "npm test", "node design-canvas/drain.mjs --canvas tasks --list", "node design-canvas/explore-map.mjs --canvas tasks --print"])
    assert.deepEqual(answer(HOOK, root, bashEvent(command, file)), {}, command);
  const page = path.join(root, "app/tasks/page.tsx");
  assert.deepEqual(answer(HOOK, root, { hook_event_name: "PreToolUse", tool_name: "Edit", tool_input: { file_path: page, old_string: "null", new_string: "1" }, transcript_path: file, session_id: "s1" }), {});
  /* After an action, nothing is said about it. */
  const canvasFile = path.join(root, "design-canvas/project/canvases/tasks.ts");
  assert.deepEqual(answer(HOOK, root, { hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: canvasFile }, transcript_path: file, session_id: "s1" }), {});
  assert.doesNotMatch(JSON.stringify(answer(HOOK, root, { ...bashEvent("node design-canvas/round.mjs --canvas tasks", file), hook_event_name: "PostToolUse" })), HEADER);
});
