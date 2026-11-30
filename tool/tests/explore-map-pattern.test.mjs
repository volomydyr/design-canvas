/**
 * Each direction follows its own product's structure: enough reference screens per page, of the same kind as the page, a
 * pattern per page taken from them, and no two directions with the same structure. Also the --start card's scope rule.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { directionPatternProblems, REFERENCE_FLOOR } from "../explore-map.mjs";
import { DIRECTIONS, MAP, project, run } from "./directions-fixture.mjs";

const clone = (value) => JSON.parse(JSON.stringify(value));
const problemsOf = (change = () => {}) => {
  const map = clone(MAP);
  const directions = clone(DIRECTIONS).directions;
  change({ map, directions, first: directions[0], second: directions[1] });
  return directionPatternProblems(map, directions);
};

test("the fixture's directions pass: their own product, three screens per page of the page's kind, distinct structures", () => {
  assert.deepEqual(problemsOf(), []);
  assert.equal(REFERENCE_FLOOR, 3);
  assert.equal(run(project(), "--from-directions").status, 0);
});

test("fewer than three reference screens for a page is refused, naming the direction, the page and how many are missing", () => {
  const said = problemsOf(({ first }) => {
    first.references = first.references.filter((ref) => ref.ref !== "listly-today.png");
    first.pages.start.pattern.from = ["listly-inbox.png"];
  });
  assert.equal(said.length, 1, said.join("\n"));
  assert.match(said[0], /^direction 1-header-sheet, page start: 2 reference screen\(s\) of a home or a list \(listly-inbox\.png, listly-project\.png\); keep at least 3 of Listly's, 1 more, in references\/start\/ with "page": "start" and "kind": "list"/);
  /* The command refuses it too, and writes nothing. */
  const directions = clone(DIRECTIONS);
  directions.directions[0].references = directions.directions[0].references.filter((ref) => ref.ref !== "listly-today.png");
  const out = run(project({ directions }), "--from-directions");
  assert.equal(out.status, 1);
  assert.match(out.stderr, /direction 1-header-sheet, page start: 2 reference screen\(s\)/);
});

test("a reference of another kind of page does not count, and is named", () => {
  const said = problemsOf(({ first }) => (first.references.find((ref) => ref.ref === "listly-today.png").kind = "input")).join("\n");
  assert.match(said, /direction 1-header-sheet, page start: reference "listly-today\.png" shows an input \(an amount, a form, a choice\), and start is a home or a list/);
  assert.match(said, /direction 1-header-sheet, page start: 2 reference screen\(s\) of a home or a list/);
});

test("a page without its kind, a direction without its product, and a reference of another product are refused", () => {
  const said = problemsOf(({ map, first, second }) => {
    delete map.questions[0].pageKind;
    delete first.app;
    second.references[1].of = "Listly, the today list";
  }).join("\n");
  assert.match(said, /page start: "pageKind" says which kind of page it is, "list" \(a home or a list\), "detail" \(a detail or an editor\), "input"/);
  assert.match(said, /direction 1-header-sheet: "app" names the one product whose screens this direction follows/);
  assert.match(said, /direction 2-inline-row: reference "boardy-board\.png" is "Listly, the today list", no screen of Boardy/);
  assert.match(problemsOf(({ first }) => delete first.references[0].kind).join("\n"), /direction 1-header-sheet: reference "listly-inbox\.png" says no "kind"/);
});

test("a page without its pattern, a thin part, and a pattern taken from a screen the direction does not keep for that page are refused", () => {
  assert.match(problemsOf(({ first }) => delete first.pages.start.pattern).join("\n"), /direction 1-header-sheet, page start: no "pattern": name Listly's own structure on this page, \{ "navigation", "leads", "grouping", "actions", "from"/);
  assert.match(problemsOf(({ first }) => (first.pages.start.pattern.actions = "a button")).join("\n"), /direction 1-header-sheet, page start: "pattern" actions says 2 word\(s\): say where the main actions sit/);
  assert.match(problemsOf(({ first }) => (first.pages.start.pattern.from = ["listly-done.png"])).join("\n"), /"pattern" is taken from "listly-done\.png", which is no reference this direction keeps for start/);
  assert.match(problemsOf(({ first }) => (first.pages.start.pattern.from = [])).join("\n"), /"pattern" names no reference screen it is taken from/);
});

test("two directions with the same structure on a page are refused, naming both and the parts; a different look does not help", () => {
  const said = problemsOf(({ first, second }) => {
    second.pages.start.pattern = { ...clone(first.pages.start.pattern), from: second.pages.start.pattern.from };
    second.look = { ...second.look, font: "Fraunces", color: "a warm paper ground with a deep red accent" };
  });
  assert.equal(said.length, 1, said.join("\n"));
  assert.match(said[0], /^page start: directions 1-header-sheet and 2-inline-row have the same structure, the same navigation and leads and grouping and actions/);
  /* The same in two parts is the same structure; the same in one part is a different one. */
  const two = problemsOf(({ first, second }) => {
    second.pages.start.pattern.navigation = first.pages.start.pattern.navigation;
    second.pages.start.pattern.grouping = first.pages.start.pattern.grouping;
  });
  assert.match(two.join("\n"), /page start: directions 1-header-sheet and 2-inline-row have the same structure, the same navigation and grouping:/);
  assert.deepEqual(problemsOf(({ first, second }) => (second.pages.start.pattern.navigation = first.pages.start.pattern.navigation)), []);
});

test("--plan shows the direction's pattern on that page, and the --start card says the scope is proposed once and never asked again", () => {
  const root = project();
  assert.equal(run(root, "--from-directions").status, 0);
  const plan = run(root, "--plan", "start/1");
  assert.equal(plan.status, 0, plan.stderr);
  assert.match(plan.stdout, /The structure it takes from Listly:\n- navigation: a sidebar of lists on the left[^]*- taken from: listly-inbox\.png, listly-today\.png, listly-project\.png/);
  const card = run(root, "--start");
  assert.equal(card.status, 0, card.stderr);
  assert.match(card.stdout, /Pages in scope, asked once:\n- When the reviewer asks for the most important pages \(in any words\), propose the list yourself in ONE question with the list in it:/);
  assert.match(card.stdout, /every page of the main navigation that differs from the others, and every big part reused in many places/);
  assert.match(card.stdout, /is never asked again: plan from it/);
  assert.match(card.stdout, /Keep at least 3\n  of that app's screens per page, of the same kind as the page/);
  assert.match(card.stdout, /Build the structure first, then the look; the beside pictures are compared screen by screen/);
});
