/**
 * The lines a round, a snap and the preflight print so a rule that used to rely on memory is in front of the agent. Each one is a
 * print, never a refusal:
 *
 *   - the preflight before a reshoot: the press targets (steps and edge origins) found nowhere in the code (`target-check.mjs`)
 *   - a round: the notes of the current hand-off still unworked, so the fixes go into one round (`round-prints.mjs`)
 *   - a round and a snap: the waiter's command when no waiter is listening for the canvas (`round-prints.mjs`, `wait-handoff.mjs`)
 *   - a round with `--only`: the frames whose files changed since their picture that it does not retake (`round-prints.mjs`)
 *
 *   node --test tool/tests/round-prints.test.mjs
 *
 * Pure functions and a scratch folder: no app, no browser.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { changedNotNamed, changedNotNamedLine, stillOldLine, unworkedLine, unworkedNotes, waiterLine, waiterLines } from "../round-prints.mjs";
import { cssTokens, missingTargets, pressTargets, targetNote } from "../target-check.mjs";
import { waiterListening } from "../wait-handoff.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const made = [];
const scratch = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "canvas-round-prints-"));
  made.push(dir);
  return dir;
};
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/* ------------------------------------------------------------------ rule 2: press targets the code no longer has */

const screens = [
  {
    id: "tasks-detail",
    steps: [{ click: "Archive task" }, { fill: "Title", with: "x" }, { press: "Enter", on: "Search tasks" }, { waitText: "Loaded from data" }],
    origins: [{ to: "tasks-done", origin: "Mark as Done" }],
  },
  { id: "tasks-menu", steps: [{ hover: "css=[data-testid=\"row-menu\"]" }, { click: "css=.task-row .gone-class", within: "#task-list" }, { closeWelcome: true }] },
  { id: "tasks-other-app", app: "today", steps: [{ click: "Only in the other app" }] },
  { id: "tasks-frozen", frozen: true, steps: [{ click: "Frozen press" }] },
];

test("rule 2: the press targets are every step's control, press.on, a named closeWelcome, within, and every edge origin", () => {
  assert.deepEqual(pressTargets(screens), [
    { screen: "tasks-detail", field: "click", target: "Archive task" },
    { screen: "tasks-detail", field: "fill", target: "Title" },
    { screen: "tasks-detail", field: "press.on", target: "Search tasks" },
    { screen: "tasks-detail", field: "origin to tasks-done", target: "Mark as Done" },
    { screen: "tasks-menu", field: "hover", target: 'css=[data-testid="row-menu"]' },
    { screen: "tasks-menu", field: "click", target: "css=.task-row .gone-class" },
    { screen: "tasks-menu", field: "within", target: "css=#task-list" },
  ]);
});

test("rule 2: a selector is checked by its own words: attribute values, ids and classes, never tag names or pseudo-classes", () => {
  assert.deepEqual(cssTokens('css=[data-testid="row-menu"]'), ["row-menu"]);
  assert.deepEqual(cssTokens("css=.task-row .gone-class"), ["task-row", "gone-class"]);
  assert.deepEqual(cssTokens("css=#task-list button:nth-child(2)"), ["task-list"]);
  assert.deepEqual(cssTokens("css=[aria-expanded]"), ["aria-expanded"]);
  assert.deepEqual(cssTokens("css=button:has-text(\"Go\")"), []);
});

test("rule 2: a target is found in a locale string, a template a locale string fills, or the source; the rest are printed", () => {
  const source = ['<button aria-label="Archive task" />', 'placeholder="Search tasks"', 'className="task-row"', 'data-testid="row-menu"', 'id="task-list"'].join("\u0000");
  const locale = ["Title", "{verb} as Done"];
  const missing = missingTargets({ targets: pressTargets(screens), locale, source });
  assert.deepEqual(missing, [
    { screen: "tasks-menu", field: "click", target: "css=.task-row .gone-class" },
  ]);
});

test("rule 2: the note names every missing target with its frame, and is null when the code has them all", () => {
  const source = "nothing of it";
  assert.equal(
    targetNote({ screens, only: ["tasks-detail"], locale: [], source }),
    '4 press target(s) found nowhere in the source or the locale files, so the capture may fail to press them (a warning: a name built at run time from data shows here too): ' +
      'tasks-detail: click "Archive task"; tasks-detail: fill "Title"; tasks-detail: press.on "Search tasks"; tasks-detail: origin to tasks-done "Mark as Done"',
  );
  assert.equal(targetNote({ screens, only: ["tasks-detail"], locale: ["Archive task", "Title", "Search tasks", "Mark as Done"], source }), null);
  const many = Array.from({ length: 12 }, (_, at) => ({ id: `s${at}`, steps: [{ click: `Gone ${at}` }] }));
  assert.match(targetNote({ screens: many, locale: [], source }), /^12 press target\(s\) .*s9: click "Gone 9"; and 2 more$/);
});

/* ------------------------------------------------------------------ rule 3: one round per batch */

const comment = (id, extra = {}) => ({ id, screenId: "tasks-detail", createdAt: "2026-11-10T10:00:00.000Z", ...extra });

test("rule 3: the notes of this hand-off not consumed and not drained by this round are unworked; verdicts and later notes are not", () => {
  const comments = [
    comment("c1"),
    comment("c2", { consumedAt: "2026-11-10T11:00:00.000Z" }),
    comment("c3"),
    comment("c4", { kind: "like" }),
    comment("c5", { createdAt: "2026-11-10T13:00:00.000Z" }),
    comment("c6", { createdAt: "2026-11-10T09:00:00.000Z", history: [{ note: "old", at: "2026-11-10T13:30:00.000Z" }] }),
    comment("c7", { kind: "note" }),
  ];
  assert.deepEqual(unworkedNotes({ comments, drain: ["c3"], takenAt: "2026-11-10T12:00:00.000Z" }), ["c1", "c7"]);
  assert.deepEqual(unworkedNotes({ comments, drain: ["c3"] }), ["c1", "c5", "c6", "c7"], "with no Send taken, every unread note is the hand-off");
});

test("rule 3: the line says how many notes are still unworked, and nothing when none is", () => {
  assert.equal(unworkedLine(["c1", "c7"]), "2 notes of this hand-off still unworked: c1, c7");
  assert.equal(unworkedLine(["c1"]), "1 note of this hand-off still unworked: c1");
  assert.equal(unworkedLine([]), null);
});

/* ------------------------------------------------------------------ rule 4: the waiter */

test("rule 4: the waiter's command, with --project only when the round was given one", () => {
  assert.equal(waiterLine("tasks"), `next: node ${path.join(TOOL, "wait-handoff.mjs")} --canvas tasks   (in the background: no waiter is listening for this canvas)`);
  assert.equal(waiterLine("tasks", "/work/app"), `next: node ${path.join(TOOL, "wait-handoff.mjs")} --canvas tasks --project /work/app   (in the background: no waiter is listening for this canvas)`);
});

test("rule 4: a waiter listens while its record is fresh and its process alive; an old record or a dead process does not count", async () => {
  const canvasDir = path.join(scratch(), "design-canvas");
  assert.equal(waiterListening(canvasDir, "tasks"), false, "no rounds folder");
  const dir = path.join(canvasDir, "rounds", "tasks");
  mkdirSync(dir, { recursive: true });
  const own = path.join(dir, `listening-${process.pid}.json`);
  writeFileSync(own, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
  assert.equal(waiterListening(canvasDir, "tasks"), true);
  assert.equal(waiterListening(canvasDir, "other"), false, "another canvas's waiter is not this one's");
  const old = new Date(Date.now() - 60_000);
  utimesSync(own, old, old);
  assert.equal(waiterListening(canvasDir, "tasks"), false, "a record not refreshed for a minute");
  rmSync(own);
  const gone = await new Promise((done) => {
    const child = spawn(process.execPath, ["-e", ""]);
    child.on("exit", () => done(child.pid));
  });
  writeFileSync(path.join(dir, `listening-${gone}.json`), JSON.stringify({ pid: gone, startedAt: new Date().toISOString() }));
  assert.equal(waiterListening(canvasDir, "tasks"), false, "a process that ended");
});

test("rule 4: a line for each canvas with pictures and no waiter; none for one with a waiter or with no pictures yet", () => {
  const canvasDir = path.join(scratch(), "design-canvas");
  for (const slug of ["tasks", "goals"]) {
    mkdirSync(path.join(canvasDir, "shots", slug), { recursive: true });
    writeFileSync(path.join(canvasDir, "shots", slug, "manifest.json"), JSON.stringify({ shots: [] }));
  }
  mkdirSync(path.join(canvasDir, "rounds", "goals"), { recursive: true });
  writeFileSync(path.join(canvasDir, "rounds", "goals", `listening-${process.pid}.json`), "{}");
  assert.deepEqual(waiterLines({ canvasDir, slugs: ["tasks", "goals", "never-captured"] }), [waiterLine("tasks")]);
});

/* ------------------------------------------------------------------ rule 7: --only adds frames, never leaves a changed one out */

test("rule 7: the frames not in --only whose files or declaration changed since their picture, or with no picture yet, retaken too", () => {
  const stale = [
    { id: "tasks-list", files: ["app/tasks/row.tsx"], why: "edited" },
    { id: "tasks-detail", files: ["app/tasks/row.tsx"], why: "edited" },
    { id: "tasks-done", files: [], why: "declaration" },
    { id: "tasks-new", files: [], why: "no picture" },
  ];
  assert.deepEqual(changedNotNamed({ stale, only: ["tasks-detail"] }), ["tasks-list", "tasks-done", "tasks-new"]);
  assert.deepEqual(changedNotNamed({ stale, only: ["tasks-detail", "tasks-list", "tasks-done", "tasks-new"] }), [], "an already named frame is not added");
  assert.deepEqual(changedNotNamed({ stale: [], only: ["tasks-detail"] }), [], "a current frame is not added");
  assert.deepEqual(changedNotNamed({ stale, only: [] }), [], "without --only the capture takes what changed itself");
});

test("rule 7: one line each, at most ten ids: what is added, and what still shows an old picture after the capture", () => {
  assert.equal(changedNotNamedLine(["tasks-list", "tasks-done"]), "also retaking 2 frame(s) changed since their picture that --only does not name: tasks-list, tasks-done");
  const ids = Array.from({ length: 13 }, (_, at) => `f${at}`);
  assert.match(changedNotNamedLine(ids), /^also retaking 13 frame\(s\) .*: f0, f1, f2, f3, f4, f5, f6, f7, f8, f9, and 3 more$/);
  assert.equal(changedNotNamedLine([]), null);
  assert.equal(
    changedNotNamedLine(["tasks-list", "tasks-new"], ["tasks-new"]),
    "also retaking 1 frame(s) changed since their picture and 1 frame(s) with no picture yet that --only does not name: tasks-list, tasks-new",
  );
  assert.equal(changedNotNamedLine(["tasks-new"], ["tasks-new"]), "also retaking 1 frame(s) with no picture yet that --only does not name: tasks-new");
  assert.equal(
    stillOldLine(["tasks-list"]),
    "1 frame(s) changed since their picture and still show the old one: this round could not retake them (the capture's lines above say why): tasks-list",
  );
  assert.equal(stillOldLine([]), null);
});
