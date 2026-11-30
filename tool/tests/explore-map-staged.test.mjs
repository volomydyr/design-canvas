/**
 * The question map across code edits and across a big exploration's rounds.
 *
 *   node --test tool/tests/explore-map-staged.test.mjs
 *
 * What these tests prove:
 *   - A map names code by a function (`<file>#<name>`) or an anchor line (`<file>@<text>`): read as the line it is at now, written
 *     back as it was written, found again after any edit above it. A name or text the file lacks is said plainly.
 *   - An older map's `<file>:<line>` still reads as before, and its drift is never a refusal: code at several lines follows to
 *     the nearest one, on disk and in memory, and the moved line names the function that would never move.
 *   - A plan of directions over several pages is given its go once and drawn in rounds: the main page first (the opening page,
 *     else the first confirmed), then the next pages in the confirmed order, two at a time unless the map says otherwise; every
 *     confirmed page stays in the map through every round, and the brief names only the pages its round builds.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import * as explore from "../explore-map.mjs";
import { DIRECTIONS, MAP, project, run, runHome, temp, write } from "./directions-fixture.mjs";

const { durableMap, enclosingName, firstRoundOf, lineRecordFile, mainPageOf, nextPagesOf, readMap, recordLines, resolveRef, scopeOf, staleLineProblems, wholeScope } = explore;
const clone = (value) => JSON.parse(JSON.stringify(value));
const mapPath = (root, slug = "tasks") => path.join(root, "design-canvas", "project", "explore", slug, "map.json");
const onDisk = (root, slug) => JSON.parse(readFileSync(mapPath(root, slug), "utf8"));

const APP = [
  "<!doctype html>",
  '<main id="main" class="budget"></main>',
  "<script>",
  "function drawBudget(month) {",
  "  if (!month) {",
  "    return;",
  "  }",
  "}",
  "const drawTrends = (month) => {",
  "  return month;",
  "};",
  "</script>",
];

/* ------------------------------------------------------------------ code named by what survives an edit */

test("a function or an anchor reads as its line now, and is written back as it was written", () => {
  const root = temp("refs");
  write(root, "src/app.html", APP.join("\n"));
  assert.deepEqual(resolveRef(root, "src/app.html#drawBudget"), { file: "src/app.html", line: 4, form: "name" });
  assert.deepEqual(resolveRef(root, "src/app.html#drawTrends"), { file: "src/app.html", line: 9, form: "name" });
  assert.deepEqual(resolveRef(root, 'src/app.html@id="main"'), { file: "src/app.html", line: 2, form: "anchor" });
  assert.deepEqual(resolveRef(root, "src/app.html:6"), { file: "src/app.html", line: 6, form: "line" }, "an older map's line still reads");
  assert.match(resolveRef(root, "src/app.html#drawHistory").problem, /defines nothing called drawHistory/);
  assert.match(resolveRef(root, "src/app.html@design-canvas:anchor history").problem, /no line of src\/app\.html holds/);
  assert.match(resolveRef(root, "src/gone.html#drawBudget").problem, /src\/gone\.html does not exist/);
  assert.match(resolveRef(root, "src/app.html@return").note, /at 2 lines .* the first is read/);

  const map = { canvas: "home", title: "T", note: "n", questions: [{ id: "budget", slot: 'src/app.html@id="main"', states: [{ id: "default", source: "src/app.html#drawBudget" }, { id: "old", source: "src/app.html:6" }] }] };
  write(root, "design-canvas/project/explore/home/map.json", JSON.stringify(map, null, 2));
  /* An edit above everything the map names: three lines more. */
  write(root, "src/app.html", [APP[0], "<style>a{}</style>", "<style>b{}</style>", "<style>c{}</style>", ...APP.slice(1)].join("\n"));
  const read = readMap(path.join(root, "design-canvas"), "home");
  assert.equal(read.map.questions[0].slot, "src/app.html:5", "readers of the map see the element's line now");
  assert.equal(read.map.questions[0].states[0].source, "src/app.html:7");
  assert.equal(read.map.questions[0].states[1].source, "src/app.html:6", "a plain line is left to the drift check");
  const written = durableMap(read.map);
  assert.equal(written.questions[0].slot, 'src/app.html@id="main"');
  assert.equal(written.questions[0].states[0].source, "src/app.html#drawBudget");
  assert.equal(written.questions[0].states[1].source, "src/app.html:6");
  /* A value the tool changed on purpose is written as it is now. */
  read.map.questions[0].slot = "src/app.html:2";
  assert.equal(durableMap(read.map).questions[0].slot, "src/app.html:2");
});

test("names and anchors never enter the line record, so an edit never asks about them", () => {
  const root = temp("refs-record");
  const canvasDir = path.join(root, "design-canvas");
  write(root, "src/app.html", APP.join("\n"));
  const map = { canvas: "home", title: "T", note: "n", questions: [{ id: "budget", slot: 'src/app.html@id="main"', states: [{ id: "default", source: "src/app.html#drawBudget" }] }] };
  write(root, "design-canvas/project/explore/home/map.json", JSON.stringify(map, null, 2));
  const read = readMap(canvasDir, "home");
  recordLines({ root, canvasDir, slug: "home", map: read.map });
  assert.deepEqual(JSON.parse(readFileSync(lineRecordFile(canvasDir, "home"), "utf8")), {});
  write(root, "src/app.html", ["<!-- a new first line -->", ...APP].join("\n"));
  const again = readMap(canvasDir, "home");
  assert.deepEqual(staleLineProblems({ root, canvasDir, slug: "home", map: again.map }), { problems: [], notes: [], moved: [] });
  assert.equal(again.map.questions[0].states[0].source, "src/app.html:5");
});

/* ------------------------------------------------------------------ an older map's lines, never refused */

test("a line whose code sits at several lines follows to the nearest one, on disk too, and names its function", () => {
  const root = temp("drift");
  const canvasDir = path.join(root, "design-canvas");
  write(root, "src/app.html", APP.join("\n"));
  /* Line 7 holds a lone closing brace, as a state's source did in a real exploration. */
  const map = { canvas: "home", title: "T", note: "n", questions: [{ id: "trends", slot: "src/app.html:2", states: [{ id: "default", source: "src/app.html:7" }] }] };
  write(root, "design-canvas/project/explore/home/map.json", JSON.stringify(map, null, 2));
  recordLines({ root, canvasDir, slug: "home", map: readMap(canvasDir, "home").map });
  write(root, "src/app.html", [APP[0], "<style>a{}</style>", "<style>b{}</style>", ...APP.slice(1)].join("\n"));
  const read = readMap(canvasDir, "home");
  const out = staleLineProblems({ root, canvasDir, slug: "home", map: read.map });
  assert.deepEqual(out.problems, [], "line drift is never a refusal");
  assert.equal(read.map.questions[0].slot, "src/app.html:4");
  assert.equal(read.map.questions[0].states[0].source, "src/app.html:9", "the nearest of the lines holding a closing brace");
  assert.equal(onDisk(root, "home").questions[0].states[0].source, "src/app.html:9");
  assert.match(out.moved.find((one) => one.includes("default source")), /to :9 \(the nearest of the lines holding that code\); "src\/app\.html#drawBudget" names it by its function/);
  assert.equal(enclosingName(root, "src/app.html:12"), "src/app.html#drawTrends");
});

/* ------------------------------------------------------------------ a big exploration, built in rounds */

const page = (id, route, steps = []) => ({ id, today: { route, steps } });

test("the first round draws the main page, then the next pages follow in the confirmed order, and every page stays in scope", () => {
  assert.equal(mainPageOf([page("history", "/", [{ click: "History" }]), page("budget", "/"), page("trends", "/trends")]).id, "budget", "the opening page with nothing pressed");
  assert.equal(mainPageOf([page("detail", "/item/1"), page("list", "/items")]).id, "detail", "else the first confirmed page");

  const confirmed = ["history", "budget", "trends", "spend", "income", "editor", "keypad"];
  const map = { canvas: "home", title: "T", note: "n", questions: confirmed.map((id) => page(id, id === "budget" ? "/" : `/${id}`)) };
  const first = firstRoundOf(map);
  assert.equal(first.staged, true);
  assert.deepEqual(first.map.questions.map((one) => one.id), ["budget"]);
  assert.deepEqual(first.map.later.map((one) => one.id), ["history", "trends", "spend", "income", "editor", "keypad"]);
  assert.deepEqual(first.map.newPages, ["budget"]);
  assert.equal(firstRoundOf(first.map).staged, false, "a map already split stays as it is");
  assert.equal(firstRoundOf({ questions: [page("budget", "/")] }).staged, false, "one page is one round");
  assert.equal(firstRoundOf(map, { directions: false }).staged, false, "pages with options of their own are drawn as before");

  const rounds = [first.map.questions.map((one) => one.id)];
  let at = first.map;
  for (;;) {
    const step = nextPagesOf(at);
    if (step.added.length === 0) break;
    rounds.push(step.added);
    at = step.map;
    assert.deepEqual(scopeOf(at).map((one) => one.id).sort(), [...confirmed].sort(), "every confirmed page stays in the map");
  }
  assert.deepEqual(rounds, [["budget"], ["history", "trends"], ["spend", "income"], ["editor", "keypad"]]);
  assert.equal(at.later, undefined, "the last round leaves nothing for later");
  assert.deepEqual(nextPagesOf({ ...first.map, pagesPerRound: 3 }).added, ["history", "trends", "spend"], "the map may say how many pages a round adds");
  assert.deepEqual(wholeScope(first.map).questions.map((one) => one.id), ["budget", ...first.map.later.map((one) => one.id)]);
});

/** The fixture with a third page, so the directions span three pages. */
function threePages() {
  const map = clone(MAP);
  map.questions.push({ ...clone(MAP.questions[1]), id: "archive", surface: "The Archive", today: { route: "/archive" }, references: [], slot: "app/done/page.tsx:3" });
  const directions = clone(DIRECTIONS);
  for (const one of directions.directions) {
    one.pages.archive = clone(one.pages.finish);
    const own = one.references.filter((ref) => ref.page === "finish");
    for (const ref of own) one.references.push({ ...ref, of: `${ref.of}, scrolled to its oldest items`, takes: `${ref.takes}, the oldest items in gray at the end`, page: "archive" });
    one.pages.archive.pattern.from = own.map((ref) => ref.ref);
  }
  return { map, directions };
}

test("the go splits the plan into rounds, --next-pages adds the next ones with no new go, and each brief names its round's pages", () => {
  const home = temp("home");
  const { map, directions } = threePages();
  const root = project({ map, directions });
  assert.equal(run(root, "--from-directions").status, 0);
  write(root, "design-canvas/evidence/tasks/base.md", "Each direction owns src/looks/<name>.tsx and src/looks/<name>.css.\n");
  const printed = run(root, "--print");
  assert.equal(printed.status, 0, printed.stderr);
  for (const id of ["start", "finish", "archive"]) assert.ok(printed.stdout.includes(id), `the plan shown covers ${id}`);
  const go = run(root, "--go");
  assert.equal(go.status, 0, go.stderr);
  assert.match(go.stdout, /the first round draws the main page, start, in every direction; finish, archive follow/);
  const split = onDisk(root);
  assert.deepEqual(split.questions.map((one) => one.id), ["start"]);
  assert.deepEqual(split.later.map((one) => one.id), ["finish", "archive"]);
  assert.ok(split.later.every((one) => Array.isArray(one.plan) && one.plan.length === 2), "the later pages keep their plans");

  /* The check and the plan still see every page in scope. */
  const check = run(root, "--check");
  assert.equal(check.status, 0, check.stderr);
  const again = run(root, "--from-directions");
  assert.equal(again.status, 0, again.stderr);
  assert.deepEqual(onDisk(root).later.map((one) => one.id), ["finish", "archive"], "a plan written again keeps the rounds");

  write(root, "PRODUCT.md", "# Planner\n\nA task list for small teams who plan a week at a time.\n");
  write(root, "design-canvas/evidence/tasks/inventory.md", "## The Tasks Page\n- the count of open tasks (lib/tasks.ts)\n");
  write(home, ".claude/plugins/cache/impeccable-co/impeccable/1.2.0/skills/impeccable/SKILL.md", "# Impeccable\n");
  const firstBrief = runHome(home, root, "--brief", "1-header-sheet");
  assert.equal(firstBrief.status, 0, firstBrief.stderr);
  assert.match(firstBrief.stdout, /This round builds start in your direction, and only those\.\nfinish, archive come in later rounds: do not build them now\./);
  assert.ok(!firstBrief.stdout.includes("The Done Page (finish)"), "no picture of a later page");

  const next = run(root, "--next-pages");
  assert.equal(next.status, 0, next.stderr);
  assert.match(next.stdout, /added finish, archive to the tasks exploration; every confirmed page is in it now/);
  assert.match(next.stdout, /You build direction 1-header-sheet: run .* --brief 1-header-sheet/);
  const whole = onDisk(root);
  assert.deepEqual(whole.questions.map((one) => one.id), ["start", "finish", "archive"]);
  assert.equal(whole.later, undefined);
  const laterBrief = runHome(home, root, "--brief", "1-header-sheet");
  assert.match(laterBrief.stdout, /This round builds finish, archive in your direction, and only those\.\nstart was built in an earlier round: leave it as it is\./);
  assert.match(run(root, "--next-pages").stdout, /every confirmed page of tasks is drawn already/);
});
