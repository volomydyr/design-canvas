/**
 * Tests for the skill check in `tool/hook.mjs` across compactions, as Claude Code runs the hook: the event on stdin, the answer on
 * stdout.
 *
 *   node --test tool/tests/reload-after-compact.test.mjs
 *
 * After a compaction Claude Code keeps only the start of a loaded skill (its restored copy is cut at 20,000 characters), so a load
 * counts only when it came after the transcript's last compact boundary line.
 *
 * What these tests prove:
 *   - A load before the last compaction is refused, in one line that says the session was compacted and the skill must be loaded
 *     again. A load after it passes: the Skill tool's own load, Claude Code's answer that the skill is already loaded, or a whole
 *     Read of SKILL.md.
 *   - The copy Claude Code restores right after the boundary, the request dumps it writes, and the compaction's summary are no load;
 *     neither is a bare mention of SKILL.md (a `wc -l`, a `sed`, a Read of a few lines) or a load quoted in a tool's result.
 *   - Without a compaction the check behaves as before: a load anywhere passes, a session that never loaded the skill is refused
 *     with the same line as before.
 *   - The remembered records never carry a load from before the last compaction across it, in the record's current form or the
 *     older one.
 *   - The check reads backward from the end and stops at the last compaction: the bytes before it are never read, and a refused
 *     transcript is read again only in what was added since.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
/* The skill folder this hook runs from: a load counts only when it names that folder (reminders.mjs). */
const SKILL_DIR = path.resolve(TOOL, "..");
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

function project() {
  const root = mkdtempSync(path.join(tmpdir(), "reload-after-compact-"));
  made.push(root);
  mkdirSync(path.join(root, "design-canvas", "project"), { recursive: true });
  return root;
}

const SNAP = `node ${path.join(TOOL, "snap.mjs")} --explore tasks > /dev/null 2>&1 &`;
function hook(root, transcript) {
  const input = { hook_event_name: "PreToolUse", tool_name: "Bash", transcript_path: transcript, session_id: "s1", tool_input: { command: SNAP } };
  const run = spawnSync(process.execPath, [path.join(TOOL, "hook.mjs"), "--project", root], { input: JSON.stringify(input), encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout ? JSON.parse(run.stdout).hookSpecificOutput : {};
}
const refusal = (out) => (out.permissionDecision === "deny" ? out.permissionDecisionReason : null);
const NEVER = /has not been loaded in this session/;
const COMPACTED = /compacted/;
const notLoaded = (out) => NEVER.test(refusal(out) ?? "");
const reloadAsked = (out) => {
  const reason = refusal(out) ?? "";
  return COMPACTED.test(reason) && /load it again/i.test(reason) && !reason.includes("\n");
};
const passes = (out) => refusal(out) === null;

/* Transcript records in the shapes Claude Code writes them. */
const SKILL_TEXT = `Base directory for this skill: ${SKILL_DIR}\n\n# Design canvas\n\nA canvas that imports the prototype.`;
const LOAD = [
  { type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "k1", name: "Skill", input: { skill: "design-canvas" } }] } },
  { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "k1", content: "Launching skill: design-canvas" }] } },
  { type: "user", isMeta: true, message: { role: "user", content: [{ type: "text", text: SKILL_TEXT }] } },
];
const RELOAD = [
  LOAD[0],
  LOAD[1],
  { type: "user", isMeta: true, message: { role: "user", content: "(Re-invocation of /design-canvas: the previously loaded copy was truncated by compaction; the full instructions follow.)" } },
  LOAD[2],
];
const ALREADY = { type: "user", isMeta: true, message: { role: "user", content: "Skill /design-canvas is already loaded above; instructions unchanged." } };
const said = (text) => ({ type: "user", message: { role: "user", content: text } });
const toolTurn = (id, name, input, result = "ok") => [
  { type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] } },
  { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: result }] } },
];
/* What Claude Code writes at a compaction: the boundary, the skill's restored copy (cut short), the request dump that carries it,
   and the summary. */
const compacted = (uuid) => [
  { parentUuid: null, isSidechain: false, type: "system", subtype: "compact_boundary", content: "Conversation compacted", level: "info", compactMetadata: { trigger: "manual" }, uuid },
  { type: "attachment", attachment: { type: "invoked_skills", skills: [{ name: "design-canvas", path: "userSettings:design-canvas", content: `${SKILL_TEXT}\n\n[... skill content truncated for compaction; use Read on the skill path if you need the full text]` }] } },
  { type: "api-request-blob", hash: uuid, message: { role: "user", content: [{ type: "text", text: `### Skill: design-canvas\n\n${SKILL_TEXT}` }] } },
  { type: "user", isCompactSummary: true, message: { role: "user", content: `This session is being continued. The skill was loaded: ${SKILL_TEXT}` } },
];
const lines = (entries) => entries.map((one) => `${JSON.stringify(one)}\n`).join("");
function transcript(root, entries, name = "session.jsonl") {
  const file = path.join(root, name);
  writeFileSync(file, lines(entries));
  return file;
}
const append = (file, entries) => appendFileSync(file, lines(entries));

test("a load before the last compaction is refused, in one line that asks for the skill to be loaded again", () => {
  const root = project();
  const file = transcript(root, [said("make a canvas"), ...LOAD, ...toolTurn("t1", "Bash", { command: "ls" }), ...compacted("b1"), said("go on")]);
  const out = hook(root, file);
  assert.ok(reloadAsked(out), JSON.stringify(out));
  assert.ok(!NEVER.test(refusal(out)), "not the line for a session that never loaded it");
  /* Two compactions, the load before both. */
  const twice = transcript(root, [...LOAD, ...compacted("b1"), ...toolTurn("t1", "Bash", { command: "ls" }), ...compacted("b2")], "twice.jsonl");
  assert.ok(reloadAsked(hook(root, twice)));
  /* Loaded between the two compactions, not after the last. */
  const between = transcript(root, [...LOAD, ...compacted("b1"), ...RELOAD, ...compacted("b2"), said("go on")], "between.jsonl");
  assert.ok(reloadAsked(hook(root, between)));
  /* A compacted session that never loaded the skill is told it was never loaded: there is nothing to load again. */
  const compactedNever = transcript(root, [said("hi"), compacted("b1")[0], compacted("b1")[3], said("go")], "compacted-never.jsonl");
  assert.ok(notLoaded(hook(root, compactedNever)));
});

test("a load after the last compaction passes: the Skill tool's load, the already-loaded answer, or a whole Read of SKILL.md", () => {
  const root = project();
  const reloaded = transcript(root, [...LOAD, ...compacted("b1"), said("go on"), ...RELOAD, ...toolTurn("t1", "Bash", { command: "ls" })], "reloaded.jsonl");
  assert.ok(passes(hook(root, reloaded)));
  const told = transcript(root, [...LOAD, ...compacted("b1"), ...toolTurn("k2", "Skill", { skill: "design-canvas" }, "Launching skill: design-canvas"), ALREADY], "told.jsonl");
  assert.ok(passes(hook(root, told)));
  /* A whole Read counts when its result shows every line of the file (skill-read-rule.test.mjs has the cut and paged cases). */
  const every = readFileSync(`${SKILL_DIR}/SKILL.md`, "utf8").replace(/\n$/, "").split("\n").map((line, at) => `${at + 1}\t${line}`).join("\n");
  const read = transcript(root, [...LOAD, ...compacted("b1"), ...toolTurn("r1", "Read", { file_path: `${SKILL_DIR}/SKILL.md` }, every)], "read.jsonl");
  assert.ok(passes(hook(root, read)));
});

test("the restored copy, the request dump and the summary after a boundary are no load", () => {
  const root = project();
  /* Each of the three alone after the boundary, and all three together. */
  for (const [at, one] of compacted("b1").slice(1).entries()) {
    const file = transcript(root, [...LOAD, compacted("b1")[0], one], `alone-${at}.jsonl`);
    assert.ok(!passes(hook(root, file)), JSON.stringify(one).slice(0, 80));
  }
  assert.ok(reloadAsked(hook(root, transcript(root, [...LOAD, ...compacted("b1")], "together.jsonl"))));
});

test("a bare mention of SKILL.md, a Read of a few of its lines, or a load quoted in a tool's result is no load", () => {
  const root = project();
  const mentions = [
    toolTurn("m1", "Bash", { command: `wc -l ${SKILL_DIR}/SKILL.md` }, `752 ${SKILL_DIR}/SKILL.md`),
    toolTurn("m2", "Bash", { command: "sed -n 365,395p ~/.claude/skills/design-canvas/SKILL.md" }),
    toolTurn("m3", "Read", { file_path: `${SKILL_DIR}/SKILL.md`, offset: 255, limit: 2 }),
    toolTurn("m4", "Read", { file_path: `${SKILL_DIR}/SKILL.md`, limit: 5 }),
    toolTurn("m5", "Bash", { command: "cat tests/fixture.txt" }, `{"type":"user","message":"${SKILL_TEXT.split("\n")[0]}"}`),
    [said(`Use the design-canvas skill properly: read ${SKILL_DIR}/SKILL.md first and follow it.`)],
  ];
  for (const [at, turn] of mentions.entries()) {
    const file = transcript(root, [...LOAD, ...compacted("b1"), ...turn], `mention-${at}.jsonl`);
    assert.ok(!passes(hook(root, file)), JSON.stringify(turn).slice(0, 120));
    const never = transcript(root, [said("make a canvas"), ...turn], `never-${at}.jsonl`);
    assert.ok(notLoaded(hook(root, never)), `and in a session without a compaction: ${JSON.stringify(turn).slice(0, 120)}`);
  }
});

test("without a compaction the check behaves as before", () => {
  const root = project();
  /* A load more than the eight megabytes read at a time back: pictures fill a long session's transcript. */
  const filler = { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "p", content: "x".repeat(1024 * 1024) }] } };
  const long = transcript(root, [...LOAD, ...Array(9).fill(filler)], "long.jsonl");
  assert.ok(passes(hook(root, long)));
  assert.ok(passes(hook(root, transcript(root, [said("go"), ALREADY], "told.jsonl"))));
  const never = transcript(root, [said("make a canvas"), ...Array(9).fill(filler)], "never.jsonl");
  assert.ok(notLoaded(hook(root, never)));
});

test("the remembered records never carry a load from before the last compaction across it", () => {
  const root = project();
  const sessions = path.join(root, "design-canvas", "rounds", "skill-sessions.json");
  const file = transcript(root, [...LOAD, said("go")]);
  assert.ok(passes(hook(root, file)));
  assert.ok(existsSync(sessions), "the load is remembered");
  assert.ok(passes(hook(root, file)), "and still passes from the record");
  append(file, [...compacted("b1"), said("go on")]);
  assert.ok(reloadAsked(hook(root, file)), "a compaction after the remembered load is refused");
  assert.ok(reloadAsked(hook(root, file)), "and stays refused at the same size");
  append(file, RELOAD);
  assert.ok(passes(hook(root, file)), "a load after it passes");
  append(file, [...compacted("b2")]);
  assert.ok(reloadAsked(hook(root, file)), "and the next compaction asks again");

  /* A record written in the older form (a list of transcripts that once loaded the skill) is not taken as a load now. */
  const old = project();
  const oldFile = transcript(old, [...LOAD, ...compacted("b1"), said("go on")]);
  mkdirSync(path.join(old, "design-canvas", "rounds"), { recursive: true });
  writeFileSync(path.join(old, "design-canvas", "rounds", "skill-sessions.json"), `${JSON.stringify([oldFile])}\n`);
  assert.ok(reloadAsked(hook(old, oldFile)));
});

test("a refused transcript is read again only in what was added since, and a load added after it passes", () => {
  const root = project();
  const plain = said("y".repeat(400));
  const loadLine = lines([LOAD[2]]);
  /* A line that loads nothing, and a load of the same length to write over it later without changing the file's size. */
  const padded = lines([plain]);
  const same = lines([{ type: "user", isMeta: true, message: { role: "user", content: [{ type: "text", text: SKILL_TEXT + "z".repeat(padded.length - loadLine.length) }] } }]);
  assert.equal(same.length, padded.length);
  /* The line written over is not among the last 64 bytes, whose print tells a replaced transcript apart. */
  const file = transcript(root, [...LOAD, ...compacted("b1"), plain, said("go on with the canvas, the next round is the one after the notes")]);
  assert.ok(reloadAsked(hook(root, file)));
  writeFileSync(file, readFileSync(file, "utf8").replace(padded, same));
  assert.ok(reloadAsked(hook(root, file)), "the same size: the bytes already read were not read again");
  append(file, [said("more")]);
  assert.ok(reloadAsked(hook(root, file)), "grown with no load: only the added bytes were read");
  append(file, RELOAD);
  assert.ok(passes(hook(root, file)), "a load in the added bytes is found");
});

test("the check stops at the last compaction and never reads the bytes before it", () => {
  const root = project();
  /* Eight gigabytes of nothing (a sparse file, no disk used) before the session's last compaction. Read whole, they would take
     many seconds, and as one line without an end they could not be held at all. */
  const file = path.join(root, "huge.jsonl");
  const fd = openSync(file, "w");
  try {
    const text = Buffer.from(`\n${lines(LOAD)}`);
    writeSync(fd, text, 0, text.length, 8 * 1024 ** 3);
  } finally {
    closeSync(fd);
  }
  append(file, [...compacted("b1"), said("go on")]);
  const started = Date.now();
  assert.ok(reloadAsked(hook(root, file)), "the load before the compaction is not counted");
  append(file, RELOAD);
  assert.ok(passes(hook(root, file)));
  assert.ok(Date.now() - started < 5000, `${Date.now() - started} ms`);
});
