/**
 * The hook's skill check holds for a skill folder of any name, and only for the copy whose hook is running.
 *
 *   node --test tool/tests/skill-loaded-anywhere.test.mjs
 *
 * A session counts as having loaded the skill when its transcript shows the load Claude Code writes (the skill's text, opening
 * with "Base directory for this skill: <folder>") for the folder this hook lives in, symlinks resolved, or Reads of that
 * folder's SKILL.md whose results reach its last line (the hook judges those across the transcript; skill-read-rule.test.mjs
 * covers them in detail). The folder's name decides nothing. Each case runs a real copy of the skill's tools from where an
 * install puts them, with the transcript records Claude Code writes for a Skill call:
 *
 *   - a GitHub install, under Claude Code's plugin cache (a folder named by its commit)
 *   - a marketplace folder
 *   - a local folder named anything, added as a marketplace (the new-user run's folder was named "skill")
 *   - a symlinked skill folder, the load naming the link and the hook running from the real folder
 *   - two installed copies at once: a load of the other copy does not count for this hook, and the refusal names this copy's
 *     SKILL.md, which a full Read of loads
 *   - a session that did not load the skill: refused, with the same line as before
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { OWN_SKILL, SKILL_LINE, skillLoadedIn } from "../reminders.mjs";
import { scratchSkill } from "./skill-tools.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-skill-anywhere-")));
  made.push(dir);
  return dir;
};

/** A copy of the skill (tools, scripts, SKILL.md) moved to `where`, as an install would put it. Returns the folder. */
function copyAt(dir, where) {
  const built = path.dirname(scratchSkill(path.join(dir, `build-${made.length}-${Math.random().toString(36).slice(2, 8)}`)));
  mkdirSync(path.dirname(where), { recursive: true });
  renameSync(built, where);
  return where;
}

/** A project with a canvas folder, which is what the hook serves. */
function project(dir, name) {
  const root = path.join(dir, name);
  mkdirSync(path.join(root, "design-canvas"), { recursive: true });
  return root;
}

/** The records Claude Code writes for a Skill call that loads the skill from `base` (the new-user run's transcript, trimmed). */
const skillCall = (base, name = "design-canvas:design-canvas") =>
  [
    { type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "toolu_1", name: "Skill", input: { skill: name } }] } },
    { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: `Launching skill: ${name}` }] }, toolUseResult: { success: true, commandName: name } },
    {
      type: "user",
      isMeta: true,
      message: { role: "user", content: [{ type: "text", text: `Base directory for this skill: ${base}\n\n# Design canvas\n\nA canvas that imports the prototype.` }] },
    },
  ]
    .map((one) => JSON.stringify(one))
    .join("\n");
/** The refusal a copy at `skill` gives a session that did not load it: the usual line, naming that copy's own SKILL.md. */
const refusalOf = (skill) => `design-canvas: refused. ${SKILL_LINE.replace(path.join(OWN_SKILL, "SKILL.md"), path.join(skill, "SKILL.md"))}`;

/** A Read of a whole SKILL.md and its result, the lines numbered as the reading tool returns them. */
const wholeRead = (file, id = "toolu_2") => {
  const count = readFileSync(file, "utf8").replace(/\n$/, "").split("\n").length;
  const body = Array.from({ length: count }, (_, at) => `${String(at + 1).padStart(6)}\tline ${at + 1}`).join("\n");
  return [
    JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name: "Read", input: { file_path: file } }] } }),
    JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: body }] } }),
  ].join("\n");
};
const said = (text) => JSON.stringify({ type: "user", message: { role: "user", content: text } });

function transcript(dir, ...lines) {
  const file = path.join(dir, `session-${Math.random().toString(36).slice(2, 10)}.jsonl`);
  writeFileSync(file, `${lines.join("\n")}\n`);
  return file;
}

/** The hook of the skill at `skill`, as the installer's entry runs it, on a snap command of that skill. */
function hookOf(skill, root, file, { command = `node ${path.join(skill, "tool", "snap.mjs")} > /dev/null 2>&1 &` } = {}) {
  const input = { hook_event_name: "PreToolUse", tool_name: "Bash", transcript_path: file, tool_input: { command } };
  const run = spawnSync(process.execPath, [path.join(skill, "tool", "hook.mjs"), "--project", root], { input: JSON.stringify(input), encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const out = run.stdout ? JSON.parse(run.stdout).hookSpecificOutput : {};
  return { denied: out.permissionDecision === "deny", reason: out.permissionDecisionReason ?? "" };
}

/* ------------------------------------------------------------------ the words alone */

test("a load counts by the folder it names, resolved, never by the folder's name", () => {
  const dir = scratch();
  const own = path.join(dir, "skill");
  mkdirSync(own);
  writeFileSync(path.join(own, "SKILL.md"), "# x\n");
  const link = path.join(dir, "link-named-anything");
  symlinkSync(own, link);
  const other = path.join(dir, "design-canvas");
  mkdirSync(other);
  const text = (base) => JSON.stringify({ type: "text", text: `Base directory for this skill: ${base}\n\n# Design canvas` });
  assert.ok(skillLoadedIn(text(own), own), "a folder named skill");
  assert.ok(skillLoadedIn(text(`${own}/`), own), "with a trailing slash");
  assert.ok(skillLoadedIn(text(link), own), "through a symlink");
  assert.ok(!skillLoadedIn(text(other), own), "another copy, though it is named design-canvas");
  /* A Read alone is no load in the words: the hook counts Reads by the lines their results return (skill-read-rule.test.mjs). */
  assert.ok(!skillLoadedIn(`{"name":"Read","input":{"file_path":"${path.join(own, "SKILL.md")}"}}`, own), "a Read without its result");
  assert.ok(!skillLoadedIn(`{"name":"Read","input":{"file_path":"${path.join(other, "SKILL.md")}"}}`, own), "a Read of another copy's");
  assert.ok(!skillLoadedIn(`{"name":"Read","input":{"file_path":"${path.join(own, "SKILL.md")}","offset":40,"limit":20}}`, own), "a few lines are no load");
});

/* ------------------------------------------------------------------ the hook, from where installs put it */

const PLACES = [
  ["a GitHub install under the plugin cache", "home/.claude/plugins/cache/design-canvas/design-canvas/4f1c2a9b7e30"],
  ["a marketplace folder", "home/.claude/plugins/marketplaces/design-canvas"],
  ["a local folder with any name", "work/skill"],
  ["a local folder named after nothing of the skill", "src/canvas-kit-clone"],
];

for (const [label, rel] of PLACES) {
  test(`${label}: the session's load of that folder lets its canvas commands through`, () => {
    const dir = scratch();
    const skill = copyAt(dir, path.join(dir, rel));
    const root = project(dir, "app");
    const { denied, reason } = hookOf(skill, root, transcript(dir, said("Put this product on a design canvas."), skillCall(skill)));
    assert.equal(denied, false, reason);
    /* The same session before the load is refused, with the line it always had. */
    const before = hookOf(skill, root, transcript(dir, said("Put this product on a design canvas.")));
    assert.equal(before.denied, true);
    assert.equal(before.reason, refusalOf(skill));
  });
}

test("a symlinked skill folder: the load names the link, the hook runs from the real folder", () => {
  const dir = scratch();
  const real = copyAt(dir, path.join(dir, "code", "canvas-source"));
  const link = path.join(dir, "home", ".claude", "skills", "design-canvas");
  mkdirSync(path.dirname(link), { recursive: true });
  symlinkSync(real, link);
  const root = project(dir, "app");
  /* Claude Code names the folder the skill was found in; the installer wrote the hook entry by the real path. */
  const { denied, reason } = hookOf(real, root, transcript(dir, skillCall(link, "design-canvas")));
  assert.equal(denied, false, reason);
  /* A link of another name works the same. */
  const other = path.join(dir, "home", ".claude", "skills", "kit");
  symlinkSync(real, other);
  assert.equal(hookOf(real, root, transcript(dir, skillCall(other, "kit"))).denied, false);
});

test("two installed copies: only a load of the copy whose hook runs counts, and the refusal names that copy's SKILL.md", () => {
  const dir = scratch();
  const mine = copyAt(dir, path.join(dir, "home/.claude/plugins/cache/design-canvas/design-canvas/aaaaaaaaaaaa"));
  const other = copyAt(dir, path.join(dir, "home/.claude/skills/design-canvas"));
  const root = project(dir, "app");
  const loadedOther = transcript(dir, skillCall(other, "design-canvas"));
  const refused = hookOf(mine, root, loadedOther);
  assert.equal(refused.denied, true, "a load of the other copy is not a load of this one");
  assert.match(refused.reason, /^design-canvas: refused\. This session loaded the design-canvas skill from another folder/);
  assert.ok(refused.reason.includes(other) && refused.reason.includes(path.join(mine, "SKILL.md")), refused.reason);
  /* The other copy's own hook lets the same session through. */
  assert.equal(hookOf(other, root, loadedOther, { command: `node ${path.join(other, "tool", "snap.mjs")} > /dev/null 2>&1 &` }).denied, false);
  /* Reading this copy's SKILL.md in full, as the refusal says, is a load of this copy. */
  const thenRead = transcript(dir, skillCall(other, "design-canvas"), wholeRead(path.join(mine, "SKILL.md")));
  assert.equal(hookOf(mine, root, thenRead).denied, false);
  /* Another skill's load is no copy of this one: the session is refused with the line it always had. */
  const elsewhere = path.join(dir, "home/.claude/skills/another-skill");
  mkdirSync(elsewhere, { recursive: true });
  const another = hookOf(mine, root, transcript(dir, skillCall(elsewhere, "another-skill")));
  assert.equal(another.denied, true);
  assert.equal(another.reason, refusalOf(mine));
  /* Both loaded: each hook finds its own. */
  const both = transcript(dir, skillCall(mine), skillCall(other, "design-canvas"));
  assert.equal(hookOf(mine, root, both).denied, false);
  assert.equal(hookOf(other, root, both, { command: `node ${path.join(other, "tool", "snap.mjs")} > /dev/null 2>&1 &` }).denied, false);
});

test("a session that really did not load the skill is refused with the same line, whatever the folder is named", () => {
  const dir = scratch();
  const skill = copyAt(dir, path.join(dir, "work", "skill"));
  const root = project(dir, "app");
  const lines = [
    said("Put this product on a design canvas."),
    /* A Skill call that failed writes no base directory line. */
    JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "toolu_9", name: "Skill", input: { skill: "design-canvas" } }] } }),
    JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_9", content: "Unknown skill: design-canvas", is_error: true }] } }),
    /* The folder named in a command or a few lines of the file are no load. */
    JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "toolu_3", name: "Bash", input: { command: `ls ${skill}` } }] } }),
    JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "toolu_4", name: "Read", input: { file_path: path.join(skill, "SKILL.md"), limit: 30 } }] } }),
  ];
  const { denied, reason } = hookOf(skill, root, transcript(dir, ...lines));
  assert.equal(denied, true);
  assert.equal(reason, refusalOf(skill));
});
