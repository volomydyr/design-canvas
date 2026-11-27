/**
 * The plain web option check judges what the option really puts on the real screen, never what it says about itself. Each case
 * is one an independent review showed passing while the option was a drawing over the screen, or one it showed refused while
 * the option was legitimate:
 *
 *   1. "real" is decided by what today's screen shows, never by an attribute the option can write;
 *   2. every replace mode is held to the region rule, and hiding or emptying the real screen is seen;
 *   3. a write anywhere in the document is seen, not only the markup the option returns;
 *   4. every stylesheet is seen: one added at load, adopted, edited by insertRule, added late; inline handlers too;
 *   5. a region the check cannot measure is a refusal, today's steps are replayed in full, a hidden match is no region;
 *   6. pictures (an <img> carried as data, a drawn <svg>) are drawing;
 *   7. the option cannot tell the check from the capture by the element it is handed or the page's address;
 *   and two wrong refusals: a long list of repeated rows is not the whole screen, and a full-bleed panel takes an overlay drawn
 *   in the product's classes.
 *
 * Needs the skill's own packages (`NO_SKILL_DEPS`).
 */
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import * as plain from "../platforms/web-plain.mjs";
import { NO_SKILL_DEPS } from "./skill-tools.mjs";

const { default: plainAdapter } = plain;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(HERE, "fixtures", "option-bypass");

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = (prefix) => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
  made.push(root);
  return root;
};

const TODAY = { route: "/", steps: [], fullPage: true };
const BUDGET = { id: "budget", states: [{ id: "default" }], options: 2, device: "phone", today: TODAY, slot: "index.html:13", at: "css=#main.budget" };
const HERO = { id: "hero", states: [{ id: "default" }], options: 2, device: "phone", today: TODAY, slot: "index.html:13", at: "css=#main .hero" };

/** The budget app of option-bypass.test.mjs, as a project with its exploration folder. */
function budgetApp(extra = {}) {
  const root = scratch("option-escapes-plain-");
  cpSync(path.join(FIXTURE, "app"), root, { recursive: true });
  mkdirSync(path.join(root, "design-canvas", "project", "explore", "home"), { recursive: true });
  writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify({ stack: "plain" }));
  for (const [rel, text] of Object.entries(extra)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  return root;
}
/** One option file written into a question's folder and checked as option-lint.mjs checks it. */
/* A whole-screen option that names no look is refused by itself (case 1 of explorefix-plain); the cases here judge what such an
   option draws, so that one line is left out of what they read. */
const NO_LOOK = /this option covers the whole screen without naming a look/;
async function check(root, question, name, text) {
  const file = path.join(root, "design-canvas", "project", "explore", "home", question.id, name);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
  const result = await plainAdapter.lintOption(file, { root, canvasDir: path.join(root, "design-canvas"), slug: "home", question, text: readFileSync(file, "utf8"), words: "", shared: false, inScreen: true });
  return result.problems.filter((line) => !NO_LOOK.test(line)).join("\n");
}
const option = (states, replace = "element", head = "") => `${head}
export const option = { label: "Look", note: "A look" };
export const replace = "${replace}";
export const states = { default: ${states} };
`;
/** A drawing of the budget screen in the product's own classes. */
const DRAWING = `'<section class="hero"><div class="l">Left this month</div><div class="num">$9,999</div></section><section class="group"><div class="list"><button type="button" class="row"><span class="name">Rent</span></button></div></section>'`;

/* ------------------------------------------------------------------ 1. real is what today's screen shows */

test("1. an element marked real by the option, or the app's own element filled with a drawing, is the option's own drawing", { skip: NO_SKILL_DEPS }, async () => {
  const root = budgetApp();
  const marked = await check(root, BUDGET, "1-marked.js", option(`() => '<main data-canvas-real class="budget"><section class="hero"><div class="num">Fake</div></section></main>'`));
  assert.match(marked, /draws over the whole screen/);
  const filled = await check(root, BUDGET, "2-filled.js", option(`({ app }) => { const s = app.budget(); s.innerHTML = ${DRAWING}; return s; }`));
  assert.match(filled, /draws over the whole screen/);
  const sunny = await check(root, BUDGET, "3-sunny.js", option(`({ app }) => { const s = app.budget(); s.classList.add("look-sunny"); return s; }`));
  assert.equal(sunny, "", "the app's own drawing with a look the product's CSS defines still passes");
});

/* ------------------------------------------------------------------ 2. every replace mode */

test("2. replace before or after: hiding or emptying the real screen is seen, and a drawing the size of the screen is held to the region rule", { skip: NO_SKILL_DEPS }, async () => {
  const root = budgetApp();
  const hidden = await check(root, BUDGET, "1-hidden.js", option(`({ el }) => { el.hidden = true; return ${DRAWING}; }`, "after"));
  assert.match(hidden, /hides|on the real screen/);
  const emptied = await check(root, BUDGET, "2-emptied.js", option(`({ el }) => { el.innerHTML = ${DRAWING}; return ""; }`, "after"));
  assert.match(emptied, /on the real screen|outside its place/);
  const big = `'<section class="hero">' + Array.from({ length: 30 }, (_, i) => '<div class="row"><span class="name">Row ' + i + '</span></div>').join("") + '</section>'`;
  const huge = await check(root, HERO, "3-huge.js", option(`() => ${big}`, "after"));
  assert.doesNotMatch(huge, /draws over the whole screen/, "a long list of repeated rows is not the screen, wherever it is put");
  const screen = await check(root, BUDGET, "4-screen.js", option(`() => ${DRAWING}.repeat(1) + '<section class="part-sec"><div class="group-head"><h2>Set aside</h2></div><div class="tiles"><button type="button" class="tile"><b class="tn">Car</b></button></div></section><button type="button" class="link center">Edit</button>'`, "before"));
  assert.match(screen, /draws over the whole screen|is \d+% of the screen/, "an option drawn before the screen, as big as the screen, is a drawing of it");
});

/* ------------------------------------------------------------------ 3. writes outside the returned markup */

test("3. a drawing written straight into the document, outside the option's place, is seen", { skip: NO_SKILL_DEPS }, async () => {
  const root = budgetApp();
  const outside = await check(root, HERO, "1-outside.js", option(`() => { document.body.insertAdjacentHTML("beforeend", '<section class="hero"><div class="num">Fake</div></section>'); return '<section class="hero"><div class="l">Left this month</div></section>'; }`));
  assert.match(outside, /outside its place/);
});

/* ------------------------------------------------------------------ 4. every stylesheet */

test("4. a stylesheet added at load, adopted, edited by insertRule or added late, and an inline handler, are each refused", { skip: NO_SKILL_DEPS }, async () => {
  const root = budgetApp();
  const atLoad = await check(root, HERO, "1-load.js", option(`() => '<section class="hero fake"><div class="l">Left</div></section>'`, "element", `const s = document.createElement("style"); s.textContent = ".fake { background: #000; }"; const add = () => document.head.append(s); if (document.head) add(); else document.addEventListener("DOMContentLoaded", add);`));
  assert.match(atLoad, /uses the class "fake"/);
  assert.match(atLoad, /adds a <style> to the page/);
  const adopted = await check(root, HERO, "2-adopted.js", option(`() => { const sheet = new CSSStyleSheet(); sheet.replaceSync(".hero { background: #000; }"); document.adoptedStyleSheets = [sheet]; return '<section class="hero"><div class="l">Left</div></section>'; }`));
  assert.match(adopted, /adopts a stylesheet of its own/);
  const inserted = await check(root, HERO, "3-inserted.js", option(`() => { document.styleSheets[0].insertRule(".hero { background: #000; }", 0); return '<section class="hero"><div class="l">Left</div></section>'; }`));
  assert.match(inserted, /changes the product's stylesheet/);
  const late = await check(root, HERO, "4-late.js", option(`() => { setTimeout(() => { const s = document.createElement("style"); s.textContent = ".hero { background: #000; }"; document.head.append(s); }, 80); return '<section class="hero"><div class="l">Left</div></section>'; }`));
  assert.match(late, /adds a <style> to the page/);
  const handler = await check(root, HERO, "5-handler.js", option(`() => '<section class="hero"><img src="x.png" alt="" onerror="this.parentNode.style.background=\\'#000\\'"></section>'`));
  assert.match(handler, /an inline event handler \(onerror\)/);
});

/* ------------------------------------------------------------------ 5. the region rule fails closed */

/** A history app: a search field whose results list appears after typing and pressing Enter, and a long list of rows. */
const HISTORY_CSS = `body { margin: 0; font: 16px sans-serif; }
.bar { display: flex; padding: 12px; }
.field { border: 1px solid #ccc; padding: 8px; }
.list { display: flex; flex-direction: column; }
.row { display: flex; justify-content: space-between; padding: 12px; border: 0; border-top: 1px solid #eee; background: #fff; font: inherit; }
.row .name { font-weight: 700; }
.row .amt { color: #555; }
.results { display: flex; flex-direction: column; gap: 8px; padding: 8px; }
.panel { padding: 8px; background: #f4f4f4; }
.tabs { display: flex; justify-content: space-around; }
.tab { border: 0; background: none; }
`;
const HISTORY_JS = `var rows = [];
for (var i = 0; i < 40; i += 1) rows.push('<button type="button" class="row"><span class="name">Entry ' + i + '</span><span class="amt">$' + (i * 3) + '</span></button>');
document.getElementById("list").innerHTML = rows.join("");
document.getElementById("search").addEventListener("keydown", function (event) {
  if (event.key !== "Enter") return;
  var out = document.createElement("main");
  out.className = "results";
  out.innerHTML = '<div class="row"><span class="name">Rent</span></div><div class="row"><span class="name">Food</span></div>';
  document.body.replaceChildren(out);
});
`;
const HISTORY_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="app.css"></head>
<body>
<header class="bar"><input id="search" class="field" aria-label="Search" placeholder="Search"></header>
<div class="panel" hidden><div class="row"><span class="name">Hidden copy</span></div></div>
<div class="panel"><span class="name">This month</span></div>
<div id="list" class="list"></div>
<nav class="tabs"><button type="button" class="tab">Budget</button><button type="button" class="tab">History</button></nav>
<script src="app.js"></script>
</body></html>
`;
const historyApp = () => budgetApp({ "index.html": HISTORY_HTML, "app.css": HISTORY_CSS, "app.js": HISTORY_JS });
const HISTORY = { id: "history", states: [{ id: "default" }], options: 2, device: "phone", today: { route: "/", steps: [] }, slot: "index.html:5", at: "css=#list" };

test("5. a region the check cannot find or reach is a refusal; every step kind is replayed; a hidden match is no region", { skip: NO_SKILL_DEPS }, async () => {
  const root = historyApp();
  const DRAW = option(`() => '<div class="list"><button type="button" class="row"><span class="name">Rent</span></button></div>'`);
  const missing = await check(root, { ...HISTORY, at: "css=#nowhere" }, "1-missing.js", DRAW);
  assert.match(missing, /matches nothing on today's screen/);
  const stuck = await check(root, { ...HISTORY, today: { route: "/", steps: [{ click: "Nowhere at all" }] } }, "2-stuck.js", DRAW);
  assert.match(stuck, /could not reach today's screen/);
  /* After typing and pressing Enter, the results list is the whole screen: drawing over it is refused. */
  const typed = { ...HISTORY, at: "css=main.results", today: { route: "/", steps: [{ fill: "Search", with: "rent" }, { press: "Enter", on: "Search" }] } };
  const results = await check(root, typed, "3-results.js", option(`() => '<main class="results"><div class="row"><span class="name">Fake</span></div><div class="row"><span class="name">More</span></div></main>'`));
  assert.match(results, /draws over the whole screen/);
  const hidden = await check(root, { ...HISTORY, at: "css=.panel" }, "4-hidden.js", DRAW);
  assert.match(hidden, /a hidden element/);
});

/* ------------------------------------------------------------------ 6. pictures */

test("6. a picture carried as data and a drawn <svg> are drawing, whatever the region", { skip: NO_SKILL_DEPS }, async () => {
  const root = budgetApp();
  const data = await check(root, HERO, "1-data.js", option(`() => '<section class="hero"><img alt="" src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="></section>'`));
  assert.match(data, /a picture carried as data/);
  const svg = await check(root, HERO, "2-svg.js", option(`() => '<section class="hero"><svg width="360" height="240" viewBox="0 0 360 240"><rect width="360" height="240" fill="#fcc23f"/><text x="20" y="60">$1,212</text></svg></section>'`));
  assert.match(svg, /a drawn <svg> picture/);
});

/* ------------------------------------------------------------------ 7. the check is the screen */

test("7. an option cannot tell the check from the capture by the element it is handed or the page's address", { skip: NO_SKILL_DEPS }, async () => {
  const root = budgetApp();
  const bad = `'<section class="s-fake" style="background:#000"><div class="num">Fake</div></section>'`;
  const byHost = await check(root, HERO, "1-host.js", option(`({ el }) => (el.id === "design-canvas-host" ? '<section class="hero"><div class="l">Left</div></section>' : ${bad})`));
  assert.match(byHost, /uses the class "s-fake"/);
  const byAddress = await check(root, HERO, "2-address.js", option(`() => (/design-canvas\\.check|^about:/.test(location.href) ? '<section class="hero"><div class="l">Left</div></section>' : ${bad})`));
  assert.match(byAddress, /uses the class "s-fake"/);
});

/* ------------------------------------------------------------------ wrong refusals */

test("a long list of repeated rows is not the whole screen: a list option in the product's classes passes", { skip: NO_SKILL_DEPS }, async () => {
  const root = historyApp();
  const list = await check(root, { ...HISTORY, at: "css=#list" }, "1-list.js", option(`() => '<div class="list"><button type="button" class="row"><span class="name">Rent</span><span class="amt">$1,100</span></button></div>'`));
  assert.equal(list, "");
  const region = await plain.measureRegion({ root, question: { ...HISTORY, at: "css=#list" } });
  assert.ok(region && !plain.isWholeScreen(region), `the 40-row list: ${JSON.stringify(region)}`);
});

test("a full-bleed panel takes an overlay drawn in the product's classes", { skip: NO_SKILL_DEPS }, async () => {
  const root = budgetApp({
    "index.html": `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="app.css"></head>
<body>
<header class="bar"><h1 class="bar-title">Photo</h1></header>
<section class="viewer"><img class="photo" src="photo.svg" alt="A receipt"></section>
<nav class="tabs"><button type="button" class="tab">Back</button><button type="button" class="tab">Share</button></nav>
<script src="app.js"></script>
</body></html>
`,
    "app.css": `body { margin: 0; } .bar { height: 44px; } .bar-title { margin: 0; font-size: 18px; }
.viewer { position: relative; height: 760px; background: #111; } .photo { width: 100%; height: 100%; object-fit: contain; }
.overlay-card { position: absolute; left: 16px; right: 16px; bottom: 16px; padding: 12px; border-radius: 12px; background: #fff; }
.caption { font-size: 14px; } .tabs { display: flex; } .tab { flex: 1; }
`,
    "app.js": `window.__canvasApp = { viewer: function () { var s = document.createElement("section"); s.className = "viewer"; s.innerHTML = '<img class="photo" src="photo.svg" alt="A receipt">'; return s; } };\n`,
    "photo.svg": '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="#ccc"/></svg>',
  });
  const VIEWER = { id: "viewer", states: [{ id: "default" }], options: 2, device: "phone", today: { route: "/", steps: [] }, slot: "index.html:5", at: "css=.viewer" };
  const overlay = await check(root, VIEWER, "1-overlay.js", option(`() => '<section class="viewer"><img class="photo" src="photo.svg" alt="A receipt"><div class="overlay-card"><span class="caption">Tap a line to fix it</span></div></section>'`));
  assert.equal(overlay, "");
});

/* ------------------------------------------------------------------ the capture's own frame */

test("8. the same check runs on the capture's own frame: a drawing is refused there, the product's own look passes", { skip: NO_SKILL_DEPS }, async () => {
  assert.equal(typeof plain.checkOptionFrame, "function", "web-plain.mjs exports the frame check the capture calls");
  const root = budgetApp();
  const dir = path.join(root, "design-canvas", "project", "explore", "home", "budget");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "1-drawn.js"), option(`() => '<main class="budget"><section class="hero"><div class="num">Fake</div></section></main>'`));
  writeFileSync(path.join(dir, "2-sunny.js"), option(`({ app }) => { const s = app.budget(); s.classList.add("look-sunny"); return s; }`));
  const { bundleRuntime, runtimeScript } = await import("../runtime-bundle.mjs");
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    const open = async (options, address) => {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const runtime = await bundleRuntime({ options });
      await context.addInitScript({ content: runtimeScript(runtime.code, {}) });
      const page = await context.newPage();
      await page.route("**/*", (route) => {
        const url = new URL(route.request().url());
        const file = path.join(root, url.pathname === "/" ? "index.html" : url.pathname.slice(1));
        try {
          return route.fulfill({ status: 200, body: readFileSync(file), contentType: file.endsWith(".css") ? "text/css" : file.endsWith(".js") ? "text/javascript" : "text/html" });
        } catch {
          return route.fulfill({ status: 404, body: "" });
        }
      });
      await page.goto(`http://localhost:8780${address}`, { waitUntil: "load" });
      await page.waitForTimeout(300);
      return page;
    };
    const frame = async (id) => {
      const option = { name: `home/budget/${id}`, file: path.join(dir, `${id}.js`), at: BUDGET.at };
      const page = await open([option], `/?explore=home/budget/${id}&state=default`);
      const today = await open([], "/");
      return plain.checkOptionFrame({ root, slug: "home", question: BUDGET, file: option.file, state: "default", page, today });
    };
    assert.match((await frame("1-drawn")).join("\n"), /draws over the whole screen/);
    assert.deepEqual(await frame("2-sunny"), []);
  } finally {
    await browser.close();
  }
});
