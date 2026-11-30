/**
 * The question map against the explorer's own work: the size a device with no size of its own takes, the whole-page photograph an
 * option inherits from the screen it redesigns, a look across several pages printed once, named lines that moved, the product's
 * own pictures named in a plan, and the round's list of lines to fix.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { DEVICE_VIEWPORTS } from "../explore-pages.mjs";
/* Read through the module, so a function this file needs that a version lacks fails its own test, not the whole file. */
import * as explore from "../explore-map.mjs";

const { mapText, planProblems, questionViewport, roundFrames } = explore;
const lineRecordFile = (...args) => explore.lineRecordFile(...args);
const namesOwnDrawing = (...args) => explore.namesOwnDrawing(...args);
const optionNamesOf = (...args) => explore.optionNamesOf(...args);
const preflightFixLines = (...args) => explore.preflightFixLines(...args);
const recordLines = (...args) => explore.recordLines(...args);
const staleLineProblems = (...args) => explore.staleLineProblems(...args);
import { fullPlan } from "./plan-fixture.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "explorefix-map-")));
  made.push(root);
  return root;
};
const write = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};

/* ------------------------------------------------------------------ a device with no size of its own */

test("a device the settings name without a size takes the device's default size", () => {
  const phone = { id: "home", device: "phone" };
  assert.deepEqual(questionViewport(phone, { phone: { touch: true, only: true } }), DEVICE_VIEWPORTS.phone);
  assert.deepEqual(questionViewport(phone, { phone: { w: 402, h: 874, touch: true } }), { w: 402, h: 874 });
  assert.deepEqual(questionViewport({ id: "pad", device: "tablet" }, { tablet: { touch: true } }), DEVICE_VIEWPORTS.tablet);
  assert.deepEqual(questionViewport({ ...phone, viewport: { w: 375, h: 667 } }, { phone: { touch: true } }), { w: 375, h: 667 });
});

/* ------------------------------------------------------------------ an option is photographed like the screen it redesigns */

const QUESTION = (today, states) => ({
  id: "budget",
  surface: "Budget",
  title: "How Does the Plan Read?",
  note: "The plan",
  options: 1,
  device: "phone",
  today,
  slot: "index.html:12",
  at: "css=#main",
  states,
});
const framesOf = (question) =>
  roundFrames({
    slug: "home",
    map: { questions: [question] },
    built: [question],
    options: [{ question: question.id, id: "1-ledger", file: "1-ledger.js", fields: { label: "Ledger", note: "A ledger" }, states: question.states.map((one) => one.id) }],
    capabilities: { slot: true },
  }).explorations[0].screens;

test("an exploration's frames are whole pages unless the question asks for the first screen or a state says otherwise", () => {
  const whole = framesOf(QUESTION({ route: "/", fullPage: true }, [{ id: "default", label: "This Month", source: "index.html:3" }, { id: "short", label: "Short", source: "index.html:4", fullPage: false }]));
  assert.equal(whole.find((one) => one.id === "budget-1-ledger").fullPage, true, "the option frame of a whole-page screen is a whole page");
  assert.equal(whole.find((one) => one.id === "budget-1-ledger-short").fullPage, undefined, "a state that says fullPage: false stays one screen");
  const plain = framesOf(QUESTION({ route: "/" }, [{ id: "default", label: "This Month", source: "index.html:3" }]));
  assert.equal(plain[0].fullPage, true, "a today that says nothing gives whole-page option frames");
  const screenful = framesOf({ ...QUESTION({ route: "/", fullPage: true }, [{ id: "default", label: "This Month", source: "index.html:3", fullPage: true }]), screenful: true });
  assert.equal(screenful[0].fullPage, undefined, "a question that asks for the first screen keeps every frame one screen");
});

/* ------------------------------------------------------------------ one look across several pages, printed once */

const PAGE = (id, surface, answers, extra = {}) => ({
  id,
  surface,
  title: `How Does ${surface} Read?`,
  note: `Today ${surface}`,
  asked: "really different directions",
  options: 2,
  today: { route: "/" },
  reuse: [],
  states: [{ id: "default", label: "Default", source: "index.html:3" }],
  plan: answers.map((one) => ({ answers: one })),
  ...extra,
});

test("a look that spans several pages is printed once, with the pages it covers", () => {
  const map = {
    title: "Pocket",
    questions: [PAGE("budget", "Budget", ["Budget as a ledger", "Budget as shelves"]), PAGE("history", "History", ["History as a statement", "History as shelves"])],
  };
  const names = new Map([
    ["budget", ["1-ledger", "2-shelves"]],
    ["history", ["1-ledger", "2-shelves"]],
  ]);
  const text = mapText(map, { names });
  assert.doesNotMatch(text, /one panel each/, "the pages are not one panel each when the looks span them");
  assert.match(text, /^Pocket: 2 look\(s\) across 2 pages, one section per look/);
  assert.equal(text.match(/^\d+\. Ledger\b/gm)?.length, 1, "the look is printed once");
  assert.match(text, /1\. Ledger, on Budget, History\n {3}Budget: Budget as a ledger\n {3}History: History as a statement/);
  assert.match(text, /2\. Shelves, on Budget, History/);
  assert.doesNotMatch(text, /^ {3}1\. Budget as a ledger/m, "the options are not listed again under each page");
  const alone = mapText(map, { names: new Map() });
  assert.match(alone, /^Pocket: 2 question\(s\), one panel each/, "pages whose options differ stay one panel each");
  assert.match(alone, /^ {3}1\. Budget as a ledger/m);
});

test("before the option files exist, the plans' option names tell a look across pages", () => {
  const map = {
    title: "Pocket",
    questions: [
      PAGE("budget", "Budget", ["a", "b"], { plan: [{ answers: "a", option: "1-ledger" }, { answers: "b", option: "2-shelves" }] }),
      PAGE("history", "History", ["c", "d"], { plan: [{ answers: "c", option: "1-ledger" }, { answers: "d", option: "2-shelves" }] }),
    ],
  };
  const names = optionNamesOf(map, () => []);
  assert.deepEqual(names.get("history"), ["1-ledger", "2-shelves"]);
  assert.match(mapText(map, { names }), /2 look\(s\) across 2 pages/);
  assert.deepEqual(optionNamesOf(map, (one) => (one.id === "budget" ? ["1-paper", "2-cards"] : [])).get("budget"), ["1-paper", "2-cards"], "files, once written, are the names");
});

/* ------------------------------------------------------------------ a named line that moved */

test("a slot or source line whose code moved follows it without a refusal, and code rewritten in place is a note", () => {
  const root = scratch();
  const canvasDir = path.join(root, "design-canvas");
  const page = ["<!doctype html>", "<body>", "<main id=\"main\" class=\"budget\">", "  <section class=\"hero\"></section>", "</main>", "<script>drawBudget();</script>"];
  write(root, "index.html", page.join("\n"));
  const map = { questions: [{ id: "budget", slot: "index.html:3", states: [{ id: "default", source: "index.html:6" }] }] };
  assert.deepEqual(staleLineProblems({ root, canvasDir, slug: "home", map }), { problems: [], notes: [] }, "nothing is recorded before a passing check");
  recordLines({ root, canvasDir, slug: "home", map });
  assert.ok(JSON.parse(readFileSync(lineRecordFile(canvasDir, "home"), "utf8"))["index.html:3"].startsWith("<main"));
  assert.deepEqual(staleLineProblems({ root, canvasDir, slug: "home", map }).problems, [], "lines still in place pass");
  write(root, "index.html", ["<!doctype html>", "<style>.look-ledger .hero { display: grid; }</style>", "<style>.look-ledger .row { gap: 0; }</style>", ...page.slice(1)].join("\n"));
  const moved = staleLineProblems({ root, canvasDir, slug: "home", map });
  assert.deepEqual(moved.problems, [], "line drift is never a refusal");
  assert.equal(moved.moved.length, 2, moved.moved.join("\n"));
  assert.match(moved.moved[0], /^moved budget slot: index\.html:3 to :5/);
  assert.match(moved.moved[1], /^moved budget default source: index\.html:6 to :8/);
  assert.equal(map.questions[0].slot, "index.html:5", "the map in memory follows the code");
  assert.equal(map.questions[0].states[0].source, "index.html:8");
  map.questions[0].slot = "index.html:3";
  map.questions[0].states[0].source = "index.html:6";
  write(root, "index.html", page.map((line, k) => (k === 2 ? "<main id=\"main\" class=\"budget plan\">" : line)).join("\n"));
  const rewritten = staleLineProblems({ root, canvasDir, slug: "home", map });
  assert.deepEqual(rewritten.problems, []);
  assert.match(rewritten.notes[0], /"slot" index\.html:3 no longer holds .* make sure it still names the code the map means/);
});

/* ------------------------------------------------------------------ the product's own pictures, named in a plan */

test("a plan may name the product's own emoji pictures; emoji or drawings of the option's own are still refused", () => {
  assert.equal(namesOwnDrawing("Pocket's own emoji category pictures, kept as they are", "Pocket"), false);
  assert.equal(namesOwnDrawing("the category emoji the product already shows", "Pocket"), false);
  assert.equal(namesOwnDrawing("the product's own svg icons", "Pocket"), false);
  assert.equal(namesOwnDrawing("Emoji, one per category", "Pocket"), true);
  assert.equal(namesOwnDrawing("new emoji for each goal", "Pocket"), true);
  assert.equal(namesOwnDrawing("the product's emoji plus new emoji for goals", "Pocket"), true);
  assert.equal(namesOwnDrawing("Hand-drawn SVG mascots", "Pocket"), true);
  assert.equal(namesOwnDrawing("self-drawn icons in the product's style", "Pocket"), true);
  assert.equal(namesOwnDrawing("drawn by the agent like the product's own", "Pocket"), true);
  assert.equal(namesOwnDrawing("the product's pictures \u{1F6D2}", "Pocket"), true, "an emoji character is refused wherever it is");

  const root = scratch();
  write(root, "index.html", "<main></main>\n");
  const question = { ...PAGE("budget", "Budget", ["a"]), options: 1, reuse: [{ what: "The page", file: "index.html" }] };
  const plan = fullPlan(question, 0, { answers: "Budget as tiles" }, root);
  const withPictures = (illustrations) => planProblems({ title: "Pocket", questions: [{ ...question, plan: [{ ...plan, look: { ...plan.look, illustrations } }] }] }, { root }).problems.join("\n");
  assert.doesNotMatch(withPictures("Pocket's own emoji category pictures, drawn larger at the top of each tile"), /names emoji or a drawing/);
  assert.match(withPictures("Emoji, one per category"), /"look" illustrations names emoji or a drawing of the agent's own/);
});

/* ------------------------------------------------------------------ the round's lines to fix */

test("the round lists a failed preflight's problems, never its notes", () => {
  const output = [
    "preflight home: 3 frame(s)",
    "  declaration ... 1 problem(s)",
    "      - a and b are both /, so they are one picture twice",
    "  claims ........ ok (2 claim(s))",
    "",
    "notes:",
    "  - no locale file was found, so claims are judged against source text only: name them once in design-canvas/settings.json",
    "",
    "PREFLIGHT FAIL (1): declaration 1",
  ].join("\n");
  assert.deepEqual(preflightFixLines(output), ["      - a and b are both /, so they are one picture twice"]);
});
