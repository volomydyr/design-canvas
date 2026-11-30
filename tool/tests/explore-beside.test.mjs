/**
 * The built screens beside their references (beside.mjs; explore-map.mjs --beside; the round's beside check). No browser: the
 * picture itself is written in explore-beside.browser.test.mjs.
 *
 *   node --test tool/tests/explore-beside.test.mjs
 *
 * What these tests prove:
 *   - Each page of a direction finds its reference pictures from its plan (kept under the evidence, or the question's own
 *     reference paths) and its built first screenful (`built/<direction>/<page>.png`); what is missing is said plainly, naming the
 *     file, and --beside exits 1 without starting a browser when no page has what it needs.
 *   - The page a beside picture is taken from puts the references left and the built screen right, at one height, labelled
 *     "Reference" and "Built".
 *   - A direction's own files are its option files and the files the groundwork notes name with a placeholder for it; the round's
 *     check asks for a beside picture of each page newer than them, one line per direction, and a first round without them ends
 *     ROUND FAIL saying to run --beside and look.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { utimesSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { BESIDE_HEIGHT, besideFile, besideHtml, besidePlan, besideProblems, directionFiles } from "../beside.mjs";
import { mapWithPlans, plansFromDirections } from "../directions.mjs";
import { DIRECTIONS, MAP, TOOL, project, run, write } from "./directions-fixture.mjs";
import { withGo } from "./plan-fixture.mjs";

const PLANNED = mapWithPlans(MAP, plansFromDirections(DIRECTIONS.directions, MAP, { slug: "tasks" }).plans);

test("each page finds its reference pictures and its built screen, and says plainly what is missing", () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  write(root, "design-canvas/evidence/tasks/built/1-header-sheet/start.png", "png");
  const pages = besidePlan({ root, canvasDir, slug: "tasks", id: "1-header-sheet", map: PLANNED });
  assert.deepEqual(pages.map((one) => one.page), ["start", "finish"]);
  assert.deepEqual(pages[0].refs, ["listly-inbox.png", "listly-today.png", "listly-project.png"].map((name) => path.join(canvasDir, "evidence/tasks", name)));
  assert.equal(pages[0].built, path.join(canvasDir, "evidence/tasks/built/1-header-sheet/start.png"));
  assert.equal(pages[0].out, besideFile(canvasDir, "tasks", "1-header-sheet", "start"));
  assert.deepEqual(pages[0].missing, []);
  assert.deepEqual(pages[1].missing, ["finish: the built screen is missing: photograph the page's first screenful as design-canvas/evidence/tasks/built/1-header-sheet/finish.png"]);
  const lost = JSON.parse(JSON.stringify(PLANNED));
  lost.questions[1].plan[0].references = [{ ref: "gone.png", of: "x", takes: "y" }];
  assert.deepEqual(besidePlan({ root, canvasDir, slug: "tasks", id: "1-header-sheet", map: lost })[1].missing.at(-1), "finish: none of the plan's reference pictures is on disk (gone.png): keep them in design-canvas/evidence/tasks/");
  assert.deepEqual(besidePlan({ root, canvasDir, slug: "tasks", id: "9-none", map: PLANNED }), []);
});

test("--beside says what is missing and exits 1 without a browser when no page has what it needs", () => {
  const root = project();
  assert.equal(run(root, "--from-directions").status, 0);
  const out = run(root, "--beside", "2-inline-row");
  assert.equal(out.status, 1);
  assert.match(out.stderr, /explore-map: start: the built screen is missing: photograph the page's first screenful as design-canvas\/evidence\/tasks\/built\/2-inline-row\/start\.png/);
  assert.match(out.stderr, /explore-map: finish: the built screen is missing/);
  assert.match(run(root, "--beside", "9-none").stderr, /no page of the tasks map plans the direction "9-none"/);
});

test("the beside page: references left, the built screen right, one height, labelled", () => {
  const html = besideHtml({ refs: ["/p/e/a.png", "/p/e/b.png"], built: "/p/e/built/1-x/start.png", dir: "/p/e/built/1-x" });
  assert.match(html, /<div>Reference<\/div><div class="pics"><img src="\.\.\/\.\.\/a\.png" style="height:900px" alt=""><img src="\.\.\/\.\.\/b\.png" style="height:900px" alt=""><\/div>/);
  assert.match(html, /<div>Built<\/div><div class="pics"><img src="start\.png" style="height:900px" alt=""><\/div>/);
  assert.ok(html.indexOf("Reference") < html.indexOf("Built"));
  assert.equal(BESIDE_HEIGHT, 900);
  assert.match(html, /font: 13px[^;]*; color: #6b6b6b/, "small neutral type");
});

test("a direction's own files, and the round's check that its beside pictures are newer than them", () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  write(root, "design-canvas/evidence/tasks/base.md", "Each direction owns src/looks/<name>.js and src/looks/<name>.css, switched on by name.\n");
  write(root, "src/looks/sheet.js", "x");
  write(root, "src/looks/sheet.css", "x");
  const options = ["start", "finish"].map((question) => ({ question, id: "1-header-sheet", file: path.join(canvasDir, `project/explore/tasks/${question}/1-header-sheet.js`) }));
  for (const one of options) write(root, path.relative(root, one.file), 'export const look = "sheet";\n');
  const files = directionFiles({ root, canvasDir, slug: "tasks", id: "1-header-sheet", optionFiles: options.map((one) => one.file) }).map((file) => path.relative(root, file)).sort();
  assert.deepEqual(files, ["design-canvas/project/explore/tasks/finish/1-header-sheet.js", "design-canvas/project/explore/tasks/start/1-header-sheet.js", "src/looks/sheet.css", "src/looks/sheet.js"]);
  const said = () => besideProblems({ root, canvasDir, slug: "tasks", options, tool: "explore-map.mjs" });
  assert.deepEqual(said(), [
    "1-header-sheet: no picture of its screens beside their references newer than its files (start, finish): run explore-map.mjs --canvas tasks --beside 1-header-sheet, open each beside picture, and fix where the screen drifted from its reference",
  ]);
  const later = new Date(Date.now() + 60_000);
  for (const page of ["start", "finish"]) {
    write(root, path.relative(root, besideFile(canvasDir, "tasks", "1-header-sheet", page)), "jpg");
    utimesSync(besideFile(canvasDir, "tasks", "1-header-sheet", page), later, later);
  }
  assert.deepEqual(said(), []);
  /* The look's stylesheet edited after the beside pictures: they are stale again. */
  const after = new Date(Date.now() + 120_000);
  utimesSync(path.join(root, "src/looks/sheet.css"), after, after);
  assert.match(said()[0], /^1-header-sheet: no picture of its screens beside their references newer than its files \(start, finish\)/);
});

test("a first round without the beside pictures ends ROUND FAIL saying to run --beside and look", () => {
  const root = project();
  assert.equal(run(root, "--from-directions").status, 0);
  withGo(root, "tasks");
  for (const question of ["start", "finish"]) for (const [option, label] of [["1-header-sheet", "Header button opens a sheet"], ["2-inline-row", "Inline empty first row"]]) write(root, `design-canvas/project/explore/tasks/${question}/${option}.tsx`, `export const option = { label: "${label}", note: "b" };\nexport const states = { default: () => null };\n`);
  const round = spawnSync(process.execPath, [path.join(TOOL, "explore-round.mjs"), "--canvas", "tasks", "--project", root], { cwd: root, encoding: "utf8", timeout: 180_000, env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
  const said = `${round.stdout}\n${round.stderr}`;
  assert.equal(round.status, 1, said);
  assert.match(said, /- 1-header-sheet: no picture of its screens beside their references newer than its files \(start, finish\): run .*explore-map\.mjs --canvas tasks --beside 1-header-sheet, open each beside picture/);
  assert.match(said, /- 2-inline-row: no picture of its screens beside/);
  assert.match(round.stdout, /ROUND FAIL \(2 line\(s\) above to fix before anything is captured\)/);
});

test("every page of every direction is set beside its reference: a page whose plan names none is missing one, and the round asks for all", () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  const bare = JSON.parse(JSON.stringify(PLANNED));
  bare.questions[1].plan[0].references = [];
  const pages = besidePlan({ root, canvasDir, slug: "tasks", id: "1-header-sheet", map: bare });
  assert.equal(pages.find((one) => one.page === "finish").missing.at(-1), "finish: the plan names no reference picture for this page");
  assert.ok(pages.every((one) => !("pattern" in one)), "no page is let off for having no picture");
  const options = ["start", "finish"].flatMap((question) =>
    ["1-header-sheet", "2-inline-row"].map((id) => ({ question, id, file: path.join(canvasDir, `project/explore/tasks/${question}/${id}.js`) })),
  );
  for (const one of options) write(root, path.relative(root, one.file), "export const option = {};\n");
  const said = besideProblems({ root, canvasDir, slug: "tasks", options, tool: "explore-map.mjs" });
  assert.equal(said.length, 2, "both directions need their beside pictures on both pages");
  assert.match(said[0], /1-header-sheet: no picture of its screens beside their references newer than its files \(start, finish\)/);
});

