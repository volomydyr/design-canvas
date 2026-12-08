/**
 * The exploration path: the question map (explore-map.mjs), the option check (option-lint.mjs) and the hook's refusals for both.
 *
 *   node --test tool/tests/explore.test.mjs
 *
 * What these tests prove:
 *   - A map is refused when a state names code that does not exist, names nothing and is not marked new, or a question has no
 *     states; a whole map passes. Its real screens around the options (`context`), today's design shown only on `compare`, and a
 *     page of its own only on `standalone` are checked. A panel leaves with --remove, its notes and likes listed; --done prints the
 *     steps; --next-round lets options go only on a verdict; an argument the tool does not read is refused.
 *   - An option is refused for a raw button (unless the file says why it is one of a kind), a state the map names that it does
 *     not render, and an import that does not resolve (a missing project file, a file of the canvas outside explore/, a package
 *     not installed). The words the product never prints are listed as new copy.
 *   - The hook refuses an option edit that fails the check, a shell command that writes an option (never an app file), and a
 *     canvas command in a session that never loaded the skill; it lets a passing edit and the canvas's own commands through.
 *   The option check reads files with the project's own TypeScript: these tests take it from CANVAS_TEST_PROJECT and skip without it.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { contextScreens, doneSteps, drawnStates, handCanvas, joinExploration, mapProblems, mapText, measuredLine, mustBeInScreen, REMOVED_MARK, removedQuestions, removeQuestion, retireExploration, roundFrames, slottedIn, todayFrame } from "../explore-map.mjs";
import { planPins } from "../comment-integrity.mjs";
import { lintCanvas, lintOption, nativeOptionRoute, optionPages, projectTypescript, writeOptionRegistry } from "../option-lint.mjs";
import { withReferences, withPlans } from "./plan-fixture.mjs";
import { scratchSkill } from "./skill-tools.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
/* The skill folder this hook runs from: a load counts only when it names that folder (reminders.mjs). */
const SKILL_ROOT = path.resolve(TOOL, "..");
const TS_FROM = process.env.CANVAS_TEST_PROJECT && path.join(process.env.CANVAS_TEST_PROJECT, "node_modules", "typescript");
const withTs = TS_FROM && existsSync(TS_FROM) ? test : (name, run) => test(name, { skip: "set CANVAS_TEST_PROJECT to a project with typescript" }, run);
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const write = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};

/** A small product: a button with sizes, a card, a store that produces an empty state, and the canvas folder. */
function project() {
  const root = mkdtempSync(path.join(tmpdir(), "explore-"));
  made.push(root);
  write(root, "package.json", JSON.stringify({ name: "planner", private: true }));
  write(root, "tsconfig.json", JSON.stringify({ compilerOptions: { paths: { "@/*": ["./*"] } } }));
  write(root, "components/ui/button.tsx", 'import { cva } from "class-variance-authority";\nexport const Button = (p: any) => <button {...p} />;\n');
  write(root, "components/ui/card.tsx", "export const Card = (p: any) => <div {...p} />;\nexport const Heading = (p: any) => <h2 {...p} />;\n");
  write(root, "lib/tasks.ts", "export function tasks() {\n  return [];\n}\n");
  write(root, "app/page.tsx", 'import { Card } from "@/components/ui/card";\nexport default function Page() {\n  return <Card>Tasks</Card>;\n}\n');
  mkdirSync(path.join(root, "node_modules"), { recursive: true });
  if (TS_FROM && existsSync(TS_FROM)) symlinkSync(TS_FROM, path.join(root, "node_modules", "typescript"));
  mkdirSync(path.join(root, "design-canvas", "project"), { recursive: true });
  return root;
}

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
      plan: [
        { answers: "A button in the page header starts a new task" },
        { answers: "A row at the foot of the list starts a new task" },
      ],
      today: { route: "/" },
      slot: "app/page.tsx:3",
      reuse: [{ what: "The card", file: "components/ui/card.tsx" }],
      states: [
        { id: "default", label: "Tasks Listed", source: "app/page.tsx:3" },
        { id: "empty", label: "No Tasks Yet", source: "lib/tasks.ts:2" },
      ],
      cases: [{ case: "tasks already listed", states: ["default"] }],
    },
  ],
};
const clone = (value) => JSON.parse(JSON.stringify(value));

test("every case the reviewer named has a state, or the map is refused; the plan lists the cases beside their states", () => {
  const root = project();
  const asked = (cases) => mapProblems({ ...MAP, questions: [{ ...MAP.questions[0], cases }] }, { root, slug: "tasks" }).join("\n");
  assert.equal(asked(MAP.questions[0].cases), "");
  assert.equal(asked([]), "", "none named");
  assert.match(asked(undefined), /"cases" lists every case the reviewer named/);
  assert.match(asked([{ case: "a stack beside the photo", states: [] }]), /"a stack beside the photo" has no state/);
  assert.match(asked([{ case: "a stack beside the photo", states: ["stack"] }]), /points at "stack", which is neither a state nor a real screen around the options/);
  /* One of today's real screens around the options shows a case too. */
  const context = [{ id: "pairing", label: "Pairing Starts", route: "/pair", expect: ["Pair a device"], after: "start" }];
  const withContext = { ...MAP, questions: [{ ...MAP.questions[0], context, cases: [{ case: "the pairing step first", states: ["pairing"] }] }] };
  assert.deepEqual(mapProblems(withContext, { root, slug: "tasks" }), []);
  assert.match(mapText(withContext), /- the pairing step first: Pairing Starts \(as the app has it\)/);
  assert.match(mapText(MAP), /The cases you named, and where each is shown:\n {3}- tasks already listed: Tasks Listed/);
});

test("a case this round would not draw is refused: with several options only each option's first state is drawn", () => {
  const root = project();
  const later = (question) => mapProblems({ ...MAP, questions: [{ ...MAP.questions[0], cases: [{ case: "no tasks yet", states: ["empty"] }], ...question }] }, { root, slug: "tasks" }).join("\n");
  assert.match(later({}), /case 1: "no tasks yet" points at "empty", which this round does not draw: with 2 options a round draws each option in its first state only/);
  assert.equal(later({ allStates: true }), "", "every state drawn this round");
  assert.equal(later({ options: 1, plan: MAP.questions[0].plan.slice(0, 1) }), "", "a refined panel draws every state");
  const both = mapProblems({ ...MAP, questions: [{ ...MAP.questions[0], cases: [{ case: "a full list or none", states: ["default", "empty"] }] }] }, { root, slug: "tasks" });
  assert.equal(both.length, 1, "only the undrawn state of a case is refused");
});

test("plan paperwork is never refused on its word count", () => {
  const root = project();
  const short = { ...MAP.questions[0], asked: "bigger shutter", plan: [{ answers: "Larger shutter, same place" }, { answers: "Shutter left" }], cases: [{ case: "listed", states: ["default"] }] };
  assert.deepEqual(mapProblems({ ...MAP, questions: [short] }, { root, slug: "tasks" }), []);
  const blank = { ...short, asked: " ", plan: [{ answers: "" }, { answers: "Shutter left" }], cases: [{ case: " ", states: ["default"] }] };
  const problems = mapProblems({ ...MAP, questions: [blank] }, { root, slug: "tasks" }).join("\n");
  assert.match(problems, /"asked" holds what the reviewer asked/);
  assert.match(problems, /plan 1: "answers" is one sentence/);
  assert.match(problems, /case 1: "case" names what the reviewer named/);
});

test("two questions with the same surface are refused: a panel is headed by its surface alone", () => {
  const root = project();
  const twins = clone(MAP);
  twins.questions.push({ ...clone(MAP.questions[0]), id: "start-again", title: "What Does a Task Ask?" });
  assert.match(mapProblems(twins, { root, slug: "tasks" }).join("\n"), /question start-again: the same "surface" as question start/);
  twins.questions[1].surface = "The Tasks Page Form";
  assert.deepEqual(mapProblems(twins, { root, slug: "tasks" }), []);
});

test("a whole map passes, and a state with no code behind it, unmarked, is refused", () => {
  const root = project();
  assert.deepEqual(mapProblems(MAP, { root, slug: "tasks" }), []);
  const missing = clone(MAP);
  missing.questions[0].states[1] = { id: "empty", label: "No Tasks Yet", source: "lib/gone.ts:4" };
  assert.match(mapProblems(missing, { root, slug: "tasks" }).join("\n"), /lib\/gone\.ts does not exist/);
  const bare = clone(MAP);
  delete bare.questions[0].states[1].source;
  assert.match(mapProblems(bare, { root, slug: "tasks" }).join("\n"), /no "source".*or mark it "new": true/);
  const marked = clone(bare);
  marked.questions[0].states[1].new = true;
  assert.deepEqual(mapProblems(marked, { root, slug: "tasks" }), []);
  const none = clone(MAP);
  none.questions[0].states = [];
  assert.match(mapProblems(none, { root, slug: "tasks" }).join("\n"), /no states/);
  const uncounted = clone(MAP);
  delete uncounted.questions[0].options;
  assert.match(mapProblems(uncounted, { root, slug: "tasks" }).join("\n"), /"options" is how many options this panel gets/);
});

test("today's frame is photographed the way its map says: a surface that never settles is animated, as an option's state would be", () => {
  const root = project();
  assert.deepEqual(todayFrame({ route: "/share", animated: true, fullPage: true, within: ["Share"] }), {
    route: "/share",
    expectSelector: "body",
    scopeWords: ["Share"],
    animated: true,
    fullPage: true,
  });
  assert.deepEqual(todayFrame({ route: "/share", expect: ["Share"] }), { route: "/share", expect: ["Share"] });
  const spinning = clone(MAP);
  spinning.questions[0].today = { route: "/tasks", animated: true };
  assert.deepEqual(mapProblems(spinning, { root, slug: "tasks" }), []);
  spinning.questions[0].today.animated = "yes";
  assert.match(mapProblems(spinning, { root, slug: "tasks" }).join("\n"), /today "animated" is true or false/);
});

test("a first round draws each option in its main state only, even when its file renders more; every state once refined or asked for", () => {
  const states = [{ id: "set" }, { id: "default" }];
  assert.deepEqual(drawnStates({ options: 3, states }, ["set", "default"]).map((one) => one.id), ["set"]);
  assert.deepEqual(drawnStates({ options: 1, states }, ["set", "default"]).map((one) => one.id), ["set", "default"]);
  assert.deepEqual(drawnStates({ options: 3, allStates: true, states }, ["set", "default"]).map((one) => one.id), ["set", "default"]);
  assert.deepEqual(drawnStates({ options: 1, states }, ["set"]).map((one) => one.id), ["set"], "only what the file renders");
});

test("a map waiting for its round holds nothing: an edit to the app goes through, and a round's time is quoted only from one measured", () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  write(root, "design-canvas/project/explore/tasks/map.json", JSON.stringify(MAP));
  const edit = hook(root, { hook_event_name: "PreToolUse", tool_name: "Edit", tool_input: { file_path: path.join(root, "components/ui/card.tsx"), old_string: "div", new_string: "section" } });
  assert.ok(!denied(edit), JSON.stringify(edit));
  assert.match(measuredLine(canvasDir, "tasks"), /No exploration round has been measured in this project yet/);
  write(root, "design-canvas/rounds/explore-other.timing.json", JSON.stringify({ at: "2026-10-23T20:00:00.000Z", frames: 26, seconds: 15.2 }));
  assert.match(measuredLine(canvasDir, "tasks"), /the last round of other built 26 frame\(s\) in 15s/);
});

test("a panel draws at most eight states of an option: more come in groups, a panel each", () => {
  const root = project();
  const many = clone(MAP);
  many.questions[0].options = 1;
  many.questions[0].plan = [MAP.questions[0].plan[0]];
  many.questions[0].states = Array.from({ length: 10 }, (_, n) => ({ id: `s${n}`, label: `State Number ${n + 1}`, new: true }));
  many.questions[0].cases = [];
  assert.match(mapProblems(many, { root, slug: "tasks" }).join("\n"), /10 states drawn in one panel, more than the 8 a panel holds: give the states a "group" each/);
  many.questions[0].states.forEach((state, n) => (state.group = n < 5 ? "Adding Photos" : "After a Tool"));
  assert.deepEqual(mapProblems(many, { root, slug: "tasks" }), []);
  assert.match(mapText(many), /State Number 6 \(new: nothing in today's code does this\), in the "After a Tool" panel/);
  many.questions[0].states[0].group = "  ";
  assert.match(mapProblems(many, { root, slug: "tasks" }).join("\n"), /"group" names the panel this state is drawn in/);
  /* A first round draws each option in its main state only, so its many states fill no panel yet. */
  const first = clone(MAP);
  first.questions[0].states = many.questions[0].states.map(({ group, ...state }) => state);
  first.questions[0].cases = [];
  assert.deepEqual(mapProblems(first, { root, slug: "tasks" }), []);
});

test("a question removed with --remove lets the notes that run listed go with it, and no other", () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  const dir = path.join(canvasDir, "project", "explore", "tasks");
  const both = clone(MAP);
  both.questions.push({ ...clone(MAP.questions[0]), id: "start-late", surface: "Late start" });
  write(root, path.relative(root, path.join(dir, "map.json")), JSON.stringify(both));
  for (const id of ["start", "start-late"]) mkdirSync(path.join(dir, id), { recursive: true });
  assert.equal(removedQuestions(canvasDir, "tasks"), null, "nothing removed");
  writeFileSync(path.join(dir, "map.json"), JSON.stringify(MAP));
  writeFileSync(path.join(dir, "start-late", REMOVED_MARK), JSON.stringify({ at: "2026-11-03T10:00:00.000Z", notes: ["c2"] }));
  const removed = removedQuestions(canvasDir, "tasks");
  assert.equal(removed("start-late-1"), true);
  assert.equal(removed("start-late-today", "c2"), true, "a note the run listed");
  assert.equal(removed("start-late-today", "c9"), false, "a note the run never listed holds the capture");
  assert.equal(removed("start-1"), false, "the longest question id decides whose frame it is");
  assert.equal(removed("other-1"), false);
});

test("a question dropped from the map by hand releases nothing: its notes hold the capture like any frame that is gone", () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  const dir = path.join(canvasDir, "project", "explore", "tasks");
  for (const id of ["start", "start-late"]) mkdirSync(path.join(dir, id), { recursive: true });
  write(root, path.relative(root, path.join(dir, "map.json")), JSON.stringify(MAP));
  assert.equal(removedQuestions(canvasDir, "tasks"), null, "a folder the map does not list, with no mark, is not removed");
  const comments = [{ id: "c1", screenId: "start-late-1-header", note: "Too far from the list" }];
  const plan = planPins({ comments, declared: new Map([["start-1-header", {}]]), successors: {}, removed: removedQuestions(canvasDir, "tasks") });
  assert.deepEqual(plan.released, []);
  assert.deepEqual(plan.refused.map((one) => [one.frame, one.unread]), [["start-late-1-header", ["c1"]]]);
});

test("how a state is photographed is checked like the rest of the map", () => {
  const root = project();
  const photographedWhole = clone(MAP);
  photographedWhole.questions[0].states[0].fullPage = true;
  assert.deepEqual(mapProblems(photographedWhole, { root, slug: "tasks" }), []);
  photographedWhole.questions[0].states[0].fullPage = "yes";
  assert.match(mapProblems(photographedWhole, { root, slug: "tasks" }).join("\n"), /"fullPage" is true or false/);
});

test("today's design always comes with an exploration of an existing screen, and the options get a page of their own only on standalone", () => {
  const root = project();
  const asMap = (question) => ({ ...MAP, questions: [question] });
  assert.deepEqual(mapProblems(asMap({ ...MAP.questions[0], compare: true }), { root, slug: "tasks" }), []);
  assert.match(mapProblems(asMap({ ...MAP.questions[0], compare: "yes" }), { root, slug: "tasks" }).join("\n"), /"compare" is true or false: an exploration of an existing screen always shows its original/);
  assert.match(mapProblems(asMap({ ...MAP.questions[0], compare: false }), { root, slug: "tasks" }).join("\n"), /"compare" is false, but the original always comes with an exploration of an existing screen/);
  const fresh = { ...clone(MAP.questions[0]), today: null, compare: true };
  delete fresh.slot;
  assert.match(mapProblems(asMap(fresh), { root, slug: "tasks" }).join("\n"), /"compare" is true only on a question with a "today"/);
  assert.match(mapText(asMap(MAP.questions[0])), /Original: \/, the options drawn inside it, photographed as it is today: each option's switch flips to it/);
  assert.equal(mustBeInScreen(MAP.questions[0]), true);
  assert.equal(mustBeInScreen({ ...MAP.questions[0], standalone: true }), false);
  assert.equal(mustBeInScreen({ ...MAP.questions[0], today: null }), false);
  const own = { ...clone(MAP.questions[0]), standalone: true };
  delete own.slot;
  assert.deepEqual(mapProblems(asMap(own), { root, slug: "tasks" }), [], "a page of its own needs no slot");
  assert.match(mapText(asMap(own)), /the options on a page of their own/);
  assert.match(mapProblems(asMap({ ...MAP.questions[0], standalone: "yes" }), { root, slug: "tasks" }).join("\n"), /"standalone" is true only/);
});

test("the real screens around a question's options are listed as context: an id, a label and the app's route, before or after the options", () => {
  const root = project();
  const asMap = (question) => ({ ...MAP, questions: [question] });
  const context = [
    { id: "camera", label: "Camera Ready", route: "/camera", expect: ["Camera Ready"], steps: [{ click: "Start" }] },
    { id: "pairing", label: "Pairing Starts", route: "/pair", expect: ["Pair a device"], after: "start" },
  ];
  assert.deepEqual(mapProblems(asMap({ ...MAP.questions[0], context }), { root, slug: "tasks" }), []);
  const { start, end } = contextScreens({ context });
  assert.deepEqual([start.map((one) => one.id), end.map((one) => one.id)], [["pairing"], ["camera"]]);
  assert.match(mapText(asMap({ ...MAP.questions[0], context })), /Shown before the options, as the app has them: Pairing Starts\n.*Shown after the options, as the app has them: Camera Ready/);
  const bad = (one) => mapProblems(asMap({ ...MAP.questions[0], context: [one] }), { root, slug: "tasks" }).join("\n");
  assert.match(bad({ id: "1-camera", label: "Camera Ready", route: "/camera", expect: ["Camera Ready"] }), /"id" starts with a letter/, "never an option's id");
  assert.match(bad({ id: "today", label: "Camera Ready", route: "/camera", expect: ["Camera Ready"] }), /"today" is taken by today's design frame \(start-today\)/);
  assert.match(bad({ id: "camera", label: "Camera Ready", route: "camera", expect: ["Camera Ready"] }), /"route" is the app's address/);
  assert.match(bad({ id: "camera", label: "Camera Ready", route: "/camera", expect: ["Camera Ready"], after: "end" }), /"after" is "start"/);
  /* A frame with nothing to look for passes on any page, a login redirect included, so every context screen names its words. */
  assert.match(bad({ id: "camera", label: "Camera Ready", route: "/camera" }), /"expect" lists one or more phrases this screen prints/);
  assert.match(bad({ id: "camera", label: "Camera Ready", route: "/camera", expect: [] }), /"expect" lists/);
  assert.match(bad({ id: "camera", label: "Camera Ready", route: "/camera", expect: [" "] }), /"expect" lists/);
  assert.match(mapProblems(asMap({ ...MAP.questions[0], context: [context[0], context[0]] }), { root, slug: "tasks" }).join("\n"), /the id is used twice/);
});

/* The options a round builds from, as the option check hands them over. */
const OPTIONS_OF = (question = "start") => [
  { question, id: "1-header", file: `design-canvas/project/explore/tasks/${question}/1-header.tsx`, states: ["default", "empty"], fields: { label: "Header", note: "In the header" } },
  { question, id: "2-footer", file: `design-canvas/project/explore/tasks/${question}/2-footer.tsx`, states: ["default"], fields: { label: "Footer", note: "At the foot" } },
];

test("one option's frames are named by their states, and every named group heads its panel, the first one too", () => {
  const question = {
    ...MAP.questions[0],
    options: 1,
    states: [
      { ...MAP.questions[0].states[0], id: "default", label: "Looking Nearby", group: "First Visit" },
      { ...MAP.questions[0].states[1], id: "empty", label: "Nothing Found", group: "When Something Goes Wrong" },
    ],
  };
  const map = { ...MAP, questions: [question] };
  const { explorations } = roundFrames({ slug: "tasks", map, built: map.questions, options: [OPTIONS_OF()[0]] });
  assert.deepEqual(explorations.map((one) => one.surface), [`${question.surface}: First Visit`, `${question.surface}: When Something Goes Wrong`]);
  assert.equal(explorations[0].screens[0].label, "Looking Nearby", "a state's name, not the option's");
  /* With options to choose between, a row still starts with its option's name. */
  const both = roundFrames({ slug: "tasks", map: MAP, built: MAP.questions, options: OPTIONS_OF() }).explorations[0].screens;
  assert.deepEqual(both.filter((one) => !one.under).map((one) => one.label), ["Header", "Footer"]);
});

test("a question about a screen that exists draws each option inside that screen, at its slot, with today's frame behind every option's switch", () => {
  const { explorations, reference } = roundFrames({ slug: "tasks", map: MAP, built: MAP.questions, options: OPTIONS_OF() });
  const [panel] = explorations;
  assert.deepEqual(panel.screens.map((one) => one.id), ["start-1-header", "start-2-footer"]);
  assert.equal(panel.screens[0].route, "/?explore=tasks/start/1-header&state=default", "the real page, the option named for its slot");
  assert.deepEqual(panel.screens[0].source, ["design-canvas/project/explore/tasks/start/1-header.tsx", "app/page.tsx"]);
  assert.equal(panel.original, "start-today", "the original comes with no compare written");
  assert.deepEqual(reference.screens.map((one) => one.id), ["start-today"], "today's screen is photographed");
  const compared = { ...MAP, questions: [{ ...MAP.questions[0], compare: true }] };
  const shown = roundFrames({ slug: "tasks", map: compared, built: compared.questions, options: OPTIONS_OF() });
  assert.equal(shown.explorations[0].original, "start-today");
  assert.ok(shown.explorations[0].screens.every((one) => one.redesigns === "start-today"));
  assert.deepEqual(shown.reference.screens.map((one) => [one.id, one.route]), [["start-today", "/"]]);
  const own = { ...MAP, questions: [{ ...MAP.questions[0], standalone: true, slot: undefined }] };
  assert.equal(roundFrames({ slug: "tasks", map: own, built: own.questions, options: OPTIONS_OF() }).explorations[0].screens[0].route, "/design-canvas/explore/tasks/start/1-header?state=default", "a page of its own");
  const ownWithSlot = { ...MAP, questions: [{ ...MAP.questions[0], standalone: true }] };
  assert.equal(slottedIn(ownWithSlot.questions[0]), false, "a page of its own is never slotted, whatever its slot says");
  const ownScreen = roundFrames({ slug: "tasks", map: ownWithSlot, built: ownWithSlot.questions, options: OPTIONS_OF() }).explorations[0].screens[0];
  assert.equal(ownScreen.route, "/design-canvas/explore/tasks/start/1-header?state=default");
  assert.deepEqual(ownScreen.source, ["design-canvas/project/explore/tasks/start/1-header.tsx"]);
});

test("a context screen is a frame of the real app at its route, in flow order around the options, and never an option", () => {
  const question = {
    ...MAP.questions[0],
    context: [
      { id: "camera", label: "Camera Ready", route: "/camera", expect: ["Camera Ready"], steps: [{ click: "Start" }] },
      { id: "pairing", label: "Pairing Starts", route: "/pair", expect: ["Pair a device"], after: "start" },
    ],
  };
  const map = { ...MAP, questions: [question] };
  const { explorations, frameOf } = roundFrames({ slug: "tasks", map, built: map.questions, options: OPTIONS_OF() });
  const screens = explorations[0].screens;
  assert.deepEqual(screens.map((one) => one.id), ["start-pairing", "start-1-header", "start-2-footer", "start-camera"]);
  const camera = screens.at(-1);
  assert.deepEqual(
    { route: camera.route, steps: camera.steps, context: camera.context, expect: camera.expect, expectSelector: camera.expectSelector },
    { route: "/camera", steps: [{ click: "Start" }], context: true, expect: ["Camera Ready"], expectSelector: undefined },
    "the screen's own words are its proof, never any page at all",
  );
  assert.ok(!("redesigns" in camera) && !camera.sparse && !camera.under, "the app as it is, no switch, no option");
  assert.ok(!frameOf.has("start-camera"), "never compared with the options' pictures");
});

test("today's data rules go on every frame that opens the real screen, checked and merged as a screen's", async () => {
  const { mergeNetwork, parseNetwork } = await import("../network.mjs");
  const root = project();
  const network = [
    { answer: "ProductDetails", data: { product: { id: "47137", name: "Ring" } } },
    { answer: "SaveProduct", data: { saveProduct: { ok: true } } },
  ];
  const map = clone(MAP);
  Object.assign(map.questions[0], { compare: true, today: { route: "/", network }, context: [{ id: "camera", label: "Camera Ready", route: "/camera", expect: ["Camera Ready"] }] });
  assert.deepEqual(mapProblems(map, { root, slug: "tasks" }), [], "a map with today's network passes");
  const { explorations, reference } = roundFrames({ slug: "tasks", map, built: map.questions, options: OPTIONS_OF() });
  const options = explorations[0].screens.filter((one) => !one.context);
  assert.equal(options.length, 2);
  for (const frame of [...options, ...reference.screens]) assert.deepEqual(frame.network, network, `${frame.id} carries today's rules`);
  assert.equal(explorations[0].screens.find((one) => one.context).network, undefined, "a context screen is another screen, with no rules of today's");
  assert.deepEqual(parseNetwork(reference.screens[0].network, reference.screens[0].id), network, "the frame passes the capture's own check");
  const merged = mergeNetwork([{ answer: "ProductDetails", data: {} }, { hold: "ProductList" }], options[0].network).rules.map((rule) => [rule.op, rule.scope]);
  assert.deepEqual(merged, [["ProductDetails", "screen"], ["ProductList", "canvas"], ["SaveProduct", "screen"]], "per operation, the frame's rule replacing the canvas's");
  const own = clone(map);
  own.questions[0].standalone = true;
  assert.ok(roundFrames({ slug: "tasks", map: own, built: own.questions, options: OPTIONS_OF() }).explorations[0].screens.filter((one) => !one.context).every((one) => !one.network), "an option on a page of its own does not open the real screen");
  const other = clone(map);
  other.questions.push({ ...clone(map.questions[0]), id: "again", surface: "The Tasks Page Again", today: { route: "/" } });
  const shared = roundFrames({ slug: "tasks", map: other, built: other.questions, options: [...OPTIONS_OF(), ...OPTIONS_OF("again")] });
  assert.deepEqual(shared.reference.screens.map((one) => one.id), ["start-today", "again-today"], "the same route with other data is another today frame");
  const bad = (rules) => {
    const broken = clone(map);
    broken.questions[0].today.network = rules;
    return mapProblems(broken, { root, slug: "tasks" }).join("\n");
  };
  let expected = "";
  try {
    parseNetwork([{ answer: "ProductDetails", dta: {} }], "question start: today");
  } catch (error) {
    expected = error.message;
  }
  assert.ok(expected && bad([{ answer: "ProductDetails", dta: {} }]).includes(expected), "a typo is refused with the network check's own words");
  assert.match(bad({ answer: "ProductDetails" }), /question start: today: network must be a list of rules/);
  assert.match(bad([{ writes: "allow" }]), /writes is declared once, on the canvas/);
});

test("--remove takes a disliked panel out of the map, sets its files aside and lists the notes on its frames", async () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  const both = clone(MAP);
  both.questions.push({ ...clone(MAP.questions[0]), id: "start-late", surface: "Late Start" });
  write(root, "design-canvas/project/explore/tasks/map.json", JSON.stringify(both));
  write(root, "design-canvas/project/explore/tasks/start/1-header.tsx", GOOD);
  write(root, "design-canvas/project/explore/tasks/start-late/1-header.tsx", GOOD);
  write(root, "design-canvas/project/explore/tasks/start-late/2-footer.tsx", GOOD);
  write(root, "design-canvas/project/explore/tasks/start-late/inside.tsx", "export const Inside = () => null;\n");
  write(
    root,
    "design-canvas/comments/tasks.json",
    JSON.stringify({
      comments: [
        { id: "c1", screenId: "start-late-1-header", kind: "dislike", note: "No." },
        { id: "c2", screenId: "start-late-2-footer-empty", note: "Too far from the list" },
        { id: "c3", screenId: "start-1-header", note: "Bigger" },
        { id: "c4", screenId: "start-late-2-footer", kind: "like", note: "Liked." },
        { id: "c5", screenId: "start-1-header", kind: "like", note: "Liked." },
      ],
    }),
  );
  writeOptionRegistry(canvasDir);
  const run = (...args) => spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", "tasks", ...args, "--project", root], { encoding: "utf8" });
  const removed = run("--remove", "start-late");
  assert.equal(removed.status, 0, removed.stderr);
  assert.match(removed.stdout, /c2 on start-late-2-footer-empty: "Too far from the list"/);
  assert.doesNotMatch(removed.stdout, /c1|c3|c5/, "a dislike, and a note or like of another panel, are not listed");
  assert.match(removed.stdout, /liked option\(s\) of this panel, and they leave with it\. Tell the reviewer about each:\n {2}c4: a like on start-late-2-footer\n/, "a like on a removed option is never swept unseen");
  const map = JSON.parse(readFileSync(path.join(canvasDir, "project/explore/tasks/map.json"), "utf8"));
  assert.deepEqual(map.questions.map((one) => one.id), ["start"]);
  assert.deepEqual(readdirSync(path.join(canvasDir, "project/explore/tasks/start-late")), [REMOVED_MARK], "the emptied folder holds the mark of the removal");
  const mark = JSON.parse(readFileSync(path.join(canvasDir, "project/explore/tasks/start-late", REMOVED_MARK), "utf8"));
  assert.deepEqual(mark.notes, ["c2"], "the mark names the notes the run listed");
  assert.ok(!Number.isNaN(Date.parse(mark.at)));
  const aside = path.join(canvasDir, "rounds", readdirSync(path.join(canvasDir, "rounds")).find((name) => name.startsWith("removed-explore-tasks-start-late-")));
  assert.ok(existsSync(path.join(aside, "1-header.tsx.retired")) && existsSync(path.join(aside, "inside.tsx.retired")), "set aside, never deleted, out of every build");
  assert.doesNotMatch(readFileSync(path.join(canvasDir, "generated/explore.tsx"), "utf8"), /start-late/);
  assert.equal(removedQuestions(canvasDir, "tasks")("start-late-2-footer-empty", "c2"), true, "the next capture lets its listed notes go");
  assert.equal(removedQuestions(canvasDir, "tasks")("start-1-header"), false);
  assert.match(run("--remove", "nowhere").stderr, /names a question of the tasks map \(start\)/);
  assert.match((await removeQuestion({ canvasDir, slug: "tasks", questionId: "start" })).error, /the only question of the tasks map.*--retire/);
});

test("--next-round on a panel whose every option is disliked points to --remove", () => {
  const root = project();
  write(root, "design-canvas/project/explore/tasks/map.json", JSON.stringify(MAP));
  write(root, "design-canvas/project/explore/tasks/start/1-header.tsx", GOOD);
  write(root, "design-canvas/project/explore/tasks/start/2-footer.tsx", GOOD);
  const dislike = (id, screenId) => ({ id, screenId, kind: "dislike", note: "No." });
  write(root, "design-canvas/comments/tasks.json", JSON.stringify({ comments: [dislike("c1", "start-1-header"), dislike("c2", "start-2-footer")] }));
  const run = (...args) => spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", "tasks", ...args, "--project", root], { encoding: "utf8" });
  const next = run("--next-round", "start", "--keep", "1,2", "--options", "4");
  assert.notEqual(next.status, 0);
  assert.match(next.stderr, /every option on this panel is disliked, so the panel goes.*explore-map\.mjs --canvas tasks --remove start/);
  write(root, "design-canvas/comments/tasks.json", JSON.stringify({ comments: [dislike("c1", "start-1-header")] }));
  assert.doesNotMatch(run("--next-round", "start", "--keep", "1,2", "--options", "4").stderr, /every option on this panel is disliked/, "one option still standing is another round");
});

test("--next-round on a panel with some options disliked and none liked sends the disliked ones away and keeps the rest, nothing new unless asked", () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  const plan = [...MAP.questions[0].plan, { answers: "A shortcut key opens the new task form anywhere" }];
  write(root, "design-canvas/project/explore/tasks/map.json", JSON.stringify({ ...MAP, questions: [{ ...MAP.questions[0], options: 3, plan }] }));
  write(root, "design-canvas/project/explore/tasks/start/1-header.tsx", GOOD);
  write(root, "design-canvas/project/explore/tasks/start/2-footer.tsx", GOOD);
  write(root, "design-canvas/project/explore/tasks/start/3-key.tsx", GOOD);
  write(root, "design-canvas/comments/tasks.json", JSON.stringify({ comments: [{ id: "c1", screenId: "start-2-footer", kind: "dislike", note: "No." }] }));
  const run = (...args) => spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", "tasks", ...args, "--project", root], { encoding: "utf8" });
  const keptDisliked = run("--next-round", "start", "--keep", "1,2,3", "--options", "3");
  assert.notEqual(keptDisliked.status, 0, "a disliked option never stays");
  assert.match(keptDisliked.stderr, /disliked 2-footer on this panel and liked none: the disliked options leave and the rest stay, so the next round keeps exactly 1-header, 3-key \(--keep 1-header,3-key\)/);
  assert.match(run("--next-round", "start", "--keep", "1", "--options", "1").stderr, /keeps exactly 1-header, 3-key/, "an option not disliked stays");
  assert.match(run("--next-round", "start", "--keep", "1,3", "--options", "3").stderr, /no new option beside them \(--keep 1-header,3-key --options 2\).*--asked-for-more/s);
  const done = run("--next-round", "start", "--keep", "1,3", "--options", "2");
  assert.equal(done.status, 0, done.stderr);
  assert.ok(!existsSync(path.join(canvasDir, "project/explore/tasks/start/2-footer.tsx")), "the disliked option left");
  assert.ok(existsSync(path.join(canvasDir, "rounds/explore-tasks-start-round1/2-footer.tsx")), "set aside, never deleted");
  const map = JSON.parse(readFileSync(path.join(canvasDir, "project/explore/tasks/map.json"), "utf8"));
  assert.deepEqual(map.questions[0].plan, [plan[0], plan[2]], "the plan is cut to the options that stay, no map edit first");
  assert.ok(JSON.parse(readFileSync(path.join(canvasDir, "comments/tasks.json"), "utf8")).comments[0].consumedAt, "the dislike the round acted on is spent");
});

test("explore-map refuses an argument it does not read, rather than falling through to --check", () => {
  const root = project();
  write(root, "design-canvas/project/explore/tasks/map.json", JSON.stringify(withPlans(MAP)));
  withReferences(root, "tasks");
  const run = (...args) => spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", "tasks", ...args, "--project", root], { encoding: "utf8" });
  const old = run("--approve", "--said-file", "words.txt");
  assert.equal(old.status, 2);
  assert.match(old.stderr, /"--approve", "--said-file", "words\.txt": not an argument this tool reads\. It reads --canvas <slug> with one of: --check, --print, --next-round/);
  const check = run("--check");
  assert.equal(check.status, 0, check.stderr);
  assert.match(run("--next-round", "start", "--keep=1", "--options", "2").stderr, /"--keep=1": not an argument this tool reads/, "a value is given after its flag");
  write(root, "design-canvas/evidence/tasks/base.md", "Each direction owns src/looks/<name>.tsx and src/looks/<name>.css.\n");
  const projectForm = spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", "tasks", "--print", `--project=${root}`], { encoding: "utf8" });
  assert.equal(projectForm.status, 0, projectForm.stderr);
});

test("--done prints the steps that fold each pick into the app and retire the exploration", async () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  const two = clone(MAP);
  two.questions.push({ ...clone(MAP.questions[0]), id: "later", surface: "Later", today: null, slot: undefined });
  write(root, "design-canvas/project/explore/tasks/map.json", JSON.stringify(two));
  write(root, "design-canvas/project/explore/tasks/start/1-header.tsx", GOOD);
  write(root, "design-canvas/project/explore/tasks/start/2-footer.tsx", GOOD);
  write(root, "design-canvas/project/explore/tasks/later/1-row.tsx", GOOD);
  write(root, "design-canvas/comments/tasks.json", JSON.stringify({ comments: [{ id: "c1", screenId: "start-2-footer", kind: "like", note: "Liked." }] }));
  const { text } = await doneSteps({ canvasDir, slug: "tasks", map: two });
  assert.match(text, /The Tasks Page: design-canvas\/project\/explore\/tasks\/start\/2-footer\.tsx, in place of the element at app\/page\.tsx:3/);
  assert.doesNotMatch(text, /start\/1-header/, "an option not liked is not folded in");
  assert.match(text, /Later: design-canvas\/project\/explore\/tasks\/later\/1-row\.tsx, as the new page it stands for/, "a panel refined to one option is its pick");
  assert.match(text, /--canvas tasks --retire/);
  const run = spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", "tasks", "--done", "--project", root], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /tasks is done/);
  /* A like a round already acted on is spent: what remains is the pick, and with several remaining the reviewer is asked. */
  write(root, "design-canvas/comments/tasks.json", JSON.stringify({ comments: [{ id: "c1", screenId: "start-2-footer", kind: "like", note: "Liked.", consumedAt: "2026-11-02T10:00:00.000Z" }] }));
  const spent = (await doneSteps({ canvasDir, slug: "tasks", map: two })).text;
  assert.match(spent, /The Tasks Page: 2 options remain \(1-header, 2-footer\): ask the reviewer which one goes in, in place of the element at app\/page\.tsx:3/);
  assert.match(spent, /Later: design-canvas\/project\/explore\/tasks\/later\/1-row\.tsx/);
  rmSync(path.join(canvasDir, "project/explore/tasks/start/1-header.tsx"));
  assert.match((await doneSteps({ canvasDir, slug: "tasks", map: two })).text, /The Tasks Page: design-canvas\/project\/explore\/tasks\/start\/2-footer\.tsx, in place/, "a panel down to one option is its pick");
  /* A review file changed outside the canvas is an error, never an empty list of picks. */
  write(root, "design-canvas/comments/tasks.json", JSON.stringify({ comments: [{ id: "c1", screenId: "start-2-footer", kind: "like" }], sig: "not-the-canvas" }));
  assert.match((await doneSteps({ canvasDir, slug: "tasks", map: two })).error, /was changed outside the canvas/);
  const broken = spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", "tasks", "--done", "--project", root], { encoding: "utf8" });
  assert.equal(broken.status, 1);
  assert.match(broken.stderr, /was changed outside the canvas/);
});

const OPTION = (body) => `import { Button } from "@/components/ui/button";
import { Card, Heading } from "@/components/ui/card";

export const option = { label: "Start From the Page Header", note: "A button in the page header starts a task", pros: "Easy to find", cons: "One more button in the header" };

${body}
`;
const GOOD = OPTION(`export const states = {
  default: () => (
    <Card>
      <Heading>Tasks</Heading>
      <Button size="sm">New Task</Button>
      <Button size="sm" variant="outline">Import</Button>
    </Card>
  ),
  empty: () => <Card>No tasks yet</Card>,
};`);

function lint(root, text, question = MAP.questions[0]) {
  const file = path.join(root, "design-canvas", "project", "explore", "tasks", "start", "1-header.tsx");
  return lintOption({ ts: projectTypescript(root), root, file, text, question, words: "tasks new task" });
}

withTs("an option made of the product's parts passes, and its new words are listed", () => {
  const root = project();
  const result = lint(root, GOOD);
  assert.deepEqual(result.problems, []);
  assert.ok(result.newCopy.includes("Import"), JSON.stringify(result.newCopy));
  assert.deepEqual(result.fields.label, "Start From the Page Header");
});

withTs("new copy is listed as the reviewer reads it, entities decoded", () => {
  const root = project();
  const result = lint(root, GOOD.replace("No tasks yet", "I don&rsquo;t have one &amp; never will&#x21; &amp;#39; &#99999999;").replace('variant="outline">Import', 'variant="outline" aria-label="Bring it&hellip;">Import'));
  assert.ok(result.newCopy.includes("I don\u2019t have one & never will! &#39; &#99999999;"), JSON.stringify(result.newCopy));
  assert.ok(result.newCopy.includes("Bring it\u2026"), JSON.stringify(result.newCopy));
});

withTs("an option is refused for a raw control, a missing main state and a state the map does not name", () => {
  const root = project();
  const cases = [
    ["a raw button", GOOD.replace("<Heading>Tasks</Heading>", "<button>Go</button>"), /a raw <button>/],
    ["the main state missing", GOOD.replace(/ {2}default: \(\) => \([\s\S]*?\n {2}\),\n/, ""), /renders no "default", the main state/],
    ["a state the map does not name", GOOD.replace("  empty:", '  "over-limit": () => <Card>Too many</Card>,\n  empty:'), /renders "over-limit", which the question map does not name/],
  ];
  for (const [what, text, expected] of cases) assert.match(lint(root, text).problems.join("\n"), expected, what);
});

withTs("a first round is the design: an option needs only its main state until the panel is refined to one or all are asked for", () => {
  const root = project();
  const mainOnly = GOOD.replace("  empty: () => <Card>No tasks yet</Card>,\n", "");
  assert.deepEqual(lint(root, mainOnly).problems, []);
  assert.match(lint(root, mainOnly, { ...MAP.questions[0], options: 1, plan: [MAP.questions[0].plan[0]] }).problems.join("\n"), /renders no "empty", a state the question map names/);
  assert.match(lint(root, mainOnly, { ...MAP.questions[0], allStates: true }).problems.join("\n"), /renders no "empty"/);
});

withTs("a raw control passes only in a file that says why it is one of a kind, as the product edit guard reads it", () => {
  const root = project();
  const raw = GOOD.replace("<Heading>Tasks</Heading>", "<button>Go</button>");
  assert.match(lint(root, raw).problems.join("\n"), /a raw <button>.*design-canvas:bespoke <why>/);
  assert.match(lint(root, `// design-canvas:bespoke\n${raw}`).problems.join("\n"), /a raw <button>/, "a marker with no why lets nothing off");
  assert.deepEqual(lint(root, GOOD.replace("<Heading>Tasks</Heading>", "{/* design-canvas:bespoke a round shutter over live video */}\n      <button>Go</button>")).problems, []);
  assert.match(lint(root, GOOD.replace("<Heading>Tasks</Heading>", "<Nowhere />")).problems.join("\n"), /not imported from anywhere/);
});

withTs("an option whose import does not resolve is refused, since one broken option breaks the whole option registry", () => {
  const root = project();
  write(root, "node_modules/framer-motion/package.json", JSON.stringify({ name: "framer-motion", main: "index.js" }));
  write(root, "node_modules/framer-motion/index.js", "exports.motion = {};\n");
  write(root, "design-canvas/core/types.ts", "export type Frame = { id: string };\n");
  const withImport = (line) => GOOD.replace("export const states", `${line}\n\nexport const states`);
  assert.match(lint(root, withImport('import { Gone } from "@/components/ui/gone";')).problems.join("\n"), /imports "@\/components\/ui\/gone", which does not resolve to a file/, "a missing project file");
  assert.match(lint(root, withImport('import { helper } from "./helper";')).problems.join("\n"), /imports "\.\/helper", which does not resolve to a file/, "a missing relative file");
  assert.match(lint(root, withImport('import { Sheet } from "vaul";')).problems.join("\n"), /imports the package "vaul", which is not installed/, "a missing package");
  assert.match(lint(root, withImport('import type { Frame } from "@/design-canvas/core/types";')).problems.join("\n"), /from the canvas's own files outside explore\//, "the canvas's own files");
  assert.deepEqual(lint(root, withImport('import { motion } from "framer-motion";\nimport { tasks } from "@/lib/tasks";')).problems, [], "an installed package and a project file pass, used or not");
  write(root, "design-canvas/project/explore/tasks/start/helper.tsx", "export const helper = 1;\n");
  assert.deepEqual(lint(root, withImport('import { helper } from "./helper";')).problems, [], "a file of the exploration itself passes");
});

test("the map holds the reviewer's words, what they pointed at and one planned sentence per option", () => {
  const root = project();
  const without = (key) => Object.fromEntries(Object.entries(MAP.questions[0]).filter(([name]) => name !== key));
  const asMap = (question) => ({ ...MAP, questions: [question] });
  assert.match(mapProblems(asMap(without("asked")), { root, slug: "tasks" }).join("\n"), /"asked" holds what the reviewer asked for this panel/);
  assert.match(mapProblems(asMap({ ...MAP.questions[0], plan: MAP.questions[0].plan.slice(0, 1) }), { root, slug: "tasks" }).join("\n"), /"plan" has one entry per option \(2\)/);
  assert.match(mapProblems(asMap({ ...MAP.questions[0], references: ["nowhere/wireframe.html"] }), { root, slug: "tasks" }).join("\n"), /reference nowhere\/wireframe\.html does not exist/);
  write(root, "design/wireframe.html", "<p>x</p>");
  const pointed = { ...MAP.questions[0], references: ["design/wireframe.html", "https://example.com/flow"] };
  assert.match(mapProblems(asMap(pointed), { root, slug: "tasks" }).join("\n"), /"from" names the reference this option draws from/);
  const drawn = { ...pointed, plan: pointed.plan.map((one) => ({ ...one, from: "design/wireframe.html" })) };
  assert.deepEqual(mapProblems(asMap(drawn), { root, slug: "tasks" }), []);
  const text = mapText(asMap(drawn));
  assert.match(text, /You asked for: give me two ways to start a task from this page/);
  assert.match(text, /1\. A button in the page header starts a new task \(from design\/wireframe\.html\)/);
});

withTs("pros and cons are asked for only on a question whose map wants notes", () => {
  const root = project();
  const bare = GOOD.replace(', pros: "Easy to find", cons: "One more button in the header"', "");
  assert.deepEqual(lint(root, bare).problems, [], "no note by default");
  assert.match(lint(root, bare, { ...MAP.questions[0], notes: true }).problems.join("\n"), /has no "pros"/);
});

withTs("a round builds the questions with option files, and the others wait", () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  const two = clone(MAP);
  two.questions.push({ ...clone(MAP.questions[0]), id: "later", title: "What Comes Later?" });
  write(root, "design-canvas/project/explore/tasks/start/1-header.tsx", GOOD);
  write(root, "design-canvas/project/explore/tasks/start/2-footer.tsx", GOOD);
  const result = lintCanvas({ root, canvasDir, slug: "tasks", map: two });
  assert.deepEqual(result.problems, []);
  assert.deepEqual(result.waiting, ["later"]);
  assert.equal(result.options.length, 2);
});

/* ------------------------------------------------------------------ the hook */

function hook(root, input) {
  const run = spawnSync(process.execPath, [path.join(TOOL, "hook.mjs"), "--project", root], { input: JSON.stringify(input), encoding: "utf8" });
  return run.stdout ? JSON.parse(run.stdout) : null;
}
const denied = (answer) => answer?.hookSpecificOutput?.permissionDecision === "deny";

withTs("the hook refuses an option edit that fails the check and lets a passing one through", () => {
  const root = project();
  write(root, "design-canvas/project/explore/tasks/map.json", JSON.stringify(MAP));
  const file = path.join(root, "design-canvas/project/explore/tasks/start/1-header.tsx");
  const bad = hook(root, { hook_event_name: "PreToolUse", tool_name: "Write", tool_input: { file_path: file, content: GOOD.replace("<Heading>Tasks</Heading>", "<button>Go</button>") } });
  assert.ok(denied(bad), JSON.stringify(bad));
  assert.match(bad.hookSpecificOutput.permissionDecisionReason, /a raw <button>/);
  const good = hook(root, { hook_event_name: "PreToolUse", tool_name: "Write", tool_input: { file_path: file, content: GOOD } });
  assert.ok(!denied(good), JSON.stringify(good));
});

test("the hook refuses a shell write into an option, never into an app file, and a canvas command without the skill", () => {
  const root = project();
  const transcript = path.join(root, "transcript.jsonl");
  writeFileSync(transcript, '{"type":"user","message":"hello"}\n');
  const bash = (command) => hook(root, { hook_event_name: "PreToolUse", tool_name: "Bash", transcript_path: transcript, tool_input: { command } });
  assert.ok(denied(bash("cat > design-canvas/project/explore/tasks/start/1-x.tsx <<'EOF'\nx\nEOF")));
  assert.ok(!denied(bash(`node -e "require('fs').writeFileSync('components/ui/card.tsx', '')"`)), "an app file is the project's own");
  assert.ok(!denied(bash("git diff components/ui/card.tsx")));
  assert.ok(!denied(bash(`grep -n -E '"(Select|Cancel)|>Select<|selecting' components/ui/card.tsx | head`)), "a quoted pattern is no redirect");
  assert.ok(!denied(bash(`cat > "components/ui/card.tsx" <<'EOF'\nx\nEOF`)), "a redirect into a quoted app path passes");
  assert.ok(!denied(bash("ls design-canvas/project/explore")));
  assert.ok(!denied(bash("cat components/ui/card.tsx > /tmp/card-copy.txt")), "a read whose output goes elsewhere is no write");
  assert.ok(!denied(bash("echo x | tee components/ui/card.tsx")), "tee into an app component passes");
  assert.ok(!denied(bash("sed -i '' 's/div/section/' components/ui/card.tsx")), "so does an in-place edit of one");
  assert.ok(!denied(bash("python3 - <<'EOF'\np='notes.md'\nopen(p,'w').write('x')\nEOF")), "a script writing a note is no write of a component");
  assert.ok(!denied(bash("python3 - <<'EOF'\np='components/ui/card.tsx'\nopen(p,'w').write('x')\nEOF")), "a write through a variable is judged by the variable's value: an app file");
  assert.ok(!denied(bash("cp /tmp/x.tsx components/ui/card.tsx")), "a copy onto a component passes");
  assert.ok(!denied(bash("echo x 1>components/ui/card.tsx")), "so does a numbered redirect");
  const snap =`node ${path.join(TOOL, "snap.mjs")} --explore tasks > /dev/null 2>&1 &`;
  const refused = bash(snap);
  assert.ok(denied(refused), JSON.stringify(refused));
  assert.match(refused.hookSpecificOutput.permissionDecisionReason, /has not been loaded/);
  writeFileSync(transcript, `${JSON.stringify({ type: "user", message: `Base directory for this skill: ${SKILL_ROOT}` })}\n`);
  assert.ok(!denied(bash(snap)));
});

test("the shell write refusal judges only the files a command writes inside the project, worked out the way the shell would", () => {
  const root = project();
  const outside = mkdtempSync(path.join(tmpdir(), "explore-outside-"));
  made.push(outside);
  const transcript = path.join(root, "transcript.jsonl");
  writeFileSync(transcript, `${JSON.stringify({ type: "user", message: `Base directory for this skill: ${SKILL_ROOT}` })}\n`);
  const bash = (command, cwd) => hook(root, { hook_event_name: "PreToolUse", tool_name: "Bash", transcript_path: transcript, cwd, tool_input: { command } });
  const passes = [
    [`python3 - <<'EOF'\nimport os\np=os.path.expanduser('${outside}/FEEDBACK.md')\ntext = 'product-parts.tsx: the card title reads Media'\nopen(p,'w').write(text)\nEOF`, "a note whose text names a component, written through an assigned path"],
    [`git show HEAD:components/ui/card.tsx > ${outside}/card-base.tsx`, "a copy of a component into a scratch folder"],
    [`mv design-canvas/project/explore/tasks ${outside}/`, "an exploration archived out of the project"],
    [`sed -i '' -e 's/help-label.tsx|x/y/' ${outside}/tsconfig.ported.json`, "sed -i on a scratch file whose expression names a component"],
    [`grep -rn "Share" components/ui/card.tsx | head -5`, "a read-only command"],
    ["cd /tmp && echo x > card.tsx", "a write after a cd out of the project"],
    ["cat components/ui/card.tsx > /tmp/card-copy.tsx 2>&1", "a redirect into /tmp, with its stderr duplicated"],
    [`OUT=${outside}; cp components/ui/card.tsx "$OUT/card.tsx"`, "a copy into a folder named by a variable outside"],
  ];
  for (const [command, why] of passes) assert.ok(!denied(bash(command)), `${why}: ${command}`);
  /* App files are the project's own; the same shapes aimed at an option are refused in shell-guards.test.mjs. */
  const appWrites = [
    ["cd components/ui && sed -i '' -e 's/a|b/c/' card.tsx", "sed -i after a cd, with a pipe in its expression"],
    [`cd ${path.dirname(root)} && sed -i '' 's/x/y/' ${path.basename(root)}/components/ui/card.tsx`, "sed -i on a path relative to a folder above the project"],
    ['F=components/ui/card.tsx; echo x > "$F"', "a redirect into a variable's path"],
    ["python3 - <<'EOF'\nfor f in ['components/ui/card.tsx']:\n    open(f, 'w').write('')\nEOF", "a write through a loop variable, judged by the whole command"],
    [`node -e "const out = process.argv[1]; require('fs').writeFileSync(require('path').join(out, 'card.tsx'), '')"`, "a target that cannot be worked out, judged by the whole command"],
    ["find components -name '*.tsx' -exec sed -i '' 's/a/b/' {} \\;", "sed -i on every component find lists"],
    ["bash -c 'echo x > components/ui/card.tsx'", "a write inside bash -c"],
    ["python3 - <<'EOF'\nfrom pathlib import Path\n(Path('components') / 'ui' / 'card.tsx').write_text('x')\nEOF", "a pathlib write"],
  ];
  for (const [command, why] of appWrites) assert.ok(!denied(bash(command)), `${why}: ${command}`);
  const named = bash("cd components/ui && sed -i '' 's/x/y/' card.tsx");
  assert.ok(!denied(named), "an app file is never named in a refusal");
  /* A relative path is read from where the command runs: the event's working folder. */
  assert.ok(!denied(bash("echo x > components/ui/card.tsx", root)));
  mkdirSync(path.join(outside, "components", "ui"), { recursive: true });
  assert.ok(!denied(bash("echo x > components/ui/card.tsx", outside)), "the same words run outside the project write outside it");
});

test("the reading of what a command writes only takes refusals away from the text reading, never adds an allowance", () => {
  const root = project();
  const outside = mkdtempSync(path.join(tmpdir(), "explore-outside-"));
  made.push(outside);
  const transcript = path.join(root, "transcript.jsonl");
  writeFileSync(transcript, `${JSON.stringify({ type: "user", message: `Base directory for this skill: ${SKILL_ROOT}` })}\n`);
  const run = (command, tool) => {
    const out = spawnSync(process.execPath, [path.join(tool, "hook.mjs"), "--project", root], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", transcript_path: transcript, cwd: root, tool_input: { command } }), encoding: "utf8" });
    return denied(out.stdout ? JSON.parse(out.stdout) : null);
  };
  /* A copy of the skill whose reading fails to load gives the text reading's verdict alone. */
  const textOnly = scratchSkill(outside);
  writeFileSync(path.join(textOnly, "shell-writes.mjs"), "throw new Error('no reading');\n");
  const now = (command) => run(command, TOOL);
  const before = (command) => run(command, textOnly);

  /* The wrong refusals the reading takes away: every target a plain path outside the project (a temp folder, a scratchpad,
     another folder's notes). */
  for (const command of [
    `python3 - <<'EOF'\nimport os\np=os.path.expanduser('${outside}/FEEDBACK.md')\nopen(p,'w').write('product-parts.tsx: the title reads Media')\nEOF`,
    `python3 - <<'EOF'\np="${outside}/FEEDBACK.md"; s=open(p).read()\nopen(p,"w").write(s + "window/product-parts.tsx")\nEOF`,
    `git show HEAD:components/ui/card.tsx > ${outside}/card-base.tsx`,
    `mv design-canvas/project/explore/tasks ${outside}/`,
    `sed -i '' -e 's/help-label.tsx|x/y/' ${outside}/tsconfig.ported.json`,
    "cd /tmp && echo x > card.tsx",
    "cat components/ui/card.tsx > /tmp/card-copy.tsx 2>&1",
    `OUT=${outside}; cp components/ui/card.tsx "$OUT/card.tsx"`,
    `timeout 30 sed -i '' 's/a.tsx/b/' ${outside}/notes.md`,
  ]) {
    assert.equal(before(command), /design-canvas\/project\/explore/.test(command), `the text reading refuses only what names an exploration's folder: ${command}`);
    assert.ok(!now(command), `and it passes now: ${command}`);
  }

  /* Plain paths inside the project are judged by what they are, behind any wrapper: an app component passes (the same aimed at
     an option is refused in shell-guards.test.mjs). */
  for (const command of [
    "timeout 30 sed -i '' 's/a/b/' components/ui/card.tsx",
    "timeout -s KILL 5 tee components/ui/card.tsx < /dev/null",
    "nice -n 5 cp /dev/null components/ui/card.tsx",
    "stdbuf -oL tee components/ui/card.tsx",
    "sudo -u nobody sed -i '' 's/a/b/' components/ui/card.tsx",
    "env -i PATH=/usr/bin sed -i '' 's/a/b/' components/ui/card.tsx",
    `env -C ${path.join(root, "components", "ui")} sed -i '' 's/a/b/' card.tsx`,
    "flock /tmp/canvas.lock -c 'echo x > components/ui/card.tsx'",
    "cd components/ui && sed -i '' -e 's/a|b/c/' card.tsx",
  ])
    assert.ok(!now(command), `a writer of a component, read through: ${command}`);

  /* Everything else keeps the text reading's refusals, with the reading's own refusal of an option inside added: substitutions,
     variables not assigned in the command, globs, braces, quotes inside a name, `..`, links, folders not made yet, xargs, find and
     pipes, programs it does not know and plain files inside the project. */
  const shapes = [
    "grep -n camera components/ui/card.tsx; python3 - <<'EOF'\nimport json\np='lib/strings.json'\njson.dump({}, open(p,'w'))\nEOF",
    "python3 - <<'EOF'\np='design-canvas/rounds/said/s1.txt'\nopen(p,'a').write('grep batch-tray.tsx')\nEOF",
    `git show HEAD:components/ui/card.tsx | tee ${outside}/card-copy.tsx`,
    `cat notes.md | sed 's/a/b/' > ${outside}/card.tsx`,
    "git ls-files 'components/*.tsx' | xargs sed -i '' 's/a/b/'",
    `awk '{ print > "components/ui/card.tsx" }' notes.txt`,
    "echo x > components/ui/*.tsx",
    "echo x > components/ui/{card,list}.tsx",
    "echo x > components/ui/card.ts{x,}",
    'echo x > $NOT_SET/card.ts"x"',
    "echo x > components/ui/card.ts?",
    "echo x > components/ui/card.[t]sx",
    "echo x > components/ui/card.*",
    "echo x > components/ui/card.$NOT_SET",
    'echo x > "$(echo components/ui/card).tsx"',
    "echo x > $(echo components/ui/card.tsx)",
    "echo x > $NOT_SET_ANYWHERE/card.tsx",
    `echo x > /tmp/../${path.relative("/", root)}/components/ui/card.tsx`,
    `echo x > ${outside}/../${path.basename(outside)}/card.tsx`,
    `echo x > /tmp$NOT_SET/card.tsx`,
    "echo x > ~/$NOT_SET/card.tsx",
    `ln -s ${path.join(root, "components")} ${outside}/c && echo x > ${outside}/c/card.tsx`,
    `python3 - <<'EOF'\nimport os\nos.symlink('${root}/components', '${outside}/d')\nopen('${outside}/d/card.tsx', 'w').write('x')\nEOF`,
    `echo x > ${outside}/not-made-yet/card.tsx`,
    "python3 - <<'EOF'\nfor f in ['components/ui/card.tsx']:\n    open(f, 'w').write('')\nEOF",
    `node -e "const out = process.argv[1]; require('fs').writeFileSync(require('path').join(out, 'card.tsx'), '')"`,
    `python3 -c "import os; open(os.environ['HOME'] + '/card.tsx', 'w')"`,
    "find components -name '*.tsx' -exec sed -i '' 's/a/b/' {} \\;",
    `deno eval "require('fs').writeFileSync('components/ui/card.tsx', '')"`,
    "HOME_COPY=$HOME; echo x > $HOME_COPY/card.tsx",
  ];
  for (const command of shapes) if (before(command)) assert.ok(now(command), `the text reading refused it, and so does this: ${command}`);
  /* A comment never holds an assignment that seems to come later, so it cannot move a target out of the project; these targets
     are app files, which pass (the same aimed at an option is refused in shell-guards.test.mjs). */
  for (const command of [
    `python3 - <<'EOF'\nx = 'components/ui/card.tsx'  # ; x = '${outside}/notes.md'\nopen(x, 'w').write('')\nEOF`,
    `node - <<'EOF'\nlet x = "components/ui/card.tsx"; /* ; x = "${outside}/notes.md" */\nrequire("fs").writeFileSync(x, String())\nEOF`,
    /* Nor does a line inside a docstring or a block comment that spans lines. */
    `python3 - <<'EOF'\nx = 'components/ui/card.tsx'\n"""\nx = '${outside}/notes.md'\n"""\nopen(x, 'w').write('')\nEOF`,
    `node - <<'EOF'\nlet x = "components/ui/card.tsx";\n/*\nx = "${outside}/notes.md"\n*/\nrequire("fs").writeFileSync(x, String())\nEOF`,
    /* A quoted second argument never stands in for the target the text reading judges. */
    `node - <<'EOF'\nlet x = "components/ui/card.tsx"; /* ; x = "${outside}/notes.md" */\nrequire("fs").writeFileSync(x, "")\nEOF`,
    /* One write call never hides the next one on its line. */
    `node - <<'EOF'\nconst fs = require("fs"); const p = process.argv[2] + "/card.tsx"; fs.writeFileSync("${outside}/notes.md", ""); fs.writeFileSync(p, "")\nEOF`,
    /* An escaped quote never makes a first argument look like one plain path. */
    `node - <<'EOF'\nconst p = process.argv[2] + "/card.tsx";\nrequire("fs").writeFileSync("${outside}/x\\\\", " + p, "")\nEOF`,
    /* A floor division is not a comment: the docstring that opens after it is still seen. */
    `python3 - <<'EOF'\nx = 'components/ui/card.tsx'\nn = 7 // 2; s = """\nx = '${outside}/notes.md'\n"""\nopen(x, 'w').write('')\nEOF`,
  ])
    assert.ok(!now(command), `a comment cannot move the target: ${command}`);
  /* A docstring that holds nothing like an assignment changes nothing: a plain path outside still passes. */
  assert.ok(!now(`python3 - <<'EOF'\n"""Notes for the review."""\np = '${outside}/notes.md'\nopen(p, 'w').write('card.tsx is fine')\nEOF`), "a one-line docstring is no reason to refuse");
  for (const command of ["grep -n camera components/ui/card.tsx; python3 - <<'EOF'\nimport json\np='lib/strings.json'\njson.dump({}, open(p,'w'))\nEOF", `git show HEAD:components/ui/card.tsx | tee ${outside}/card-copy.tsx`])
    assert.ok(!now(command), `a plain file inside passes, and so does a pipe into a scratch copy of an app file: ${command}`);
  for (const command of ["echo x > components/ui/*.tsx", 'echo x > "$(echo components/ui/card).tsx"', `ln -s ${path.join(root, "components")} ${outside}/c2 && echo x > ${outside}/c2/card.tsx`, `echo x > ${outside}/not-made-yet/card.tsx`])
    assert.ok(!now(command), `an app file, or a file outside, passes: ${command}`);

  /* Read-only commands pass, and a reading that fails gives the text reading's verdict. */
  for (const command of ["git ls-files '*.md' | xargs grep -n card", "npx prettier --write components/ui/card.tsx", "grep -rn '>Select<' components/ui/card.tsx", `grep -rn "Share" components/ui/card.tsx | head -5`])
    assert.ok(!now(command), command);
  assert.ok(!before(`echo x > ${outside}/card-copy.tsx`), "the text reading never judges an app component");
  assert.ok(!before(`echo x > ${outside}/notes.md`), "and nothing when no component is named");
});

test("a long session that loaded the skill long ago, or was told it is already loaded, runs canvas commands", () => {
  const root = project();
  const bash = (transcript, command) => hook(root, { hook_event_name: "PreToolUse", tool_name: "Bash", transcript_path: transcript, tool_input: { command } });
  const snap = `node ${path.join(TOOL, "snap.mjs")} --explore tasks`;
  /* The skill's own refusal, as opposed to the one-time stop that hands an important action its checklist. */
  const notLoaded = (out) => denied(out) && /has not been loaded in this session/.test(JSON.stringify(out));
  /* The load, then more than the eight megabytes the hook reads from the end: pictures fill a long session's transcript. */
  const long = path.join(root, "long.jsonl");
  const filler = `{"type":"user","message":"${"x".repeat(1024 * 1024)}"}\n`;
  writeFileSync(long, `${JSON.stringify({ type: "user", message: `Base directory for this skill: ${SKILL_ROOT}` })}\n${filler.repeat(9)}`);
  assert.ok(!notLoaded(bash(long, snap)), "found by the search through the whole file");
  assert.ok(existsSync(path.join(root, "design-canvas", "rounds", "skill-sessions.json")), "and remembered for the next command");
  const told = path.join(root, "told.jsonl");
  writeFileSync(told, '{"type":"user","message":{"role":"user","content":"Skill /design-canvas is already loaded above; instructions unchanged."}}\n');
  assert.ok(!notLoaded(bash(told, snap)), "Claude Code's own word that the skill is loaded counts");
  const never = path.join(root, "never.jsonl");
  writeFileSync(never, filler.repeat(9));
  assert.ok(notLoaded(bash(never, snap)), "a session that never loaded it is still refused");
});

withTs("a question's inside.tsx holds the page around its options once: checked like an option, imported by them", () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  write(root, "design-canvas/project/explore/tasks/start/inside.tsx", 'import { Card } from "@/components/ui/card";\nexport function Page({ children }: { children: any }) {\n  return <Card>{children}</Card>;\n}\n');
  const option = GOOD.replace('import { Card, Heading } from "@/components/ui/card";', 'import { Card, Heading } from "@/components/ui/card";\nimport { Page } from "./inside";').replace("empty: () => <Card>No tasks yet</Card>,", "empty: () => <Page>No tasks yet</Page>,");
  write(root, "design-canvas/project/explore/tasks/start/1-header.tsx", option);
  write(root, "design-canvas/project/explore/tasks/start/2-footer.tsx", option);
  /* A surface today's product does not have: the page around its options is drawn once, here. */
  const fresh = clone(MAP);
  fresh.questions[0].today = null;
  delete fresh.questions[0].slot;
  assert.deepEqual(lintCanvas({ root, canvasDir, slug: "tasks", map: fresh }).problems, []);
  /* A screen that exists is already around its options: a page drawn around them is refused. */
  assert.match(lintCanvas({ root, canvasDir, slug: "tasks", map: MAP }).problems.join("\n"), /inside\.tsx.*draws a page around the options.*built inside the real screen/);
  write(root, "design-canvas/project/explore/tasks/start/inside.tsx", "export function Page() {\n  return <button>Go</button>;\n}\n");
  assert.match(lintCanvas({ root, canvasDir, slug: "tasks", map: fresh }).problems.join("\n"), /inside\.tsx.*a raw <button>/);
});

withTs("an option of a screen that exists is built inside it: no page of its own, no empty boxes standing for the screen; standalone gives it a page", () => {
  const root = project();
  const ts = projectTypescript(root);
  const file = path.join(root, "design-canvas/project/explore/tasks/start/1-header.tsx");
  const lint = (text, question = MAP.questions[0]) => lintOption({ ts, root, file, text, question, words: "", inScreen: true }).problems.join("\n");
  assert.match(lint(`${GOOD}\nexport const page = true;\n`), /built inside the real screen.*never on a page of their own/);
  const boxes = GOOD.replace("empty: () => <Card>No tasks yet</Card>,", 'empty: () => <div><div className="h-64 w-full bg-zinc-900" /><Card>No tasks yet</Card></div>,');
  assert.match(lint(boxes), /an empty box standing for a part of the screen/);
  /* A hairline between two labels and a status dot are drawing, not stand-ins. */
  const drawn = GOOD.replace("empty: () => <Card>No tasks yet</Card>,", 'empty: () => <Card>No tasks yet<span className="h-px w-6 bg-border" /><span className="size-2 rounded-full bg-emerald-500" /></Card>,');
  assert.doesNotMatch(lint(drawn), /an empty box/);
  /* A layer over real content spanning its parent's full height (a tint, a progress or band fill of any width) is drawing too; the
     same box alone, or in the flow, is not. */
  for (const cover of ["inset-0", "inset-y-0 left-0 w-[60%]", "inset-x-0 h-full", "top-0 left-0 h-full w-[60%]"]) {
    const tint = GOOD.replace("empty: () => <Card>No tasks yet</Card>,", `empty: () => <Card><div className="relative"><span className="absolute ${cover} bg-primary/[0.16]" /><Heading>No tasks yet</Heading></div></Card>,`);
    assert.doesNotMatch(lint(tint), /an empty box/, cover);
  }
  /* A band of a fixed height can stand for a part of the screen (a grey band over a card standing for a photo). */
  for (const band of ["top-0 w-full h-40", "inset-x-0 top-0 h-40", "left-4 top-4 h-20 w-20"]) {
    const one = GOOD.replace("empty: () => <Card>No tasks yet</Card>,", `empty: () => <Card><div className="relative"><span className="absolute ${band} bg-muted" /><Heading>No tasks yet</Heading></div></Card>,`);
    assert.match(lint(one), /an empty box standing for a part of the screen/, band);
  }
  const alone = GOOD.replace("empty: () => <Card>No tasks yet</Card>,", 'empty: () => <Card>No tasks yet<div className="relative"><span className="absolute inset-0 h-40 bg-zinc-200" /></div></Card>,');
  assert.match(lint(alone), /an empty box standing for a part of the screen/);
  /* A box placed over a card (a grey square standing for a picture) is judged like any box, beside content or not. */
  const placed = GOOD.replace("empty: () => <Card>No tasks yet</Card>,", 'empty: () => <Card><div className="relative"><span className="absolute left-4 top-4 h-20 w-20 bg-zinc-200" /><Heading>No tasks yet</Heading></div></Card>,');
  assert.match(lint(placed), /an empty box standing for a part of the screen/);
  /* The map names the slot; without it, and without `standalone`, the map is refused. */
  const unslotted = clone(MAP);
  delete unslotted.questions[0].slot;
  assert.match(mapProblems(unslotted, { root, slug: "tasks" }).join("\n"), /its options are built inside it: name the part they redesign as "slot"/);
  unslotted.questions[0].standalone = true;
  assert.deepEqual(mapProblems(unslotted, { root, slug: "tasks" }), [], "a page of its own when the map says so");
});

test("the option registry follows the files: an option folder moved by a shell command leaves no import of a file that is gone", () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  write(root, "design-canvas/project/explore/tasks/map.json", JSON.stringify(MAP));
  write(root, "design-canvas/project/explore/tasks/start/1-header.tsx", GOOD);
  write(root, "design-canvas/project/explore/tasks/start/2-footer.tsx", GOOD);
  assert.equal(writeOptionRegistry(canvasDir), true);
  assert.equal(writeOptionRegistry(canvasDir), false, "written only when it changes");
  const registry = path.join(canvasDir, "generated", "explore.tsx");
  assert.match(readFileSync(registry, "utf8"), /"tasks\/start\/2-footer": o2/);
  renameSync(path.join(canvasDir, "project/explore/tasks"), path.join(canvasDir, "project/explore/jobs"));
  hook(root, { hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "mv design-canvas/project/explore/tasks design-canvas/project/explore/jobs" } });
  const text = readFileSync(registry, "utf8");
  assert.doesNotMatch(text, /explore\/tasks\//);
  for (const spec of [...text.matchAll(/from "(\.\.\/project\/[^"]+)"/g)].map((one) => one[1]))
    assert.ok(existsSync(`${path.resolve(path.dirname(registry), spec)}.tsx`), `${spec} is a file that exists`);
  assert.match(text, /"jobs\/start\/1-header": o1/);
});

test("a whole-page option renders under the address of its page, beside the page's own file, and the route leaves when no option needs it", () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  const skillDir = path.dirname(TOOL);
  write(root, "app/(shell)/tasks/page.tsx", "export default function Page() {\n  return null;\n}\n");
  write(root, "app/docs/[...path]/page.tsx", "export default function Page() {\n  return null;\n}\n");
  const route = "app/(shell)/tasks/design-canvas/explore/[slug]/[question]/[option]/page.tsx";
  assert.deepEqual(optionPages({ root, canvasDir, skillDir, addresses: ["/tasks", "", "/tasks"] }).problems, []);
  const text = readFileSync(path.join(root, route), "utf8");
  /* Its wrapper draws no box, so the page's root is the shell's own child and scrolls inside it as it does at its address. */
  assert.match(text, /style=\{option\.page \? \{ display: "contents" \} : \{ padding: 32 \}\}/);
  const spec = text.match(/import \{ OPTIONS \} from "([^"]+)"/)[1];
  assert.equal(path.resolve(path.join(root, path.dirname(route)), spec), path.join(canvasDir, "generated", "explore"));
  assert.match(optionPages({ root, canvasDir, skillDir, addresses: ["/docs/intro"] }).problems.join("\n"), /catch-all route/);
  assert.match(optionPages({ root, canvasDir, skillDir, addresses: ["/nowhere"] }).problems.join("\n"), /no App Router page draws \/nowhere/);
  assert.ok(!existsSync(path.join(root, "app/(shell)/tasks/design-canvas")), "the route no option needs is taken out");
  assert.ok(existsSync(path.join(root, "app/(shell)/tasks/page.tsx")), "and the page itself stays");
});

withTs("an option names the page it stands for in `page`: an address, or true for today's", () => {
  const root = project();
  const ts = projectTypescript(root);
  const file = path.join(root, "design-canvas/project/explore/tasks/start/1-header.tsx");
  const lint = (text) => lintOption({ ts, root, file, text, question: MAP.questions[0], words: "" });
  assert.equal(lint(`${GOOD}\nexport const page = "/tasks";\n`).page, "/tasks");
  assert.equal(lint(`${GOOD}\nexport const page = true;\n`).page, true);
  assert.equal(lint(GOOD).page, false);
  assert.match(lint(`${GOOD}\nexport const page = "tasks?x=1";\n`).problems.join("\n"), /an app address like "\/tasks"/);
});

test("a panel's next round is one command: the options not kept are set aside and the round counts up", () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  /* The next round's words and plan are written into the map first; the command takes the panel there on the reviewer's go. */
  const plan = [...MAP.questions[0].plan, { answers: "A shortcut key opens the new task form anywhere" }];
  write(root, "design-canvas/project/explore/tasks/map.json", JSON.stringify({ ...MAP, questions: [{ ...MAP.questions[0], plan }] }));
  write(root, "design-canvas/project/explore/tasks/start/1-header.tsx", GOOD);
  write(root, "design-canvas/project/explore/tasks/start/2-footer.tsx", GOOD);
  write(root, "design-canvas/project/explore/tasks/start/inside.tsx", "export const Inside = () => null;\n");
  const run = (...args) => spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", "tasks", ...args, "--project", root], { encoding: "utf8" });
  assert.match(run("--next-round", "start", "--keep", "9", "--options", "3").stderr, /--keep <ids> names the options/);
  /* No verdict: no option leaves, whatever --keep says, and --keep none is refused. */
  const dropUnliked = run("--next-round", "start", "--keep", "1", "--options", "3");
  assert.notEqual(dropUnliked.status, 0);
  assert.match(dropUnliked.stderr, /no option on this panel is liked or disliked, so none leaves: keep them all \(--keep 1-header,2-footer\)/);
  assert.match(run("--next-round", "start", "--keep", "none", "--options", "3").stderr, /no option on this panel is liked or disliked/);
  const done = run("--next-round", "start", "--keep", "1,2", "--options", "3");
  assert.equal(done.status, 0, done.stderr);
  assert.ok(existsSync(path.join(canvasDir, "project/explore/tasks/start/1-header.tsx")) && existsSync(path.join(canvasDir, "project/explore/tasks/start/2-footer.tsx")), "both stay; the new option comes in beside them");
  assert.ok(existsSync(path.join(canvasDir, "project/explore/tasks/start/inside.tsx")));
  const map = JSON.parse(readFileSync(path.join(canvasDir, "project/explore/tasks/map.json"), "utf8"));
  assert.equal(map.round, 2);
  assert.equal(map.questions[0].options, 3);
  assert.match(readFileSync(path.join(canvasDir, "generated", "explore.tsx"), "utf8"), /2-footer/);
});

test("an option leaves on a verdict, and a comment on it holds the round until the reviewer approves it; a set-aside option can come back", () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  write(root, "design-canvas/project/explore/tasks/map.json", JSON.stringify(MAP));
  write(root, "design-canvas/project/explore/tasks/start/1-header.tsx", GOOD);
  write(root, "design-canvas/project/explore/tasks/start/2-footer.tsx", GOOD);
  write(root, "design-canvas/project/explore/tasks/start/inside.tsx", "export const Inside = () => null;\n");
  const comments = (list) => write(root, "design-canvas/comments/tasks.json", JSON.stringify({ comments: list }));
  const like = { id: "c1", screenId: "start-2-footer", kind: "like", note: "Liked." };
  const note = { id: "c2", screenId: "start-1-header-default", note: "Make the header bigger", createdAt: "2026-11-02T10:00:00.000Z" };
  comments([like, note]);
  const run = (...args) => spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", "tasks", ...args, "--project", root], { encoding: "utf8" });
  const held = run("--next-round", "start", "--keep", "2", "--options", "1");
  assert.notEqual(held.status, 0);
  assert.match(held.stderr, /comment\(s\) c2 sit on option\(s\) about to leave \(start-1-header-default\)/);
  assert.ok(existsSync(path.join(canvasDir, "project/explore/tasks/start/1-header.tsx")), "the option stays while its comment waits");
  /* An answered note still waits for the reviewer: only approving it (which deletes it) lets the option go. */
  comments([like, { ...note, consumedAt: "2026-11-02T11:00:00.000Z" }]);
  assert.notEqual(run("--next-round", "start", "--keep", "2", "--options", "1").status, 0);
  comments([like]);
  const picked = run("--next-round", "start", "--keep", "2", "--options", "1");
  assert.equal(picked.status, 0, picked.stderr);
  assert.ok(existsSync(path.join(canvasDir, "rounds/explore-tasks-start-round1/1-header.tsx")), "set aside, never deleted");
  assert.ok(existsSync(path.join(canvasDir, "rounds/explore-tasks-start-round1/inside.tsx")), "with the question's shared file, so it still compiles");
  /* The like is spent: the next round has none, so nothing may leave, and an option set aside comes back with its name. */
  const map2 = JSON.parse(readFileSync(path.join(canvasDir, "project/explore/tasks/map.json"), "utf8"));
  map2.questions[0].plan = [MAP.questions[0].plan[1], MAP.questions[0].plan[0]];
  writeFileSync(path.join(canvasDir, "project/explore/tasks/map.json"), JSON.stringify(map2));
  const back = run("--next-round", "start", "--keep", "2", "--restore", "1", "--options", "2");
  assert.equal(back.status, 0, back.stderr);
  assert.ok(existsSync(path.join(canvasDir, "project/explore/tasks/start/1-header.tsx")), "brought back, with its name");
  assert.match(run("--next-round", "start", "--keep", "1,2", "--restore", "9", "--options", "3").stderr, /--restore 9: no option/);
});

test("a like is the pick: the next round keeps exactly the liked options, and more only when asked for", () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  write(root, "design-canvas/project/explore/tasks/map.json", JSON.stringify(MAP));
  write(root, "design-canvas/project/explore/tasks/start/1-header.tsx", GOOD);
  write(root, "design-canvas/project/explore/tasks/start/2-footer.tsx", GOOD);
  write(root, "design-canvas/comments/tasks.json", JSON.stringify({ comments: [{ id: "c1", screenId: "start-2-footer", kind: "like", note: "Liked." }] }));
  const run = (...args) => spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", "tasks", ...args, "--project", root], { encoding: "utf8" });
  const fanned = run("--next-round", "start", "--keep", "2", "--options", "3");
  assert.notEqual(fanned.status, 0);
  assert.match(fanned.stderr, /liked 2-footer on this panel: a like is the pick, so the next round refines exactly those \(--keep 2-footer --options 1\)/);
  assert.match(run("--next-round", "start", "--keep", "1", "--options", "1").stderr, /a like is the pick/, "an option not liked does not stay");
  const picked = run("--next-round", "start", "--keep", "2", "--options", "1");
  assert.equal(picked.status, 0, picked.stderr);
  assert.ok(!existsSync(path.join(canvasDir, "project/explore/tasks/start/1-header.tsx")), "the option not liked is set aside");
  const map = JSON.parse(readFileSync(path.join(canvasDir, "project/explore/tasks/map.json"), "utf8"));
  assert.deepEqual(map.questions[0].plan, [MAP.questions[0].plan[1]], "the plan is cut to the kept option, no map edit first");
  const [like] = JSON.parse(readFileSync(path.join(canvasDir, "comments/tasks.json"), "utf8")).comments;
  assert.ok(like.consumedAt, "the like the round acted on is marked done, so the Hand Off no longer counts it");
  write(root, "design-canvas/project/explore/tasks/start/3-row.tsx", GOOD);
  const nextOne = run("--next-round", "start", "--keep", "2", "--options", "2");
  assert.doesNotMatch(nextOne.stderr, /a like is the pick/, "a spent like no longer decides the next round");
});

test("a decided exploration is retired in one command: its files go aside, the registry drops them, the comments stay", () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  write(root, "design-canvas/project/explore/tasks/map.json", JSON.stringify(MAP));
  write(root, "design-canvas/project/explore/tasks/start/1-header.tsx", GOOD);
  write(root, "design-canvas/generated/explore-tasks.json", "{}");
  write(root, "design-canvas/project/canvases/tasks.ts", 'import generated from "../../generated/explore-tasks.json";\n');
  write(root, "design-canvas/comments/tasks.json", JSON.stringify({ comments: [] }));
  writeOptionRegistry(canvasDir);
  assert.match(readFileSync(path.join(canvasDir, "generated/explore.tsx"), "utf8"), /tasks\/start\/1-header/);
  const run = (...args) => spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", "tasks", ...args, "--project", root], { encoding: "utf8" });
  const retired = run("--retire");
  assert.equal(retired.status, 0, retired.stderr);
  assert.ok(!existsSync(path.join(canvasDir, "project/explore/tasks")) && !existsSync(path.join(canvasDir, "generated/explore-tasks.json")));
  const aside = path.join(canvasDir, "rounds", readdirSync(path.join(canvasDir, "rounds")).find((name) => name.startsWith("retired-explore-tasks-")));
  assert.ok(existsSync(path.join(aside, "explore/start/1-header.tsx.retired")) && existsSync(path.join(aside, "explore-tasks.json")), "code set aside is renamed, so no build type-checks it");
  assert.ok(!existsSync(path.join(aside, "explore/start/1-header.tsx")));
  assert.doesNotMatch(readFileSync(path.join(canvasDir, "generated/explore.tsx"), "utf8"), /tasks\//, "the registry no longer imports the options");
  /* The canvas file read the panels just set aside: it goes with them, so snap.mjs declares the real screens under the same name. */
  assert.ok(!existsSync(path.join(canvasDir, "project/canvases/tasks.ts")) && existsSync(path.join(aside, "canvas/tasks.ts.retired")));
  assert.ok(existsSync(path.join(canvasDir, "comments/tasks.json")));
  assert.match(retired.stdout, /snap\.mjs --canvas tasks --routes \/\. Never write that canvas by hand/);
});

test("an exploration on a canvas written by hand joins it, beside its own screens, and retiring it leaves that canvas as it was", async () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  const own = "export const ShareMenuCanvas = { title: 'Share Menu', flows: [{ id: 'menu', title: 'Menu', screens: [{ id: 'menu-open', label: 'Menu Open', route: '/share' }], edges: [] }] };\n";
  write(root, "design-canvas/project/canvases/share-menu.ts", own);
  write(root, "design-canvas/project/flows.ts", 'import { ShareMenuCanvas } from "./canvases/share-menu";\n\nexport const CANVASES = {\n  "share-menu": ShareMenuCanvas,\n};\n');
  assert.deepEqual(handCanvas({ canvasDir, slug: "share-menu" }), { join: true }, "never refused, never set aside unasked");
  write(root, "design-canvas/project/explore/share-menu/map.json", JSON.stringify(MAP));
  write(
    root,
    "design-canvas/generated/explore-share-menu.json",
    JSON.stringify({
      flows: [{ id: "share-menu-today", title: "Today", reference: true, edges: [], screens: [{ id: "preview-today", label: "Preview", route: "/share", viewport: { w: 1200, h: 800 } }] }],
      explorations: [{ id: "preview", title: "Preview", note: "n", original: "preview-today", screens: [{ id: "preview-1", label: "Pill", route: "/design-canvas/explore/share-menu/preview/1?state=set", viewport: { w: 1200, h: 800 } }] }],
    }),
  );
  assert.ok(joinExploration({ canvasDir, slug: "share-menu" }).joined);
  const { loadDeclarations } = await import(path.join(TOOL, "declarations.mjs"));
  const canvas = (await loadDeclarations(canvasDir)).registry["share-menu"];
  assert.deepEqual(canvas.flows.map((flow) => flow.id), ["menu", "share-menu-today"], "its own flows first, then today's frames");
  assert.deepEqual(canvas.explorations.map((one) => one.id), ["preview"]);
  assert.deepEqual(handCanvas({ canvasDir, slug: "share-menu" }), {}, "joined once: later rounds rewrite only the generated file");
  const retired = retireExploration({ canvasDir, slug: "share-menu" });
  assert.ok(retired.unjoined && !retired.removed);
  assert.equal(readFileSync(path.join(canvasDir, "project/canvases/share-menu.ts"), "utf8"), own);
});

test("a canvas that held only the exploration goes with it on --remove-canvas, out of flows.ts, nothing deleted", () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  write(root, "design-canvas/project/explore/preview/map.json", JSON.stringify(MAP));
  write(root, "design-canvas/generated/explore-preview.json", "{}");
  write(root, "design-canvas/project/canvases/preview.ts", '/** An exploration canvas, written from its approved question map by snap.mjs --explore. */\nimport generated from "../../generated/explore-preview.json";\nexport const PreviewCanvas = { flows: [] };\n');
  write(root, "design-canvas/project/flows.ts", 'import { PreviewCanvas } from "./canvases/preview";\nimport { OtherCanvas } from "./canvases/other";\n\nexport const CANVASES = {\n  preview: PreviewCanvas,\n  other: OtherCanvas,\n};\n');
  write(root, "design-canvas/comments/preview.json", "[]");
  const retired = retireExploration({ canvasDir, slug: "preview", removeCanvas: true });
  assert.ok(retired.removed);
  assert.ok(existsSync(path.join(retired.aside, "canvas", "preview.ts.retired")) && existsSync(path.join(retired.aside, "canvas", "comments.json")));
  assert.ok(!existsSync(path.join(canvasDir, "project/canvases/preview.ts")));
  const flows = readFileSync(path.join(canvasDir, "project/flows.ts"), "utf8");
  assert.doesNotMatch(flows, /PreviewCanvas/);
  assert.match(flows, /other: OtherCanvas/);
});

test("a canvas written by hand is set aside on --replace, with its pictures and comments, and leaves flows.ts", () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  write(root, "design-canvas/project/canvases/tasks.ts", "export const TasksCanvas = { title: 'Tasks', flows: [] };\n");
  write(root, "design-canvas/project/flows.ts", 'import { TasksCanvas } from "./canvases/tasks";\nimport { OtherCanvas } from "./canvases/other";\n\nexport const CANVASES = {\n  tasks: TasksCanvas,\n  other: OtherCanvas,\n};\n');
  write(root, "design-canvas/shots/tasks/manifest.json", "{}");
  write(root, "design-canvas/comments/tasks.json", "[]");
  const { aside } = handCanvas({ canvasDir, slug: "tasks", replace: true });
  assert.ok(existsSync(path.join(aside, "tasks.ts.retired")) && existsSync(path.join(aside, "shots", "manifest.json")) && existsSync(path.join(aside, "comments.json")));
  const flows = readFileSync(path.join(canvasDir, "project/flows.ts"), "utf8");
  assert.doesNotMatch(flows, /TasksCanvas/);
  assert.match(flows, /other: OtherCanvas/);
  write(root, "design-canvas/project/canvases/tasks.ts", 'import generated from "../../generated/explore-tasks.json";\n');
  assert.deepEqual(handCanvas({ canvasDir, slug: "tasks" }), {}, "a canvas the round wrote is its own");
});

/** The same small product as a React Native app with Expo Router, its routes in src/app. */
function nativeProject() {
  const root = project();
  write(root, "package.json", JSON.stringify({ name: "planner", private: true, dependencies: { "react-native": "0.85.0", "expo-router": "56.0.0" } }));
  rmSync(path.join(root, "app"), { recursive: true, force: true });
  write(root, "src/app/_layout.tsx", "export default function Layout() {\n  return null;\n}\n");
  return root;
}

test("a React Native app is told apart from a web one, and its option screen is an Expo Router route that finds the registry", async () => {
  const { nativeApp } = await import("../project-root.mjs");
  const { kitOf } = await import("../../scripts/in-project.mjs");
  const web = project();
  const root = nativeProject();
  assert.equal(nativeApp(web), null);
  assert.deepEqual(nativeApp(root), { expoRouter: true });
  assert.ok(kitOf(web).includes("system-specimen.tsx"));
  assert.ok(!kitOf(root).includes("system-specimen.tsx"), "the specimen imports Next, which a React Native app does not have");
  const canvasDir = path.join(root, "design-canvas");
  const route = nativeOptionRoute({ root, skillDir: path.dirname(TOOL), canvasDir });
  assert.equal(route, "src/app/design-canvas/explore/[slug]/[question]/[option].tsx");
  const spec = readFileSync(path.join(root, route), "utf8").match(/import \{ OPTIONS \} from "([^"]+)"/)[1];
  assert.equal(path.resolve(path.join(root, path.dirname(route)), spec), path.join(canvasDir, "generated", "explore"));
  assert.match(readFileSync(path.join(root, route), "utf8"), /key=\{`\$\{key\}:\$\{state\}:\$\{params\.canvasOpen \?\? ""\}`\}/, "keyed by its state and the Open press");
});

test("the project's own design-canvas/README.md is never taken for an older install's", async () => {
  const { readmePlan } = await import("../../scripts/in-project.mjs");
  const root = project();
  write(root, "design-canvas/README.md", "# Design canvas: project notes\n\nThe app runs on port 8112.\n");
  assert.deepEqual(readmePlan(root), { action: "none" });
  write(root, "design-canvas/README.md", "# design-canvas\n\nThe tool's text.\n\n<!-- design-canvas:project -->\n## This project\n");
  assert.equal(readmePlan(root).action, "trim", "an older install's README, marked, still gives its project half back");
});

test("a canvas starts from the one command: a new canvas file written by hand is refused, one reading the explorer's output is not", () => {
  const root = project();
  const file = path.join(root, "design-canvas/project/canvases/share.ts");
  const write_ = (content) => hook(root, { hook_event_name: "PreToolUse", tool_name: "Write", tool_input: { file_path: file, content } });
  const refused = write_("export const ShareCanvas = { title: 'Share', flows: [{ id: 'a', screens: [] }] };\n");
  assert.ok(denied(refused), JSON.stringify(refused));
  assert.match(refused.hookSpecificOutput.permissionDecisionReason, /snap\.mjs --canvas share/);
  assert.ok(!denied(write_('import explored from "../../generated/share.json";\nexport const ShareCanvas = { flows: explored.flows };\n')));
});

test("the installer writes nothing for an argument it does not know, --help included", () => {
  const root = project();
  const run = (...args) => spawnSync(process.execPath, [path.join(TOOL, "..", "scripts", "install-canvas.mjs"), "--target", root, ...args], { encoding: "utf8" });
  const help = run("--help");
  assert.equal(help.status, 0);
  assert.match(help.stdout, /usage: node <skill>\/scripts\/install-canvas\.mjs/);
  const typo = run("--chekcs", "yes");
  assert.equal(typo.status, 2);
  assert.match(typo.stderr, /unknown argument "--chekcs", so nothing was installed/);
  assert.ok(!existsSync(path.join(root, "design-canvas/project/flows.ts")), "nothing written");
});
