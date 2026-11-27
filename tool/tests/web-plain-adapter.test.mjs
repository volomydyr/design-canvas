/**
 * The plain web adapter (`tool/platforms/web-plain.mjs`) and the CSS class index it reads parts from (`tool/lang/css.mjs`):
 * which projects it covers, its DOM option files and their check in a browser, its route files, its install plan, its prepare
 * step and the parts it hands the component index.
 *
 *   node --test tool/tests/web-plain-adapter.test.mjs
 *
 * The projects are small scratch folders. The option check opens the skill's own Chromium, so those tests need the skill's
 * packages (`NO_SKILL_DEPS`).
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { checkPlan, installPlanOf } from "../../scripts/in-project.mjs";
import { buildIndex, lookalikes, sharedParts } from "../components.mjs";
import { copiesVerdict } from "../copies-guard.mjs";
import { cssIndex, classUses, jobClasses, knownClasses, parseCss, readCssIndex, selectorParts, styleBlocks } from "../lang/css.mjs";
import { optionChecker, sharedFileOf } from "../option-lint.mjs";
import { adapterFor } from "../platforms/index.mjs";
import plainAdapter, { appliesTo, judgeOption, phoneOnlyApp, STATES_STARTER } from "../platforms/web-plain.mjs";
import { platformOf } from "../stack.mjs";
import { specimenOf } from "../system-generate.mjs";
import { NO_SKILL_DEPS } from "./skill-tools.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.dirname(HERE);
const SKILL = path.dirname(TOOL);
const DETECT = path.join(HERE, "fixtures", "detect");

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
/** A scratch project holding `files` (`rel` -> text). */
function project(files = {}) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "web-plain-")));
  made.push(root);
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  return root;
}
const gitIn = (root, ...args) =>
  execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], {
    cwd: root,
    env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
/** The adapter record for a plain project, as the registry builds it, without depending on the registry's own rules. */
const recordOf = (root) => ({ id: "web-plain", file: path.join(TOOL, "platforms", "web-plain.mjs"), ...platformOf(root, { settings: null }), ...plainAdapter });

/* ------------------------------------------------------------------ the product, as a small plain app */

const CSS = `/* Buttons { not a rule } */
:root { --accent: #2E6E72; }
.btn { padding: 8px 12px; background: #f4f4f4; border-radius: 10px; }
.btn.primary { background: var(--accent); color: white; }
.btn:hover, .btn:focus-visible { background: #eee; }
.row { display: flex; padding: 12px; border-bottom: 1px solid #ddd; }
.row.slim { padding: 6px; }
.chip { border-radius: 99px; background: #eee; font-size: 13px; }
.pill { border-radius: 99px; background: #eee; font-size: 13px; }
.sheet { position: fixed; background: white; }
.tab { padding: 4px; color: #333; }
.group { display: grid; gap: 8px; }
.list .row:not(.ghost) { color: red; }
@media (max-width: 400px) { .tabs { gap: 4px; background: #fafafa; } }
@keyframes spin { from { transform: rotate(0) } to { transform: rotate(360deg) } }
.card { content: "}"; border: 1px solid #ddd;
  &:hover { border-color: #aaa; }
  & .title { font-weight: 600; }
}
`;
const PAGE = `<!doctype html>
<html><head><link rel="stylesheet" href="app.css"></head>
<body>
<div class="tabs" role="tablist"><button class="tab" role="tab">Budget</button></div>
<button class="btn primary">Pay</button>
<span class="pill">New</span>
<main class="list" id="main"></main>
<script src="app.js"></script>
</body></html>
`;
const SCRIPT = `var BIG = window.matchMedia('(hover: hover) and (pointer: fine)');
const row = (item) => \`<div class="row \${item.slim ? "slim" : ""}">\${item.name}<button class="btn">Edit</button></div>\`;
const chip = h('button', { class: 'chip', type: 'button' });
const bare = h('button', { type: 'button', text: 'Back' });
el.classList.add('sheet');
`;
const plainApp = (extra = {}) => project({ "public/index.html": PAGE, "public/app.css": CSS, "public/app.js": SCRIPT, ...extra });

/* ------------------------------------------------------------------ which projects it covers */

test("the plain adapter covers an app served from a page, and never a package.json that names no UI framework and has no page", () => {
  assert.equal(appliesTo(path.join(DETECT, "plain"), platformOf(path.join(DETECT, "plain"), { settings: null })), true, "no package.json, public/index.html");
  const bare = project({ "package.json": "{}\n" });
  assert.equal(platformOf(bare, { settings: null }).stack.kind, "plain", "detection still says plain");
  assert.equal(appliesTo(bare, platformOf(bare, { settings: null })), false, "the test fixtures' {} package.json: today's path");
  const scripts = project({ "package.json": '{ "scripts": { "dev": "node server.js" } }\n', "src/server.js": "" });
  assert.equal(appliesTo(scripts, platformOf(scripts, { settings: null })), false);
  for (const page of ["index.html", "public/index.html", "src/index.html"]) {
    const root = project({ "package.json": '{ "scripts": { "start": "npx serve public" } }\n', [page]: "<p>x</p>\n" });
    assert.equal(appliesTo(root, platformOf(root, { settings: null })), true, page);
  }
  const named = project({ "package.json": "{}\n", "design-canvas/settings.json": '{ "stack": "plain" }\n' });
  assert.equal(appliesTo(named, platformOf(named, { settings: null })), true, "the settings name the stack");
  const given = project({ "package.json": "{}\n" });
  assert.equal(appliesTo(given, platformOf(given, { settings: { stack: { kind: "plain" } } }), { stack: { kind: "plain" } }), true);
  assert.equal(appliesTo(given, { platform: "web", stack: { kind: "vue" } }), false, "another stack");
});

/* The registry reads `appliesTo` only once its line is in platforms/index.mjs (another task's file): until then this one is a to-do. */
const REGISTRY_READS_APPLIES = /appliesTo/.test(readFileSync(path.join(TOOL, "platforms", "index.mjs"), "utf8"));
test("through the registry: a {} package.json keeps today's code path (no adapter file), a plain app gets this adapter", { todo: REGISTRY_READS_APPLIES ? false : "the registry's appliesTo line (platforms/index.mjs)" }, async () => {
  const bare = await adapterFor(project({ "package.json": "{}\n" }), { settings: null });
  assert.equal(bare.id, "web-plain");
  assert.equal(bare.file, null, "today's path");
  assert.equal(bare.option.ext, ".tsx");
  assert.equal(specimenOf(bare), "next-route");
  const plain = await adapterFor(path.join(DETECT, "plain"), { settings: null });
  assert.ok(plain.file?.endsWith("web-plain.mjs"));
  assert.equal(plain.option.ext, ".js");
});

test("capabilities: everything in the browser, options in the real screen by a DOM slot, the Design System from cuts", () => {
  const adapter = recordOf(path.join(DETECT, "plain"));
  const { phoneOnly, ...fixed } = adapter.capabilities;
  assert.deepEqual(fixed, { capture: "browser", explorer: "browser", slot: true, page: true, specimen: "cuts", system: true, openProof: "browser", network: "browser", abortsWrites: true });
  assert.equal(typeof phoneOnly, "function", "phone-only is read from the project");
  assert.equal(specimenOf(adapter), "cuts");
  assert.equal(adapter.rawControls ?? null, null, "the web's raw tags, as today");
});

/* ------------------------------------------------------------------ the CSS class index */

test("parseCss: rules with their line, nested @media and CSS nesting, @keyframes and comments skipped, a brace in a string kept", () => {
  const rules = parseCss(CSS);
  const at = (selector) => rules.find((one) => one.selectors.includes(selector));
  assert.equal(at(".btn").line, 3);
  assert.deepEqual(at(".btn").props, ["padding", "background", "border-radius"]);
  assert.deepEqual(at(".btn:hover").selectors, [".btn:hover", ".btn:focus-visible"]);
  assert.deepEqual(at(".tabs").at, ["@media (max-width: 400px)"]);
  assert.ok(!rules.some((one) => one.selectors.some((s) => /from|to|spin|Buttons/.test(s))), "no keyframe step and no comment is a rule");
  assert.deepEqual(at(".card").props, ["content", "border"], "the brace inside the string does not end the rule");
  assert.ok(at(".card:hover"), "& joins the parent");
  assert.ok(at(".card .title"), "& with a space is a descendant");
  assert.equal(at(".card .title").line, 18);
});

test("selectorParts: the subject compound's tag, classes and states; classes in :not() are known but not the subject's", () => {
  assert.deepEqual(selectorParts(".list .row:not(.ghost)"), { subject: { tag: null, classes: ["row"], states: [] }, context: ["list"], classes: ["list", "row", "ghost"] });
  assert.deepEqual(selectorParts(".hud > .bar button[aria-pressed=\"true\"]").context, ["bar"], "the nearest classed compound");
  assert.equal(selectorParts("button").context, null);
  assert.deepEqual(selectorParts("button.btn.primary:hover > i").subject, { tag: "i", classes: [], states: [] });
  assert.deepEqual(selectorParts("a.btn.primary:hover").subject, { tag: "a", classes: ["btn", "primary"], states: ["hover"] });
  assert.deepEqual(selectorParts(".md\\:flex").classes, ["md:flex"]);
});

test("styleBlocks: a page's own <style> blocks, with the line each starts on", () => {
  const html = "<!doctype html>\n<head>\n<style>\n.a { color: red }\n</style>\n</head>\n<style media=print>.b{color:blue}</style>\n";
  assert.deepEqual(styleBlocks(html), [
    { text: "\n.a { color: red }\n", line: 3 },
    { text: ".b{color:blue}", line: 7 },
  ]);
});

test("classUses: markup tags and template strings, the h() helper, className and classList, never a ${} inside a class", () => {
  const uses = classUses(SCRIPT + PAGE);
  const of = (cls) => uses.filter((one) => one.classes.includes(cls));
  assert.deepEqual(of("row").map((one) => one.tag), ["div"]);
  assert.deepEqual(of("slim").map((one) => one.tag), [], "a class written inside ${} is not read as written");
  assert.deepEqual(of("chip").map((one) => one.tag), ["button"]);
  assert.deepEqual(of("sheet").map((one) => one.tag), [null], "classList names no tag");
  assert.deepEqual(of("tab").map((one) => [one.tag, one.role]), [["button", "tab"]]);
  assert.ok(uses.some((one) => one.tag === "button" && one.classes.length === 0), "the bare h('button')");
});

test("cssIndex: class identities with their modifiers, states and jobs; known classes; each job's part classes", () => {
  const root = plainApp();
  const index = readCssIndex(root);
  assert.deepEqual(index.css, ["public/app.css"]);
  assert.deepEqual(index.markup, ["public/app.js", "public/index.html"]);
  const { classes } = index;
  for (const name of ["btn", "row", "chip", "pill", "sheet", "tab", "tabs", "group", "card", "title"]) assert.equal(classes[name]?.identity, true, name);
  for (const name of ["primary", "slim", "ghost", "list"]) assert.equal(classes[name]?.identity, false, name);
  assert.deepEqual(classes.btn.modifiers, ["primary"]);
  assert.deepEqual(classes.primary.of, ["btn"]);
  assert.deepEqual(classes.row.modifiers, ["slim"]);
  assert.deepEqual(classes.btn.states, ["focus-visible", "hover"]);
  assert.deepEqual(classes.card.states, ["hover"]);
  assert.equal(classes.btn.file, "public/app.css");
  assert.equal(classes.btn.line, 3);
  assert.equal(classes.btn.paints, true);
  assert.equal(classes.group.paints, false, "layout only");
  assert.deepEqual(classes.btn.uses, ["public/app.js", "public/index.html"]);
  assert.equal(classes.btn.job, "button", "drawn on buttons");
  assert.equal(classes.chip.job, "button", "a chip drawn on a button does the button's job");
  assert.equal(classes.pill.job, "pill or badge", "by its name");
  assert.equal(classes.tabs.job, "tabs", "by its role");
  assert.equal(classes.sheet.job, "sheet");
  assert.equal(classes.card.job, "card");
  assert.equal(classes.row.job, null);
  assert.deepEqual(jobClasses(index).button, ["btn", "chip", "tab"], "the button's own parts and every class drawn on a button, most used first");
  assert.deepEqual(jobClasses(index).tabs, ["tab", "tabs"]);
  const known = knownClasses(index);
  for (const name of ["btn", "primary", "ghost", "list", "title"]) assert.ok(known.has(name), name);
  assert.ok(!known.has("spin"));
});

test("cssIndex: a page's <style> counts as product CSS; a class defined twice keeps the source before the built copy", () => {
  const root = project({ "src/app.html": `<html>\n<style>\n${CSS}</style>\n<body><button class="btn">x</button></body></html>\n`, "public/index.html": "<p>x</p>\n", "public/app.css": CSS, "build.py": "print('built')\n" });
  const sourceFirst = readCssIndex(root, { builtLast: "public" });
  assert.equal(sourceFirst.classes.btn.file, "src/app.html");
  assert.equal(sourceFirst.classes.btn.line, 5, "the line in the page");
  assert.equal(readCssIndex(root).classes.btn.file, "public/app.css", "without a build step, file order");
  const pure = cssIndex({ css: [{ file: "a.css", text: ".x{color:red}" }], markup: [{ file: "a.html", text: '<input class="x" type="checkbox">' }] });
  assert.equal(pure.classes.x.job, "toggle");
});

test("the canvas's own folder, installed packages and hidden folders are never read as the product", () => {
  const root = plainApp({ "design-canvas/project/explore/main/q1/1-a.js": 'export const states = { default: () => `<b class="mine">x</b>` };\n', "design-canvas/x.css": ".mine{color:red}", "node_modules/lib/a.css": ".lib{color:red}", ".cache/b.css": ".hidden{color:red}" });
  const known = knownClasses(readCssIndex(root));
  for (const name of ["mine", "lib", "hidden"]) assert.ok(!known.has(name), name);
});

/* ------------------------------------------------------------------ the parts it hands the component index */

test("sourceIndex: one entry per stylesheet, a part per class that paints a fill, border or shadow, named as the page's reader names it; hand-drawn controls counted", () => {
  const root = plainApp();
  const source = plainAdapter.sourceIndex(root, {});
  const entry = source.components["public/app.css"];
  assert.deepEqual(entry.exports, [".btn", ".card", ".chip", ".pill", ".row", ".sheet", ".tabs"], "used or not; never one with only layout or type rules (.group, .tab, .title)");
  assert.deepEqual(entry.jobs.button, ["btn", "chip", "tab"]);
  assert.deepEqual(entry.contexts, {});
  assert.deepEqual(entry.parts[".btn"], { class: "btn", job: "button", line: 3, modifiers: ["primary"], states: ["focus-visible", "hover"], uses: ["public/app.js", "public/index.html"] });
  assert.deepEqual(entry.importedBy, ["public/app.js", "public/index.html"]);
  assert.deepEqual(source.raw, { "public/app.js": { button: 1 } }, "the bare h('button'); a button carrying a part's class is the part");
  assert.deepEqual(source.files.sort(), ["public/app.css", "public/app.js", "public/index.html"]);

  /* Through the component index: the job's shared part is the stylesheet's, and its classes are what the edit guard reads. */
  const index = buildIndex({ root, adapter: recordOf(root) });
  assert.deepEqual(index.components["public/app.css"].jobs.button, ["btn", "chip", "tab"]);
  assert.deepEqual(index.raw["public/app.js"], { button: 1 });
  const button = lookalikes(index).find((one) => one.kind === "button");
  assert.deepEqual(button.shared.map((one) => [one.name, one.file]), [[".btn", "public/app.css"]]);
  const shared = sharedParts(index, {});
  assert.equal(shared.button.file, "public/app.css");
  /* sharedParts takes `classes` from the entry's `jobs` (one line in components.mjs, another task's file); the guard then reads it. */
  const classes = shared.button.classes ?? index.components[shared.button.file].jobs.button;
  const guard = { ...shared, button: { ...shared.button, classes } };
  const judge = (after) => copiesVerdict({ rel: "public/index.html", before: PAGE, after, shared: guard, index, exts: [".html"] });
  assert.equal(judge(PAGE.replace("</main>", '<button class="btn">Undo</button></main>')).message, null);
  assert.equal(judge(PAGE.replace("</main>", "<button>Undo</button></main>")).refused.length, 1);
});

test("BEM modifiers are their block's switches; a custom element styled by its tag is a part named by the tag", () => {
  const css = ".card { border: 1px solid #ddd; }\n.card--flat { border: 0; }\n.card__title { font-weight: 600; }\nprice-tag { background: #eee; }\nprice-tag:hover { background: #ddd; }\n";
  const root = project({ "public/index.html": '<price-tag></price-tag>\n<div class="card card--flat"></div>\n', "public/app.css": css });
  const index = readCssIndex(root);
  assert.equal(index.classes["card--flat"].identity, false);
  assert.deepEqual(index.classes["card--flat"].of, ["card"]);
  assert.deepEqual(index.classes.card.modifiers, ["card--flat"]);
  assert.equal(index.classes.card__title.identity, true, "a BEM element is a part of its own");
  assert.deepEqual(index.elements["price-tag"], { file: "public/app.css", line: 4, paints: true, states: ["hover"], job: "pill or badge", uses: ["public/index.html"] });
  const entry = plainAdapter.sourceIndex(root, {}).components["public/app.css"];
  assert.deepEqual(entry.exports, [".card", "price-tag"]);
  assert.equal(entry.parts["price-tag"].element, "price-tag");
});

test("pageOwner: the page file a frame's address is drawn by, which owns a control drawn outside every part", () => {
  const root = project({ "public/index.html": "x", "public/settings.html": "x", "public/help/index.html": "x" });
  assert.equal(plainAdapter.pageOwner(root, "/"), "public/index.html");
  assert.equal(plainAdapter.pageOwner(root, "/#/settings"), "public/index.html", "a hash route is its page's");
  assert.equal(plainAdapter.pageOwner(root, "/settings.html?canvas=empty"), "public/settings.html");
  assert.equal(plainAdapter.pageOwner(root, "/settings"), "public/settings.html");
  assert.equal(plainAdapter.pageOwner(root, "/help"), "public/help/index.html");
  assert.equal(plainAdapter.pageOwner(root, "http://localhost:8780/help/"), "public/help/index.html");
  assert.equal(plainAdapter.pageOwner(root, "/somewhere/else"), "public/index.html", "a single-page app's other paths");
  assert.equal(plainAdapter.pageOwner(project({ "src/app.js": "" }), "/"), null);
});

test("a control the product styles by where it sits (.hud button) is the product's: not counted as hand-drawn, and allowed inside it", () => {
  const css = `${CSS}.hud { background: #222; color: white; }\n.hud button { padding: 6px; }\n.search input::placeholder { color: #999; }\n`;
  const root = plainApp({ "public/app.css": css });
  const index = readCssIndex(root);
  assert.deepEqual(index.contexts, { button: ["hud"], input: ["search"] });
  const source = plainAdapter.sourceIndex(root, {});
  assert.deepEqual(source.raw, {}, "the text does not say what a bare button sits in");
  assert.deepEqual(source.components["public/app.css"].contexts, { button: ["hud"], input: ["search"] });
  const ctx = { question: QUESTION, file: "f.js", jobs: { button: ["btn"] }, contexts: index.contexts, words: "", inScreen: true };
  const bare = (inside) => judgeOption(report({ default: { elements: [el("button", [], { inside })], texts: [] } }), ctx).problems;
  assert.deepEqual(bare(["hud"]), []);
  assert.equal(bare(["group"]).length, 1);
});

/* ------------------------------------------------------------------ DOM options */

test("option files: <n>-<name>.js modules, no registry (the canvas runtime bundles them), inside.js as the shared file", () => {
  const { option } = plainAdapter;
  assert.equal(option.ext, ".js");
  assert.equal(option.file(2, "paste-first"), "2-paste-first.js");
  assert.ok(option.pattern.test("2-paste-first.js"));
  assert.ok(!option.pattern.test("2-paste-first.tsx"));
  assert.ok(!option.pattern.test("inside.js"));
  assert.equal(option.idOf("/x/explore/main/q1/2-paste-first.js"), "2-paste-first");
  assert.equal(option.registry, null);
  assert.equal(sharedFileOf(option), "inside.js");
});

const QUESTION = { id: "q1", states: [{ id: "default" }, { id: "empty" }], today: "home", options: 3 };
const report = (states, extra = {}) => ({ fields: { label: "Paste first", note: "Paste sits above the list" }, stateNames: Object.keys(states), replace: "element", page: null, productClasses: ["btn", "primary", "group", "row"], states, ...extra });
const el = (tag, classes = [], more = {}) => ({ tag, classes, style: null, role: null, type: null, read: {}, inside: [], ...more });

test("judgeOption: product classes only, no style, no stylesheet, a part's class on every control; words new to the product listed", () => {
  const ctx = { question: QUESTION, file: "design-canvas/project/explore/main/q1/1-paste.js", jobs: { button: ["btn"] }, words: "pay edit", inScreen: true };
  const good = judgeOption(report({ default: { elements: [el("section", ["group"]), el("button", ["btn", "primary"], { read: { "aria-label": "Pay" } })], texts: ["Pay", "Paste a receipt"] } }), ctx);
  assert.deepEqual(good, { problems: [], newCopy: ["Paste a receipt"], states: ["default"], fields: { label: "Paste first", note: "Paste sits above the list" }, page: false });

  const bad = judgeOption(
    report({
      default: {
        elements: [el("section", ["group", "hero"]), el("div", [], { style: "color: red; padding: 4px" }), el("div", [], { style: "--p: 40%" }), el("style"), el("button", []), el("button", ["row"]), el("input", [], { type: "checkbox" })],
        texts: [],
      },
      later: { error: "TypeError: x is undefined", elements: [], texts: [] },
    }),
    ctx,
  ).problems;
  const say = bad.join("\n");
  assert.match(say, /state "default": uses the class "hero", which the product's CSS does not define/);
  assert.match(say, /state "default": a style attribute \(color: red; padding: 4px\)/);
  assert.doesNotMatch(say, /--p: 40%/, "a custom property only hands data to the product's CSS");
  assert.match(say, /state "default": a <style> element/);
  assert.match(say, /state "default": a <button> with none of the product's button classes \(btn\)/);
  assert.equal(bad.filter((line) => /<button> with none/.test(line)).length, 2, "a row class on a button is not the button part");
  assert.doesNotMatch(say, /<input>/, "no toggle part in the product: nothing to compare with");
  assert.match(say, /renders "later", which the question map does not name/);
  assert.match(say, /state "later": rendering it threw: TypeError: x is undefined/);

  const bespoke = judgeOption(report({ default: { elements: [el("div", ["hero"], { style: "color: red" }), el("button", [])], texts: [] } }), { ...ctx, excused: [{ tag: "button", classes: [] }] }).problems.join("\n");
  assert.match(bespoke, /uses the class "hero"/, "a bespoke line never lifts the class check");
  assert.match(bespoke, /a style attribute \(color: red\)/, "nor the style check");
  assert.doesNotMatch(bespoke, /<button> with none/, "it lifts the part check for the one control it names");
});

test("judgeOption: exports and states as the .tsx check asks them; a page of its own only outside the real screen", () => {
  const ctx = { question: { ...QUESTION, notes: true }, file: "f.js", jobs: {}, words: "", inScreen: true };
  const problems = judgeOption({ ...report({}), fields: { label: "A" }, stateNames: [], replace: "over", page: "/settings" }, ctx).problems.join("\n");
  assert.match(problems, /`option` has no "note" written as plain text/);
  assert.match(problems, /`option` has no "pros" written as plain text/);
  assert.match(problems, /renders no "default", the main state every option is drawn in first/);
  assert.match(problems, /`replace` is "over": one of element, inside, before, after/);
  assert.match(problems, /built inside the real screen .* take `page` out/);
  assert.match(judgeOption({ error: "does not parse: Unexpected token (3:4)" }, ctx).problems[0], /^f\.js: does not parse: Unexpected token/);
  const all = judgeOption(report({ default: { elements: [], texts: [] } }), { ...ctx, question: { ...QUESTION, allStates: true } }).problems;
  assert.deepEqual(all.map((line) => line.replace(/^f\.js: /, "")), ['renders no "empty", a state the question map names']);
  assert.equal(judgeOption(report({ default: { elements: [], texts: [] } }, { page: "/settings" }), { ...ctx, inScreen: false }).page, "/settings");
  assert.match(judgeOption({ ...report({}), shared: true }, { ...ctx, shared: true }).problems.join("\n"), /draws a page around the options/);
});

const OPTION = `/** Paste first. */
export const option = { label: "Paste first", note: "Paste sits above the list" };
export const states = {
  default: ({ el }) => \`<section class="group"><button class="btn primary" aria-label="Paste">Paste a receipt</button></section>\`,
};
export const replace = "element";
`;

test("lintOption: the option is bundled, rendered in Chromium beside the product's stylesheets, and judged", { skip: NO_SKILL_DEPS }, async () => {
  const root = plainApp({ "public/app.css": `${CSS}.hud { background: #222; }\n.hud button { padding: 6px; }\n` });
  const dir = path.join(root, "design-canvas", "project", "explore", "main", "q1");
  mkdirSync(dir, { recursive: true });
  const at = (name, text) => {
    writeFileSync(path.join(dir, name), text);
    return path.join(dir, name);
  };
  const check = (file) => plainAdapter.lintOption(file, { root, canvasDir: path.join(root, "design-canvas"), slug: "main", question: QUESTION, text: readFileSync(file, "utf8"), words: "pay", shared: false, inScreen: true });

  const good = await check(at("1-paste.js", OPTION));
  assert.deepEqual(good.problems, []);
  assert.deepEqual(good.states, ["default"]);
  assert.deepEqual(good.fields, { label: "Paste first", note: "Paste sits above the list" });
  assert.deepEqual(good.newCopy, ["Paste", "Paste a receipt"]);

  const bad = await check(at("2-hero.js", OPTION.replace('class="group"', 'class="group hero" style="color: red"').replace('class="btn primary"', "")));
  const say = bad.problems.join("\n");
  assert.match(say, /^design-canvas\/project\/explore\/main\/q1\/2-hero\.js: state "default": uses the class "hero"/m);
  assert.match(say, /a style attribute \(color: red\)/);
  assert.match(say, /a <button> with none of the product's button classes \(btn, chip, tab\)/);

  const escaped = await check(at("3-shutter.js", OPTION.replace('<button class="btn primary"', '<!-- design-canvas:bespoke a round shutter over live video --><button class="shutter"')));
  assert.deepEqual(escaped.problems.map((line) => line.replace(/^.*3-shutter\.js: /, "")), ['state "default": uses the class "shutter", which the product\'s CSS does not define: build the look in the product\'s own code']);

  const helper = at("helpers.js", "export const label = (n) => `${n} items`;\n");
  assert.ok(helper);
  const shared = await check(at("4-shared.js", `import { label } from "./helpers.js";\n${OPTION.replace("Paste a receipt", "${label(3)}")}`));
  assert.deepEqual(shared.problems, [], "a file of the same exploration is bundled with it");
  const app = await check(at("5-app.js", `import "../../../../../public/app.js";\n${OPTION}`));
  assert.match(app.problems.join("\n"), /5-app\.js:1: imports "\.\.\/\.\.\/\.\.\/\.\.\/\.\.\/public\/app\.js", which is outside this exploration's folder: .*window\.__canvasApp/);

  const broken = await check(at("6-broken.js", "export const option = { label: \n"));
  assert.match(broken.problems[0], /6-broken\.js:2: does not parse/);
  const throws = await check(at("7-throws.js", OPTION.replace("({ el }) =>", "({ el }) => el.missing.part +")));
  assert.match(throws.problems.join("\n"), /state "default": rendering it threw: TypeError/);
  const app2 = await check(at("8-uses-app.js", OPTION.replace("({ el }) =>", "({ el }) => window.__canvasApp.h('div') && ")));
  assert.deepEqual(app2.problems, [], "the app's functions are stood in for while the option is checked");

  const hud = await check(at("9-hud.js", OPTION.replace('<section class="group"><button class="btn primary" aria-label="Paste">', '<section class="hud"><button>')));
  assert.deepEqual(hud.problems, [], "a bare button inside the class that styles buttons by where they sit");

  /* The round's check reads it through option-lint.mjs: asynchronous, one result per option. */
  const checker = optionChecker({ root, canvasDir: path.join(root, "design-canvas"), slug: "main", adapter: recordOf(root) });
  assert.equal(checker.problem, undefined);
  const result = await checker.check({ file: path.join(dir, "1-paste.js"), text: OPTION, question: QUESTION, inScreen: true });
  assert.deepEqual(result.problems, []);
});

/* ------------------------------------------------------------------ route files */

test("routeFiles: the served folder's pages, git-tracked when the project is a checkout; never the canvas's or a source page", () => {
  const root = project({
    "public/index.html": "x",
    "public/settings.html": "x",
    "public/help/index.html": "x",
    "public/untracked.html": "x",
    "public/design-canvas/mock.html": "x",
    "design-canvas/mock/draft.html": "x",
    "src/app.html": "x",
  });
  const routes = plainAdapter.routeFiles(root);
  assert.deepEqual(routes, [
    { route: "/help/", file: "public/help/index.html", dynamic: false },
    { route: "/", file: "public/index.html", dynamic: false },
    { route: "/settings.html", file: "public/settings.html", dynamic: false },
    { route: "/untracked.html", file: "public/untracked.html", dynamic: false },
  ]);
  gitIn(root, "init", "-q");
  gitIn(root, "add", "public/index.html", "public/settings.html");
  assert.deepEqual(
    plainAdapter.routeFiles(root).map((one) => one.route),
    ["/", "/settings.html"],
  );
  assert.deepEqual(plainAdapter.routeFiles(project({ "index.html": "x", "about.html": "x" })).map((one) => one.route), ["/about.html", "/"]);
});

/* ------------------------------------------------------------------ the install plan */

test("installPlan: a states.js starter, the build step as prepare, a phone-only app by its gate, no specimen page in the kit", async () => {
  const root = plainApp({ "build.py": "print('built')\n", "src/app.html": "<p>x</p>\n" });
  const ctx = { root, canvasDir: path.join(root, "design-canvas"), ...platformOf(root, { settings: null }), needs: { pin: true, specimen: false, explore: true }, settings: null, fresh: true };
  const raw = await plainAdapter.installPlan(ctx);
  const { plan, problems } = checkPlan(raw, { target: root, skill: SKILL });
  assert.deepEqual(problems, []);
  assert.deepEqual(plan.files, [{ path: "design-canvas/project/states.js", overwrite: false, text: STATES_STARTER }]);
  assert.deepEqual(plan.settings, { prepare: "python3 build.py", prepareWatch: ["src"] });
  assert.equal(plan.phoneOnly, true);
  assert.deepEqual(plan.kit, ["types.ts", "system.ts"]);
  assert.deepEqual(plan.localLines, []);
  const todo = plan.todo.join("\n");
  assert.match(todo, /python3 -m http\.server 8780 --directory public/);
  assert.match(todo, /"appUrl": "http:\/\/localhost:8780"/);
  assert.match(todo, /an option goes into the real screen by the question map's "at"/);
  assert.match(todo, /design-canvas\/project\/states\.js/);
  assert.match(STATES_STARTER, /^export const STATES = \{/m);

  const later = await plainAdapter.installPlan({ ...ctx, settings: { appUrl: "http://localhost:8781" }, fresh: false, needs: { pin: false, specimen: false, explore: false } });
  assert.deepEqual(later.todo ?? [], [], "an app address already set, and nothing declared yet");
  const desktop = await plainAdapter.installPlan({ ...ctx, root: project({ "public/index.html": PAGE, "public/app.css": CSS }) });
  assert.equal(desktop.phoneOnly, false);
  assert.equal(desktop.settings.prepare, undefined, "no build step: nothing to prepare");
});

test("phoneOnlyApp: a page that sends big screens away is made for phones; a hover style alone is not", () => {
  assert.equal(phoneOnlyApp(plainApp()), true);
  assert.equal(phoneOnlyApp(project({ "public/index.html": PAGE, "public/app.css": "@media (hover: hover) { .btn:hover { color: red } }" })), false);
});

test("the installer writes the plan into a plain app, and check-install passes", { skip: NO_SKILL_DEPS }, () => {
  const root = path.join(project(), "repo");
  cpSync(path.join(DETECT, "plain"), root, { recursive: true });
  gitIn(root, "init", "-q");
  gitIn(root, "add", "-A");
  gitIn(root, "commit", "-qm", "the team's project", "--no-verify");
  const env = { ...process.env, CANVAS_ANSWERS_FILE: path.join(path.dirname(root), "answers.json"), GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const run = (script) => spawnSync(process.execPath, [path.join(SKILL, "scripts", script), "--target", root], { cwd: root, env, encoding: "utf8" });
  const installed = run("install-canvas.mjs");
  assert.equal(installed.status, 0, installed.stdout + installed.stderr);
  assert.equal(readFileSync(path.join(root, "design-canvas", "project", "states.js"), "utf8"), STATES_STARTER);
  const settings = JSON.parse(readFileSync(path.join(root, "design-canvas", "settings.json"), "utf8"));
  assert.equal(settings.prepare, "python3 build.py");
  assert.deepEqual(settings.prepareWatch, ["src"]);
  assert.ok(!existsSync(path.join(root, "app")), "no Next folder");
  const checked = run("check-install.mjs");
  const failures = (checked.stdout + checked.stderr).split("\n").filter((line) => line.startsWith("  - ") && !/flows\.ts is still the starter/.test(line));
  assert.deepEqual(failures, [], checked.stdout + checked.stderr);
});

test("installPlanOf reads this adapter for a plain app", async () => {
  const planned = await installPlanOf(path.join(DETECT, "plain"), SKILL, { needs: { pin: false, specimen: false, explore: false } });
  assert.equal(planned.label, "plain web");
  assert.deepEqual(planned.problems, []);
  assert.equal(planned.plan.settings.prepare, "python3 build.py");
});

/* ------------------------------------------------------------------ prepare */

test("prepare: the project's command runs when a watched file is newer than its last run, and a failure stops the run", async () => {
  const root = plainApp({ "src/app.html": "<p>x</p>\n" });
  const canvasDir = path.join(root, "design-canvas");
  const log = path.join(root, "built.txt");
  const command = `echo built >> ${JSON.stringify(log)}`;
  const runs = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).length : 0);
  const prep = (settings) => plainAdapter.prepare({ root, canvasDir, settings, platform: "web", slug: "main", say: () => undefined });

  assert.deepEqual(await prep({}), { rebuilt: false, why: null }, "no prepare setting: nothing to do");
  const settings = { prepare: command, prepareWatch: [path.join(root, "src", "app.html")] };
  const first = await prep(settings);
  assert.equal(first.rebuilt, true);
  assert.match(first.why, /ran "echo built/);
  assert.equal(runs(), 1);
  const second = await prep(settings);
  assert.equal(second.rebuilt, false);
  assert.match(second.why, /src\/app\.html has not changed since the last run/);
  assert.equal(runs(), 1);
  const later = new Date(Date.now() + 5000);
  utimesSync(path.join(root, "src", "app.html"), later, later);
  assert.equal((await prep(settings)).rebuilt, true);
  assert.equal(runs(), 2);
  assert.equal((await prep({ ...settings, prepareWatch: ["src"] })).rebuilt, false, "a folder, relative, is watched too");
  assert.equal((await prep({ prepare: command })).rebuilt, true, "nothing watched: it runs every time");
  const failed = await prep({ prepare: "echo nope >&2; exit 3" });
  assert.match(failed.error, /"echo nope >&2; exit 3" failed \(exit 3\): nope/);
});
