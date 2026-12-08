/**
 * The start of an exploration (explore-map.mjs --start; explore-brief.mjs `cardText`, `cardExample`, the reference sheets).
 *
 *   node --test tool/tests/explore-start.test.mjs
 *
 * What these tests prove, with no browser started:
 *   - The card's directions example, read back from the printed card, passes the checks --from-directions runs (the directions
 *     check and the map's plan check), on the map's own pages and on the card's sample pages; the card is under 120 lines and
 *     states the plan limits the check enforces.
 *   - On a plain app the card holds the option file --go writes; on another stack it gives the slot contract instead.
 *   - The reference pictures are copied with their subfolders and notes, and grouped into one sheet per product the way a run's
 *     references are named (`<source>-<product>-<screen>.jpg`), else one per subfolder.
 *   - `--start` with no reference pictures prints the card and makes the evidence folder; with a missing --references folder it
 *     refuses in one line.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { mapWithPlans, plansFromDirections, lookOptionText } from "../directions.mjs";
import { cardExample, cardText, copyReferences, PLAIN_QUESTION, referencePictures, sheetGroups, sheetHtml } from "../explore-brief.mjs";
import { DIRECTIONS_FLOOR, PLAN_FLOOR, planProblems } from "../explore-map.mjs";
import { scratch, TOOL, write } from "./explore-start-helpers.mjs";

const PLAIN = { platform: "web", stack: { kind: "plain", build: { cmd: "python3 build.py" } }, why: "index.html, and no package.json" };
const NEXT = { platform: "web", stack: { kind: "next", optionExt: ".tsx" }, why: "package.json names next" };

/** The directions example as the card prints it, parsed back. */
function exampleOf(card) {
  const lines = card.split("\n");
  const from = lines.findIndex((one) => one.startsWith("An example that passes"));
  const to = lines.findIndex((one, at) => at > from && one === "");
  return JSON.parse(lines.slice(from + 1, to).join("\n"));
}

/** A project holding what the example names: its reference pictures and the file it reuses. */
function holding(example, slug) {
  const root = scratch("card");
  write(root, "src/app.js", "render();\n");
  for (const one of example.directions) for (const ref of one.references) write(root, `design-canvas/evidence/${slug}/${ref.ref}`, "jpg");
  return root;
}

function passes(example, map, slug) {
  const root = holding(example, slug);
  const made = plansFromDirections(example.directions, map, { slug });
  assert.deepEqual(made.problems, [], "the directions check");
  const next = mapWithPlans(map, made.plans);
  const planned = planProblems(next, { root, canvasDir: path.join(root, "design-canvas"), slug, directionIds: example.directions.map((one) => one.id) });
  assert.deepEqual(planned.problems, [], "the plan check");
}

const card = (args) => cardText({ floor: DIRECTIONS_FLOOR, tool: (name) => `node /skill/tool/${name}`, optionText: lookOptionText({ label: "Items as a dense table", note: "A note", look: "ledger", states: ["default"] }), ...args });

test("the card's example passes the real checks, on the map's pages and on the sample pages", () => {
  const map = {
    canvas: "main",
    title: "Piggy Redesign",
    note: "Complete redesigns",
    kind: "new design",
    round: 1,
    questions: [
      { ...PLAIN_QUESTION({ id: "budget", state: "default" }), options: 2 },
      { ...PLAIN_QUESTION({ id: "history", state: "this-month" }), surface: "History", title: "History", at: "css=#main.history" },
      { ...PLAIN_QUESTION({ id: "trends", state: "default" }), surface: "Trends", title: "Trends", at: "css=#main.trends" },
    ],
  };
  const text = card({ slug: "main", stack: PLAIN, map });
  const example = exampleOf(text);
  assert.deepEqual(example, cardExample({ map, build: "python3 build.py" }));
  assert.deepEqual(Object.keys(example.directions[0].pages), ["budget", "history"]);
  assert.ok(example.directions[0].pages.history.states["this-month"], "each page's own state id");
  assert.ok(example.directions.every((one) => one.foundation === undefined && one.look.sources.length >= 2), "each direction carries its sources and no foundation");
  /* Each direction plans the same pages: the check is run on the two pages the example plans. */
  passes(example, { ...map, questions: map.questions.slice(0, 2) }, "main");

  const bare = card({ slug: "main", stack: PLAIN });
  const sample = exampleOf(bare);
  const sampleMap = { canvas: "main", title: "Sample", note: "x", kind: "new design", round: 1, questions: ["home", "list"].map((id) => PLAIN_QUESTION({ id, state: "default" })) };
  passes(sample, sampleMap, "main");
  assert.match(bare, /== design-canvas\/project\/explore\/main\/map\.json, one question per page/);
});

test("the card is short, says the limits the check enforces, and orders the commands with who does each", () => {
  const text = card({ slug: "main", stack: PLAIN });
  const lines = text.split("\n");
  assert.ok(lines.length <= 120, `the card is ${lines.length} lines`);
  assert.equal(DIRECTIONS_FLOOR.words, 150, "a plan from directions.json is held to the floor of one written by hand");
  assert.equal(PLAN_FLOOR.words, 150, "a plan written by hand keeps its floor");
  assert.ok(text.includes(`at least ${DIRECTIONS_FLOOR.words} words, the direction's shared parts counted in; "differs" ${PLAN_FLOOR.differs} words; "screen" ${PLAN_FLOOR.parts} parts, each "does" ${PLAN_FLOOR.does} words`));
  const order = ["--start", "--assets-brief", "the groundwork fork of step 4", "npx impeccable install --providers=claude --scope=project", "craft-check.mjs --url", "PRODUCT.md", 'subagent_type "fork"', "--base and fill", "--base-ready", "assets-check.mjs", "--from-directions", "--print   it runs", "--go   no reply", "--brief", "explore-look.mjs", "side by side once", "snap.mjs --explore"];
  const at = order.map((one) => text.indexOf(one));
  assert.ok(at.every((one) => one >= 0), `every command is on the card: ${order.filter((one, k) => at[k] < 0).join(", ")}`);
  assert.deepEqual([...at].sort((a, b) => a - b), at, "in order");
  const steps = lines.filter((one) => /^ ?\d+\. /.test(one));
  assert.equal(steps.length, 10, "ten steps");
  assert.deepEqual(
    steps.map((one) => /^ ?\d+\. ([^:]+):/.exec(one)?.[1]),
    ["you", "you, at once, in ONE message, so no part waits for another", "you", "a fork, the groundwork, started in step 2's message (the Agent tool, subagent_type \"fork\"", "you, meanwhile", "you", "you, at once in the same turn", "forks, the builders", "you, while the builders build (in parts only)", "you, when all are back"],
    "each step says who does it",
  );
  assert.match(steps[1], /one research subagent \(an ordinary subagent, the Agent tool, in the background\)/);
  assert.match(steps[2], /craft-check\.mjs --url <the app's address and path> --device phone --shots design-canvas\/evidence\/main\/today --label <page> \[--steps '<json>'\]/);
  assert.match(steps[2], /"devices": \{ "phone": \{ "touch": true, "only": true \} \}/);
  assert.match(steps[1], /one research subagent .*the groundwork fork of step 4; today's screens as one background command \(step 3\); Impeccable's installer on an install pick/);
  assert.match(steps[2], /PRODUCT\.md \(drafted from the project's own files, never asked\)/);
  assert.match(steps[3], /first run .*--base and fill its FILL part from the code, so --print never waits for the code; then .*computing apart from drawing, a file pair per direction.*return in a few lines what a direction may call\. Where the Agent tool has no fork type, write base\.md yourself before --print and the code after the go/);
  assert.match(steps[4], /every direction in one pass/);
  assert.match(steps[5], /--print {3}it runs every plan check .*keep its text for the hand-over, show nothing and ask nothing/);
  assert.match(steps[6], /--go {3}no reply is awaited/);
  assert.doesNotMatch(text, /end the turn$|after the reviewer's answer|wait for the fork here/m);
  assert.match(steps[7], /right after --go and before anything else, one fork of yourself per direction, all started in ONE message, each with the one-line prompt --go prints \("You build direction <id>: run .* --canvas main --brief <id> and follow it\."\), without waiting for the groundwork \(each look run waits for --base-ready itself\): a fork already carries this session.*Where there is no fork type: ordinary subagents with the same one-line prompt/);
  assert.match(steps[4], /Built in parts \("rounds": "parts"\), directions\.json plans only the main page now/);
  assert.match(steps[8], /plan the next part, the pages --go names from "later" .*--next-pages checks each page it adds and refuses, naming what a page still lacks/);
  assert.match(steps[9], /hand over the result with the plans \(the --print text\)/);
  assert.match(text, /One stop only: the early question\. After its answer nothing is asked before the hand-over/);
  assert.match(text, /Nothing of a direction is built before the go/);
  assert.match(text, /References first, always: with none given, run .*--canvas main --ask-references, show its question in chat word for word and end the turn; .*Never screenshots you found on the web yourself\./);
  assert.match(text, /No exploration starts without reference pictures: the reviewer's own, or screens found with Mobbin for the products they name, kept in design-canvas\/evidence\/main\/references\/<screen>\/ with notes\.md\. There is no way around them\./);
  assert.doesNotMatch(text, /--no-references|"none":/);
  assert.match(text, /Designs come out much better with the design skill Impeccable \(impeccable\.style\)\. It is not installed: the one early question offers "Install it for this project \(Recommended\)", "Install it for all your projects" and "Go on without it"; on an install pick run its installer yourself \(step 2\) and load it at once, never asking the reviewer to install or reload\. Going on without it, call the frontend-design skill with the Skill tool instead, before you plan, and every builder calls it itself before its first file/);
  assert.match(text, /with neither skill, say in one sentence that these designs come out clearly weaker\./);
  const led = card({ slug: "main", stack: null, impeccable: "/home/.claude/skills/impeccable" });
  assert.match(led, /The designs are Impeccable's work: call it with the Skill tool \(impeccable\) before you plan, and every builder calls it itself before its first file\. The canvas's hook refuses the directions and each builder's files until the agent writing them has called it\./);
  for (const retold of [/concept-seed/, /new-work\.md/, /candidate worlds/, /Commit the world/, /code-led/, /objects, places and rituals/]) assert.doesNotMatch(`${text}\n${led}`, retold);
  assert.doesNotMatch(led, /impeccable\.style/);
  assert.match(text, /window\.__canvasApp = \{ look: function \(n\) \{ lookName = n; document\.documentElement\.dataset\.look = n; render\(\); \} \}; \/\/ design-canvas:local/);
  assert.match(text, /An optional "foundation" .* exists for a direction that needs set values/);
  assert.doesNotMatch(text, /"foundation" is decided here|The foundation check|Recommended: on a phone/);
  assert.doesNotMatch(text.slice(text.indexOf("An example that passes")), /"foundation"/, "the example has no foundation");
  assert.match(text, /"sources" holds \{ "what", "found"/);
  assert.match(text, /    export const look = "ledger";/, "the option file --go writes");
  assert.match(text, /base\.md, written by --base before --print/);
  assert.doesNotMatch(text, /—|–/, "no long dashes");
  const other = card({ slug: "tasks", stack: NEXT });
  assert.match(other, /<CanvasSlot name="tasks\/<page>"/);
  assert.doesNotMatch(other, /window\.__canvasApp/);
  assert.match(other, /--go   no reply is awaited; records the go/);
});

test("reference pictures are copied with their notes and grouped by product, else by subfolder", () => {
  const from = scratch("refs");
  for (const screen of ["budget", "history"])
    for (const product of ["copilot", "cashapp", "anz"]) write(from, `${screen}/mobbin-${product}-${screen}.jpg`, `${product}${screen}`);
  write(from, "budget/notes.md", "notes\n");
  write(from, "budget/.DS_Store", "x");
  const to = path.join(scratch("evidence"), "references");
  const copied = copyReferences(from, to);
  assert.equal(copied.length, 7);
  assert.ok(existsSync(path.join(to, "budget", "notes.md")));
  assert.equal(copyReferences(from, to).length, 0, "the same files are not copied again");
  const groups = sheetGroups(referencePictures(to));
  assert.deepEqual(groups.map((one) => one.name).sort(), ["anz", "cashapp", "copilot"]);
  assert.deepEqual(groups.find((one) => one.name === "copilot").pictures.map((one) => one.screen), ["budget", "history"]);
  const html = sheetHtml({ title: "copilot", pictures: groups[0].pictures, dir: path.join(to, "..", "sheets") });
  assert.match(html, /<h2>budget<\/h2>/);
  assert.match(html, /src="\.\.\/references\/budget\/mobbin-/);

  const loose = scratch("loose");
  write(loose, "budget/one.png", "a");
  write(loose, "budget/two.png", "b");
  write(loose, "trends/three.png", "c");
  assert.deepEqual(sheetGroups(referencePictures(loose)).map((one) => one.name), ["budget", "trends"]);
});

test("--start prints the card and makes the evidence folder; a missing references folder is refused", () => {
  const root = scratch("start");
  write(root, "public/index.html", "<!doctype html><main id=\"main\"></main>\n");
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: "http://localhost:8780" }));
  const run = (...args) => spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", "main", ...args, "--project", root], { encoding: "utf8" });
  const out = run("--start");
  assert.equal(out.status, 0, out.stderr);
  assert.ok(existsSync(path.join(root, "design-canvas", "evidence", "main")));
  assert.match(out.stdout, /no reference pictures yet/);
  assert.match(out.stdout, /The card for the main exploration \(web, plain stack/);
  assert.ok(out.stdout.split("\n").length < 130);
  const missing = run("--start", "--references", path.join(root, "nowhere"));
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /--references .*nowhere: no such folder/);
  assert.equal(readFileSync(path.join(root, "public/index.html"), "utf8").includes("main"), true);
});
