/**
 * Tests for two declaration rules held by the tools rather than by memory:
 *   - An exploration of a page that already has a canvas joins that canvas. A question map whose canvas would be new while
 *     today's page of one of its questions is declared on another canvas of the project is refused by `explore-map.mjs --check`
 *     and by `snap.mjs --explore` before it writes anything, naming that canvas and how to join it (`joinProblems`). Options
 *     photographed on another project's canvas (`verdictsFrom`), today's page on another app (`today.app`), a new screen
 *     (`today: null`), a canvas that already exists and a page shown only as another exploration's before are not refused.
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

import { joinProblems } from "../explore-map.mjs";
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

test("a map whose canvas would be new is refused when today's page of a question is on another canvas, naming that canvas and how to join it", async () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  const map = mapOf("tasks-list-calm", [question("list", { route: "/tasks?tab=done" })]);
  const problems = await joinProblems({ canvasDir, slug: "tasks-list-calm", map });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^question list: today's page \/tasks is already on the tasks canvas/);
  assert.match(problems[0], /move this map to design-canvas\/project\/explore\/tasks\/map\.json with "canvas": "tasks"/);
  assert.match(problems[0], /snap\.mjs --explore tasks/);
  assert.match(problems[0], /adds the exploration to design-canvas\/project\/canvases\/tasks\.ts, beside its own screens/);
  /* An address that ends in data is the same page whatever the record: another task is still the task page. */
  const detail = mapOf("task-calm", [question("detail", { route: "/tasks/0b9e8d7c-6a5f-4e3d-9c2b-1a0f9e8d7c6b" })]);
  assert.match((await joinProblems({ canvasDir, slug: "task-calm", map: detail })).join("\n"), /today's page \/tasks\/0b9e8d7c-6a5f-4e3d-9c2b-1a0f9e8d7c6b is already on the tasks canvas/);
  /* That canvas already has a map: the question is added to it. */
  write(root, "design-canvas/project/explore/tasks/map.json", JSON.stringify(mapOf("tasks", [question("filters", { route: "/tasks" })])));
  assert.match((await joinProblems({ canvasDir, slug: "tasks-list-calm", map })).join("\n"), /add this question to design-canvas\/project\/explore\/tasks\/map\.json, the map of that canvas/);
});

test("joining is not asked of a map on that canvas, of options photographed elsewhere, of today on another app, or of a page no canvas declares", async () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  const today = { route: "/tasks" };
  /* The map is on the canvas that has the page: it joins it. */
  assert.deepEqual(await joinProblems({ canvasDir, slug: "tasks", map: mapOf("tasks", [question("list", today)]) }), []);
  /* Options built here and judged on another project's canvas (SKILL.md, "Options built in another app"). */
  const host = mkdtempSync(path.join(tmpdir(), "rule-checks-host-"));
  made.push(host);
  mkdirSync(path.join(host, "design-canvas"), { recursive: true });
  assert.deepEqual(await joinProblems({ canvasDir, slug: "tasks-calm", map: mapOf("tasks-calm", [question("list", today)], { verdictsFrom: { project: host, canvas: "planner" } }) }), []);
  /* Today's page is on another app: its address is that app's, not this project's. */
  assert.deepEqual(await joinProblems({ canvasDir, slug: "tasks-calm", map: mapOf("tasks-calm", [question("list", { route: "/tasks", app: "legacy" })]) }), []);
  /* A new screen, and a page no canvas declares. */
  assert.deepEqual(await joinProblems({ canvasDir, slug: "tasks-calm", map: mapOf("tasks-calm", [question("list", null), question("returns", { route: "/returns" })]) }), []);
  /* A page shown on another canvas only as an exploration's before (a reference flow) is not that canvas's screen. */
  assert.deepEqual(await joinProblems({ canvasDir, slug: "plans-calm", map: mapOf("plans-calm", [question("plans", { route: "/plans" })]) }), []);
  /* A declaration that cannot be read decides nothing here: the round says what is wrong with it. */
  write(root, "design-canvas/project/flows.ts", "export const CANVASES = {\n");
  assert.deepEqual(await joinProblems({ canvasDir, slug: "tasks-calm", map: mapOf("tasks-calm", [question("list", today)]) }), []);
});

test("explore-map --check and snap --explore refuse the new canvas before anything is written", () => {
  const root = project();
  write(root, "design-canvas/project/explore/tasks-calm/map.json", JSON.stringify(mapOf("tasks-calm", [question("list", { route: "/tasks" })])));
  const check = spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", "tasks-calm", "--check", "--project", root], { encoding: "utf8" });
  assert.equal(check.status, 1);
  assert.match(check.stderr, /question list: today's page \/tasks is already on the tasks canvas/);
  const snap = spawnSync(process.execPath, [path.join(TOOL, "snap.mjs"), "--explore", "tasks-calm", "--project", root], { encoding: "utf8" });
  assert.equal(snap.status, 1);
  assert.match(snap.stderr, /question list: today's page \/tasks is already on the tasks canvas/);
  assert.ok(!existsSync(path.join(root, "design-canvas", "generated")), "nothing generated");
  assert.ok(!existsSync(path.join(root, "design-canvas", "project", "canvases", "tasks-calm.ts")), "no canvas file written");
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
