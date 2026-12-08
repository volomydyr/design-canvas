/**
 * Tests for the pending hand-over of a part (`handOverGuard` in tool/hook.mjs, `writePendingHandOver` in tool/explore-map.mjs), as
 * Claude Code runs the hook: the event on stdin, the answer on stdout.
 *
 *   node --test tool/tests/r30-handover.test.mjs
 *
 * What these tests prove:
 *   - A pending hand-over denies the main session's next tool call (Bash or an edit), quoting the line in full.
 *   - Once the session's own text holds the line, calls pass and the record is cleared.
 *   - A transcript that cannot be read, or a tail that does not reach back to the record, never blocks: the call passes and the
 *     record is cleared.
 *   - A subagent's call and another session's call pass and leave the record in place; a record refused three times is dropped.
 *   - Read, Agent and Task calls are held by a pending hand-over and by nothing else.
 *   - No pending record writes nothing and prints nothing.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { pendingHandOverFile, writePendingHandOver } from "../explore-map.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const LINE = "Part 1 of 4 is on the canvas: Website Overview, http://localhost:4127/design-canvas/website#explore-overview. Part 2, Websites, is being built now.";

function project() {
  const root = mkdtempSync(path.join(tmpdir(), "r30-handover-"));
  made.push(root);
  mkdirSync(path.join(root, "design-canvas", "project"), { recursive: true });
  return root;
}

const canvasDir = (root) => path.join(root, "design-canvas");
const pending = (root) => pendingHandOverFile(canvasDir(root));
const readPending = (root) => JSON.parse(readFileSync(pending(root), "utf8"));

function writeRecord(root, extra = {}) {
  mkdirSync(path.dirname(pending(root)), { recursive: true });
  writeFileSync(pending(root), JSON.stringify({ website: { line: LINE, part: 1, of: 4, at: new Date(Date.now() - 5000).toISOString(), ...extra } }));
}

const entry = (type, content, at, more = {}) => `${JSON.stringify({ type, timestamp: new Date(at).toISOString(), message: { role: type, content }, ...more })}\n`;

/** A transcript with the --seen result (which itself holds the line, as a tool result) and a later text without the line. */
function transcript(root) {
  const file = path.join(root, "session.jsonl");
  const old = Date.now() - 60_000;
  writeFileSync(
    file,
    entry("assistant", [{ type: "text", text: "Checking the sheets." }], old) +
      entry("user", [{ type: "tool_result", tool_use_id: "a", content: `HAND-OVER, send it now: "${LINE}"` }], Date.now() - 2000) +
      entry("assistant", [{ type: "text", text: "While those build, I'll plan the next pages." }], Date.now() - 1000),
  );
  return file;
}

function hook(root, input) {
  const event = { hook_event_name: "PreToolUse", tool_name: "Bash", session_id: "s1", tool_input: { command: "ls" }, ...input };
  const run = spawnSync(process.execPath, [path.join(TOOL, "hook.mjs"), "--project", root], { input: JSON.stringify(event), encoding: "utf8" });
  return run.stdout ? JSON.parse(run.stdout) : null;
}
const denied = (out) => out?.hookSpecificOutput?.permissionDecision === "deny" ? out.hookSpecificOutput.permissionDecisionReason : null;

test("--seen's record holds the line, the part and the time, beside other canvases' records", () => {
  const root = project();
  writePendingHandOver({ canvasDir: canvasDir(root), slug: "other", line: "Part 2 of 3 is on the canvas: X.", part: 2, of: 3 });
  writePendingHandOver({ canvasDir: canvasDir(root), slug: "website", line: LINE, part: 1, of: 4 });
  const records = readPending(root);
  assert.deepEqual(Object.keys(records).sort(), ["other", "website"]);
  assert.equal(records.website.line, LINE);
  assert.equal(records.website.part, 1);
  assert.equal(records.website.of, 4);
  assert.ok(Math.abs(Date.parse(records.website.at) - Date.now()) < 10_000);
});

test("a pending hand-over denies the next call with the line, until the session's text holds it", () => {
  const root = project();
  const file = transcript(root);
  writePendingHandOver({ canvasDir: canvasDir(root), slug: "website", line: LINE, part: 1, of: 4 });
  const reason = denied(hook(root, { transcript_path: file }));
  assert.ok(reason, "the call after --seen is refused");
  assert.ok(reason.includes(`"${LINE}"`), "the refusal quotes the line in full");
  assert.ok(!reason.includes("\n"), "the refusal is one line");
  assert.equal(readPending(root).website.refused, 1);

  const edit = denied(hook(root, { transcript_path: file, tool_name: "Write", tool_input: { file_path: path.join(root, "notes.txt"), content: "x" } }));
  assert.ok(edit?.includes(LINE), "an edit is refused too");

  appendFileSync(file, entry("assistant", [{ type: "text", text: `**Part 1 of 4** is on the canvas: Website Overview.` }], Date.now() + 1000));
  assert.equal(denied(hook(root, { transcript_path: file })), null, "once sent, the call passes");
  assert.ok(!existsSync(pending(root)), "and the record is cleared");
  assert.equal(denied(hook(root, { transcript_path: file })), null);
});

test("a transcript that cannot be read never blocks, and the record is cleared", () => {
  const root = project();
  writeRecord(root);
  assert.equal(denied(hook(root, { transcript_path: path.join(root, "missing.jsonl") })), null);
  assert.ok(!existsSync(pending(root)));
  writeRecord(root);
  assert.equal(denied(hook(root, {})), null, "no transcript path at all");
  assert.ok(!existsSync(pending(root)));
});

test("a tail that does not reach back to the record cannot tell, so it passes", () => {
  const root = project();
  writeRecord(root);
  const file = path.join(root, "long.jsonl");
  const filler = entry("user", [{ type: "tool_result", tool_use_id: "b", content: "x".repeat(1024 * 1024) }], Date.now());
  writeFileSync(file, filler.repeat(5));
  assert.equal(denied(hook(root, { transcript_path: file })), null);
  assert.ok(!existsSync(pending(root)));
});

test("a subagent's call and another session's call pass and keep the record", () => {
  const root = project();
  const file = transcript(root);
  writeRecord(root);
  assert.equal(denied(hook(root, { transcript_path: file, agent_id: "a1b2c3" })), null, "a subagent is never held");
  assert.ok(existsSync(pending(root)));
  assert.ok(denied(hook(root, { transcript_path: file })), "the main session is held, and written into the record");
  assert.equal(readPending(root).website.session, "s1");
  assert.equal(denied(hook(root, { transcript_path: file, session_id: "s2" })), null, "another session is not held");
  assert.ok(existsSync(pending(root)));
});

test("a record refused three times is dropped, and an old record never holds", () => {
  const root = project();
  const file = transcript(root);
  writeRecord(root);
  for (let one = 0; one < 3; one += 1) assert.ok(denied(hook(root, { transcript_path: file })));
  assert.equal(denied(hook(root, { transcript_path: file })), null);
  assert.ok(!existsSync(pending(root)));
  writeRecord(root, { at: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString() });
  assert.equal(denied(hook(root, { transcript_path: file })), null);
  assert.ok(!existsSync(pending(root)));
});

test("a Read, an Agent or a Task call is held by a pending hand-over, and by nothing else", () => {
  const root = project();
  const file = transcript(root);
  const calls = [
    { tool_name: "Read", tool_input: { file_path: path.join(root, "design-canvas", "rounds", "website", "sheets", "overview.png") } },
    { tool_name: "Agent", tool_input: { description: "Build", prompt: "run the brief" } },
    { tool_name: "Task", tool_input: { description: "Build", prompt: "run the brief" } },
  ];
  for (const call of calls) assert.equal(hook(root, { transcript_path: file, ...call }), null, `${call.tool_name} with nothing pending prints nothing`);
  writeRecord(root);
  for (const call of calls) assert.ok(denied(hook(root, { transcript_path: file, ...call }))?.includes(LINE), `${call.tool_name} is refused while the line is pending`);
  assert.equal(hook(root, { transcript_path: file, ...calls[0], hook_event_name: "PostToolUse" }), null, "after a Read, nothing is refused");
  assert.equal(denied(hook(root, { transcript_path: file, ...calls[1], agent_id: "f00d" })), null, "a subagent starting its own subagent is not held");
});

test("no pending record: nothing printed, nothing written", () => {
  const root = project();
  const file = transcript(root);
  assert.equal(hook(root, { transcript_path: file }), null);
  assert.ok(!existsSync(pending(root)));
  assert.ok(!existsSync(path.join(canvasDir(root), "rounds")), "no folder made for it");
});
