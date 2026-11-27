/**
 * Tests for the action index near the top of SKILL.md: the part of the skill an agent still has after a context compaction
 * names, for every action with a checklist, that checklist and the SKILL.md sections its rules live in.
 *
 *   node --test tool/tests/skill-index.test.mjs
 *
 * After a compaction Claude Code puts a loaded skill back into the conversation cut short. The text it restores is
 * "Base directory for this skill: <dir>\n\n", then SKILL.md without its frontmatter (leading blank lines dropped,
 * `${CLAUDE_SKILL_DIR}` replaced by <dir>); when that is longer than 20,000 characters it is cut so that the cut text, a blank
 * line and the marker below come to exactly 20,000. `restored` rebuilds that text; it reproduces the skill text of six
 * real reattachments character for character. Everything past the cut is gone for the agent until it reads SKILL.md again, so
 * the index has to sit before the cut, even for a long install folder.
 *
 * What these tests prove:
 *   - The restored text is built the way Claude Code builds it: prefix, body, the skill folder filled in, 20,000 characters.
 *   - Every checklist in references/actions/ is named in the restored text, on one index row that also names, in quotes,
 *     every SKILL.md section that checklist says it comes from.
 *   - Every section the index names is a real SKILL.md heading, so renaming a heading without the index fails here.
 *   - The whole index section ends before the cut.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { ACTION_CHECKLISTS } from "../reminders.mjs";

const SKILL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const ACTIONS = path.join(SKILL, "references", "actions");
const TEXT = readFileSync(path.join(SKILL, "SKILL.md"), "utf8");

const LIMIT = 20_000;
const MARKER = "[... skill content truncated for compaction; use Read on the skill path if you need the full text]";
/* A longer install folder than any usual one, so the margin holds wherever the skill is installed. */
const LONG_DIR = `/Users/${"a".repeat(40)}/projects/${"b".repeat(60)}/.claude/skills/design-canvas`;
const INDEX_HEADING = "## Before each action, read its rules";

/** The text Claude Code restores for this skill after a compaction, and the part of it before the marker. */
function restored(text, dir) {
  const body = text.replace(/^---\n[\s\S]*?\n---\n/, "").replace(/^\n+/, "").replaceAll("${CLAUDE_SKILL_DIR}", dir);
  const full = `Base directory for this skill: ${dir}\n\n${body}`;
  if (full.length <= LIMIT) return { full, visible: full };
  const visible = full.slice(0, LIMIT - MARKER.length - 2);
  return { full: `${visible}\n\n${MARKER}`, visible };
}

const headings = new Set([...TEXT.matchAll(/^#{2,3} (.+)$/gm)].map((one) => one[1].trim()));
const checklists = readdirSync(ACTIONS).filter((one) => one.endsWith(".md")).sort();
/** The SKILL.md sections a checklist names in its first lines (`SKILL.md, "<heading>"`). */
const cited = (file) =>
  [...readFileSync(path.join(ACTIONS, file), "utf8").split("\n").slice(0, 3).join("\n").matchAll(/SKILL\.md, "([^"]+)"/g)].map((one) => one[1]);

/** The index section of SKILL.md, from its heading to the next `## ` heading. */
function indexSection(text) {
  const start = text.indexOf(`\n${INDEX_HEADING}\n`);
  if (start < 0) return null;
  const next = text.indexOf("\n## ", start + INDEX_HEADING.length + 2);
  return { start: start + 1, end: next < 0 ? text.length : next, text: text.slice(start + 1, next < 0 ? text.length : next) };
}

test("the restored text is built as Claude Code builds it: prefix, body without frontmatter, the folder filled in, 20,000 characters", () => {
  const sample = `---\nname: x\n---\n\n# Title\n\nRun \`node \${CLAUDE_SKILL_DIR}/tool/a.mjs\`.\n${"word ".repeat(5000)}`;
  const { full, visible } = restored(sample, "/home/x/.claude/skills/design-canvas");
  assert.equal(full.length, LIMIT);
  assert.ok(full.endsWith(`\n\n${MARKER}`));
  assert.ok(visible.startsWith("Base directory for this skill: /home/x/.claude/skills/design-canvas\n\n# Title\n\nRun `node /home/x/.claude/skills/design-canvas/tool/a.mjs`."));
  assert.equal(restored("---\nname: x\n---\n# Short\n", "/d").full, "Base directory for this skill: /d\n\n# Short\n", "a short skill comes back whole");
  assert.ok(restored(TEXT, LONG_DIR).full.length === LIMIT, "this SKILL.md is longer than the limit, so the cut applies");
});

test("every action checklist is named before the cut, on a row that names every SKILL.md section it comes from", () => {
  const { visible } = restored(TEXT, LONG_DIR);
  assert.deepEqual(new Set(Object.values(ACTION_CHECKLISTS)), new Set(checklists), "one checklist file per action the hook knows");
  const rows = visible.split("\n");
  for (const file of checklists) {
    const name = `references/actions/${file}`;
    const row = rows.find((line) => line.includes(name));
    assert.ok(row, `${name} is named before the cut`);
    const sections = cited(file);
    assert.ok(sections.length > 0, `${file} names the SKILL.md sections it comes from`);
    for (const section of sections) assert.ok(row.includes(`"${section}"`), `the row for ${name} names "${section}"`);
  }
});

test("every section the index names is a SKILL.md heading", () => {
  const index = indexSection(TEXT);
  assert.ok(index, `SKILL.md has the section ${INDEX_HEADING}`);
  const named = [...index.text.matchAll(/"([^"]+)"/g)].map((one) => one[1]);
  assert.ok(named.length > 0);
  for (const section of named) assert.ok(headings.has(section), `"${section}" is a SKILL.md heading`);
});

test("the whole index ends before the cut, even for a long install folder", () => {
  const index = indexSection(TEXT);
  assert.ok(index, `SKILL.md has the section ${INDEX_HEADING}`);
  const { visible } = restored(TEXT, LONG_DIR);
  const restoredIndex = indexSection(visible);
  assert.ok(restoredIndex, "the index heading is before the cut");
  assert.ok(restoredIndex.end < visible.length, "the next section starts before the cut, so the index is whole");
  assert.equal(restoredIndex.text.replaceAll(LONG_DIR, "${CLAUDE_SKILL_DIR}"), index.text, "the restored index is the index as written");
});
