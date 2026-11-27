/**
 * Tests for correcting a frame's link to an original screen (`redesigns`) that was set by mistake: the frame declares
 * `redesigns: null` and names the link it gives up (`dropsOriginal`), keeping its id and so every note, like and mark on it,
 * while a link lost without that (a regenerated declaration, a rewritten round) is still refused.
 *
 * Every case goes through the functions the tools call, on the shape they read: `project` (dump-screens.mjs, the declaration
 * the preflight and the capture are given), `lintAll` (the preflight) and `recordToday` (the capture's manifest).
 *
 *   node --test tool/tests/clear-original.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { project } from "../dump-screens.mjs";
import { lintAll, recordToday } from "../preflight-rules.mjs";

const ORIGINAL = "task-video-running";

/* A canvas with one screen of today's app, one Grouped Screens frame linked to an original frame, and one exploration round. */
const declaration = ({ frames, plain = {}, successors } = {}) => ({
  title: "Tasks",
  viewport: { width: 1280, height: 800 },
  flows: [
    {
      id: "tasks",
      title: "Tasks",
      screens: [
        { id: ORIGINAL, label: "Running", route: "/tasks/run", note: "n" },
        { id: "tasks-list", label: "List", route: "/tasks", note: "n", redesigns: "tasks-original-list", ...plain },
      ],
    },
    { id: "tasks-original", title: "Original", reference: true, screens: [{ id: "tasks-original-list", label: "List", route: "/old/tasks", note: "n" }] },
  ],
  explorations: [{ id: "round-4", surface: "Upload", title: "Where does progress live?", original: ORIGINAL, screens: frames }],
  ...(successors ? { successors } : {}),
});

const frame = (id, extra) => ({ id, label: id, route: `/explore/${id}`, note: "n", ...extra });

/* The preflight: its whole static pass, keeping the lines about the switch to the original. */
const preflight = (decl, shots) =>
  lintAll(project(decl), { shots }).declaration.filter((line) => line.includes("switched to the original") || line.includes("does not say what it redesigns"));

/* The capture: every declared frame photographed again, each entry carrying what the last manifest held for it. */
const capture = (decl, previous = []) => {
  const served = project(decl);
  const declared = served.screens.filter((screen) => !screen.explain);
  const held = new Map(previous.map((shot) => [shot.screenId, shot]));
  const shots = declared.map((screen) => ({ ...held.get(screen.id), screenId: screen.id, hash: screen.id }));
  return recordToday({ shots, previous, explorations: served.explorations, successors: served.successors, screens: declared });
};

const todayOf = (shots, id) => shots.find((shot) => shot.screenId === id)?.today;

/* Round 4 as first captured: both frames linked to an original the other app has nothing like. */
const linked = declaration({ frames: [frame("r4-a", { redesigns: ORIGINAL }), frame("r4-b", { redesigns: ORIGINAL })] });
const first = capture(linked);

test("the wrong link is remembered by the first capture", () => {
  assert.equal(todayOf(first, "r4-a"), ORIGINAL);
  assert.equal(todayOf(first, "r4-b"), ORIGINAL);
  assert.equal(todayOf(first, "tasks-list"), "tasks-original-list");
});

test("the same id switched to null alone is still refused, and the refusal names the way to drop a wrong link", () => {
  const nulled = declaration({ frames: [frame("r4-a", { redesigns: null }), frame("r4-b", { redesigns: ORIGINAL })] });
  const problems = preflight(nulled, first);
  assert.equal(problems.length, 1, problems.join("\n"));
  assert.ok(problems[0].includes(`"r4-a" switched to the original "${ORIGINAL}" when it was last captured and now declares redesigns: null`));
  assert.ok(problems[0].includes(`put redesigns: "${ORIGINAL}" back`));
  assert.ok(problems[0].includes(`dropsOriginal: "${ORIGINAL}"`), problems[0]);
});

test("a regenerated frame that silently lost the field is still refused, with no way to drop offered", () => {
  const lost = declaration({ frames: [frame("r4-a"), frame("r4-b", { redesigns: ORIGINAL })] });
  const problems = preflight(lost, first);
  assert.equal(problems.length, 1, problems.join("\n"));
  assert.ok(problems[0].includes(`"r4-a" switched to the original "${ORIGINAL}" when it was last captured and now declares no redesigns`));
  assert.ok(!problems[0].includes("dropsOriginal"));
});

test("REPORTED CASE, same id: null with dropsOriginal passes, the capture forgets the link, and the next run stays clean", () => {
  const corrected = declaration({
    frames: [frame("r4-a", { redesigns: null, dropsOriginal: ORIGINAL }), frame("r4-b", { redesigns: null, dropsOriginal: ORIGINAL })],
  });
  assert.deepEqual(preflight(corrected, first), []);
  assert.deepEqual(lintAll(project(corrected), { shots: first }).without, ["r4-a", "r4-b"]);
  const second = capture(corrected, first);
  assert.equal(todayOf(second, "r4-a"), undefined);
  assert.equal(todayOf(second, "r4-b"), undefined);
  assert.equal(todayOf(second, "tasks-list"), "tasks-original-list");
  assert.deepEqual(preflight(corrected, second), []);
  /* The field is data about the past: a later round that leaves it out, still null, is not refused. */
  const later = declaration({ frames: [frame("r4-a", { redesigns: null }), frame("r4-b", { redesigns: null })] });
  assert.deepEqual(preflight(later, capture(later, second)), []);
});

test("REPORTED CASE, new ids with successors: null with dropsOriginal starts with no original, after the capture too", () => {
  const renamed = declaration({
    frames: [frame("r4-a2", { redesigns: null, dropsOriginal: ORIGINAL }), frame("r4-b2", { redesigns: null, dropsOriginal: ORIGINAL })],
    successors: { "r4-a": "r4-a2", "r4-b": "r4-b2" },
  });
  assert.deepEqual(preflight(renamed, first), []);
  const second = capture(renamed, first);
  assert.equal(todayOf(second, "r4-a2"), undefined);
  assert.equal(todayOf(second, "r4-b2"), undefined);
  assert.deepEqual(preflight(renamed, second), []);
});

test("new ids with successors and null alone still take over the link and are refused after the capture", () => {
  const renamed = declaration({
    frames: [frame("r4-a2", { redesigns: null }), frame("r4-b2", { redesigns: ORIGINAL })],
    successors: { "r4-a": "r4-a2", "r4-b": "r4-b2" },
  });
  const second = capture(renamed, first);
  assert.equal(todayOf(second, "r4-a2"), ORIGINAL);
  const problems = preflight(renamed, second);
  assert.equal(problems.length, 1, problems.join("\n"));
  assert.ok(problems[0].includes(`"r4-a2" switched to the original "${ORIGINAL}"`));
});

test("dropsOriginal must name the remembered link exactly, and needs redesigns: null", () => {
  const other = declaration({ frames: [frame("r4-a", { redesigns: null, dropsOriginal: "task-list" }), frame("r4-b", { dropsOriginal: ORIGINAL })] });
  const problems = preflight(other, first);
  assert.equal(problems.length, 2, problems.join("\n"));
  assert.ok(problems[0].includes(`"r4-a" switched to the original "${ORIGINAL}"`));
  assert.ok(problems[1].includes(`"r4-b" switched to the original "${ORIGINAL}"`));
  /* The capture keeps both links. */
  const second = capture(other, first);
  assert.equal(todayOf(second, "r4-a"), ORIGINAL);
  assert.equal(todayOf(second, "r4-b"), ORIGINAL);
});

test("a frame that names an original keeps that one, whatever dropsOriginal says", () => {
  const relinked = declaration({ frames: [frame("r4-a", { redesigns: "tasks-list", dropsOriginal: ORIGINAL }), frame("r4-b", { redesigns: ORIGINAL })] });
  assert.deepEqual(preflight(relinked, first), []);
  assert.equal(todayOf(capture(relinked, first), "r4-a"), "tasks-list");
});

test("Grouped Screens and User Flows: null alone is refused, null with dropsOriginal passes and is forgotten", () => {
  const nulled = declaration({ frames: [frame("r4-a", { redesigns: ORIGINAL }), frame("r4-b", { redesigns: ORIGINAL })], plain: { redesigns: null } });
  const refused = preflight(nulled, first);
  assert.equal(refused.length, 1, refused.join("\n"));
  assert.ok(refused[0].startsWith('"tasks-list" switched to the original "tasks-original-list" when it was last captured and now declares redesigns: null'));
  assert.ok(refused[0].includes('dropsOriginal: "tasks-original-list"'), refused[0]);

  const lost = declaration({ frames: [frame("r4-a", { redesigns: ORIGINAL }), frame("r4-b", { redesigns: ORIGINAL })], plain: { redesigns: undefined } });
  assert.deepEqual(preflight(lost, first), [
    '"tasks-list" switched to the original "tasks-original-list" when it was last captured and now declares no redesigns: put redesigns: "tasks-original-list" back, or name the original frame of the same state',
  ]);

  const corrected = declaration({
    frames: [frame("r4-a", { redesigns: ORIGINAL }), frame("r4-b", { redesigns: ORIGINAL })],
    plain: { redesigns: null, dropsOriginal: "tasks-original-list" },
  });
  assert.deepEqual(preflight(corrected, first), []);
  const second = capture(corrected, first);
  assert.equal(todayOf(second, "tasks-list"), undefined);
  assert.deepEqual(preflight(corrected, second), []);
});
