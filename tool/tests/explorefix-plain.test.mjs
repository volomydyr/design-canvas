/**
 * The plain web option check on the explorer's own work (a phone app of HTML, CSS and script, no framework):
 *
 *   1. `option-lint.mjs --canvas <slug>` gives its verdict on a plain app (the adapter reads a helper of option-lint.mjs while that
 *      file is the running command);
 *   2. a phone question with no size of its own, in a project whose settings say how the phone is used but not its size, is
 *      checked at the phone's default size;
 *   3. the product's own chart, moved unchanged into a look that changes its width, is the product's: its library writes the new
 *      drawn size into the canvas's style; a canvas the option paints itself, or a style of its own, is still refused;
 *   4. a product stylesheet that @imports another, or arrives late, is not taken for one the option changed, and an edit by
 *      insertRule still is.
 *
 * Opens browsers: run it alone. Needs the skill's own packages (`NO_SKILL_DEPS`).
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import * as plain from "../platforms/web-plain.mjs";
import { NO_SKILL_DEPS } from "./skill-tools.mjs";

const { default: plainAdapter } = plain;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.join(HERE, "..");
const FIXTURE = path.join(HERE, "fixtures", "option-bypass");

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/** The budget app of the option-bypass fixture as a project, with `extra` files written over it. */
function budgetApp(extra = {}, settings = { stack: "plain" }) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "explorefix-plain-")));
  made.push(root);
  cpSync(path.join(FIXTURE, "app"), root, { recursive: true });
  mkdirSync(path.join(root, "design-canvas", "project", "explore", "home"), { recursive: true });
  writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify(settings));
  for (const [rel, text] of Object.entries(extra)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  return root;
}
const CSS = readFileSync(path.join(FIXTURE, "app", "app.css"), "utf8");
const JS = readFileSync(path.join(FIXTURE, "app", "app.js"), "utf8");
const HTML = readFileSync(path.join(FIXTURE, "app", "index.html"), "utf8");

/** One option file written into a question's folder and checked as option-lint.mjs checks it. */
/* A whole-screen option that names no look is refused by itself (case 1 of explorefix-plain); the cases here judge what such an
   option draws, so that one line is left out of what they read. */
const NO_LOOK = /this option covers the whole screen without naming a look/;
async function check(root, question, name, text) {
  const file = path.join(root, "design-canvas", "project", "explore", "home", question.id, name);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
  const result = await plainAdapter.lintOption(file, { root, canvasDir: path.join(root, "design-canvas"), slug: "home", question, text, words: "", shared: false, inScreen: true });
  return result.problems.filter((line) => !NO_LOOK.test(line)).join("\n");
}
const option = (states, replace = "element") => `export const option = { label: "Look", note: "A look" };
export const replace = "${replace}";
export const states = { default: ${states} };
`;
const TODAY = { route: "/", steps: [], fullPage: true };
const BUDGET = { id: "budget", states: [{ id: "default" }], options: 2, device: "phone", viewport: { w: 390, h: 844 }, today: TODAY, slot: "index.html:13", at: "css=#main.budget" };
const SUNNY = option(`({ app }) => { const screen = app.budget(); screen.classList.add("look-sunny"); return screen; }`);

/* ------------------------------------------------------------------ 1. the command's verdict */

test("1. option-lint.mjs --canvas gives its verdict on a plain app", { skip: NO_SKILL_DEPS }, () => {
  const root = budgetApp({
    "design-canvas/project/explore/home/map.json": JSON.stringify({ canvas: "home", title: "Ledger", questions: [{ ...BUDGET, options: 1 }] }),
    "design-canvas/project/explore/home/budget/1-sunny.js": SUNNY,
  });
  const run = spawnSync(process.execPath, [path.join(TOOL, "option-lint.mjs"), "--canvas", "home"], { cwd: root, encoding: "utf8", timeout: 180_000 });
  const said = `${run.stdout}\n${run.stderr}`;
  assert.doesNotMatch(said, /unsettled top-level await/, said);
  /* A verdict, whichever it is: this recolor of today's screen is refused as today's screen with small changes (sameness.mjs),
     and, a plain app having no design system of its own, as a new design that keeps today's visual world (visual-world.mjs). */
  assert.match(said, /option-lint: 3 problem\(s\):\n  - design-canvas\/project\/explore\/home\/budget\/1-sunny\.js: this option covers the whole screen without naming a look, so it can only be today's markup restyled/, said);
  assert.match(said, /\n  - design-canvas\/project\/explore\/home\/budget\/1-sunny\.js: budget in option 1 \(Look\) is today's screen with small changes/, said);
  assert.match(said, /\n  - design-canvas\/project\/explore\/home\/budget\/1-sunny\.js: budget in option 1 \(Look\) keeps today's visual world: /, said);
  assert.equal(run.status, 1, said);
});

/* ------------------------------------------------------------------ 2. a phone with no size of its own */

test("2. a phone question with no size, in settings that name the phone without one, is checked at the phone's default size", { skip: NO_SKILL_DEPS }, async () => {
  const root = budgetApp({}, { stack: "plain", devices: { phone: { touch: true, only: true } } });
  const { viewport, ...sizeless } = BUDGET;
  const said = await check(root, sizeless, "1-sunny.js", SUNNY);
  assert.doesNotMatch(said, /expected integer/, said);
  assert.equal(said, "", "the app's own drawing with a look the product's CSS defines passes");
});

/* ------------------------------------------------------------------ 3. the product's own chart */

/* The app draws a chart in its summary card, sized by its script to the card's width, as a chart library does. */
const CHART_JS = `${JS}
function drawChart(canvas) {
  var w = Math.round(canvas.parentNode.getBoundingClientRect().width);
  canvas.width = w * 2;
  canvas.height = 160;
  canvas.style.display = "block";
  canvas.style.width = w + "px";
  canvas.style.height = "80px";
  var g = canvas.getContext("2d");
  g.fillStyle = "#fd3a64";
  for (var i = 0; i < 6; i += 1) g.fillRect(i * (w / 3), 160 - i * 20, w / 4, i * 20);
}
function chartIn(root) {
  var card = root.querySelector(".hero");
  var canvas = document.createElement("canvas");
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "Spending by week");
  card.appendChild(canvas);
  drawChart(canvas);
  new ResizeObserver(function () { drawChart(canvas); }).observe(card);
}
chartIn(document.getElementById("main"));
`;
const CHART_CSS = `${CSS}
/* The wide look, built into the product: the summary card spans the page edge to edge. */
.look-wide { display: flex; flex-direction: column; gap: 20px; margin: 0 -16px; }
.look-wide .hero { border-radius: 0; }
`;
/* The option moves the real screen, unchanged, into the look's wrapper. */
const WIDE = option(`({ el }) => { const look = document.createElement("div"); look.className = "look-wide"; look.append(...el.childNodes); return look; }`, "inside");

test("3. the product's own chart moved into a look that resizes it is the product's; a canvas or a style of the option's own is not", { skip: NO_SKILL_DEPS }, async () => {
  const root = budgetApp({ "app.js": CHART_JS, "app.css": CHART_CSS });
  const moved = await check(root, BUDGET, "1-wide.js", WIDE);
  assert.equal(moved, "", moved);
  const painted = await check(
    root,
    BUDGET,
    "2-painted.js",
    option(
      `({ el }) => { const look = document.createElement("div"); look.className = "look-wide"; look.append(...el.childNodes); const old = look.querySelector("canvas"); const mine = document.createElement("canvas"); for (const name of ["role", "aria-label", "width", "height", "style"]) mine.setAttribute(name, old.getAttribute(name)); old.replaceWith(mine); mine.getContext("2d").fillRect(0, 0, 40, 40); return look; }`,
      "inside",
    ),
  );
  assert.match(painted, /a <canvas> of its own/, "a canvas the option paints is a drawing even where it copies the product's");
  const restyled = await check(
    root,
    BUDGET,
    "3-restyled.js",
    option(`({ el }) => { const look = document.createElement("div"); look.className = "look-wide"; look.append(...el.childNodes); look.querySelector("canvas").style.background = "#000"; return look; }`, "inside"),
  );
  assert.match(restyled, /a style attribute \(.*background/, "a style the option writes on the product's chart is the option's own");
});

/* ------------------------------------------------------------------ 4. stylesheets that arrive in more than one piece, or late */

test("4a. a product sheet that @imports another is compared by its content, and an edit by insertRule is still seen", { skip: NO_SKILL_DEPS }, async () => {
  const root = budgetApp({
    "index.html": HTML.replace('<link rel="stylesheet" href="app.css">', '<link rel="stylesheet" href="main.css">'),
    "main.css": '@import "app.css";\n.bar-month { letter-spacing: 0.02em; }\n',
  });
  for (let run = 0; run < 3; run += 1) {
    const said = await check(root, BUDGET, `${run + 1}-sunny.js`, SUNNY);
    assert.equal(said, "", `run ${run + 1}: ${said}`);
  }
  const edited = await check(root, BUDGET, "4-edited.js", option(`({ app }) => { const sheet = document.styleSheets[0]; sheet.insertRule(".hero { background: #000; }", sheet.cssRules.length); const screen = app.budget(); screen.classList.add("look-sunny"); return screen; }`));
  assert.match(edited, /changes the product's stylesheet by script/);
});

test("4b. the check waits for a stylesheet that is slow to arrive before it reads the page", { skip: NO_SKILL_DEPS }, async () => {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    plain.watchSheets(page);
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/slow.css") {
        await new Promise((resolve) => setTimeout(resolve, 900));
        return route.fulfill({ status: 200, contentType: "text/css", body: ".late { color: red; }" });
      }
      return route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><html><head></head><body><p class=late>Late</p></body></html>" });
    });
    await page.goto("http://localhost:4999/");
    /* A sheet the page's script adds after it loaded, as a font or theme loader does. */
    await page.evaluate(() => {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = "/slow.css";
      document.head.append(link);
    });
    await plain.settleSheets(page);
    const rules = await page.evaluate(() => [...document.styleSheets].map((sheet) => [...sheet.cssRules].map((rule) => rule.cssText).join(" ")).join(" "));
    assert.match(rules, /\.late \{ color: red; \}/, "the slow sheet is read, not missed");
  } finally {
    await browser.close();
  }
});

test("4d. the check waits for data a look fetches late and for what the page draws from it, so two reads of one page agree", { skip: NO_SKILL_DEPS }, async () => {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    /* The check's pages count their short timers (`HOLD_SLOW_TIMERS`), which the wait reads. */
    const { HOLD_SLOW_TIMERS, SLOW_TIMER_MS } = await import("../shoot.mjs");
    await page.addInitScript(HOLD_SLOW_TIMERS, SLOW_TIMER_MS);
    plain.watchSheets(page);
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/icons.json") {
        await new Promise((resolve) => setTimeout(resolve, 3_600));
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ add: "<svg viewBox='0 0 4 4'><rect width='4' height='4'/></svg>" }) });
      }
      return route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><html><body><button class=pill><i class=ic data-icon=add></i>Add</button></body></html>" });
    });
    await page.goto("http://localhost:4999/");
    /* An icon set fetched once the page is up, then each icon slot filled a moment later, as a look's icon loader does. */
    await page.evaluate(() => {
      fetch("/icons.json")
        .then((answer) => answer.json())
        .then((pack) => setTimeout(() => document.querySelectorAll("[data-icon]").forEach((slot) => (slot.innerHTML = pack[slot.dataset.icon])), 300));
    });
    await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => undefined);
    await plain.settleSheets(page);
    assert.equal(await page.evaluate(() => document.querySelectorAll("i svg").length), 1, "the icon drawn from the late data is on the page when it is read");
  } finally {
    await browser.close();
  }
});

test("4c. sheets are matched to today's by owner and content, in any order", () => {
  const node = (i, backend) => ({ i, backend, type: 1 });
  const todayTree = { nodes: [node(0, 10), node(1, 11)] };
  const tree = { nodes: [node(0, 20), node(1, 21)] };
  const pairs = new Map([
    [tree.nodes[0], todayTree.nodes[0]],
    [tree.nodes[1], todayTree.nodes[1]],
  ]);
  const sheet = (owner, text, disabled = false) => ({ owner, text, disabled, constructed: false });
  const today = [sheet(10, "@import 'a.css'; .b {}"), sheet(10, ".a {}"), sheet(11, ".c {}")];
  assert.deepEqual(plain.productSheetChanges({ today, todayTree, sheets: [sheet(20, ".a {}"), sheet(20, "@import 'a.css'; .b {}"), sheet(21, ".c {}")], tree, pairs }), []);
  assert.deepEqual(plain.productSheetChanges({ today, todayTree, sheets: [sheet(20, ".a {}"), sheet(20, "@import 'a.css'; .b {}"), sheet(21, ".hero { color: red; } .c {}")], tree, pairs }), ["change"]);
  assert.deepEqual(plain.productSheetChanges({ today, todayTree, sheets: [sheet(21, ".c {}", true)], tree, pairs }), ["turned off"]);
});

/* ------------------------------------------------------------------ 5. a look the product draws with its own code */

/*
 * The product's own looks: the app draws its budget screen in another structure (a ledger: one summary line, every row in a
 * table, the set-aside amounts as rows, a floating tab bar) from the same numbers and handlers, switched by its own
 * `window.__canvasApp.look(name)`. "slim" is a look that leaves the week lines out.
 */
const LOOKS_JS = `${JS}
var lookName = "";
function ledgerHtml(slim) {
  var head = '<section class="ledger-sum"><span class="l">Left this month</span> <b class="num">' + month.left + '</b> <span class="s">' + month.spent + '</span> <button type="button" class="pill">' + month.over + "</button></section>";
  var rows = month.groups.map(function (group) {
    return '<table class="ledger"><caption>' + group.title + " " + group.tail + "</caption>" + group.rows.map(function (row) {
      return '<tr><th scope="row"><button type="button" class="ledger-row">' + row[0] + "</button></th><td>" + row[1] + "</td>" + (slim ? "" : "<td>" + row[2] + "</td>") + "</tr>";
    }).join("") + "</table>";
  }).join("");
  var saved = '<table class="ledger"><caption>Set aside $1,750</caption>' + month.saved.map(function (one) { return '<tr><th scope="row"><button type="button" class="ledger-row">' + one[0] + "</button></th><td>" + one[1] + "</td></tr>"; }).join("") + "</table>";
  return head + rows + saved + '<button type="button" class="link center">Edit the plan</button>';
}
function drawBudget() {
  document.getElementById("main").innerHTML = lookName === "ledger" || lookName === "slim" ? ledgerHtml(lookName === "slim") : budgetHtml();
}
window.__canvasApp.look = function (name) {
  lookName = name;
  document.documentElement.setAttribute("data-look", name);
  drawBudget();
};
`;
const LOOKS_CSS = `${CSS}
/* The ledger look, built into the product. */
[data-look="ledger"] .tabs, [data-look="slim"] .tabs { left: 24px; right: 24px; bottom: 16px; border-radius: 999px; box-shadow: 0 6px 24px rgba(0, 0, 0, 0.12); }
.ledger-sum { display: flex; flex-wrap: wrap; gap: 8px; align-items: baseline; }
.ledger { width: 100%; border-collapse: collapse; }
.ledger caption { text-align: left; font-weight: 700; padding: 8px 0; }
.ledger td, .ledger th { border-top: 1px solid var(--line); padding: 8px 4px; text-align: left; }
.ledger-row { border: 0; background: none; font: inherit; padding: 0; }
`;
/* The option shows the product's own drawing of the look: it switches the look and shows what the app drew in today's place. */
const lookOption = (name, extra = "") => `export const option = { label: "Ledger", note: "Every category in one table" };
export const look = "${name}";
export const replace = "inside";
export const states = {
  default: ({ el, app }) => {
    app.look("${name}");
    const all = document.createDocumentFragment();
    all.append(...el.childNodes);
    ${extra}
    return all;
  },
};
`;

test("5. a look the product draws with its own code passes; anything the option adds, or an amount the look drops, is refused", { skip: NO_SKILL_DEPS }, async () => {
  const root = budgetApp({ "app.js": LOOKS_JS, "app.css": LOOKS_CSS });
  const ledger = await check(root, BUDGET, "1-ledger.js", lookOption("ledger"));
  assert.equal(ledger, "", ledger);
  const added = await check(root, BUDGET, "2-added.js", lookOption("ledger", `const note = document.createElement("p"); note.className = "hint"; note.textContent = "On track"; all.append(note);`));
  assert.match(added, /draws over the whole screen instead of inside it/, "an element the option adds to the product's look is its own drawing");
  const outside = await check(root, BUDGET, "3-outside.js", lookOption("ledger", `document.querySelector(".bar-month").textContent = "April";`));
  assert.match(outside, /removes the words "March" from the real screen/, "a change outside the look's drawing is the option's own");
  const slim = await check(root, BUDGET, "4-slim.js", lookOption("slim"));
  assert.match(slim, /the look "slim" no longer shows \d+ amount\(s\) today's screen shows \("\$88"/, slim);
  const wrong = await check(root, BUDGET, "5-wrong.js", lookOption("ledger").replace('export const look = "ledger"', 'export const look = "Ledger Look"'));
  assert.match(wrong, /`look` is the name of one of the product's looks/);
  const bare = budgetApp();
  const none = await check(bare, BUDGET, "1-ledger.js", lookOption("ledger").replace('app.look("ledger");', ""));
  assert.match(none, /names the look "ledger", but the app has no look switch/);
});
