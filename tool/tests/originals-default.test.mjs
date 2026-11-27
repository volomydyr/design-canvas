/**
 * A redesign's canvas gives every redesigned frame its original by default: once a canvas holds an original for Grouped Screens
 * and User Flows (a frame there names one with `redesigns`, or a reference flow holds a frame no exploration compares with), every
 * frame of those views says what it redesigns, an original frame's id or `null` for a screen the original app has nothing like.
 * The frames that say nothing are refused in one line that names them all, by the preflight's static pass and by the check.
 * A canvas that holds no original, and every exploration, is left exactly as before.
 *
 * Every case goes through the functions the tools call, on the shape they read: `project` (dump-screens.mjs, the declaration the
 * preflight is given) and `lintAll` (the preflight's static pass); the check calls `unsaidOriginalProblems` on the served list.
 *
 *   node --test tool/tests/originals-default.test.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { project } from "../dump-screens.mjs";
import { lintAll, unsaidOriginalProblems } from "../preflight-rules.mjs";
import { declareCanvas } from "../snap.mjs";

const frame = (id, extra = {}) => ({ id, label: id, route: `/${id}`, note: "n", expect: [id], ...extra });

/* The original app's frames, drawn in no view, each the before of a redesigned frame. */
const originalFlow = (ids) => ({
  id: "tasks-original",
  title: "Original",
  note: "The task pages as they are today",
  reference: true,
  app: "original",
  edges: [],
  screens: ids.map((id) => frame(`tasks-original-${id}`, { route: `/${id}` })),
});

const canvas = ({ flows, explorations }) => ({ title: "Tasks", note: "n", viewport: { w: 1280, h: 800 }, frameScale: 0.8, flows, ...(explorations ? { explorations } : {}) });

/* The lines about frames of a redesign that name no original. */
const unsaid = (decl) => lintAll(project(decl)).declaration.filter((line) => line.includes("name no original"));

/* A redesign of five screens: two linked, three that say nothing, and an explanation frame (no switch, nothing to say). */
const redesign = (plain = {}) =>
  canvas({
    flows: [
      originalFlow(["list", "filter"]),
      {
        id: "tasks",
        title: "Tasks",
        note: "n",
        edges: [],
        screens: [
          frame("tasks-list", { redesigns: "tasks-original-list" }),
          frame("tasks-filter", { redesigns: "tasks-original-filter" }),
          frame("tasks-detail", plain["tasks-detail"]),
          frame("tasks-share", plain["tasks-share"]),
          { id: "tasks-email", label: "Email", note: "The email a teammate gets", explain: "An email arrives" },
        ],
      },
      { id: "settings", title: "Settings", note: "n", groupedOnly: true, edges: [], screens: [frame("tasks-settings", plain["tasks-settings"])] },
    ],
  });

test("a redesign whose frames say nothing about their original is refused in one line naming every one of them", () => {
  const lines = unsaid(redesign());
  assert.equal(lines.length, 1, lines.join("\n"));
  assert.match(lines[0], /^3 frame\(s\) of this redesign name no original: tasks-detail, tasks-share, tasks-settings\./);
  /* The fix, in the same line: the original's frame in the reference flow, on the original app, or null for a new screen. */
  assert.ok(lines[0].includes("reference flow"), lines[0]);
  assert.ok(lines[0].includes('redesigns: "<its id>"'), lines[0]);
  assert.ok(lines[0].includes("redesigns: null"), lines[0]);
  assert.ok(!lines[0].includes("tasks-email"), "an explanation frame has no switch");
});

test("the same redesign passes once each frame names its original, or null for a screen the original app has nothing like", () => {
  const done = redesign({
    "tasks-detail": { redesigns: "tasks-original-list" },
    "tasks-share": { redesigns: null },
    "tasks-settings": { redesigns: null },
  });
  assert.deepEqual(unsaid(done), []);
  assert.deepEqual(lintAll(project(done)).plainWithout, ["tasks-share", "tasks-settings"]);
});

test("a canvas whose reference flow no frame names yet is a redesign too", () => {
  const decl = canvas({
    flows: [originalFlow(["list"]), { id: "tasks", title: "Tasks", note: "n", edges: [], screens: [frame("tasks-list"), frame("tasks-detail")] }],
  });
  const lines = unsaid(decl);
  assert.equal(lines.length, 1, lines.join("\n"));
  assert.match(lines[0], /^2 frame\(s\) of this redesign name no original: tasks-list, tasks-detail\./);
});

test("a canvas that holds no original is left as it was", () => {
  const decl = canvas({ flows: [{ id: "tasks", title: "Tasks", note: "n", edges: [], screens: [frame("tasks-list"), frame("tasks-detail")] }] });
  assert.deepEqual(unsaid(decl), []);
  assert.deepEqual(unsaidOriginalProblems(project(decl)), []);
});

test("explorations are unchanged: a compared option's before does not make the canvas a redesign, and options are not listed", () => {
  /* As explore-map.mjs writes a question that compares: its today frame in a reference flow, named by the exploration. */
  const decl = canvas({
    flows: [
      { id: "tasks", title: "Tasks", note: "n", edges: [], screens: [frame("tasks-list"), frame("tasks-detail")] },
      { id: "tasks-today", title: "Original", note: "n", reference: true, edges: [], screens: [frame("q1-today", { route: "/tasks" })] },
    ],
    explorations: [
      {
        id: "q1",
        surface: "Tasks",
        title: "Where does progress live?",
        note: "n",
        original: "q1-today",
        screens: [frame("q1-a", { redesigns: "q1-today" }), frame("q1-b", { redesigns: "q1-today" })],
      },
    ],
  });
  assert.deepEqual(unsaid(decl), []);
  /* An exploration that does not compare, beside plain frames that say nothing: nothing to say either. */
  const plain = canvas({
    flows: [{ id: "tasks", title: "Tasks", note: "n", edges: [], screens: [frame("tasks-list")] }],
    explorations: [{ id: "q2", surface: "Tasks", title: "Which list?", note: "n", screens: [frame("q2-a"), frame("q2-b")] }],
  });
  assert.deepEqual(unsaid(plain), []);
});

test("the check reads the served list the same way (its views: flow, kinds, flowOnly, explain)", () => {
  const screens = [
    { id: "tasks-original-list", view: "reference", app: "original" },
    { id: "tasks-list", view: "flow", redesigns: "tasks-original-list" },
    { id: "tasks-grouped", view: "kinds" },
    { id: "tasks-only-flow", view: "flowOnly" },
    { id: "tasks-email", view: "explain", explain: "An email arrives" },
    { id: "q-a", view: "exploration" },
  ];
  const lines = unsaidOriginalProblems({ explorations: [], screens });
  assert.equal(lines.length, 1, lines.join("\n"));
  assert.match(lines[0], /^2 frame\(s\) of this redesign name no original: tasks-grouped, tasks-only-flow\./);
});

/* ------------------------------------------------------------------ redesign: true, a redesign before any original exists */

test("a canvas that declares redesign: true is a redesign with no original yet: every frame that names none is refused", () => {
  const decl = {
    ...canvas({
      flows: [
        { id: "tasks", title: "Tasks", note: "n", edges: [], screens: [frame("tasks-list"), frame("tasks-detail"), { id: "tasks-email", label: "Email", note: "n", explain: "An email arrives" }] },
        { id: "settings", title: "Settings", note: "n", groupedOnly: true, edges: [], screens: [frame("tasks-settings", { redesigns: null })] },
      ],
    }),
    redesign: true,
  };
  assert.equal(project(decl).redesign, true);
  const lines = unsaid(decl);
  assert.equal(lines.length, 1, lines.join("\n"));
  assert.match(lines[0], /^2 frame\(s\) of this redesign name no original: tasks-list, tasks-detail\./);
  /* The check reads the served declaration's flag the same way. */
  const served = [{ id: "a", view: "flow" }, { id: "b", view: "kinds" }];
  assert.match(unsaidOriginalProblems({ redesign: true, explorations: [], screens: served })[0], /^2 frame\(s\) of this redesign name no original: a, b\./);
  assert.deepEqual(unsaidOriginalProblems({ explorations: [], screens: served }), []);
});

test("without redesign: true, a canvas with no original is unaffected", () => {
  const decl = canvas({ flows: [{ id: "tasks", title: "Tasks", note: "n", edges: [], screens: [frame("tasks-list"), frame("tasks-detail")] }] });
  assert.equal(project(decl).redesign, undefined);
  assert.deepEqual(unsaid(decl), []);
  assert.deepEqual(unsaid({ ...decl, redesign: false }), []);
});

test("snap --redesign writes redesign: true into the canvas it declares; without it the canvas file has none", () => {
  const made = (redesign) => {
    const root = mkdtempSync(path.join(tmpdir(), "originals-default-"));
    const canvasDir = path.join(root, "design-canvas");
    mkdirSync(path.join(canvasDir, "project"), { recursive: true });
    writeFileSync(path.join(canvasDir, "project", "flows.ts"), 'import type { CanvasRegistry } from "../core/types";\n\nexport const CANVASES: CanvasRegistry = {\n};\n');
    assert.equal(declareCanvas({ root, canvasDir, slug: "tasks", ...(redesign ? { redesign: true } : {}) }), true);
    const text = readFileSync(path.join(canvasDir, "project", "canvases", "tasks.ts"), "utf8");
    rmSync(root, { recursive: true, force: true });
    return text;
  };
  assert.match(made(true), /\n  redesign: true,\n/);
  assert.ok(!/redesign:/.test(made(false)));
});
