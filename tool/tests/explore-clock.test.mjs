/**
 * The exploration's step clock (explore-go.mjs) and the default number of directions.
 *
 *   node --test tool/tests/explore-clock.test.mjs
 *
 * What these tests prove:
 *   - --start starts the clock; the line says the time since then beside the budget for the directions written: about 10 minutes
 *     for three, 15 for five, never more than 20; past the budget and past 20 minutes it says so, and it never refuses anything.
 *   - With no start recorded there is no line.
 *   - With no number named, a first round has three directions: the skill and its reference pages say so.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { clockBudget, clockLine, recordClockStart } from "../explore-go.mjs";

const SKILL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

test("the clock runs from --start and says the budget, never refusing", () => {
  const canvasDir = realpathSync(mkdtempSync(path.join(tmpdir(), "explore-clock-")));
  made.push(canvasDir);
  assert.equal(clockLine({ canvasDir, slug: "main" }), null, "no start, no line");
  const start = new Date("2026-11-25T10:00:00Z");
  recordClockStart({ canvasDir, slug: "main", now: start });
  const at = (minutes, seconds = 0) => new Date(start.getTime() + (minutes * 60 + seconds) * 1000);
  assert.equal(clockLine({ canvasDir, slug: "main", now: at(4, 7) }), "clock: 4:07 since --start (about 10 minutes for 3 direction(s), 20 at most)");
  assert.equal(clockLine({ canvasDir, slug: "main", now: at(11) }), "clock: 11:00 since --start (about 10 minutes for 3 direction(s), 20 at most, past the budget)");
  assert.equal(clockLine({ canvasDir, slug: "main", count: 5, now: at(14) }), "clock: 14:00 since --start (about 15 minutes for 5 direction(s), 20 at most)");
  assert.equal(clockLine({ canvasDir, slug: "main", count: 5, now: at(20, 1) }), "clock: 20:01 since --start (about 15 minutes for 5 direction(s), 20 at most, past 20 minutes)");
  /* The directions written decide the budget when no count is given. */
  mkdirSync(path.join(canvasDir, "project", "explore", "main"), { recursive: true });
  writeFileSync(path.join(canvasDir, "project", "explore", "main", "directions.json"), JSON.stringify({ directions: [{}, {}, {}, {}, {}] }));
  assert.match(clockLine({ canvasDir, slug: "main", now: at(1) }), /about 15 minutes for 5 direction\(s\)/);
  assert.deepEqual([1, 3, 4, 5, 8, 20].map(clockBudget), [10, 10, 13, 15, 20, 20]);
});

test("with no number named, a first round has three directions", () => {
  const read = (file) => readFileSync(path.join(SKILL, file), "utf8");
  assert.match(read("SKILL.md"), /\*\*Three different directions in a first round\*\* when the reviewer names no number \(five, or any number, when they ask for it\)/);
  assert.match(read("references/actions/question-map.md"), /`options`: the reviewer's number, else three different directions in a first round\./);
  assert.match(read("references/declaration.md"), /else three different\n  directions in a first round\./);
  for (const file of ["SKILL.md", "references/actions/question-map.md", "references/declaration.md", "references/actions/explore-round.md"])
    assert.doesNotMatch(read(file), /five different directions/i, file);
});
