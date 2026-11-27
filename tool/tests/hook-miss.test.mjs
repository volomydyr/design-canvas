/**
 * Tests for the skill check's remembered miss in `tool/hook.mjs`, as Claude Code runs the hook: the event on stdin, the answer on
 * stdout.
 *
 *   node --test tool/tests/hook-miss.test.mjs
 *
 * What these tests prove:
 *   - A transcript searched whole without finding the skill is not searched again at the same size. The probe: a load written into
 *     its early bytes afterwards, keeping the size, is not seen, so the second check read nothing past the end it always reads.
 *   - A transcript that grew is searched again, but only in what was added: a load in the added bytes is found, a load slipped into
 *     the bytes already searched is not.
 *   - A transcript that got shorter was replaced, so it is searched whole again.
 *
 * Each transcript is more than the eight megabytes the hook reads from the end, so the whole-file search is what decides.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

function project() {
  const root = mkdtempSync(path.join(tmpdir(), "hook-miss-"));
  made.push(root);
  mkdirSync(path.join(root, "design-canvas", "project"), { recursive: true });
  return root;
}

function hook(root, transcript) {
  const input = {
    hook_event_name: "PreToolUse",
    tool_name: "Bash",
    transcript_path: transcript,
    tool_input: { command: `node ${path.join(TOOL, "snap.mjs")} --explore tasks` },
  };
  const run = spawnSync(process.execPath, [path.join(TOOL, "hook.mjs"), "--project", root], { input: JSON.stringify(input), encoding: "utf8" });
  return run.stdout ? JSON.parse(run.stdout) : null;
}
/* The skill's own refusal, as opposed to the one-time stop that hands an important action its checklist. */
const notLoaded = (out) => out?.hookSpecificOutput?.permissionDecision === "deny" && /has not been loaded in this session/.test(JSON.stringify(out));

/* The load names the skill folder this hook runs from: a load counts only for that copy (reminders.mjs). */
const LOAD = `${JSON.stringify({ type: "user", message: `Base directory for this skill: ${path.resolve(TOOL, "..")}` })}\n`;
/* A line of the same length that loads nothing, so a load can later be written over it without changing the file's size. */
const PLAIN = `{"type":"user","message":"${"y".repeat(LOAD.length - 29)}"}\n`;
const FILLER = `{"type":"user","message":"${"x".repeat(1024 * 1024)}"}\n`.repeat(9);

/** Writes a load over the first line, in place, keeping the file's size. */
function loadInFirstLine(file) {
  const text = readFileSync(file, "utf8");
  assert.ok(text.startsWith(PLAIN));
  writeFileSync(file, LOAD + text.slice(PLAIN.length));
}

test("the line written over keeps the size, so the probes below change content only", () => {
  assert.equal(PLAIN.length, LOAD.length);
});

test("a transcript searched without a find is not searched again at the same size", () => {
  const root = project();
  const transcript = path.join(root, "never.jsonl");
  writeFileSync(transcript, PLAIN + FILLER);
  assert.ok(notLoaded(hook(root, transcript)), "a session that never loaded the skill is refused");
  loadInFirstLine(transcript);
  assert.ok(notLoaded(hook(root, transcript)), "the same size again: the early bytes were not read a second time");
  assert.ok(!existsSync(path.join(root, "design-canvas", "rounds", "skill-sessions.json")), "a miss is not remembered as a load");
});

test("a transcript that grew and now loads the skill is found, past the end the hook reads", () => {
  const root = project();
  const transcript = path.join(root, "later.jsonl");
  writeFileSync(transcript, PLAIN + FILLER);
  assert.ok(notLoaded(hook(root, transcript)));
  appendFileSync(transcript, LOAD + FILLER);
  assert.ok(!notLoaded(hook(root, transcript)), "the load in the added bytes is found");
  assert.ok(existsSync(path.join(root, "design-canvas", "rounds", "skill-sessions.json")), "and remembered as a load");
});

test("a grown transcript is searched only in what was added", () => {
  const root = project();
  const transcript = path.join(root, "grown.jsonl");
  writeFileSync(transcript, PLAIN + FILLER);
  assert.ok(notLoaded(hook(root, transcript)));
  loadInFirstLine(transcript);
  appendFileSync(transcript, FILLER);
  assert.ok(notLoaded(hook(root, transcript)), "the bytes searched before were not searched again");
});

test("a transcript that got shorter was replaced, and is searched whole", () => {
  const root = project();
  const transcript = path.join(root, "replaced.jsonl");
  writeFileSync(transcript, PLAIN + FILLER + FILLER);
  assert.ok(notLoaded(hook(root, transcript)));
  writeFileSync(transcript, LOAD + FILLER);
  assert.ok(!notLoaded(hook(root, transcript)), "the load in the replaced file is found");
});

test("a session that never loads the skill stays refused as it grows", () => {
  const root = project();
  const transcript = path.join(root, "still.jsonl");
  writeFileSync(transcript, FILLER);
  assert.ok(notLoaded(hook(root, transcript)));
  appendFileSync(transcript, FILLER);
  assert.ok(notLoaded(hook(root, transcript)));
  assert.ok(notLoaded(hook(root, transcript)));
});
