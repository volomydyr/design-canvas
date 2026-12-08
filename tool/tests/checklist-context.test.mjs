/**
 * Tests for how an important canvas action's checklist reaches the agent: as added context, never as a refusal, once per kind of
 * action in a session, and once more after each compaction of the conversation.
 *
 *   node --test tool/tests/checklist-context.test.mjs
 *
 * What these tests prove:
 *   - The first round in a session runs, with the round checklist as context beside the context the hook already gives; the same
 *     kind again gives no checklist, in the same turn and after a new message from the person.
 *   - Each kind of action is shown once on its own; a command of several shows each kind not yet shown, once.
 *   - After a compaction (the transcript's compact boundary line, manual or auto) every kind is shown once more; a line that only
 *     quotes the words "compact_boundary" is no compaction. A boundary far back in a long transcript is still found.
 *   - The first edit of a canvas file runs with the declaration checklist as context; the same edit again carries nothing.
 *   - Another session on the same transcript is shown its own checklists.
 *   - It fails open: a record it cannot keep, or no readable transcript, hands the checklist as context every time.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { scratchSkill } from "./skill-tools.mjs";

const SKILL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const ACTIONS = path.join(SKILL, "references", "actions");
const HOOK = path.join(SKILL, "tool", "hook.mjs");

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-checklist-context-")));
  made.push(dir);
  return dir;
};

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
const count = (out) => (out.additionalContext ?? "").match(HEADER)?.length ?? 0;

/* A session's transcript: the skill loaded, the person's message, tool calls and their results, compactions. */
/* The load names the skill folder whose hook runs: a load counts for that copy only (reminders.mjs). */
const loadOf = (base) => ({ type: "user", isMeta: true, message: { content: [{ type: "text", text: `Base directory for this skill: ${base}` }] } });
const LOADED = loadOf(SKILL);
const said = (uuid, text = "work the notes on the canvas") => ({ type: "user", uuid, message: { role: "user", content: text } });
const toolTurn = (id) => [
  { type: "assistant", uuid: `a-${id}`, message: { role: "assistant", content: [{ type: "tool_use", id, name: "Bash", input: { command: "ls" } }] } },
  { type: "user", uuid: `r-${id}`, message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] } },
];
/* The two lines Claude Code writes at a compaction, in the shape of a real transcript: the boundary, then the summary. */
const compacted = (uuid, trigger = "manual") => [
  { parentUuid: null, logicalParentUuid: "x", isSidechain: false, type: "system", subtype: "compact_boundary", content: "Conversation compacted", level: "info", compactMetadata: { trigger, preTokens: 1000, postTokens: 100 }, uuid, timestamp: "2026-11-12T11:17:10.933Z", sessionId: "s1" },
  { parentUuid: uuid, type: "user", isCompactSummary: true, uuid: `sum-${uuid}`, message: { role: "user", content: "This session is being continued from a previous conversation that ran out of context." } },
];
function transcript(dir, entries) {
  const file = path.join(dir, "session.jsonl");
  writeFileSync(file, entries.map((one) => JSON.stringify(one)).join("\n") + "\n");
  return file;
}
const append = (file, entries) => writeFileSync(file, readFileSync(file, "utf8") + entries.map((one) => JSON.stringify(one)).join("\n") + "\n");
const bashEvent = (command, file, extra = {}) => ({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, transcript_path: file, session_id: "s1", ...extra });

/* A project with a canvas folder and nothing else, the hook run from the skill itself. */
function plainProject() {
  const root = scratch();
  write(root, "design-canvas/project/canvases/tasks.ts", 'export const tasks = { slug: "tasks", flows: [] };\n');
  write(root, "app/tasks/page.tsx", "export default function Page() {\n  return null;\n}\n");
  return root;
}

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
  return { dir, des, hookFile: path.join(tools, "hook.mjs") };
}

const ROUND = "node design-canvas/round.mjs --canvas tasks --only a > /dev/null 2>&1 &";
const DRAIN = "node design-canvas/drain.mjs --canvas tasks --ids c1 --shown-on c1:a";
const SNAP = "node design-canvas/snap.mjs --routes /tasks";

test("a round's first run in a session goes through with its checklist as context, beside the context the hook already gives", () => {
  const { dir, des, hookFile } = behindProject();
  const file = transcript(dir, [loadOf(path.join(dir, "skill")), said("u1"), ...toolTurn("t1")]);
  const command = "node design-canvas/round.mjs --canvas one --only a > /dev/null 2>&1 &";
  const first = answer(hookFile, des, bashEvent(command, file));
  assert.equal(first.hookEventName, "PreToolUse");
  assert.equal(first.permissionDecision, undefined, "never a refusal");
  assert.equal(first.permissionDecisionReason, undefined);
  assert.match(first.additionalContext, /base of exploration "tasks" on one moved/, "the context the hook already gave");
  assert.match(first.additionalContext, header("round.md"));
  assert.ok(first.additionalContext.includes(checklist("round.md")), "the whole checklist, as the file says it");
  assert.equal(count(first), 1);
  assert.doesNotMatch(first.additionalContext, /again to go ahead/, "nothing to repeat");
  /* The base moved with the first run, so the same command again carries nothing. */
  assert.deepEqual(answer(hookFile, des, bashEvent(command, file)), {}, "the same kind again: no checklist");
});

test("a kind shown once is not shown again in a later turn of the same session", () => {
  const root = plainProject();
  const file = transcript(root, [LOADED, said("u1"), ...toolTurn("t1")]);
  assert.equal(count(answer(HOOK, root, bashEvent(DRAIN, file))), 1);
  assert.deepEqual(answer(HOOK, root, bashEvent(DRAIN, file)), {});
  append(file, [said("u2", "now the next one"), ...toolTurn("t2")]);
  assert.deepEqual(answer(HOOK, root, bashEvent(DRAIN, file)), {}, "a new message from the person does not show it again");
  /* Another session on the same transcript is shown its own. */
  const other = answer(HOOK, root, bashEvent(DRAIN, file, { session_id: "s2" }));
  assert.equal(other.permissionDecision, undefined);
  assert.match(other.additionalContext, header("drain.md"));
});

test("each kind is shown once on its own; a command of several shows each kind not yet shown, once", () => {
  const root = plainProject();
  const file = transcript(root, [LOADED, said("u1")]);
  assert.match(answer(HOOK, root, bashEvent(ROUND, file)).additionalContext, header("round.md"));
  const other = answer(HOOK, root, bashEvent(DRAIN, file));
  assert.equal(other.permissionDecision, undefined);
  assert.match(other.additionalContext, header("drain.md"));
  assert.doesNotMatch(other.additionalContext, header("round.md"));
  const all = answer(HOOK, root, bashEvent(`${DRAIN} && ${SNAP} && ${ROUND}`, file));
  assert.equal(all.permissionDecision, undefined);
  assert.equal(count(all), 1, "only snap's checklist");
  assert.match(all.additionalContext, header("snap.md"));
  assert.deepEqual(answer(HOOK, root, bashEvent(`${DRAIN} && ${SNAP} && ${ROUND}`, file)), {}, "all shown: nothing more");

  const fresh = plainProject();
  const many = answer(HOOK, fresh, bashEvent(`${DRAIN} && node design-canvas/capture.mjs --canvas tasks && ${ROUND}`, transcript(fresh, [LOADED, said("u1")])));
  assert.equal(many.permissionDecision, undefined);
  assert.equal(count(many), 2, "drain and round, each once");
});

test("after each compaction every kind is shown once more", () => {
  const root = plainProject();
  const file = transcript(root, [LOADED, said("u1"), ...toolTurn("t1")]);
  assert.equal(count(answer(HOOK, root, bashEvent(ROUND, file))), 1);
  assert.equal(count(answer(HOOK, root, bashEvent(DRAIN, file))), 1);
  assert.deepEqual(answer(HOOK, root, bashEvent(ROUND, file)), {});
  append(file, [...compacted("b1"), LOADED, said("u2"), ...toolTurn("t2")]);
  const round = answer(HOOK, root, bashEvent(ROUND, file));
  assert.equal(round.permissionDecision, undefined);
  assert.match(round.additionalContext, header("round.md"), "shown again after the compaction");
  assert.deepEqual(answer(HOOK, root, bashEvent(ROUND, file)), {}, "and once only");
  assert.match(answer(HOOK, root, bashEvent(DRAIN, file)).additionalContext, header("drain.md"), "each kind again");
  append(file, [...toolTurn("t3"), ...compacted("b2", "auto"), LOADED, ...toolTurn("t4")]);
  assert.match(answer(HOOK, root, bashEvent(ROUND, file)).additionalContext, header("round.md"), "an automatic compaction counts too");
});

test("a line that only quotes the boundary's words is no compaction", () => {
  const root = plainProject();
  const file = transcript(root, [LOADED, said("u1")]);
  assert.equal(count(answer(HOOK, root, bashEvent(ROUND, file))), 1);
  const quoted = { type: "user", uuid: "q1", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "g1", content: '{"type":"system","subtype":"compact_boundary","uuid":"fake"}' }] } };
  const typed = said("u2", 'what is "compact_boundary" in a transcript?');
  append(file, [quoted, typed]);
  assert.deepEqual(answer(HOOK, root, bashEvent(ROUND, file)), {});
});

test("a compaction far back in a long transcript is still found", () => {
  const root = plainProject();
  const file = transcript(root, [LOADED, said("u1")]);
  assert.equal(count(answer(HOOK, root, bashEvent(ROUND, file))), 1);
  /* More than the eight megabytes read at a time follow the boundary: pictures fill a long session's transcript. */
  const filler = { type: "user", uuid: "f", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "p", content: "x".repeat(1024 * 1024) }] } };
  append(file, [...compacted("far"), LOADED, ...Array(9).fill(filler)]);
  assert.match(answer(HOOK, root, bashEvent(ROUND, file)).additionalContext, header("round.md"));
  assert.deepEqual(answer(HOOK, root, bashEvent(ROUND, file)), {});
});

test("the first edit of a canvas file runs with the declaration checklist as context; the same edit again carries nothing", () => {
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
  assert.equal(first.hookEventName, "PreToolUse");
  assert.match(first.additionalContext, header("declaration.md"));
  assert.ok(first.additionalContext.includes(checklist("declaration.md")));
  assert.deepEqual(answer(HOOK, root, edit), {});
  const map = { ...edit, tool_name: "Write", tool_input: { file_path: path.join(root, "design-canvas/project/explore/tasks/map.json"), content: "{}\n" } };
  const mapped = answer(HOOK, root, map);
  assert.equal(mapped.permissionDecision, undefined);
  assert.match(mapped.additionalContext, header("question-map.md"), "a map is its own kind");
});

test("it fails open: a record it cannot keep, or no readable transcript, hands the checklist as context every time", () => {
  const root = plainProject();
  const file = transcript(root, [LOADED, said("u1")]);
  mkdirSync(path.join(root, "design-canvas/rounds/checklists-shown.json"), { recursive: true });
  for (let at = 0; at < 2; at += 1) {
    const out = answer(HOOK, root, bashEvent(ROUND, file));
    assert.equal(out.permissionDecision, undefined);
    assert.match(out.additionalContext, header("round.md"));
  }
  const bare = plainProject();
  for (const event of [bashEvent(ROUND, undefined), bashEvent(ROUND, path.join(bare, "missing.jsonl"))]) {
    for (let at = 0; at < 2; at += 1) {
      const out = answer(HOOK, bare, event);
      assert.equal(out.permissionDecision, undefined);
      assert.match(out.additionalContext, header("round.md"));
    }
  }
});
