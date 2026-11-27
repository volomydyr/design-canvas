/**
 * Each option's requirement plan (explore-map.mjs `planProblems`, `planShortLines`, `planText`; `--check`, `--print`, `--plan`).
 *
 *   node --test tool/tests/option-plans.test.mjs
 *
 * What these tests prove:
 *   - A plan is refused, in one line naming the option and the part, for each of its six parts missing; a bare `answers` line is
 *     refused as no plan; a plan too thin to build from (few words, repeated words, placeholders, too few screen parts, a state it
 *     does not describe, a state the map does not list, a reused file that does not exist, a reference that was not kept, a look
 *     with no named font or icon source, a look naming emoji or drawings of its own) is refused; a whole plan passes.
 *   - An older map, whose options were built before plans were required, is let through with one note; a new question in it, or
 *     a new option beside the built ones, needs a full plan.
 *   - The plans survive --next-round (dropped plans set aside beside the dropped options, the kept ones cut to place), --restore
 *     (an option comes back with its plan, no map edit), --remove (the question's entry set aside) and --retire (the map aside).
 *   - --print shows each planned option in two or three short lines; --plan prints one whole plan with the reference rule.
 *   - The round refuses a missing or thin plan before it asks for the app (no server needed).
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { builtOptions, mapProblems, planProblems, planShortLines, planText, retireExploration } from "../explore-map.mjs";
import { fullPlan, withPlans } from "./plan-fixture.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const write = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};

/** A small product: a list page, its data and its parts, and two kept references. */
function project() {
  const root = mkdtempSync(path.join(tmpdir(), "option-plans-"));
  made.push(root);
  write(root, "package.json", JSON.stringify({ name: "planner", private: true }));
  write(root, "components/ui/button.tsx", "export const Button = (p: any) => <button {...p} />;\n");
  write(root, "components/ui/card.tsx", "export const Card = (p: any) => <div {...p} />;\n");
  write(root, "lib/tasks.ts", "export function tasks() {\n  return [];\n}\n");
  write(root, "app/page.tsx", 'import { Card } from "@/components/ui/card";\nexport default function Page() {\n  return <Card>Tasks</Card>;\n}\n');
  write(root, "design-canvas/evidence/tasks/listly-inbox.png", "png");
  write(root, "design-canvas/evidence/tasks/boardy-columns.png", "png");
  mkdirSync(path.join(root, "design-canvas", "project"), { recursive: true });
  /* The reference pictures the shared plans name, kept for both pages the tests use. */
  for (const page of ["start", "finish"]) for (let n = 0; n < 6; n += 1) write(root, `design-canvas/evidence/tasks/references/${page}/reference-${n + 1}.png`, "png");
  return root;
}

/** A whole plan, as an agent writes one: about 250 words, every part filled with what a builder needs. */
const PLAN = {
  answers: "A New Task button in the page header opens the form in a side sheet while the list stays in view",
  differs:
    "The only option that keeps the list untouched and moves starting a task into the header; the second option starts a task inside the list itself, so this one is judged on how far the header button sits from the rows",
  screen: [
    { part: "Page header", does: "the title Tasks on the left, the count of open tasks under it, and a primary New Task button on the right that opens the side sheet" },
    { part: "Filter row", does: "the product's existing tabs for All, Open and Done, unchanged, with the count of each beside its name" },
    { part: "Task list", does: "each task as one row with its checkbox, name, due date and owner avatar; a press on a row opens the task" },
    { part: "Side sheet", does: "slides in from the right over a dimmed list, holds the task form with name, due date and owner, and Save and Cancel at its foot" },
  ],
  states: {
    default: "the header button sits above a full list of tasks, the sheet closed, the list scrolls under a fixed header",
    empty: "no rows yet: the list area shows the product's empty card and the header button is the one way forward",
  },
  edges: ["a very long task name wraps to two lines in the row and is cut with an ellipsis in the sheet title"],
  reuse: [
    { what: "The primary button", file: "components/ui/button.tsx" },
    { what: "The card the empty state uses", file: "components/ui/card.tsx" },
  ],
  references: [
    { ref: "listly-inbox.png", of: "Listly, inbox screen", takes: "a single primary add button at the header's right end, and a sheet that slides over the list instead of a new page" },
  ],
  look: { case: "product look", font: "Inter, the product's own", icons: "Lucide, the product's own set", illustrations: "none: the empty state keeps the product's own card with words only" },
};
const SECOND = {
  ...PLAN,
  answers: "An empty row at the top of the list takes the new task's name in place, with no form at all",
  differs:
    "The only option where a task starts inside the list: the first option opens a sheet from the header, while this one types the name straight into an empty first row and saves on Enter",
  screen: [
    { part: "Page header", does: "the title Tasks and the count of open tasks, with no button of its own in this option" },
    { part: "New task row", does: "an empty first row with a plus icon and the placeholder New task; typing a name and pressing Enter saves it" },
    { part: "Task list", does: "the rows under the new task row, each with its checkbox, name, due date and owner avatar, unchanged" },
  ],
  references: [
    { ref: "boardy-columns.png", of: "Boardy, column view", takes: "an always-present add row at the top of a column that turns into a text field on a press" },
  ],
};
const MAP = {
  canvas: "tasks",
  title: "Tasks",
  note: "Where a new task is started from.",
  questions: [
    {
      id: "start",
      surface: "The Tasks Page",
      title: "Where Does a Task Start?",
      note: "Today the page has no way to start a task",
      asked: "give me two ways to start a task from this page",
      options: 2,
      plan: [PLAN, SECOND],
      today: { route: "/" },
      slot: "app/page.tsx:3",
      reuse: [{ what: "The card", file: "components/ui/card.tsx" }],
      states: [
        { id: "default", label: "Tasks Listed", source: "app/page.tsx:3" },
        { id: "empty", label: "No Tasks Yet", source: "lib/tasks.ts:2" },
      ],
      cases: [],
    },
  ],
};
const clone = (value) => JSON.parse(JSON.stringify(value));
const withEntry = (change) => {
  const map = clone(MAP);
  map.questions[0].plan[0] = change(clone(PLAN));
  return map;
};
const problemsOf = (root, map) => planProblems(map, { root, canvasDir: path.join(root, "design-canvas"), slug: "tasks" }).problems.join("\n");
const run = (root, ...args) => spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", "tasks", ...args, "--project", root], { encoding: "utf8" });

test("a whole plan passes, and the map around it is whole too", () => {
  const root = project();
  assert.deepEqual(mapProblems(MAP, { root, slug: "tasks" }), []);
  assert.equal(problemsOf(root, MAP), "");
});

test("each missing part is named, with the option, in one line", () => {
  const root = project();
  for (const part of ["differs", "screen", "states", "reuse", "references", "look"]) {
    const problems = problemsOf(root, withEntry((one) => ({ ...one, [part]: undefined })));
    assert.match(problems, new RegExp(`^start, option 1: its plan misses [^\\n]*\\("${part}"\\)$`, "m"), part);
    assert.equal(problems.split("\n").filter((line) => line.startsWith("start, option 1: its plan misses")).length, 1, `${part}: one line`);
    assert.doesNotMatch(problems, /option 2/, `${part}: the other option is whole`);
  }
  const two = problemsOf(root, withEntry((one) => ({ ...one, states: undefined, look: undefined })));
  assert.match(two, /^start, option 1: its plan misses every state and edge case \("states"\), its look, named \("look"\)$/m);
});

test("a bare answers line is no plan, and the line names the six parts", () => {
  const root = project();
  const map = clone(MAP);
  map.questions[0].plan[1] = { answers: "A row at the foot of the list starts a new task" };
  const problems = problemsOf(root, map);
  assert.match(problems, /^start, option 2: no requirement plan yet: write its six parts, "differs", "screen", "states", "reuse", "references", "look"/m);
  assert.doesNotMatch(problems, /option 1/);
});

test("a thin plan is refused: each part has a floor a short plan cannot meet", () => {
  const root = project();
  const thin = (change) => problemsOf(root, withEntry(change));
  assert.match(thin((one) => ({ ...one, differs: "Header button instead" })), /"differs" is 3 words/);
  assert.match(thin((one) => ({ ...one, screen: one.screen.slice(0, 2) })), /"screen" lists 2 part\(s\): list the screen from top to bottom, at least 3 parts/);
  assert.match(thin((one) => ({ ...one, screen: [...one.screen.slice(0, 3), { part: "Footer", does: "buttons" }] })), /"screen" part "Footer" says 1 words/);
  assert.match(thin((one) => ({ ...one, screen: [...one.screen, { ...one.screen[0] }] })), /names the part "Page header" twice/);
  assert.match(thin((one) => ({ ...one, screen: ["Header", "List", "Sheet"] })), /"screen" part 1 is \{ "part"/);
  assert.match(thin((one) => ({ ...one, states: { default: one.states.default } })), /"states" does not say how this option shows the state "empty"/);
  assert.match(thin((one) => ({ ...one, states: { ...one.states, empty: "empty card" } })), /"states" says 2 words for "empty"/);
  assert.match(thin((one) => ({ ...one, states: { ...one.states, offline: "the list greys out and a banner says the tasks will sync later" } })), /"states" names "offline", which is no state of the question \(default, empty\)/);
  assert.match(thin((one) => ({ ...one, edges: ["long"] })), /"edges" lists the edge cases/);
  assert.match(thin((one) => ({ ...one, reuse: [] })), /"reuse" lists the product's parts this option builds from/);
  assert.match(thin((one) => ({ ...one, reuse: [{ what: "The sheet", file: "components/ui/sheet.tsx" }] })), /reuse "The sheet" names components\/ui\/sheet\.tsx, which does not exist in the project/);
  assert.match(thin((one) => ({ ...one, reuse: [{ what: "The slot", file: "design-canvas/project/canvas-slot.tsx" }] })), /a reused part is the product's own, never the canvas's/);
  assert.match(thin((one) => ({ ...one, references: [{ ref: "dribbble-shot.png", of: "Some app, home", takes: "the header button and the sliding sheet over the list" }] })), /reference "dribbble-shot\.png" is not kept: save it in design-canvas\/evidence\/tasks\//);
  assert.match(thin((one) => ({ ...one, references: [{ ...one.references[0], takes: "the look" }] })), /"takes" says exactly what this option takes from it/);
  assert.match(thin((one) => ({ ...one, references: [{ ...one.references[0], of: "" }] })), /"of" names which screen of which product it is/);
  assert.match(thin((one) => ({ ...one, references: [] })), /an exploration is built only from reference pictures, and this one names none/);
  assert.match(thin((one) => ({ ...one, references: { none: "none" } })), /an exploration is built only from reference pictures, and this one names none/);
  assert.match(thin((one) => ({ ...one, look: { ...one.look, case: "modern" } })), /"look" says which case it is/);
  assert.match(thin((one) => ({ ...one, look: { ...one.look, font: "the product's own font" } })), /"look" names no font/);
  assert.match(thin((one) => ({ ...one, look: { ...one.look, font: "Google Fonts" } })), /"look" names no font/);
  assert.match(thin((one) => ({ ...one, look: { ...one.look, icons: "icons" } })), /"look" names no icon source/);
  assert.match(thin((one) => ({ ...one, look: { ...one.look, illustrations: "none" } })), /"look" names no illustration source/);
  assert.match(thin((one) => ({ ...one, look: { ...one.look, icons: "Emoji, one per category" } })), /"look" icons names emoji or a drawing of the agent's own/);
  assert.match(thin((one) => ({ ...one, look: { ...one.look, illustrations: "Hand-drawn SVG mascots" } })), /"look" illustrations names emoji or a drawing of the agent's own/);
  assert.match(thin((one) => ({ ...one, look: { ...one.look, case: "new look" } })), /"look" is a new look, so "color" says which reference's color world/);
  assert.equal(thin((one) => ({ ...one, look: { ...one.look, case: "new look", color: "Listly's warm sand ground with one deep green accent, adapted to the product" } })), "");
});

test("a plan is refused as a whole when it is too short, repeats itself or holds placeholders", () => {
  const root = project();
  const short = {
    answers: "Header button",
    differs: "It differs from the other option because the button is in the header of the page",
    screen: [
      { part: "Header", does: "title and a button on the right" },
      { part: "List", does: "rows of tasks with their names here" },
      { part: "Sheet", does: "the form for a new task opens" },
    ],
    states: { default: "the list of tasks with the button", empty: "no tasks and the empty card" },
    reuse: [{ what: "Button", file: "components/ui/button.tsx" }],
    references: { none: "none given and Mobbin not connected, asked once" },
    look: { case: "product look", font: "Inter", icons: "Lucide", illustrations: "none, words only here" },
  };
  assert.match(problemsOf(root, withEntry(() => short)), /^start, option 1: the plan is \d+ words, too thin to build from: a plan of at least 150 words/m);
  const words = "row button list ".repeat(20).trim();
  const repeated = withEntry((one) => ({ ...one, differs: words, edges: [words, words] }));
  assert.match(problemsOf(root, repeated), /the plan repeats the same words/);
  assert.match(problemsOf(root, withEntry((one) => ({ ...one, edges: ["TBD once the reviewer has looked at it"] }))), /placeholder words \(lorem, TBD, TODO\)/);
  assert.match(problemsOf(root, withEntry((one) => ({ ...one, edges: ["Lorem ipsum dolor sit amet, a long row"] }))), /placeholder words/);
  assert.equal(problemsOf(root, withEntry((one) => ({ ...one, edges: ["a todo list with a hundred rows scrolls under the fixed header"] }))), "", "the word todo in a sentence is no placeholder");
});

test("two options with the same difference or the same screen are one option twice", () => {
  const root = project();
  const map = clone(MAP);
  map.questions[0].plan[1] = { ...clone(PLAN), answers: "Another header button" };
  const problems = problemsOf(root, map);
  assert.match(problems, /^start, option 2: "differs" is word for word option 1's/m);
  assert.match(problems, /^start, option 2: "screen" is word for word option 1's/m);
  map.questions[0].variationsOf = "start/1-header";
  assert.doesNotMatch(problemsOf(root, map), /"screen" is word for word/, "variations of one option may share its screen");
});

test("a reference the reviewer gave counts as kept, and a plan can never say there are none", () => {
  const root = project();
  write(root, "notes/their-pick.png", "png");
  const map = clone(MAP);
  map.questions[0].references = ["notes/their-pick.png"];
  map.questions[0].plan[0].from = "notes/their-pick.png";
  map.questions[0].plan[1].from = "notes/their-pick.png";
  map.questions[0].plan[0].references = [{ ref: "notes/their-pick.png", of: "The reviewer's pick, a list screen", takes: "the header's single button and the calm spacing between the rows" }];
  assert.equal(problemsOf(root, map), "");
  map.questions[0].plan[1].references = { none: "no reference was given and none were found after asking the reviewer once" };
  assert.match(problemsOf(root, map), /option 2: an exploration is built only from reference pictures, and this one names none/);
});

test("the option a plan belongs to is named by its file once the file exists", () => {
  const root = project();
  write(root, "design-canvas/project/explore/tasks/start/1-header.tsx", "export const option = {};\n");
  write(root, "design-canvas/project/explore/tasks/start/2-row.tsx", "export const option = {};\n");
  const problems = problemsOf(root, withEntry((one) => ({ ...one, look: undefined })));
  assert.match(problems, /^start, option 1 \(1-header\): its plan misses its look, named \("look"\)$/m);
});

test("an older map whose options were built before plans were required is let through, with one note; anything new needs a plan", () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  const older = clone(MAP);
  older.questions[0].plan = [{ answers: "A button in the page header starts a new task" }, { answers: "A row at the foot of the list starts a new task" }];
  write(root, "design-canvas/project/explore/tasks/start/1-header.tsx", "export const option = {};\n");
  write(root, "design-canvas/project/explore/tasks/start/2-footer.tsx", "export const option = {};\n");
  write(root, "design-canvas/project/explore/tasks/map.json", JSON.stringify(older));
  /* Not built yet: a first round needs plans. */
  assert.match(problemsOf(root, older), /start, option 1 \(1-header\): no requirement plan yet/);
  assert.equal(run(root, "--check").status, 1);
  /* Built in an earlier round: its frames are in the generated canvas (or have pictures). */
  write(root, "design-canvas/generated/explore-tasks.json", JSON.stringify({ explorations: [{ id: "start", screens: [{ id: "start-1-header" }, { id: "start-2-footer" }] }] }));
  assert.deepEqual(builtOptions(canvasDir, "tasks", older.questions[0]), ["1-header", "2-footer"]);
  const checked = planProblems(older, { root, canvasDir, slug: "tasks" });
  assert.deepEqual(checked.problems, []);
  assert.deepEqual(checked.notes, ["start: the options already built there were planned before requirement plans were required, so their plans are not checked; any new option there needs a full plan."]);
  const check = run(root, "--check");
  assert.equal(check.status, 0, check.stderr);
  assert.match(check.stdout, /^note: start: the options already built there were planned before/m);
  assert.equal(check.stdout.match(/^note:/gm).length, 1, "one plain note");
  /* Pictures alone tell it too (an exploration photographed, its generated file set aside). */
  rmSync(path.join(canvasDir, "generated"), { recursive: true });
  write(root, "design-canvas/shots/tasks/manifest.json", JSON.stringify({ shots: [{ screenId: "start-1-header" }, { screenId: "start-2-footer-empty" }] }));
  assert.deepEqual(planProblems(older, { root, canvasDir, slug: "tasks" }).problems, []);
  /* A third, new option beside the built ones needs its plan. */
  const grown = clone(older);
  grown.questions[0].options = 3;
  grown.questions[0].plan.push({ answers: "A shortcut key opens the new task form anywhere" });
  assert.match(planProblems(grown, { root, canvasDir, slug: "tasks" }).problems.join("\n"), /^start, option 3: no requirement plan yet/m);
  grown.questions[0].plan[2] = fullPlan(grown.questions[0], 2, grown.questions[0].plan[2]);
  assert.deepEqual(planProblems(grown, { root, canvasDir, slug: "tasks" }).problems, [], "a full plan beside the built ones passes");
  /* A new question in the same map needs plans. */
  const wider = clone(older);
  wider.questions.push({ ...clone(older.questions[0]), id: "finish", surface: "The Done Tasks" });
  assert.match(planProblems(wider, { root, canvasDir, slug: "tasks" }).problems.join("\n"), /^finish, option 1: no requirement plan yet/m);
});

test("the plans survive --next-round, --restore, --remove and --retire", () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  const three = clone(MAP);
  const KEY = fullPlan(three.questions[0], 2, { answers: "A shortcut key opens the new task form from anywhere on the page" });
  three.questions[0].options = 3;
  three.questions[0].plan.push(KEY);
  three.questions.push({ ...clone(three.questions[0]), id: "finish", surface: "The Done Tasks" });
  write(root, "design-canvas/project/explore/tasks/map.json", JSON.stringify(three));
  /* Different option names on each page, so each page is a panel of its own (the same names would make one look across both). */
  for (const name of ["1-header", "2-row", "3-key"]) write(root, `design-canvas/project/explore/tasks/start/${name}.tsx`, "export const option = {};\n");
  for (const name of ["1-done-header", "2-done-row", "3-done-key"]) write(root, `design-canvas/project/explore/tasks/finish/${name}.tsx`, "export const option = {};\n");
  assert.equal(run(root, "--check").status, 0, run(root, "--check").stderr);
  /* A like on option 1 of start: the next round refines exactly it, and its plan stays; the others' plans go aside with them. */
  write(root, "design-canvas/comments/tasks.json", JSON.stringify({ comments: [{ id: "c1", screenId: "start-1-header", kind: "like", note: "Liked." }] }));
  const next = run(root, "--next-round", "start", "--keep", "1", "--options", "1");
  assert.equal(next.status, 0, next.stderr);
  assert.match(next.stdout, /2 set aside in design-canvas\/rounds\/explore-tasks-start-round1, their plans with them\. Next, and nothing else: refine each kept option's plan in the map against the reviewer's comments on it/);
  let map = JSON.parse(readFileSync(path.join(canvasDir, "project/explore/tasks/map.json"), "utf8"));
  assert.deepEqual(map.questions[0].plan, [PLAN], "the liked option's next take keeps its plan, to be refined");
  const aside = JSON.parse(readFileSync(path.join(canvasDir, "rounds/explore-tasks-start-round1/plans.json"), "utf8"));
  assert.deepEqual(Object.keys(aside), ["2-row", "3-key"]);
  assert.deepEqual(aside["3-key"], KEY);
  /* --restore brings an option back with its plan, and the map needs no edit first. */
  const restored = run(root, "--next-round", "start", "--keep", "1", "--restore", "3-key", "--options", "2", "--asked-for-more");
  assert.equal(restored.status, 0, restored.stderr);
  map = JSON.parse(readFileSync(path.join(canvasDir, "project/explore/tasks/map.json"), "utf8"));
  assert.deepEqual(map.questions[0].plan, [PLAN, KEY], "kept and restored, in the option files' number order");
  assert.ok(existsSync(path.join(canvasDir, "project/explore/tasks/start/3-key.tsx")));
  assert.equal(problemsOf(root, map), "");
  /* --remove keeps the removed question's entry, its plans included. */
  const removed = run(root, "--remove", "finish");
  assert.equal(removed.status, 0, removed.stderr);
  const removedDir = path.join(canvasDir, "rounds", readdirSync(path.join(canvasDir, "rounds")).find((name) => name.startsWith("removed-explore-tasks-finish-")));
  assert.deepEqual(JSON.parse(readFileSync(path.join(removedDir, "question.json"), "utf8")).plan, three.questions[1].plan);
  /* --retire sets the map aside whole. */
  const retired = retireExploration({ canvasDir, slug: "tasks" });
  assert.ok(!retired.error, retired.error);
  assert.deepEqual(JSON.parse(readFileSync(path.join(retired.aside, "explore", "map.json"), "utf8")).questions[0].plan, [PLAN, KEY]);
});

test("a dropped option's plan comes from the round's record when the map was already rewritten for the next round", () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  write(root, "design-canvas/project/explore/tasks/start/1-header.tsx", "export const option = {};\n");
  write(root, "design-canvas/project/explore/tasks/start/2-row.tsx", "export const option = {};\n");
  write(root, "design-canvas/rounds/explore-tasks.plans.json", JSON.stringify({ start: { "1-header": PLAN, "2-row": SECOND } }));
  /* The reviewer liked 1 and asked for more: the agent writes the next round's plan (1 kept, 2 new) before --next-round. */
  const THIRD = fullPlan(MAP.questions[0], 1, { answers: "A floating bar under the list holds the form while the list stays in view" });
  const FOURTH = fullPlan(MAP.questions[0], 2, { answers: "A keyboard shortcut opens the form from anywhere on the page, with a hint in the header" });
  write(root, "design-canvas/project/explore/tasks/map.json", JSON.stringify({ ...MAP, questions: [{ ...MAP.questions[0], plan: [PLAN, THIRD, FOURTH] }] }));
  write(root, "design-canvas/comments/tasks.json", JSON.stringify({ comments: [{ id: "c1", screenId: "start-1-header", kind: "like", note: "Liked." }] }));
  const next = run(root, "--next-round", "start", "--keep", "1", "--options", "3", "--asked-for-more");
  assert.equal(next.status, 0, next.stderr);
  assert.deepEqual(JSON.parse(readFileSync(path.join(canvasDir, "rounds/explore-tasks-start-round1/plans.json"), "utf8")), { "2-row": SECOND });
});

test("--print shows each planned option in two or three lines; --plan prints one whole plan with the reference rule", () => {
  const root = project();
  write(root, "design-canvas/project/explore/tasks/map.json", JSON.stringify(MAP));
  write(root, "design-canvas/evidence/tasks/base.md", "Each direction owns src/looks/<name>.tsx and src/looks/<name>.css.\n");
  const printed = run(root, "--print");
  assert.equal(printed.status, 0, printed.stderr);
  assert.match(
    printed.stdout,
    / {3}1\. A New Task button in the page header opens the form in a side sheet while the list stays in view\n {6}From Listly, inbox screen: a single primary add button at the header's right end, and a sheet that slides over the list instead of a new page\n {6}Differs: The only option that keeps the list untouched and moves starting a task into the header\n {3}2\. An empty row/,
  );
  assert.doesNotMatch(printed.stdout, /Page header|Inter, the product's own/, "the whole plan stays out of the short lines");
  assert.deepEqual(planShortLines(PLAN).length, 3);
  assert.ok(!planShortLines({ ...PLAN, references: { none: "none were given. Mobbin is not connected" } }).some((line) => /^No references/.test(line)), "there is no line for a plan without references");
  const whole = run(root, "--plan", "start/1");
  assert.equal(whole.status, 0, whole.stderr);
  assert.equal(whole.stdout.trim(), planText(MAP.questions[0], 0));
  assert.match(whole.stdout, /^The Tasks Page, option 1: A New Task button/);
  assert.match(whole.stdout, /\nThe screen, top to bottom:\n- Page header: the title Tasks/);
  assert.match(whole.stdout, /\n- No Tasks Yet: no rows yet/);
  assert.match(whole.stdout, /\nReferences \(layout, structure and feel are taken; content, texts and data stay the product's own\):\n- Listly, inbox screen \(listly-inbox\.png\): a single primary/);
  assert.match(whole.stdout, /\nLook \(inside the product's own look: its own colors\):\n- Font: Inter/);
  const newLook = planText({ ...MAP.questions[0], literal: true, plan: [{ ...PLAN, look: { ...PLAN.look, case: "new look", color: "Listly's sand and green, adapted" } }] }, 0);
  assert.match(newLook, /References \(copied as they are, as the reviewer asked\)/);
  assert.match(newLook, /Look \(a new look: the references' color world and mood, adapted to the product; never a brand's exact palette, logo or texts\)/);
  assert.match(run(root, "--plan", "start/9").stderr, /--plan <question>\/<n> names an option of the tasks map by its number or its file's name \(start\/1\.\.2\)/);
  assert.match(mapProblems({ ...MAP, questions: [{ ...MAP.questions[0], literal: "yes" }] }, { root, slug: "tasks" }).join("\n"), /"literal" is true only when the reviewer asks/);
});

test("the round (snap.mjs --explore) refuses a missing or thin plan in a second, before it asks for the app", () => {
  const root = project();
  const map = clone(MAP);
  map.questions[0].plan[0] = { ...clone(PLAN), look: undefined };
  map.questions[0].plan[1] = { answers: "A row at the foot of the list starts a new task" };
  write(root, "design-canvas/project/explore/tasks/map.json", JSON.stringify(map));
  const round = spawnSync(process.execPath, [path.join(TOOL, "explore-round.mjs"), "--canvas", "tasks", "--project", root], { encoding: "utf8" });
  assert.equal(round.status, 1);
  assert.equal(
    round.stderr.trim(),
    [
      "explore-round: tasks cannot be built:",
      '  - start, option 1: its plan misses its look, named ("look")',
      '  - start, option 2: no requirement plan yet: write its six parts, "differs", "screen", "states", "reuse", "references", "look" (references/declaration.md, "The question map")',
    ].join("\n"),
  );
});

test("the shared fixture's plans are whole plans", () => {
  const root = project();
  const bare = clone(MAP);
  bare.questions[0].plan = [{ answers: "One" }, { answers: "Two" }];
  assert.deepEqual(planProblems(withPlans(bare), { root, canvasDir: path.join(root, "design-canvas"), slug: "tasks" }).problems, []);
});

test("a plan with reference pictures passes; one that says none, or names none, is refused with the way to give them", () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  assert.deepEqual(planProblems(withPlans(MAP), { root, canvasDir, slug: "tasks" }).problems, []);
  const none = withPlans(MAP);
  none.questions[0].plan[0].references = { none: "the reviewer was asked for reference pictures and has none; the list leads the screen with the add button in the header" };
  none.questions[0].plan[1].references = [];
  const said = planProblems(none, { root, canvasDir, slug: "tasks" }).problems.join("\n");
  assert.match(said, /start, option 1: an exploration is built only from reference pictures, and this one names none: keep the reviewer's pictures, or screens found with Mobbin for the products they name, in design-canvas\/evidence\/tasks\/references\/<screen>\/ with notes\.md and name them in "references"; with none given, ask with .*--canvas tasks --ask-references, end the turn and wait for them/);
  assert.match(said, /start, option 2: an exploration is built only from reference pictures/);
});

