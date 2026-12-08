/**
 * A direction's references do the job of the page they serve, and a direction whose references are carried by pictures names the
 * picture source it draws them with (explore-map.mjs `directionPatternProblems`; explore-brief.mjs `pictureUse`, the brief's line).
 *
 *   node --test tool/tests/explore-reference-job.test.mjs
 *
 * What these tests prove:
 *   - Each page says its "job" and each reference which job of that page it shows; a missing job line, a reference that does
 *     another job (a waitlist, a confirmation, a sheet that hides the page) or one whose job names nothing of the page's is
 *     refused and does not count toward the three. A page whose own job is that other job keeps such references.
 *   - A page whose product has fewer such screens says so in "fewer" and passes with one; a thin "fewer" is refused.
 *   - References whose words or notes say they are carried by illustrations, 3D objects or textures need a picture source in
 *     the look, with its entry in "sources" (or the product's own images); a profile photo or "no illustrations" asks for none.
 *   - The builder's brief tells it to draw those pictures with the named source.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { pictureUse, pictureWords } from "../explore-brief.mjs";
import { directionPatternProblems, OTHER_JOBS } from "../explore-map.mjs";
import { DIRECTIONS, MAP, project, run, runHome, temp, write } from "./directions-fixture.mjs";

const clone = (value) => JSON.parse(JSON.stringify(value));
const problemsOf = (change = () => {}, where = {}) => {
  const map = clone(MAP);
  const directions = clone(DIRECTIONS).directions;
  change({ map, directions, first: directions[0], second: directions[1] });
  return directionPatternProblems(map, directions, where);
};
const refOf = (direction, name) => direction.references.find((ref) => ref.ref === name);

test("the fixture's references each do their page's job and pass", () => {
  assert.deepEqual(problemsOf(), []);
  assert.ok(OTHER_JOBS.length >= 5);
});

test("a page without its job and a reference without its job line are refused, and that reference does not count", () => {
  assert.match(problemsOf(({ map }) => delete map.questions[0].job).join("\n"), /page start: "job" says in one line what a person comes to this page to do or see/);
  const said = problemsOf(({ first }) => delete refOf(first, "listly-today.png").job).join("\n");
  assert.match(said, /direction 1-header-sheet, page start: reference "listly-today\.png" says no "job": which job of start it shows, in one line \("the open list of tasks, where a new task is started"\)/);
  assert.match(said, /direction 1-header-sheet, page start: 2 reference screen\(s\) of a home or a list that do its job/);
});

test("a reference doing another job is refused by name: a waitlist, a confirmation, a sheet that hides the page", () => {
  const jobs = {
    "a waitlist or referral": "a savings rate gauge shown after joining the waitlist",
    "a confirmation": "the all done sheet after a task list was saved",
    "a sheet that hides the page": "a task list covered by a full screen sheet of actions",
  };
  for (const [name, job] of Object.entries(jobs)) {
    const said = problemsOf(({ first }) => (refOf(first, "listly-today.png").job = job)).join("\n");
    assert.ok(said.includes(`reference "listly-today.png" does another job, ${name} ("${job}"), and start's job is`), said);
    assert.match(said, /page start: 2 reference screen\(s\) of a home or a list that do its job \(listly-inbox\.png, listly-project\.png\)/);
  }
  /* The product's name for the screen counts too. */
  const named = problemsOf(({ first }) => (refOf(first, "listly-today.png").of = "Listly, the waitlist")).join("\n");
  assert.match(named, /reference "listly-today\.png" does another job, a waitlist or referral/);
});

test("a job line that names nothing of the page's job is refused; a sheet with the page in view and a page whose job is that job pass", () => {
  const said = problemsOf(({ first }) => (refOf(first, "listly-today.png").job = "a savings rate gauge in big type")).join("\n");
  assert.match(said, /reference "listly-today\.png" says its job is "a savings rate gauge in big type", which names nothing of start's job \("the open list of tasks, where a new task is started"\)/);
  assert.deepEqual(problemsOf(({ first }) => (refOf(first, "listly-today.png").job = "the home: the open list of tasks with an actions sheet peeking at the bottom")), []);
  /* A confirmation page keeps confirmation screens. */
  const confirm = problemsOf(({ map, first, second }) => {
    map.questions[1].job = "the confirmation after the finished tasks were saved";
    for (const one of [first, second]) for (const ref of one.references) if (ref.page === "finish") ref.job = "the confirmation once finished tasks are saved";
  });
  assert.deepEqual(confirm, []);
});

test("a page whose product has fewer screens of its job says so in fewer and passes with one; a thin fewer is refused", () => {
  const cut = ({ first }) => {
    first.references = first.references.filter((ref) => !["listly-today.png", "listly-project.png"].includes(ref.ref));
    first.pages.start.pattern.from = ["listly-inbox.png"];
  };
  assert.match(problemsOf(cut).join("\n"), /page start: 1 reference screen\(s\) of a home or a list that do its job \(listly-inbox\.png\); keep at least 3/);
  assert.deepEqual(
    problemsOf((all) => {
      cut(all);
      all.first.pages.start.fewer = "searched Mobbin for Listly's task lists and home: only the inbox shows the open list";
    }),
    [],
  );
  const thin = problemsOf((all) => {
    cut(all);
    all.first.pages.start.fewer = "only one";
  }).join("\n");
  assert.match(thin, /direction 1-header-sheet, page start: "fewer" says what was searched and what was found, in at least 8 words/);
  assert.match(thin, /keep at least 3 of Listly's, 2 more/);
  /* With nothing that does the job, fewer does not help. */
  const none = problemsOf((all) => {
    cut(all);
    refOf(all.first, "listly-inbox.png").job = "the welcome screen of the onboarding";
    all.first.pages.start.fewer = "searched Mobbin for Listly's task lists and home: none shows the open list";
  }).join("\n");
  assert.match(none, /page start: 0 reference screen\(s\) of a home or a list that do its job; keep at least 1 of Listly's, 1 more/);
});

test("picture words: illustrations, 3D objects and textures count; a profile photo and a picture said absent do not", () => {
  assert.deepEqual(pictureWords("a physical card visual (leather texture) with a frosted chip"), ["leather", "texture"]);
  assert.deepEqual(pictureWords("a carousel of dark cards each with a round 3D coin"), ["3d"]);
  assert.deepEqual(pictureWords("Sumeria's screens are white cards, type and color only"), []);
  assert.deepEqual(pictureWords("a pink round avatar, a profile photo, and no illustrations at all"), []);
  assert.deepEqual(pictureWords("a big picture of the month and an image of the total"), []);
});

/** The fixture with a notes file that says the first direction's reference is a textured object. */
const TEXTURED =
  "## Listly\n- listly-inbox.png: a leather wallet with the list card of open tasks tucked inside it, a textured physical object\n- listly-today.png: a sidebar and the list of open tasks\n" +
  ["listly-project", "listly-done", "listly-logbook", "listly-trash", "boardy-columns", "boardy-board", "boardy-swimlanes", "boardy-archive", "boardy-closed", "boardy-history"]
    .map((name) => `- ${name}.png: a list of open or finished tasks\n`)
    .join("");
const withNotes = () => {
  const root = project({ map: MAP, directions: DIRECTIONS });
  write(root, "design-canvas/evidence/tasks/notes.md", TEXTURED);
  return { canvasDir: `${root}/design-canvas`, slug: "tasks", root };
};

test("references carried by pictures need a picture source in the look, found in sources; none is refused", () => {
  const where = withNotes();
  assert.deepEqual(pictureUse({ ...where, references: DIRECTIONS.directions[0].references }), [{ ref: "listly-inbox.png", words: ["leather", "textured"] }]);
  const said = problemsOf(() => {}, where).join("\n");
  assert.match(said, /direction 1-header-sheet: its references are carried by pictures \(listly-inbox\.png: leather, textured\), and its look names no picture source \("illustrations": "none: the list keeps the product's own card with words only"\): name the one it draws them with, a pack checked with assets-check\.mjs \(--thiings/);
  assert.ok(!said.includes("direction 2-inline-row: its references are carried"), "the other direction's references carry no pictures");
  /* A source named but not found in sources is refused; with its entry, or the product's own images, it passes. */
  const named = problemsOf(({ first }) => (first.look = { ...first.look, illustrations: "Thiings 3D objects, one per list" }), where).join("\n");
  assert.match(named, /direction 1-header-sheet: its picture source "Thiings 3D objects, one per list" has no entry in the look's "sources"/);
  assert.deepEqual(
    problemsOf(({ first }) => {
      first.look = { ...first.look, illustrations: "Thiings 3D objects, one per list", sources: [...first.look.sources, { what: "Thiings 3D objects", found: "https://www.thiings.co" }] };
    }, where),
    [],
  );
  assert.deepEqual(problemsOf(({ first }) => (first.look = { ...first.look, illustrations: "the product's own photos of each list, from public/lists" }), where), []);
  /* The words of the reference itself count as much as its notes. */
  const takes = problemsOf(({ second }) => (second.references[0].takes = "an add row at the top of a column with an isometric illustration beside it")).join("\n");
  assert.match(takes, /direction 2-inline-row: its references are carried by pictures \(boardy-columns\.png: isometric, illustration\)/);
});

test("--from-directions refuses a direction whose references are carried by pictures and whose look has none", () => {
  const { root } = withNotes();
  const out = run(root, "--from-directions");
  assert.equal(out.status, 1);
  assert.match(out.stderr, /direction 1-header-sheet: its references are carried by pictures \(listly-inbox\.png: leather, textured\)/);
});

test("the brief tells the builder to draw the references' pictures with the named source", () => {
  const home = temp("home");
  const directions = clone(DIRECTIONS);
  const first = directions.directions[0];
  first.look = { ...first.look, illustrations: "Thiings 3D objects, one per list", sources: [...first.look.sources, { what: "Thiings 3D objects", found: "https://www.thiings.co" }] };
  const root = project({ map: MAP, directions });
  write(root, "design-canvas/evidence/tasks/notes.md", TEXTURED);
  const ok = run(root, "--from-directions");
  assert.equal(ok.status, 0, ok.stderr);
  write(root, "design-canvas/evidence/tasks/base.md", "Each direction owns src/looks/<name>.tsx and src/looks/<name>.css.\n");
  assert.equal(run(root, "--print").status, 0);
  assert.equal(run(root, "--go").status, 0);
  const brief = runHome(home, root, "--brief", "1-header-sheet");
  assert.equal(brief.status, 0, brief.stderr);
  assert.match(
    brief.stdout,
    /Its references are carried by pictures \(listly-inbox\.png: leather, textured\)\. Draw those pictures with Thiings 3D objects, one per list, wherever a reference shows them \(a card, a tile, a header, an empty state\), from that source only\. A screen with plain cards where its reference has pictures has drifted from it/,
  );
  const other = runHome(home, root, "--brief", "2-inline-row");
  assert.equal(other.status, 0, other.stderr);
  assert.ok(!other.stdout.includes("Its references are carried by pictures"));
});
