/**
 * Tests for two declaration rules held by the tools rather than by memory:
 *   - A new exploration keeps its own canvas. When today's surface of a question (page, query, steps and state) is a screen of
 *     another canvas, one note names that canvas and says it is joined only on the reviewer's yes (`joinNotes`). A map whose
 *     slug is a canvas that exists, or that names another project's canvas in `verdictsFrom`, is refused by `explore-map.mjs
 *     --check` and `snap.mjs --explore` until that yes is recorded (`joinProblems`).
 *   - An empty state proves itself with `expectMissing`. The preflight refuses a frame whose own network rule answers with an
 *     empty list (`[]`, or an object whose lists are empty and that holds nothing else but counts) and that declares no
 *     `expectMissing`, naming the field to add (`emptyAnswerProblems`, through `lintAll`). A frame that declares it, a record
 *     with one empty list, a frame whose other rule answers content, a refusal (`errors`), the explorer's own frames and an
 *     exploration's frames (built from a question map) are not refused.
 *
 *   node --test tool/tests/rule-checks.test.mjs
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { joinNotes, joinProblems } from "../explore-map.mjs";
import { emptyAnswerProblems, lintAll } from "../preflight-rules.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const write = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};

/* ------------------------------------------------------------------ an exploration joins the canvas of its page */

/** A project with two canvases: one of real screens (written by hand), and one that holds only an earlier exploration. */
const project = () => {
  const root = mkdtempSync(path.join(tmpdir(), "rule-checks-"));
  made.push(root);
  write(root, "package.json", JSON.stringify({ name: "planner", private: true }));
  write(
    root,
    "design-canvas/project/canvases/tasks.ts",
    `export const TasksCanvas = { title: "Tasks", viewport: { w: 1280, h: 860 }, flows: [{ id: "tasks-flow", title: "Tasks", edges: [], screens: [
  { id: "tasks-list", label: "Tasks", route: "/tasks?tab=open" },
  { id: "task-detail", label: "Task", route: "/tasks/7a1c2d3e-4b5f-4a6b-8c7d-9e0f1a2b3c4d" },
] }] };\n`,
  );
  write(
    root,
    "design-canvas/project/canvases/pricing.ts",
    `export const PricingCanvas = { title: "Pricing", viewport: { w: 1280, h: 860 }, flows: [{ id: "pricing-today", title: "Today", reference: true, edges: [], screens: [
  { id: "plans-today", label: "Plans", route: "/plans" },
] }], explorations: [] };\n`,
  );
  write(
    root,
    "design-canvas/project/flows.ts",
    'import { TasksCanvas } from "./canvases/tasks";\nimport { PricingCanvas } from "./canvases/pricing";\n\nexport const CANVASES = {\n  tasks: TasksCanvas,\n  pricing: PricingCanvas,\n};\n',
  );
  return root;
};

const question = (id, today) => ({
  id,
  surface: `Surface ${id}`,
  title: `${id}?`,
  note: "n",
  options: 1,
  asked: "a calmer list",
  plan: [{ answers: "a" }],
  today,
  standalone: true,
  states: [{ id: "default", label: "Default", new: true }],
  cases: [],
});
const mapOf = (slug, questions, extra = {}) => ({ canvas: slug, title: "Tasks list", note: "n", questions, ...extra });

test("a map whose today's surface is on another canvas keeps its own canvas, with one note naming that canvas and the reviewer's yes", async () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  const map = mapOf("tasks-list-calm", [question("list", { route: "/tasks?tab=open" })]);
  assert.deepEqual(await joinProblems({ canvasDir, slug: "tasks-list-calm", map }), [], "its own canvas is never refused");
  const notes = await joinNotes({ canvasDir, slug: "tasks-list-calm", map });
  assert.equal(notes.length, 1);
  assert.match(notes[0], /^question list: today's surface is also a screen of the tasks canvas\. This exploration stays on its own canvas "tasks-list-calm"/);
  assert.match(notes[0], /--ask-join tasks/);
  assert.match(notes[0], /only after their yes/);
  assert.doesNotMatch(notes[0], /move this map|snap\.mjs --explore tasks/, "never tells the agent to move the work");
  /* An address that ends in data is the same page whatever the record: another task is still the task page. */
  const detail = mapOf("task-calm", [question("detail", { route: "/tasks/0b9e8d7c-6a5f-4e3d-9c2b-1a0f9e8d7c6b" })]);
  assert.match((await joinNotes({ canvasDir, slug: "task-calm", map: detail })).join("\n"), /the tasks canvas/);
  /* The same page with another query, or reached by presses, is another surface. */
  assert.deepEqual(await joinNotes({ canvasDir, slug: "tasks-calm", map: mapOf("tasks-calm", [question("list", { route: "/tasks?tab=done" })]) }), []);
  assert.deepEqual(await joinNotes({ canvasDir, slug: "tasks-calm", map: mapOf("tasks-calm", [question("list", { route: "/tasks?tab=open", steps: [{ click: "Filters" }] })]) }), []);
});

test("no note for a map on that canvas, today on another app, a new screen, a page no canvas declares or a before; a canvas that exists is refused until the reviewer's yes", async () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  const today = { route: "/tasks?tab=open" };
  /* The map is on the canvas that has the page: no note, and joining it is refused without the reviewer's yes. */
  assert.deepEqual(await joinNotes({ canvasDir, slug: "tasks", map: mapOf("tasks", [question("list", today)]) }), []);
  assert.match((await joinProblems({ canvasDir, slug: "tasks", map: mapOf("tasks", [question("list", today)]) })).join("\n"), /the canvas "tasks" already exists with screens of its own/);
  /* Options judged on another project's canvas (`verdictsFrom`) are refused too until the reviewer's yes. */
  const host = mkdtempSync(path.join(tmpdir(), "rule-checks-host-"));
  made.push(host);
  mkdirSync(path.join(host, "design-canvas"), { recursive: true });
  assert.match((await joinProblems({ canvasDir, slug: "tasks-calm", map: mapOf("tasks-calm", [question("list", today)], { verdictsFrom: { project: host, canvas: "planner" } }) })).join("\n"), /"verdictsFrom" puts these options on the planner canvas/);
  /* Today's page is on another app: its address is that app's, not this project's. */
  assert.deepEqual(await joinNotes({ canvasDir, slug: "tasks-calm", map: mapOf("tasks-calm", [question("list", { route: "/tasks", app: "legacy" })]) }), []);
  /* A new screen, and a page no canvas declares. */
  assert.deepEqual(await joinNotes({ canvasDir, slug: "tasks-calm", map: mapOf("tasks-calm", [question("list", null), question("returns", { route: "/returns" })]) }), []);
  /* A page shown on another canvas only as an exploration's before (a reference flow) is not that canvas's screen. */
  assert.deepEqual(await joinNotes({ canvasDir, slug: "plans-calm", map: mapOf("plans-calm", [question("plans", { route: "/plans" })]) }), []);
  /* A declaration that cannot be read decides nothing here: the round says what is wrong with it. */
  write(root, "design-canvas/project/flows.ts", "export const CANVASES = {\n");
  assert.deepEqual(await joinNotes({ canvasDir, slug: "tasks-calm", map: mapOf("tasks-calm", [question("list", today)]) }), []);
});

test("explore-map --check and snap --explore refuse an existing canvas without the reviewer's yes, before anything is written", () => {
  const root = project();
  write(root, "design-canvas/project/explore/tasks/map.json", JSON.stringify(mapOf("tasks", [question("list", { route: "/tasks" })])));
  const check = spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", "tasks", "--check", "--project", root], { encoding: "utf8" });
  assert.equal(check.status, 1);
  assert.match(check.stderr, /the canvas "tasks" already exists with screens of its own/);
  const snap = spawnSync(process.execPath, [path.join(TOOL, "snap.mjs"), "--explore", "tasks", "--project", root], { encoding: "utf8" });
  assert.equal(snap.status, 1);
  assert.match(snap.stderr, /the canvas "tasks" already exists with screens of its own/);
  assert.ok(!existsSync(path.join(root, "design-canvas", "generated")), "nothing generated");
});

/* ------------------------------------------------------------------ an empty state proves itself */

const frame = (id, network, extra = {}) => ({ id, url: "/tasks", route: "/tasks", view: "flow", network, expect: ["No tasks yet"], ...extra });

test("a frame whose own rule answers an empty list is refused without expectMissing, naming the field to add", () => {
  const bare = emptyAnswerProblems([frame("tasks-empty", [{ answer: "/api/tasks", data: [] }])]);
  assert.equal(bare.length, 1);
  assert.match(bare[0], /^tasks-empty: its network rule answers \/api\/tasks with an empty list \(data\) and the frame declares no expectMissing/);
  assert.match(bare[0], /add expectMissing: \["<words the page shows only when that list has rows/);
  /* A GraphQL answer: the list sits inside the operation's object, beside its count. */
  const graph = emptyAnswerProblems([frame("contacts-empty", [{ answer: "ContactList", data: { contacts: { __typename: "ContactPage", items: [], totalRecords: 0, nextCursor: null } } }])]);
  assert.match(graph.join("\n"), /contacts-empty: its network rule answers ContactList with an empty list \(data\.contacts\.items\)/);
  /* Through the one static check the preflight runs, as a declaration failure. */
  assert.match(lintAll({ screens: [frame("tasks-empty", [{ answer: "/api/tasks", data: [] }])], groups: [], explorations: [] }).declaration.join("\n"), /tasks-empty: its network rule answers/);
});

test("an empty answer passes with expectMissing, inside a record, beside content, as a refusal, and on frames no hand declares", () => {
  const empty = [{ answer: "/api/tasks", data: [] }];
  assert.deepEqual(emptyAnswerProblems([frame("a", empty, { expectMissing: ["Task #1001"] })]), []);
  assert.deepEqual(emptyAnswerProblems([frame("a", empty, { expectMissing: "Task #1001" })]), []);
  /* A record whose one list is empty is a record, not an empty state. */
  assert.deepEqual(emptyAnswerProblems([frame("a", [{ answer: "Member", data: { member: { name: "Ana Lopez", tasks: [] } } }])]), []);
  /* One list emptied while another rule of the frame answers the page's other content. */
  assert.deepEqual(emptyAnswerProblems([frame("a", [...empty, { answer: "/api/profile", data: { name: "Ana Lopez", tags: ["vip"] } }])]), []);
  /* A refusal answered with errors is a failed state, and a list with rows is no empty state. */
  assert.deepEqual(emptyAnswerProblems([frame("a", [{ answer: "Tasks", data: { tasks: [] }, errors: [{ message: "refused" }] }])]), []);
  assert.deepEqual(emptyAnswerProblems([frame("a", [{ answer: "/api/tasks", data: [{ id: 1 }] }])]), []);
  /* The explorer's own frames are held to it (the explorer writes their expectMissing); an exploration's frames and befores,
     which a question map writes, are not. */
  assert.equal(emptyAnswerProblems([frame("a", empty, { stateKind: "page" })]).length, 1);
  assert.deepEqual(emptyAnswerProblems([frame("a", empty, { stateKind: "page", expectMissing: ["Task 1"] })]), []);
  assert.deepEqual(emptyAnswerProblems([frame("a", empty, { view: "exploration" }), frame("b", empty, { view: "reference" })]), []);
  /* An empty answer held with another empty one is still an empty state. */
  assert.equal(emptyAnswerProblems([frame("a", [...empty, { answer: "/api/drafts", data: { drafts: [] } }])]).length, 1);
});
