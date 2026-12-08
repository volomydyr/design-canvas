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
 *   - Built in parts, only the main page is planned before the first go: a later page's references and plan are written while
 *     the part before it is built, and --next-pages refuses it, naming what it lacks, until directions.json plans it.
 *   - All at once or in parts: the estimate from the page count and the directions says when the one early question asks, with its
 *     two answers word for word; the pick is the map's "rounds". "all" keeps every page in the first round (one hand-over), "parts"
 *     stages it and each part's line says "part K of N" with what follows; with no pick, a scope within the limit is built at once.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import * as explore from "../explore-map.mjs";
import { lookPassed, recordLookPass } from "../design-skill-guard.mjs";
import { DIRECTIONS, MAP, project, run, runHome, temp, write } from "./directions-fixture.mjs";

const { durableMap, enclosingName, estimateMinutes, partOf, roundsChoice, roundsOf, stageLine, firstRoundOf, lineRecordFile, mainPageOf, nextPagesOf, readMap, recordLines, resolveRef, scopeOf, staleLineProblems, wholeScope } = explore;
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
  assert.match(printed.stdout, /Built in parts, this plan covers start; finish, archive are planned while it is built/);
  const go = run(root, "--go");
  assert.equal(go.status, 0, go.stderr);
  assert.match(go.stdout, /built in parts: part 1 of 2 draws the main page, start, in every direction; finish, archive follow in the parts after it, 2 at a time, each handed over when it is ready and named "part K of 2"/);
  const split = onDisk(root);
  assert.deepEqual(split.questions.map((one) => one.id), ["start"]);
  assert.equal(split.rounds, "parts", "with no pick, a scope past the limit is built in parts, and the go writes it");
  assert.match(stageLine(split, { tool: "explore-map.mjs", slug: "tasks" }), /^Part 1 of 2: this round draws start; 2 confirmed page\(s\) follow \(finish, archive\)\. Say "part 1 of 2" in the hand-over, with what follows: part 2 adds finish, archive\./);
  assert.deepEqual(split.later.map((one) => one.id), ["finish", "archive"]);
  assert.ok(split.later.every((one) => one.plan === undefined), "a later page is planned when --next-pages adds it, not before the first go");
  assert.match(go.stdout, /While they build, plan part 2: finish, archive\./);

  /* The check and the plan see the drawn pages; the later pages wait for --next-pages. */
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

  /* A direction that passed its look for the first round is open again for the next pages. */
  const canvasDir = path.join(root, "design-canvas");
  recordLookPass({ canvasDir, slug: "tasks", id: "1-header-sheet" });
  assert.equal(lookPassed(canvasDir, "tasks", "1-header-sheet"), true);
  const next = run(root, "--next-pages");
  assert.equal(next.status, 0, next.stderr);
  assert.equal(lookPassed(canvasDir, "tasks", "1-header-sheet"), false, "the next pages are new work for every direction");
  assert.match(next.stdout, /part 2 of 2: added finish, archive to the tasks exploration; every confirmed page is in it now/);
  assert.match(stageLine(onDisk(root), { tool: "explore-map.mjs", slug: "tasks" }), /^Part 2 of 2: this round adds finish, archive, and every confirmed page is in it now\. Say "part 2 of 2, the last"/);
  assert.match(next.stdout, /You build direction 1-header-sheet: run .* --brief 1-header-sheet/);
  assert.match(next.stdout, /The plans of finish, archive, for this part's hand-over:/);
  const whole = onDisk(root);
  assert.deepEqual(whole.questions.map((one) => one.id), ["start", "finish", "archive"]);
  assert.ok(whole.questions.every((one) => Array.isArray(one.plan) && one.plan.length === 2), "--next-pages writes the added pages' plans from directions.json");
  assert.equal(whole.later, undefined);
  const laterBrief = runHome(home, root, "--brief", "1-header-sheet");
  assert.match(laterBrief.stdout, /This round builds finish, archive in your direction, and only those\.\nstart was built in an earlier round: leave it as it is\./);
  assert.match(run(root, "--next-pages").stdout, /every confirmed page of tasks is drawn already/);
});

test("in parts, only the main page is planned before the go; --next-pages refuses a later page until its plan is written", () => {
  const { map, directions } = threePages();
  /* The first part's plan only: no direction plans finish or archive yet, nor keeps references for them. */
  const early = clone(directions);
  for (const one of early.directions) {
    delete one.pages.finish;
    delete one.pages.archive;
    one.references = one.references.filter((ref) => ref.page !== "finish" && ref.page !== "archive");
  }
  const root = project({ map, directions: early });
  const from = run(root, "--from-directions");
  assert.equal(from.status, 0, from.stderr);
  assert.match(from.stdout, /built in parts: the first part plans only start\. finish, archive are planned while the first part is built/);
  write(root, "design-canvas/evidence/tasks/base.md", "Each direction owns src/looks/<name>.tsx and src/looks/<name>.css.\n");
  const printed = run(root, "--print");
  assert.equal(printed.status, 0, printed.stderr);
  const go = run(root, "--go");
  assert.equal(go.status, 0, go.stderr);
  assert.deepEqual(onDisk(root).later.map((one) => one.id), ["finish", "archive"]);

  const refused = run(root, "--next-pages");
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /finish, archive cannot be added yet, nothing was changed/);
  assert.match(refused.stderr, /- finish has no plan yet: keep its references in design-canvas\/evidence\/tasks\/references\/finish\/ with notes\.md/);
  assert.match(refused.stderr, /- archive has no plan yet/);
  assert.deepEqual(onDisk(root).questions.map((one) => one.id), ["start"], "a refused --next-pages changes nothing");

  /* Half written: one direction plans finish, the other not yet. */
  const half = clone(early);
  half.directions[0].pages.finish = clone(directions.directions[0].pages.finish);
  half.directions[0].references.push(...directions.directions[0].references.filter((ref) => ref.page === "finish"));
  write(root, "design-canvas/project/explore/tasks/directions.json", JSON.stringify(half, null, 2));
  const halfway = run(root, "--next-pages");
  assert.notEqual(halfway.status, 0);
  assert.match(halfway.stderr, /- archive has no plan yet/);
  assert.match(halfway.stderr, /has no plan for the page "finish", which the other directions plan/);

  /* Written while the first part was built: the next part goes on with no new go. */
  write(root, "design-canvas/project/explore/tasks/directions.json", JSON.stringify(directions, null, 2));
  const next = run(root, "--next-pages");
  assert.equal(next.status, 0, next.stderr);
  assert.match(next.stdout, /part 2 of 2: added finish, archive/);
  const whole = onDisk(root);
  assert.deepEqual(whole.questions.map((one) => one.id), ["start", "finish", "archive"]);
  assert.ok(whole.questions.every((one) => Array.isArray(one.plan) && one.plan.length === 2));
});

test("the estimate says when to ask all at once or in parts, and with which two answers", () => {
  assert.equal(estimateMinutes({ pages: 1, directions: 4 }), 13);
  assert.equal(estimateMinutes({ pages: 2, directions: 4 }), 21);
  assert.equal(estimateMinutes({ pages: 5, directions: 4 }), 43);
  const five = roundsChoice({ pages: 5, directions: 4 });
  assert.equal(five.rounds, "parts");
  assert.equal(five.answers.length, 2);
  assert.match(five.answers[0], /^Everything at once \(about 43 min, estimated, not measured yet\)$/);
  assert.match(five.answers[1], /^In parts: the main page first \(about \d+ min(, estimated)?\)/);
  const root = temp("estimate");
  const past = run(root, "--estimate", "--pages", "5", "--directions", "4");
  assert.equal(past.status, 0, past.stderr);
  const offered = JSON.parse(readFileSync(path.join(root, "design-canvas", "rounds", "explore-tasks.estimate.json"), "utf8"));
  assert.equal(offered.pages, 5, "the estimate records what the opening question offered");
  assert.equal(offered.asked, true);
  assert.match(past.stdout, /past the 20-minute limit\. Add one question to the one early question/);
  assert.match(past.stdout, /"pagesPerRound": 1/);
  assert.match(run(root, "--estimate", "--pages", "2", "--directions", "4").stdout, /about 21 min .*past the 20-minute limit/);
  assert.equal(run(root, "--estimate", "--directions", "4").status, 2, "the page count is needed");
});

test("the pick: \"all\" builds every page before one hand-over, \"parts\" stages it, and anything else is refused", () => {
  const { map } = threePages();
  assert.equal(roundsOf(map), "parts", "three pages in two directions pass the limit");
  assert.equal(roundsOf({ ...map, questions: map.questions.slice(0, 1) }), "all", "one page is never split, so nothing is asked and it is built at once");
  assert.equal(roundsOf({ ...map, rounds: "all" }), "all");
  assert.equal(partOf({ ...map, rounds: "all" }), null);
  assert.equal(firstRoundOf({ ...map, rounds: "all" }).staged, false);
  assert.deepEqual(partOf(firstRoundOf({ ...map, rounds: "parts" }).map), { part: 1, of: 2 });
  assert.equal(stageLine({ ...map, rounds: "all" }, { tool: "explore-map.mjs", slug: "tasks" }), null);

  const all = threePages();
  all.map.rounds = "all";
  const root = project({ map: all.map, directions: all.directions });
  assert.equal(run(root, "--from-directions").status, 0);
  write(root, "design-canvas/evidence/tasks/base.md", "Each direction owns src/looks/<name>.tsx and src/looks/<name>.css.\n");
  assert.equal(run(root, "--print").status, 0);
  const go = run(root, "--go");
  assert.equal(go.status, 0, go.stderr);
  assert.match(go.stdout, /built at once: every confirmed page \(start, finish, archive\) in every direction, before one hand-over \(about 27 min\)\./);
  const kept = onDisk(root);
  assert.deepEqual(kept.questions.map((one) => one.id), ["start", "finish", "archive"]);
  assert.equal(kept.later, undefined, "no page waits for a later part");
  assert.equal(kept.rounds, "all");

  /* At once, every page is planned before the go, as before. */
  const unplanned = threePages();
  unplanned.map.rounds = "all";
  for (const one of unplanned.directions.directions) {
    delete one.pages.archive;
    one.references = one.references.filter((ref) => ref.page !== "archive");
  }
  const unplannedRoot = project({ map: unplanned.map, directions: unplanned.directions });
  const allPlan = run(unplannedRoot, "--from-directions");
  assert.notEqual(allPlan.status, 0, "built at once, a page with no plan is refused before the go");
  assert.match(allPlan.stderr, /question archive: "plan" has one entry per option/);

  /* The go holds the map to what the opening question offered: every named page, and the reviewer's pick. */
  const short = threePages();
  short.map.rounds = "parts";
  short.map.questions = short.map.questions.slice(0, 1);
  const shortRoot = project({ map: short.map, directions: short.directions });
  write(shortRoot, "design-canvas/rounds/explore-tasks.estimate.json", JSON.stringify({ at: new Date().toISOString(), pages: 3, directions: 2, asked: true }));
  const shortGo = run(shortRoot, "--go");
  assert.notEqual(shortGo.status, 0);
  assert.match(shortGo.stderr, /the opening question named 3 page\(s\) and the map holds 1/);
  const unpicked = threePages();
  delete unpicked.map.rounds;
  const unpickedRoot = project({ map: unpicked.map, directions: unpicked.directions });
  write(unpickedRoot, "design-canvas/rounds/explore-tasks.estimate.json", JSON.stringify({ at: new Date().toISOString(), pages: 3, directions: 2, asked: true }));
  assert.match(run(unpickedRoot, "--go").stderr, /write their pick into map\.json as "rounds": "parts" or "rounds": "all"/);

  const odd = threePages();
  odd.map.rounds = "some";
  const refused = run(project({ map: odd.map, directions: odd.directions }), "--from-directions");
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /"rounds" is "some": it is "all" \(every confirmed page before one hand-over\) or "parts"/);
});
