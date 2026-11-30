/**
 * One plan per direction (directions.mjs; explore-map.mjs --from-directions).
 *
 *   node --test tool/tests/explore-directions.test.mjs
 *
 * What these tests prove:
 *   - Two directions over two pages written once each become four plan entries in today's format, in the directions' number
 *     order, each page's own parts beside the direction's shared ones, a page's references only on its page and `from` naming a
 *     picture the map lists for that page; the map then passes --check, and --print and --plan read it as they read a map written
 *     by hand.
 *   - A thin or missing part is refused once per direction with the pages it is on, named by direction id, and nothing is written;
 *     a page one direction lacks, an id that is no option file name, a shared part written per page, a page the map does not
 *     have, a count that differs from the map's "options" and a page with no reference from its list are each refused by name.
 *   - A map written by hand in today's format keeps passing --check with no directions file.
 *   - The hook lets --from-directions write the map, and still refuses a shell command that writes the map by hand.
 *   - A slot or source line whose code moved to exactly one other line of its file is moved in map.json by the check itself, one
 *     line printed per moved value, and the check passes with no empty-line refusal left; code found at two lines is refused with
 *     both; code gone from the file is a note.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { byDirection, mapWithPlans, plansFromDirections } from "../directions.mjs";
import { planProblems } from "../explore-map.mjs";
import { DIRECTIONS, MAP, TOOL, noReferenceFixture, project, recordNone, run, write } from "./directions-fixture.mjs";

const mapOf = (root) => JSON.parse(readFileSync(path.join(root, "design-canvas/project/explore/tasks/map.json"), "utf8"));
const clone = (value) => JSON.parse(JSON.stringify(value));

test("directions written once become every page's plan in today's format, and the map passes --check, --print and --plan", () => {
  const root = project();
  const made = run(root, "--from-directions");
  assert.equal(made.status, 0, made.stderr);
  assert.match(made.stdout, /wrote 4 plan\(s\) into design-canvas\/project\/explore\/tasks\/map\.json: 2 direction\(s\) over 2 page\(s\) \(start, finish\)/);
  assert.match(made.stdout, /the map for tasks is whole: 2 question\(s\)/, "the map is checked as always after it is written");
  const map = mapOf(root);
  const [start, finish] = map.questions;
  assert.deepEqual(start.plan.map((one) => one.option), ["1-header-sheet", "2-inline-row"]);
  const entry = finish.plan[0];
  assert.deepEqual(Object.keys(entry).sort(), ["answers", "differs", "edges", "from", "look", "option", "references", "reuse", "screen", "states"]);
  assert.equal(entry.differs, DIRECTIONS.directions[0].differs, "the shared difference on every page");
  assert.equal(entry.answers, DIRECTIONS.directions[0].pages.finish.answers, "the page's own line");
  assert.deepEqual(
    entry.references,
    DIRECTIONS.directions[0].references.filter((ref) => ref.page === "finish").map(({ page, ...rest }) => (void page, rest)),
    "only this page's references, their page mark dropped",
  );
  assert.equal(entry.from, "design-canvas/evidence/tasks/listly-done.png");
  assert.equal(run(root, "--check").status, 0);
  write(root, "design-canvas/evidence/tasks/base.md", "Each direction owns src/looks/<name>.tsx and src/looks/<name>.css.\n");
  const printed = run(root, "--print");
  assert.equal(printed.status, 0, printed.stderr);
  assert.match(printed.stdout, /1\. Header Sheet, on The Tasks Page, The Done Page\n   The Tasks Page: A New Task button in the page header/, "one look across both pages, as a hand-written map with option names prints");
  const plan = run(root, "--plan", "finish/2");
  assert.equal(plan.status, 0, plan.stderr);
  assert.match(plan.stdout, /^The Done Page, option 2: The done list starts with the same empty row/);
  assert.match(plan.stdout, /The structure it takes from Boardy:\n- navigation: a history tab at the top/, "the direction's own pattern on that page");
  assert.match(plan.stdout, /- taken from: boardy-archive\.png, boardy-closed\.png, boardy-history\.png/);
});

test("a direction listed out of order is written in its number order", () => {
  const swapped = clone(DIRECTIONS);
  swapped.directions.reverse();
  const { plans, problems } = plansFromDirections(swapped.directions, MAP, { slug: "tasks" });
  assert.deepEqual(problems, []);
  assert.deepEqual(plans.start.map((one) => one.option), ["1-header-sheet", "2-inline-row"]);
});

test("a thin part is refused once per direction, naming the direction and every page it is on, and nothing is written", () => {
  const thin = clone(DIRECTIONS);
  thin.directions[1].differs = "a row at the top";
  const root = project({ directions: thin });
  const before = readFileSync(path.join(root, "design-canvas/project/explore/tasks/map.json"), "utf8");
  const made = run(root, "--from-directions");
  assert.equal(made.status, 1);
  assert.match(made.stderr, /directions\.json cannot be written into the map yet, nothing was changed/);
  assert.match(made.stderr, /- 2-inline-row \(start, finish\): "differs" is 5 words: say what this option does that the other options do not, in at least 12 words/);
  assert.equal(readFileSync(path.join(root, "design-canvas/project/explore/tasks/map.json"), "utf8"), before);
});

test("a thin screen part, a missing state and a screen copied from another direction are refused by direction and page", () => {
  const bad = clone(DIRECTIONS);
  bad.directions[0].pages.start.screen[1].does = "rows";
  delete bad.directions[0].pages.finish.states.default;
  bad.directions[1].pages.start.screen = bad.directions[0].pages.start.screen;
  const { plans, problems, directions } = plansFromDirections(bad.directions, MAP, { slug: "tasks" });
  assert.deepEqual(problems, [], "the file's own shape is right: the plans are judged by the map's check");
  const next = mapWithPlans(MAP, plans);
  const said = byDirection(planProblems(next, {}).problems, next, directions).join("\n");
  assert.match(said, /^1-header-sheet \(start\): "screen" part "Task list" says 1 words/m);
  assert.match(said, /^1-header-sheet \(finish\): "states" does not say how this option shows the state "default"/m);
  assert.match(said, /^2-inline-row \(start\): "screen" is word for word 1-header-sheet's: options of one section are different designs/m);
});

test("structural mistakes in the directions file are refused by direction and part", () => {
  const bad = clone(DIRECTIONS);
  bad.directions[0].id = "header-sheet";
  bad.directions[1].look = undefined;
  bad.directions[1].pages.start.look = DIRECTIONS.directions[1].look;
  delete bad.directions[1].pages.finish;
  bad.directions[1].pages.archive = DIRECTIONS.directions[1].pages.start;
  bad.directions[1].label = "";
  const { problems } = plansFromDirections(bad.directions, MAP, { slug: "tasks" });
  const said = problems.join("\n");
  assert.match(said, /direction header-sheet: "id" is its option file's name without the extension, a number and a name \("1-ledger"\)/);
  assert.match(said, /direction 2-inline-row: "label" is empty/);
  assert.match(said, /direction 2-inline-row: "pages" names "archive", which is no question of the map \(start, finish\)/);
  assert.match(said, /direction 2-inline-row, page start: "look" is said once for the whole direction, beside "pages", not per page/);
  assert.match(said, /direction 2-inline-row: has no plan for the page "finish", which the other directions plan: every direction covers the same pages/);
  assert.match(said, /direction 2-inline-row: reference "boardy-archive\.png" names the page "finish", which this direction does not plan/);
});

test("a count that differs from the map's options, and a page with no reference from its list, are refused", () => {
  const one = { directions: [clone(DIRECTIONS.directions[0])] };
  assert.match(plansFromDirections(one.directions, MAP, { slug: "tasks" }).problems.join("\n"), /page start: the map says "options": 2, and directions\.json holds 1 direction\(s\): make them agree/);
  const stray = clone(DIRECTIONS);
  stray.directions[1].references = [{ ref: "boardy-columns.png", of: "Boardy, the column view", takes: "an always-present add row at the top of a column that turns into a text field" }];
  assert.match(
    plansFromDirections(stray.directions, MAP, { slug: "tasks" }).problems.join("\n"),
    /direction 2-inline-row, page finish: none of its references for this page is one of the page's "references" in the map/,
  );
});

test("the map's own refusals are said by direction, once for all the pages they are on", () => {
  const lines = byDirection(
    [
      'start, option 2 (2-inline-row): "differs" is 5 words: say more',
      'finish, option 2: "differs" is 5 words: say more',
      "finish, option 1: takes the same thing from a.png as option 2 does: each direction leans on its reference for something of its own",
      "some other line",
    ],
    MAP,
    DIRECTIONS.directions,
  );
  assert.deepEqual(lines, [
    '2-inline-row (start, finish): "differs" is 5 words: say more',
    "1-header-sheet (finish): takes the same thing from a.png as 2-inline-row does: each direction leans on its reference for something of its own",
    "some other line",
  ]);
});

test("a missing or broken directions file is said in one line, and a map written by hand keeps passing with none", async () => {
  const root = project({ directions: null });
  assert.match(run(root, "--from-directions").stderr, /there is no design-canvas\/project\/explore\/tasks\/directions\.json: write it first/);
  write(root, "design-canvas/project/explore/tasks/directions.json", "{ not json");
  assert.match(run(root, "--from-directions").stderr, /directions\.json is not valid JSON/);
  /* Today's format, by hand: the plans the directions would make, written straight into the map. */
  const { plans } = plansFromDirections(DIRECTIONS.directions, MAP, { slug: "tasks" });
  const hand = clone(MAP);
  for (const question of hand.questions) question.plan = plans[question.id].map(({ option, ...rest }) => (void option, rest));
  write(root, "design-canvas/project/explore/tasks/map.json", JSON.stringify(hand));
  const check = run(root, "--check");
  assert.equal(check.status, 0, check.stderr);
});

test("the hook lets --from-directions write the map, and refuses a hand-rolled shell write of it", () => {
  const root = realpathSync(project());
  const hook = (command) =>
    spawnSync(process.execPath, [path.join(TOOL, "hook.mjs"), "--project", root], {
      cwd: root,
      encoding: "utf8",
      input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, cwd: root, transcript_path: "" }),
    });
  const tool = path.join(TOOL, "explore-map.mjs");
  const allowed = hook(`node ${tool} --canvas tasks --from-directions 2>&1 | head -40`);
  assert.equal(allowed.status, 0);
  assert.doesNotMatch(allowed.stdout, /"permissionDecision":"deny"/, allowed.stdout);
  const byHand = hook(`node -e "require('fs').writeFileSync('design-canvas/project/explore/tasks/map.json', '{}')"`);
  assert.match(byHand.stdout, /"permissionDecision":"deny"/);
  assert.match(byHand.stdout, /an exploration's question map, from the shell/);
  const heredoc = hook(`python3 - <<'EOF'\nopen("design-canvas/project/explore/tasks/map.json", "w").write("{}")\nEOF`);
  assert.match(heredoc.stdout, /"permissionDecision":"deny"/);
});

test("an edit of directions.json gets the question map's checklist", async () => {
  const { actionsForEdit } = await import("../reminders.mjs");
  assert.deepEqual(actionsForEdit("design-canvas/project/explore/tasks/directions.json"), ["question-map"]);
  assert.deepEqual(actionsForEdit("design-canvas/project/explore/tasks/start/directions.json"), []);
});

test("a moved slot or source line is rewritten in map.json; code at two lines follows to the nearest, never refused; gone code is a note", () => {
  const PAGE = 'import { Card } from "@/components/ui/card";\nexport default function Page() {\n  return <Card>Tasks</Card>;\n}\n';
  const root = project();
  assert.equal(run(root, "--from-directions").status, 0, "the check passes once and keeps the lines");
  /* Two empty lines above the named code: line 3 is now empty, and the code is at line 5 only. */
  write(root, "app/page.tsx", PAGE.replace("{\n  return", "{\n\n\n  return"));
  const moved = run(root, "--check");
  assert.equal(moved.status, 0, moved.stderr);
  assert.match(moved.stdout, /^moved start slot: app\/page\.tsx:3 to :5; "app\/page\.tsx#Page" names it by its function and never moves$/m);
  assert.match(moved.stdout, /^moved start default source: app\/page\.tsx:3 to :5; /m);
  assert.doesNotMatch(moved.stdout + moved.stderr, /empty line/);
  const start = mapOf(root).questions.find((one) => one.id === "start");
  assert.equal(start.slot, "app/page.tsx:5");
  assert.equal(start.states[0].source, "app/page.tsx:5");
  assert.equal(mapOf(root).questions.find((one) => one.id === "finish").slot, "app/done/page.tsx:3", "a line in place is left as it is");
  assert.equal(run(root, "--check").stdout.includes("moved "), false, "once moved, the next check has nothing to move");

  /* The same code at two lines: line drift is never a refusal, so it follows to the nearest of them. */
  write(root, "app/page.tsx", PAGE.replace("{\n  return", "{\n\n  return <Card>Tasks</Card>;\n\n\n\n  return"));
  const twice = run(root, "--check");
  assert.equal(twice.status, 0, twice.stderr);
  assert.match(twice.stdout, /^moved start slot: app\/page\.tsx:5 to :4 \(the nearest of the lines holding that code\)/m);
  assert.equal(mapOf(root).questions.find((one) => one.id === "start").slot, "app/page.tsx:4");

  /* The code rewritten in place: a note, and the check passes. */
  write(root, "app/page.tsx", PAGE.replace("{\n  return", "{\n  return").replace("Tasks</Card>", "All tasks</Card>").replace("{\n  return", "{\n\n  return"));
  const gone = run(root, "--check");
  assert.equal(gone.status, 0, gone.stderr);
  assert.match(gone.stdout, /note: question start: "slot" app\/page\.tsx:4 no longer holds "return <Card>Tasks<\/Card>;"/);
  assert.equal(mapOf(root).questions.find((one) => one.id === "start").slot, "app/page.tsx:4");
});

test("a direction without reference pictures is refused on every page it has none, and no answer lets it through", async () => {
  const { map, directions } = noReferenceFixture();
  const root = project({ map, directions });
  const refused = run(root, "--from-directions");
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /direction 2-inline-row: "references" lists the kept reference pictures it follows: a direction is built only from reference pictures/);
  assert.match(refused.stderr, /direction 1-header-sheet: "referencesNote" is no longer read: give every page a reference picture of its own/);
  /* A direction whose list covers only one page is refused on the page it leaves bare. */
  const partial = clone(directions);
  delete partial.directions[0].referencesNote;
  partial.directions[1].references = clone(DIRECTIONS.directions[1].references);
  const pagedProblems = run(project({ map, directions: partial }), "--from-directions").stderr;
  assert.match(pagedProblems, /1-header-sheet \(finish\): an exploration is built only from reference pictures, and this one names none: keep the reviewer's pictures, or screens found with Mobbin/, pagedProblems);
  assert.match((await recordNone(root, "tasks")).problem, /^refused: an exploration does not start without reference pictures/);
  assert.equal(run(root, "--from-directions").status, 1, "still refused after the answer");
  /* Shapes the directions file refuses. */
  const odd = clone(directions);
  odd.directions[1].references = "none";
  const shaped = plansFromDirections(odd.directions, map, { slug: "tasks" }).problems;
  assert.ok(shaped.some((one) => /direction 2-inline-row: "references" lists the kept reference pictures it follows: a direction is built only from reference pictures/.test(one)), shaped.join("\n"));
});

