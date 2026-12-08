/**
 * Beside freshness by hash, states held only once a question is explored, no link for a canvas that never passed, and the trap for
 * Impeccable on the canvas's own sheets (beside.mjs, check-canvas.mjs, passed-state.mjs, server/app.mjs, snap.mjs `handOverLine`,
 * app/src/main.tsx, references/traps.md).
 *
 *   node --test tool/tests/r38-xmisc.test.mjs
 *
 * What these tests prove:
 *   - A beside picture is judged by the hash kept beside it (the direction's files, the reference pictures, the built picture, by
 *     their bytes): option files copied byte for byte to another slug of the project are not refused, a changed byte or a retaken
 *     built picture is, and a direction whose files differ across slugs (its groundwork notes name other files) is too.
 *   - A question with no exploration on the canvas yet is one note naming `snap.mjs --explore <slug>`, never a missing state; a
 *     question a round took is held as before; a map with options written and no round run names the same command, never --retire.
 *   - A canvas that never passed is not counted in the hand-over line and gets no link; the page's data names it (and only to a
 *     person's page), so its page says it is not shown yet, while an unknown address keeps "No such canvas".
 *   - The traps say Impeccable's findings on the canvas's own evidence sheets are skipped, and no ignore entry is written.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import { besideFile, besidePlan, besideProblems, recordBeside, stampFile } from "../beside.mjs";
import { abandonedMaps, exploredQuestions, missingStateProblems } from "../check-canvas.mjs";
import { mapWithPlans, plansFromDirections } from "../directions.mjs";
import { failedRoundPageLine, passedReader, recordPassed, waitingCanvases } from "../passed-state.mjs";
import { DIRECTIONS, MAP, TOOL, project, write } from "./directions-fixture.mjs";
import { sampleRound, SLUG } from "./whole-round-fixture.mjs";

const PLANNED = mapWithPlans(MAP, plansFromDirections(DIRECTIONS.directions, MAP, { slug: "tasks" }).plans);
const ID = "1-header-sheet";
const OPTION = 'export const look = "sheet";\nexport const option = { label: "Header button opens a sheet" };\n';

/** A direction under `slug`: its option files, its built screens, its reference pictures, and groundwork notes naming its look. */
function direction(root, slug, { notes = true } = {}) {
  const canvasDir = path.join(root, "design-canvas");
  for (const name of [...new Set(DIRECTIONS.directions.flatMap((one) => one.references.map((ref) => ref.ref)))]) write(root, `design-canvas/evidence/${slug}/${name}`, "png");
  if (notes) write(root, `design-canvas/evidence/${slug}/base.md`, "Each direction owns src/looks/<name>.css, switched on by name.\n");
  const options = ["start", "finish"].map((question) => ({ question, id: ID, file: path.join(canvasDir, `project/explore/${slug}/${question}/${ID}.tsx`) }));
  for (const one of options) write(root, path.relative(root, one.file), OPTION);
  for (const page of ["start", "finish"]) write(root, `design-canvas/evidence/${slug}/built/${ID}/${page}.png`, `built ${page}`);
  return { canvasDir, options };
}

/** The --beside run's pictures of every page, each with its hash beside it. */
function photograph(root, canvasDir, slug) {
  for (const page of besidePlan({ root, canvasDir, slug, id: ID, map: PLANNED })) {
    write(root, path.relative(root, page.out), "jpg");
    recordBeside(page);
  }
}

test("(a) option files copied byte for byte to another slug are not refused once their beside pictures were taken under the first", () => {
  const root = project();
  write(root, "src/looks/sheet.css", ".sheet {}\n");
  const first = direction(root, "tasks");
  const { canvasDir } = first;
  photograph(root, canvasDir, "tasks");
  assert.deepEqual(besideProblems({ root, canvasDir, slug: "tasks", options: first.options, map: PLANNED }), []);
  /* The same files under a new slug, written later: newer than every picture, the same bytes. */
  const copied = direction(root, "board");
  assert.deepEqual(besideProblems({ root, canvasDir, slug: "board", options: copied.options, map: PLANNED }), []);
  /* One byte of an option file changed under the new slug: it needs its own beside pictures. */
  write(root, path.relative(root, copied.options[0].file), `${OPTION}// changed\n`);
  assert.match(besideProblems({ root, canvasDir, slug: "board", options: copied.options, map: PLANNED })[0] ?? "", /^1-header-sheet: no picture of its screens beside their references newer than its files \(start, finish\): run explore-map\.mjs --canvas board --beside 1-header-sheet/);
});

test("(a) a copy whose groundwork notes name other files is a different direction and is refused", () => {
  const root = project();
  write(root, "src/looks/sheet.css", ".sheet {}\n");
  const first = direction(root, "tasks");
  photograph(root, first.canvasDir, "tasks");
  const copied = direction(root, "board", { notes: false });
  assert.equal(besideProblems({ root, canvasDir: first.canvasDir, slug: "board", options: copied.options, map: PLANNED }).length, 1);
});

test("(a) a beside picture with its hash is fresh while only times change, and stale once a picture it shows is retaken", () => {
  const root = project();
  const { canvasDir, options } = direction(root, "tasks");
  photograph(root, canvasDir, "tasks");
  const kept = JSON.parse(readFileSync(stampFile(besideFile(canvasDir, "tasks", ID, "start")), "utf8"));
  assert.match(kept.hash, /^[0-9a-f]{64}$/);
  assert.match(kept.files, /^[0-9a-f]{64}$/);
  /* Rewritten with the same bytes: newer than the picture, and still what it shows. */
  for (const one of options) write(root, path.relative(root, one.file), OPTION);
  assert.deepEqual(besideProblems({ root, canvasDir, slug: "tasks", options, map: PLANNED }), []);
  /* The built picture retaken: the beside picture no longer shows it. */
  write(root, `design-canvas/evidence/tasks/built/${ID}/finish.png`, "built again");
  assert.match(besideProblems({ root, canvasDir, slug: "tasks", options, map: PLANNED })[0] ?? "", /\(finish\): run explore-map\.mjs --canvas tasks --beside 1-header-sheet/);
});

const question = (id) => ({ id, surface: "Studio", title: "Studio", states: [{ id: "full", label: "Full" }, { id: "empty", label: "Empty" }], allStates: true });
const optionRoute = (slug, q, o, s) => `/studio?explore=${slug}/${q}/${o}&state=${s}`;
const command = (tool) => `node /skill/tool/${tool}`;
const OPTIONS = ["1-grid", "2-list"];
const drawnOf = (slug, q) => OPTIONS.flatMap((o) => ["full", "empty"].map((s) => ({ id: `${q}-${o}-${s}`, route: optionRoute(slug, q, o, s) })));

test("(b) a question with no exploration on the canvas yet is one note naming snap.mjs --explore, never a missing state", () => {
  const maps = new Map([["studio", { questions: [question("models"), question("later")] }]]);
  const screens = drawnOf("studio", "models");
  const shots = screens.map((one) => ({ screenId: one.id }));
  const explored = exploredQuestions({ canvas: "studio", explorations: [{ id: "models" }], screens });
  assert.deepEqual([...explored].sort(), ["studio/models"]);
  const notes = [];
  assert.deepEqual(missingStateProblems({ screens, shots, maps, optionsOf: () => OPTIONS, canvas: "studio", explored, notes, command }), []);
  assert.deepEqual(notes, ["question map studio: later is not on the canvas yet, so its states are not checked; the round draws them: node /skill/tool/snap.mjs --explore studio"]);
  /* A question a round took (its plans recorded) and did not draw fails as before. */
  const taken = exploredQuestions({ canvas: "studio", explorations: [{ id: "models" }], screens, plans: { later: { "1-grid": {} } } });
  const held = missingStateProblems({ screens, shots, maps, optionsOf: () => OPTIONS, canvas: "studio", explored: taken, notes: [], command });
  assert.equal(held.length, 4);
  assert.equal(held[0], 'later: option 1-grid has no frame for the state "Full" the map names');
  assert.equal(missingStateProblems({ screens, shots, maps, optionsOf: () => OPTIONS, canvas: "studio" }).length, 4, "with no exploration named, every question is held");
});

test("(b) a map with options written and no round run yet names snap.mjs --explore, never --retire", () => {
  const maps = new Map([["studio", { questions: [question("models")] }]]);
  const screens = [{ id: "home", route: "/studio" }];
  const fresh = abandonedMaps({ screens, maps, optionsOf: () => OPTIONS, canvas: "studio", command, explored: false });
  assert.deepEqual([...fresh.slugs], ["studio"]);
  assert.deepEqual(fresh.notes, ["question map studio: options are written for models, and no round has drawn them on the canvas yet, so its states are not checked; the round draws them: node /skill/tool/snap.mjs --explore studio"]);
  /* A map a round drew before, now with nothing on the canvas, is still the earlier exploration to retire. */
  assert.match(abandonedMaps({ screens, maps, optionsOf: () => OPTIONS, canvas: "studio", command, explored: true }).notes[0], /--retire$/);
});

test("(c) the hand-over counts only canvases that passed and gives no link to one that has not", async () => {
  const { handOverLine } = await import("../snap.mjs");
  const link = "http://localhost:4999/design-canvas";
  const passed = (slug) => slug !== "studio";
  assert.equal(handOverLine({ link, slugs: ["home", "budget", "studio"], passed }), `the canvas list (2 canvases), the one link to hand over: ${link}; studio is not shown to the reviewer until a round of it passes`);
  assert.equal(handOverLine({ link, slugs: ["studio"], passed }), "studio is not shown to the reviewer until a round of it passes, so there is no link to hand over yet");
  assert.equal(handOverLine({ link, slugs: ["home"] }), `the canvas, the one link to hand over: ${link}/home`, "with no record named, as before");
});

test("(c) the read helper names a canvas that never passed, never the Design System", () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  write(root, "design-canvas/shots/home/manifest.json", JSON.stringify({ shots: [{ screenId: "a", file: "a.webp" }] }));
  recordPassed(canvasDir, "home", { declaration: { title: "Home", flows: [] } });
  assert.deepEqual(waitingCanvases(canvasDir, ["home", "studio", "design-system"]), ["studio"]);
  assert.deepEqual(passedReader(canvasDir).waiting({ home: {}, studio: {} }), ["studio"]);
});

test("(c) after a failed round, a canvas that never passed is not said to show its last passed round", () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  write(root, "design-canvas/shots/home/manifest.json", JSON.stringify({ shots: [{ screenId: "a", file: "a.webp" }] }));
  recordPassed(canvasDir, "home", { declaration: { title: "Home", flows: [] } });
  assert.equal(failedRoundPageLine(canvasDir, "home"), "the reviewer's page still shows the last passed round of home: nothing of this round reaches it until a round passes.");
  assert.equal(failedRoundPageLine(canvasDir, "studio"), "the reviewer's page does not show studio: none of its rounds passed, and nothing of it reaches the page until a round passes.");
  assert.match(readFileSync(path.join(TOOL, "explore-round.mjs"), "utf8"), /`\\n\$\{failedRoundPageLine\(CANVAS_DIR, slug\)\}` \+/, "the round prints it");
});

test("(c) the server names a canvas that never passed in a person's page data only", async () => {
  const round = await sampleRound();
  const { canvasApp } = await import(pathToFileURL(path.join(TOOL, "server", "app.mjs")).href);
  const { declareCanvas } = await import(pathToFileURL(path.join(TOOL, "snap.mjs")).href);
  /* A run declared a canvas from its explorer's output and was cut before any picture. */
  const explored = { generatedAt: new Date().toISOString(), appUrl: "http://localhost:3000", pages: [], kinds: [{ id: "Pages", whatBelongs: "Every page" }], flows: [{ id: "pages", title: "Pages", note: "Every page", screens: [{ id: "first", label: "First", note: "The first page", route: "/first", kind: "Pages" }] }] };
  write(round.root, "design-canvas/generated/later.json", `${JSON.stringify(explored, null, 2)}\n`);
  assert.equal(declareCanvas({ root: round.root, canvasDir: round.canvasDir, slug: "later" }), true);
  const app = await canvasApp({ projectRoot: round.root });
  try {
    const declared = async (page) => (await app.answer(new Request("http://localhost:4100/api/design-canvas/declaration", { headers: page ? { "sec-fetch-site": "same-origin" } : {} }))).json();
    const shown = await declared(true);
    assert.deepEqual(shown.waiting, ["later"], "a person's page is told which canvases wait for a round");
    assert.ok(!shown.waiting.includes(SLUG), "a passed canvas is not waiting");
    assert.ok(!shown.waiting.includes("design-system"));
    assert.equal((await declared(false)).waiting, undefined, "a tool reads the list as it is, with nothing held back");
  } finally {
    app.stop();
    round.remove();
  }
});

test("(c) the page for a canvas that has not passed says so plainly; an unknown address keeps No such canvas", () => {
  const page = readFileSync(path.join(TOOL, "app", "src", "main.tsx"), "utf8");
  assert.match(page, /<Notice title="Not ready yet">\s*<p>\{`The \$\{this\.props\.slug\} canvas isn't shown here until a round of it passes`\}<\/p>/);
  assert.match(page, /<Notice title="No such canvas">/);
  assert.match(page, /waiting=\{canvas !== null && \(data\.waiting \?\? \[\]\)\.includes\(canvas\)\}/);
  const built = readFileSync(path.join(TOOL, "app", "dist", "canvas.js"), "utf8");
  assert.match(built, /isn't shown here until a round of it passes/, "the committed build carries it");
});

test("(d) the traps say Impeccable's findings on the canvas's own evidence sheets are skipped, and no ignore entry is written", () => {
  const traps = readFileSync(path.join(TOOL, "..", "references", "traps.md"), "utf8");
  const section = traps.split("\n## ").find((block) => block.includes("evidence/<slug>/sheets/"));
  assert.ok(section, "a trap names the evidence sheets");
  assert.match(section, /Impeccable/);
  assert.match(section, /Never\s+write an ignore entry for them into a project's config/);
});
