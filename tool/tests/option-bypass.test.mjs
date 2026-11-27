/**
 * The option check never lets a drawing over the real screen through.
 *
 *   - A `design-canvas:bespoke <why>` line excuses one part, the first raw control on or after its line, never the option file:
 *     an option with its own stylesheet, classes the product lacks or style attributes is refused whatever bespoke lines it has.
 *   - An option whose region (the map's `at`) is most of its screen draws nothing of its own: a look the product's CSS defines,
 *     switched on over the app's own drawing of the screen, passes; markup of the option's own laid over the screen does not.
 *
 * The fixtures (fixtures/option-bypass) hold a one-file budget app in the shape of the round that passed while every option was
 * a drawing over the screen (a header, the budget region, a tab bar), that round's option pattern, a one-card option and a
 * look built into the product's CSS. The browser parts need the skill's own packages (`NO_SKILL_DEPS`); the .tsx part needs a
 * project with typescript (`CANVAS_TEST_PROJECT`).
 */
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import * as guard from "../copies-guard.mjs";
import { lintOption, projectTypescript } from "../option-lint.mjs";
import * as plain from "../platforms/web-plain.mjs";
import { NO_SKILL_DEPS } from "./skill-tools.mjs";

/* Read off the modules, not imported by name, so the file runs against the check as it was before the fix and fails there. */
const { excusedUses, rawCallSites } = guard;
const { default: plainAdapter, bespokeControls, isWholeScreen, judgeOption, measureRegion } = plain;

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(HERE, "fixtures", "option-bypass");
const TS_FROM = process.env.CANVAS_TEST_PROJECT && path.join(process.env.CANVAS_TEST_PROJECT, "node_modules", "typescript");
const withTs = TS_FROM && existsSync(TS_FROM) ? test : (name, run) => test(name, { skip: "set CANVAS_TEST_PROJECT to a project with typescript" }, run);

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = (prefix) => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
  made.push(root);
  return root;
};

/* The questions of the round: the whole budget screen (as the round's map named it), and one card on it. */
const TODAY = { route: "/", steps: [], fullPage: true };
const BUDGET = { id: "budget", states: [{ id: "default" }], options: 2, device: "phone", today: TODAY, slot: "index.html:13", at: "css=#main.budget" };
const HERO = { id: "hero", states: [{ id: "default" }], options: 1, device: "phone", today: TODAY, slot: "index.html:13", at: "css=#main .hero" };

/* ------------------------------------------------------------------ the judgment, on reports as the browser reads them */

const el = (tag, classes = [], more = {}) => ({ tag, classes, style: null, role: null, type: null, read: {}, inside: [], real: false, wraps: false, ...more });
const report = (elements, { texts = [], page = { stylesheets: [], restyled: null }, productClasses = ["budget", "hero", "num", "l", "ft", "pill", "look-sunny"] } = {}) => ({
  fields: { label: "Penny", note: "A look" },
  stateNames: ["default"],
  statesGiven: true,
  replace: "element",
  page: null,
  productClasses,
  states: { default: { error: null, elements, texts, page } },
});
const ctx = { question: BUDGET, file: "1-penny.js", jobs: { button: ["pill"] }, words: "", inScreen: true };

/* What the round's options rendered: a wrapper of their own, a <style>, classes the product lacks, a style attribute, a stylesheet
   added to the page and the real screen hidden from outside, all in a file with a bespoke line. */
const DRAWN = report(
  [el("div", ["lk", "lk-penny"]), el("style"), el("section", ["s-hero"]), el("b", ["s-big"]), el("div", ["s-list"]), el("button", ["s-row"], { type: "button" }), el("span", ["s-amt"], { style: "color:#2A1621" })],
  { texts: ["$1,212", "Left this month"], page: { stylesheets: ["link"], restyled: "display: none !important;" } },
);

test("the round's pattern is refused on its whole-screen region, whatever bespoke lines it carries", () => {
  /* Before the fix, one bespoke line anywhere in the file (`bespoke: true`) lifted every check, and the option passed. */
  const problems = judgeOption(DRAWN, { ...ctx, bespoke: true, excused: bespokeControls?.(readFileSync(path.join(FIXTURE, "explore", "budget", "1-penny.js"), "utf8")) ?? [], region: { at: BUDGET.at, area: 0.86 } }).problems.join("\n");
  assert.match(problems, /a <style> element: .*build the look in the product's own code/);
  assert.match(problems, /uses the class "s-hero", which the product's CSS does not define: build the look in the product's own code/);
  assert.match(problems, /a style attribute \(color:#2A1621\)/);
  assert.match(problems, /adds a <link> to the page/);
  assert.match(problems, /sets a style on the real screen \(display: none !important;\)/);
  assert.match(problems, /the map's "at" \(css=#main\.budget\) is 86% of the screen, so this option draws over the whole screen instead of inside it .*: build the look in the product's own code/);
});

test("a bespoke line excuses one named control from the part rule, and nothing else", () => {
  const text = `// design-canvas:bespoke a round shutter drawn over live video\nexport const states = { default: () => \`<button type="button">Shoot</button><button type="button">Again</button>\` };\n`;
  assert.deepEqual(bespokeControls(text), [{ tag: "button", classes: [] }]);
  const two = report([el("button", [], { type: "button" }), el("button", [], { type: "button" })]);
  const problems = judgeOption(two, { ...ctx, question: HERO, excused: bespokeControls(text) }).problems;
  assert.equal(problems.filter((line) => /<button> with none of the product's button classes/.test(line)).length, 1, "the second raw button is refused");
  assert.deepEqual(bespokeControls("// design-canvas:bespoke\n<button>Go</button>"), [], "a marker with no why excuses nothing");
});

test("one card swapped in the product's classes passes; a whole-screen region passes only the product's own look", () => {
  const card = report([el("section", ["hero"]), el("div", ["ft"]), el("span", ["l"]), el("span", ["num"]), el("button", ["pill"], { type: "button" })], { texts: ["Left this month", "$1,212"] });
  assert.deepEqual(judgeOption(card, { ...ctx, question: HERO, region: { at: HERO.at, area: 0.2 } }).problems, []);
  const selected = report([el("main", ["budget", "look-sunny"], { real: true })]);
  assert.deepEqual(judgeOption(selected, { ...ctx, region: { at: BUDGET.at, area: 0.86 } }).problems, []);
  const own = judgeOption(card, { ...ctx, region: { at: BUDGET.at, area: 0.86 } }).problems.join("\n");
  assert.match(own, /86% of the screen, so this option draws over the whole screen/, "the same card markup laid over the whole screen is a drawing");
  assert.deepEqual(judgeOption(card, { ...ctx, region: { at: BUDGET.at, area: 0.86 }, inScreen: false }).problems, [], "a page of its own has no screen to draw over");
});

/* ------------------------------------------------------------------ the shared rule every adapter reads */

test("each bespoke line excuses the first raw control on or after it, one each, in every language", () => {
  const swift = `struct Tip: View {\n  var body: some View {\n    // design-canvas:bespoke a one-off tip jar the app has no part for\n    Button("Tip") {}\n    Button("Again") {}\n  }\n}\n`;
  const lineAt = (text, at) => text.slice(0, at).split("\n").length;
  const sites = rawCallSites(swift, ["Button"], { swift: true }).map((one) => ({ ...one, line: lineAt(swift, one.at) }));
  assert.deepEqual(sites.map((one) => one.line), [4, 5]);
  assert.deepEqual([...excusedUses(swift, sites)].map((one) => one.line), [4]);
  const kotlin = `// design-canvas:bespoke the map pin is a one-off control\nfun Pin() { Button(onClick = {}) {} }\nfun Button(x: Int) {}\n`;
  assert.deepEqual(rawCallSites(kotlin, ["Button"]).map((one) => lineAt(kotlin, one.at)), [2], "a declaration is no call");
  assert.equal(excusedUses("a\nb\n", [{ line: 1 }]).size, 0, "no marker, nothing excused");
});

/* ------------------------------------------------------------------ the .tsx check */

withTs("a .tsx option: one bespoke line keeps one raw control, never every one in the file", () => {
  const root = scratch("option-bypass-tsx-");
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "budget", private: true }));
  mkdirSync(path.join(root, "node_modules"), { recursive: true });
  symlinkSync(TS_FROM, path.join(root, "node_modules", "typescript"));
  const file = path.join(root, "design-canvas", "project", "explore", "home", "budget", "1-penny.tsx");
  const text = `export const option = { label: "Penny", note: "A look" };\nexport const states = {\n  default: () => (\n    <div>\n      {/* design-canvas:bespoke a round shutter drawn over live video */}\n      <button>Shoot</button>\n      <button>Again</button>\n    </div>\n  ),\n};\n`;
  const problems = lintOption({ ts: projectTypescript(root), root, file, text, question: { ...BUDGET, at: undefined }, words: "" }).problems;
  assert.deepEqual(problems.filter((line) => /a raw <button>/.test(line)).map((line) => line.split(": ")[0]), ["design-canvas/project/explore/home/budget/1-penny.tsx:7"]);
});

/* ------------------------------------------------------------------ the plain app's check, in a browser */

/** The fixture app with its exploration in place, as a project. */
function budgetApp() {
  const root = scratch("option-bypass-");
  cpSync(path.join(FIXTURE, "app"), root, { recursive: true });
  cpSync(path.join(FIXTURE, "explore"), path.join(root, "design-canvas", "project", "explore", "home"), { recursive: true });
  mkdirSync(path.join(root, "design-canvas"), { recursive: true });
  writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify({ stack: "plain" }));
  return root;
}
const optionAt = (root, question, name) => path.join(root, "design-canvas", "project", "explore", "home", question, name);
const check = (root, question, name) =>
  plainAdapter.lintOption(optionAt(root, question.id, name), {
    root,
    canvasDir: path.join(root, "design-canvas"),
    slug: "home",
    question,
    text: readFileSync(optionAt(root, question.id, name), "utf8"),
    words: "",
    shared: false,
    inScreen: true,
  });

test("measured on the real page: the budget region is the screen, one card is not", { skip: NO_SKILL_DEPS }, async () => {
  const root = budgetApp();
  const screen = await measureRegion({ root, question: BUDGET });
  const card = await measureRegion({ root, question: HERO });
  assert.ok(isWholeScreen(screen), `the budget region: ${JSON.stringify(screen)}`);
  assert.ok(card && !isWholeScreen(card), `one card: ${JSON.stringify(card)}`);
  assert.equal(await measureRegion({ root, question: { ...BUDGET, at: "css=#nowhere" } }), null, "a region not on the page is not judged here");
});

test("the plain app's check: the round's option fails, the one-card option and the product's own look pass", { skip: NO_SKILL_DEPS }, async () => {
  const root = budgetApp();
  const drawn = (await check(root, BUDGET, "1-penny.js")).problems.join("\n");
  assert.match(drawn, /1-penny\.js: state "default": a <style> element/);
  assert.match(drawn, /uses the class "s-hero"/);
  assert.match(drawn, /adds a <link> to the page/);
  assert.match(drawn, /sets a style on the real screen/);
  assert.match(drawn, /the map's "at" \(css=#main\.budget\) is \d+% of the screen, so this option draws over the whole screen/);

  /* A restyle of the whole screen that names no look is refused by itself now: a whole-screen design is a look the app draws. */
  const sunny = (await check(root, BUDGET, "2-sunny.js")).problems;
  assert.equal(sunny.length, 1, sunny.join("\n"));
  assert.match(sunny[0], /covers the whole screen without naming a look/);
  assert.deepEqual((await check(root, HERO, "1-split.js")).problems, [], "one card in the product's classes");

  /* The round's pattern on one card is refused too: its own stylesheet and classes, whatever its region. */
  cpSync(optionAt(root, "budget", "1-penny.js"), optionAt(root, "hero", "2-penny.js"));
  const small = (await check(root, HERO, "2-penny.js")).problems.join("\n");
  assert.match(small, /a <style> element/);
  assert.doesNotMatch(small, /of the screen, so this option draws over the whole screen/);
});
