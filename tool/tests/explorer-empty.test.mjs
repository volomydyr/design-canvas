/**
 * The explorer's Empty frames prove themselves (references/declaration.md, `expectMissing`):
 *   - `missingProof` picks up to two lines the page at rest showed and the page with that list emptied does not: steady copy (a
 *     column header, a filter strip) before a row's text with a number in it, never a date, a clock time, a relative time, a line
 *     that differs from one the empty page shows only by its numbers (a count or a total), or one the empty page's text holds;
 *   - `emptyAnswerProblems` holds the explorer's own frames (`stateKind`) to the rule like any other, and still leaves an
 *     exploration's frames alone;
 *   - on a real page (the fixture's /tasks, rows "Task 1".."Task 3" or "No tasks yet"), the explorer writes its Empty frame with
 *     `expectMissing` from the rows, and the frame passes the rule.
 *
 *   node --test tool/tests/explorer-empty.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { missingProof } from "../explore-pages.mjs";
import { emptyAnswerProblems } from "../preflight-rules.mjs";
import { startFixture } from "./fixture-app.mjs";
import { toolArgs } from "./skill-tools.mjs";

const made = [];
const closers = [];
after(async () => {
  for (const close of closers) await close();
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

test("the proof is what the full page drew and the empty one does not: steady copy first, at most two lines", () => {
  const rest = ["Open Tasks", "Filter tasks", "Name", "Owner", "Ana Lopez", "Ben Ode"];
  const empty = ["Open Tasks", "Filter tasks", "No tasks yet"];
  assert.deepEqual(missingProof(rest, empty), ["Name", "Owner"]);
  /* A row's text with a number in it is kept, after the lines without one. */
  assert.deepEqual(missingProof(["Open Tasks", "Task 1", "Task 2", "Assignee"], ["Open Tasks", "No tasks yet"]), ["Assignee", "Task 1"]);
  /* The empty page's text as one string is read the same as its lines. */
  assert.deepEqual(missingProof(["Open Tasks", "Assignee"], "Open Tasks\nNo tasks yet"), ["Assignee"]);
});

test("the proof never names what moves between runs or what the empty page could still print", () => {
  const empty = ["Contacts", "0 contacts", "Synced 10:43", "Showing 0 of 0", "Add a contact to see its Name and Owner here, and much more besides"];
  const rest = [
    "Contacts",
    "12 contacts", // differs from an empty line only by its number: a count
    "Showing 1-10 of 12", // the same
    "Synced 10:42", // a clock time
    "Oct 21, 2026", // a date
    "3 minutes ago", // a relative time
    "Just now",
    "42", // a number alone
    "$1,240.00", // a total, no words
    "Name", // inside a longer line of the empty page: the capture would find it there
    "ID", // too short to be told from other copy
    "x".repeat(61), // longer than any claim
  ];
  assert.deepEqual(missingProof(rest, empty), []);
  assert.deepEqual(missingProof([...rest, "Company"], empty), ["Company"]);
});

const frame = (extra = {}) => ({ id: "tasks-empty", url: "/tasks", route: "/tasks", view: "flow", network: [{ answer: "TaskList", data: { taskList: { data: [], totalRecords: 0 } } }], expect: ["No tasks yet"], ...extra });

test("the explorer's own frames are held to the rule; an exploration's still are not", () => {
  const problems = emptyAnswerProblems([frame({ stateKind: "page" })]);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^tasks-empty: its network rule answers TaskList with an empty list \(data\.taskList\.data\) and the frame declares no expectMissing/);
  assert.deepEqual(emptyAnswerProblems([frame({ stateKind: "page", expectMissing: ["Task 1", "Task 2"] })]), []);
  assert.deepEqual(emptyAnswerProblems([frame({ view: "exploration" }), frame({ view: "reference" })]), []);
});

test("the explorer writes the fixture's Empty frame with the rows it no longer shows, and the frame passes the rule", { timeout: 90_000 }, async () => {
  const fixture = await startFixture({ host: "127.0.0.1" });
  closers.push(() => fixture.close());
  const base = `http://127.0.0.1:${fixture.port}`;
  const root = mkdtempSync(path.join(tmpdir(), "explorer-empty-"));
  made.push(root);
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "workspace", private: true }));
  mkdirSync(path.join(root, "design-canvas"), { recursive: true });
  writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify({ appUrl: base }));
  const { status, output } = await new Promise((resolve) => {
    const child = spawn(process.execPath, toolArgs("explore.mjs", root, ["--canvas", "tasks", "--routes", "/tasks", "--depth", "1", "--lanes", "1", "--no-phone", "--no-tablet"]), { cwd: root });
    let text = "";
    child.stdout.on("data", (chunk) => (text += chunk));
    child.stderr.on("data", (chunk) => (text += chunk));
    child.on("close", (code) => resolve({ status: code, output: text }));
  });
  assert.equal(status, 0, output);
  const out = JSON.parse(readFileSync(path.join(root, "design-canvas", "generated", "tasks.json"), "utf8"));
  const screens = [...(out.flows ?? []).flatMap((flow) => flow.screens), ...(out.screens ?? [])];
  const empty = screens.find((one) => /-empty-/.test(one.id));
  assert.ok(empty, `an Empty frame: ${JSON.stringify(screens.map((one) => one.id))}`);
  assert.deepEqual(empty.expect, ["No tasks yet"]);
  assert.deepEqual(empty.expectMissing, ["Task 1", "Task 2"]);
  assert.deepEqual(emptyAnswerProblems(screens.map((one) => ({ ...one, url: one.route }))), []);
});
