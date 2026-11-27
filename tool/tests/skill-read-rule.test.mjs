/**
 * What counts as having read the skill: the hook lets a canvas command run once the session has the skill's text, by the Skill
 * tool's load or by Reads of its SKILL.md that reach the file's last line, whole or in parts. A Read the reading tool cut counts
 * for the lines it returned. The refusal says what counts, with the file's line count and the parts to read.
 *
 *   node --test tool/tests/skill-read-rule.test.mjs
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { linesOf, readParts } from "../reminders.mjs";

const SKILL = realpathSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".."));
const HOOK = path.join(SKILL, "tool", "hook.mjs");
const OWN = path.join(SKILL, "SKILL.md");
const LINES = readFileSync(OWN, "utf8").replace(/\n$/, "").split("\n").length;

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-read-rule-")));
  made.push(dir);
  return dir;
};

/** A Read and its result, as the transcript holds them: the result lists the lines it returned, numbered. */
let n = 0;
function read(file, { offset, limit, returned }) {
  n += 1;
  const id = `toolu_${n}`;
  const input = { file_path: file, ...(offset ? { offset } : {}), ...(limit ? { limit } : {}) };
  const [from, to] = returned;
  const body = Array.from({ length: to - from + 1 }, (_, at) => `${String(from + at).padStart(6)}\tline ${from + at}`).join("\n");
  return [
    { type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name: "Read", input }] } },
    { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: body }] } },
  ];
}
const paged = (file, total, size) => {
  const out = [];
  for (let from = 1; from <= total; from += size) out.push(...read(file, { offset: from, limit: size, returned: [from, Math.min(total, from + size - 1)] }));
  return out;
};

function answer(entries) {
  const dir = scratch();
  mkdirSync(path.join(dir, "design-canvas"), { recursive: true });
  const transcript = path.join(dir, "session.jsonl");
  writeFileSync(transcript, `${[{ type: "user", message: { content: "recapture the library canvas" } }, ...entries].map((one) => JSON.stringify(one)).join("\n")}\n`);
  const out = spawnSync(process.execPath, [HOOK, "--project", dir], {
    input: JSON.stringify({ tool_name: "Bash", tool_input: { command: "node design-canvas/capture.mjs --canvas library --only a" }, transcript_path: transcript }),
    encoding: "utf8",
  });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout === "" ? {} : JSON.parse(out.stdout).hookSpecificOutput;
}
const denied = (out) => out.permissionDecision === "deny";

test("reads in parts that reach the last line count as reading the skill", () => {
  const size = Math.ceil(LINES / 4);
  assert.ok(!denied(answer(paged(OWN, LINES, size))), "four parts covering the file");
  /* In any order, overlapping. */
  const parts = paged(OWN, LINES, size + 20);
  assert.ok(!denied(answer([...parts.slice(4), ...parts.slice(0, 4)])), "parts read out of order");
});

test("parts that stop before the last line do not, and the refusal says what counts", () => {
  const size = Math.ceil(LINES / 4);
  const out = answer(paged(OWN, LINES, size).slice(0, 6));
  assert.ok(denied(out));
  assert.match(out.permissionDecisionReason, new RegExp(`read ${OWN.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} to its last line \\(line ${LINES}\\)`));
  assert.match(out.permissionDecisionReason, /in parts if the reading tool cuts it: lines 1 to 400, 401 to 800/);
  assert.doesNotMatch(out.permissionDecisionReason, /in full/);
});

test("a whole-file Read counts for the lines it returned: cut, it is not enough; whole, it is", () => {
  assert.ok(denied(answer(read(OWN, { returned: [1, 662] }))), "the reading tool cut it at line 662");
  assert.ok(!denied(answer(read(OWN, { returned: [1, LINES] }))), "it returned every line");
  /* A cut whole-file Read and a part that reads on from where it stopped. */
  assert.ok(!denied(answer([...read(OWN, { returned: [1, 662] }), ...read(OWN, { offset: 663, limit: 600, returned: [663, LINES] })])));
});

test("the Skill tool's load counts; a Read of the file's input alone, with no result, does not", () => {
  assert.ok(!denied(answer([{ type: "user", message: { content: [{ type: "text", text: `Base directory for this skill: ${SKILL}\n\n# Design canvas` }] } }])));
  assert.ok(denied(answer([{ type: "assistant", message: { content: [{ type: "tool_use", id: "x", name: "Read", input: { file_path: OWN } }] } }])));
});

test("a session that read another copy of the skill is told which file to read, and how", () => {
  const other = scratch();
  for (const file of ["tool/hook.mjs", "scripts/install-canvas.mjs", "SKILL.md"]) {
    mkdirSync(path.dirname(path.join(other, file)), { recursive: true });
    writeFileSync(path.join(other, file), "x\n".repeat(50));
  }
  const out = answer(read(path.join(other, "SKILL.md"), { returned: [1, 50] }));
  assert.ok(denied(out));
  assert.match(out.permissionDecisionReason, /loaded the design-canvas skill from another folder/);
  assert.match(out.permissionDecisionReason, new RegExp(`to its last line \\(line ${LINES}\\)`));
  assert.doesNotMatch(out.permissionDecisionReason, /in full/);
});

test("the parts the refusal names cover the file", () => {
  assert.equal(readParts(1042), "lines 1 to 400, 401 to 800, 801 to 1042");
  assert.equal(readParts(300), "lines 1 to 300");
  assert.deepEqual(linesOf("12\tx\n13\ty"), [12, 13]);
  assert.deepEqual(linesOf("    12→x\n    14→y"), [12, 14]);
});

test("parts read before a refusal count with the part read after it", () => {
  const dir = scratch();
  mkdirSync(path.join(dir, "design-canvas"), { recursive: true });
  const transcript = path.join(dir, "session.jsonl");
  const size = Math.ceil(LINES / 4);
  const parts = paged(OWN, LINES, size);
  const write = (entries) => writeFileSync(transcript, `${entries.map((one) => JSON.stringify(one)).join("\n")}\n`);
  const ask = () => {
    const out = spawnSync(process.execPath, [HOOK, "--project", dir], {
      input: JSON.stringify({ tool_name: "Bash", tool_input: { command: "node design-canvas/capture.mjs --canvas library --only a" }, transcript_path: transcript }),
      encoding: "utf8",
    });
    return out.stdout === "" ? {} : JSON.parse(out.stdout).hookSpecificOutput;
  };
  write(parts.slice(0, 6));
  assert.ok(denied(ask()), "three parts");
  /* The refusal keeps what was read; the next check reads only what was added, and the fourth part completes the file. */
  write([...parts.slice(0, 6), { type: "user", message: { content: "refused, reading on" } }, ...parts.slice(6)]);
  assert.ok(!denied(ask()), "the fourth part, after the refusal");
});
