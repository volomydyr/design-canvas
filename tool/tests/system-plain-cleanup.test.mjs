/**
 * The Design System of a plain web app (static HTML, CSS classes, vanilla script), beyond what W.6 named:
 *   - a part's name is plain words a designer reads: a class word that is no word on its screens and no design word is left out
 *     (`.gcard` is the Goals card), and two parts that would share a name are told apart by their own words, then by where they
 *     are drawn; only parts nothing plain tells apart are numbered, and the plan marks them for the Cleanup tab
 *   - the Cleanup tab works from what a plain app's screens record (each class's boxes and the pictures): parts nothing tells
 *     apart, dialogs drawn several ways under one title, parts of one job whose pictures look alike, and classes drawn by hand
 *     that look like a part's variant; never an item without that evidence
 *   - the Design System check says what it checked (its parts and their pictures), not "0 frame(s)"
 * A Next project's plan, names and audit are as they were.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

import { NO_SKILL_DEPS, SKILL, TOOL } from "./skill-tools.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = (name) => {
  const dir = mkdtempSync(path.join(tmpdir(), `canvas-plain-cleanup-${name}-`));
  made.push(dir);
  return dir;
};
const tool = (name) => import(pathToFileURL(path.join(TOOL, name)).href);

/** A tool run against `root`: `{ code, text }`. */
const runTool = (args, root, limit = 90_000) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, [...args, "--project", root]);
    let text = "";
    child.stdout.on("data", (chunk) => (text += chunk));
    child.stderr.on("data", (chunk) => (text += chunk));
    child.on("close", (code) => resolve({ code, text }));
    setTimeout(() => child.kill("SIGKILL"), limit).unref();
  });

/* ------------------------------------------------------------------ the fixture: a phone budget app's screens */

const CLASSES = [".s-sum", ".s-goal", ".sbtn", ".sp-card", ".sp-x", ".tm", ".tm-row", ".row", ".p", ".f", ".o", ".sp-r", ".sp-t", ".gcard", ".rpill", ".tear", ".bigs-hero", ".hud"];
const box = (x, y, w, h) => ({ x, y, w, h });
const record = (root, boxes, extra = {}) => ({ file: "index.html", root, paints: true, boxes, ...extra });
const said = (b, ...words) => ({ c: words, n: 1, b });

/** One screen of the app; `month` changes the words a story page shows, as two months of one story would. */
function screen(id, month) {
  /* The story pages open over the page, apart from the other parts here, as a story viewer does. */
  const sum = box(0, 900, 390, 300);
  const goal = box(0, 1210, 390, 300);
  const tmRows = [box(30, 120, 330, 42), box(30, 170, 330, 42)];
  const spR = [box(16, 400, 354, 52), box(16, 452, 354, 52)];
  const spT = [box(16, 320, 113, 92), box(129, 320, 113, 92)];
  const rows = [box(16, 450, 358, 60), box(16, 510, 358, 60)];
  return {
    screenId: id,
    url: "/",
    file: `${id}.webp`,
    w: 390,
    h: 844,
    drew: {
      /* Two story pages, one title, each showing words of its own around the month's numbers. */
      ".s-sum": record("div[role=dialog]", [sum], { roles: ["div[role=dialog]", "button"], label: "Review", v: [said(sum, `${month}, in shortIncome$3,050Close`)] }),
      ".s-goal": record("div[role=dialog]", [goal], { roles: ["div[role=dialog]"], label: "Review", v: [said(goal, `You saved $${month.length * 100} for Savings`)] }),
      /* Two close buttons: one on the story page, one on the Add spending sheet. */
      ".sbtn": record("button", [box(20, 1130, 350, 54)], { roles: ["button"], by: [".s-sum"], v: [said(box(20, 1130, 350, 54), "Close")] }),
      ".sp-card": record("section[role=dialog]", [box(0, 300, 390, 400)], { roles: ["section[role=dialog]", "button"], label: "Add spending" }),
      ".sp-x": record("button", [box(340, 310, 32, 32)], { roles: ["button"], label: "Close", by: [".sp-card"] }),
      /* A card of rows, and the app's list row. */
      ".tm": record("section", [box(16, 100, 358, 300)], { near: "All your money" }),
      ".tm-row": record("div", tmRows, { by: [".tm"], v: [said(tmRows[0], "Once a month$55"), said(tmRows[1], "Set aside$2,245")] }),
      ".row": record("button", rows, { roles: ["button"], v: [said(rows[0], "RentPaid$780 a month"), said(rows[1], "Groceries$129$9 left")] }),
      /* Three segments of one bar under one heading: nothing plain tells them apart. */
      ".p": record("i", [box(16, 80, 200, 6)], { near: "This month" }),
      ".f": record("i", [box(216, 80, 60, 6)], { near: "This month" }),
      ".o": record("i", [box(276, 80, 10, 6)], { near: "This month" }),
      /* A category picked from a row of the list and from a tile of the most used. */
      ".sp-r": record("button", spR, { roles: ["button"], near: "Add spending", v: [said(spR[0], "Groceries"), said(spR[1], "Transport")] }),
      ".sp-t": record("button", spT, { roles: ["button"], near: "Add spending", v: [said(spT[0], "Eating out"), said(spT[1], "Groceries")] }),
      /* Class words that are no words: a goal card, a receipt's badge and its torn edge, a phone picture's card, a toast. */
      ".gcard": record("button", [box(16, 500, 358, 125)], { roles: ["button"], near: "Goals", v: [said(box(16, 500, 358, 125), "Savings$9,278of $15,000")] }),
      ".rpill": record("span", [box(16, 640, 144, 33)], { near: "Payment", v: [said(box(16, 640, 144, 33), `Paid on ${month.length} Nov`)] }),
      ".tear": record("div", [box(16, 680, 358, 2)], { near: "Payment" }),
      ".bigs-hero": record("div", [box(100, 100, 201, 116)], { v: [said(box(100, 100, 201, 116), "Left in categories$1,240")] }),
      ".hud": record("div[role=status]", [box(150, 760, 80, 45)], { roles: ["div[role=status]"], v: [said(box(150, 760, 80, 45), "Saved")] }),
    },
  };
}

function plainProject(name) {
  const root = scratch(name);
  const css = CLASSES.map((one) => `${one}{background:#eee;border:1px solid #999}`).join("\n");
  /* Two pages draw the classes, as a page and its script would: the stylesheet's parts are used from more than one file. */
  const body = CLASSES.map((one) => `<div class="${one.slice(1)}"></div>`).join("");
  writeFileSync(path.join(root, "index.html"), `<!doctype html><html><head><style>${css}</style></head><body>${body}</body></html>`);
  writeFileSync(path.join(root, "more.html"), `<!doctype html><html><head></head><body>${body}</body></html>`);
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(path.join(canvasDir, "shots", "home"), { recursive: true });
  writeFileSync(path.join(canvasDir, "settings.json"), JSON.stringify({ appUrl: "http://127.0.0.1:1" }));
  writeFileSync(path.join(canvasDir, "shots", "home", "manifest.json"), JSON.stringify({ shots: [screen("home", "August"), screen("home-2", "July")] }));
  return { root, canvasDir };
}

/* ------------------------------------------------------------------ names */

test("a plain app's parts that would share a name are told apart by their own words, then by where they are drawn; only the rest are numbered", { skip: NO_SKILL_DEPS }, async () => {
  const { root, canvasDir } = plainProject("twins");
  const run = await runTool([path.join(TOOL, "system-generate.mjs"), "--scope", "all"], root, 60_000);
  assert.equal(run.code, 0, run.text);
  const plan = JSON.parse(readFileSync(path.join(canvasDir, "generated", "system-plan.json"), "utf8"));
  const name = Object.fromEntries(plan.sets.map((one) => [one.part, one.name]));
  /* Story pages under one title: each by the words it always shows. */
  assert.equal(name[".s-sum"], "Review “in short”");
  assert.equal(name[".s-goal"], "Review “You saved”");
  /* Two close buttons: by the part each is drawn on. */
  assert.equal(name[".sbtn"], "Close button in Review “in short”");
  assert.equal(name[".sp-x"], "Close button in Add spending");
  /* The plain row keeps its name; the card's row is named by its card. */
  assert.equal(name[".row"], "Row");
  assert.equal(name[".tm-row"], "Row in All your money card");
  /* A tile is not a row. */
  assert.equal(name[".sp-r"], "Add spending row");
  assert.equal(name[".sp-t"], "Add spending tile");
  /* Nothing plain tells the three segments apart: numbered, and marked for the Cleanup tab. */
  const segments = plan.sets.filter((one) => [".p", ".f", ".o"].includes(one.part));
  assert.deepEqual(segments.map((one) => one.name).sort(), ["This month indicator", "This month indicator 2", "This month indicator 3"]);
  for (const one of segments) assert.deepEqual(one.twin, { of: "This month indicator", by: null }, one.part);
  assert.deepEqual(plan.sets.find((one) => one.part === ".s-sum").twin, { of: "Review", by: "words" });
  assert.deepEqual(plan.sets.find((one) => one.part === ".sp-x").twin, { of: "Close button", by: "place" });
  assert.equal(plan.sets.find((one) => one.part === ".gcard").twin, undefined, "a part with a name of its own carries no twin mark");
  /* Each plain part's job rides with it, for the Cleanup tab and the capture. */
  assert.equal(plan.sets.find((one) => one.part === ".sp-x").job, "button");
  /* No class code in a name, no bracketed suffix. */
  for (const one of plan.sets) assert.doesNotMatch(one.name, /\(|gcard|rpill|\btear\b|bigs|\bhud\b|\bsbtn\b/i, `${one.part}: ${one.name}`);
  assert.equal(new Set(plan.sets.map((one) => one.name)).size, plan.sets.length, "every name once");
});

test("a plain app's parts as a designer counts them: a base class's variants are one part, a bar's segments are the bar, one class built two ways is two parts", { skip: NO_SKILL_DEPS }, async () => {
  const root = scratch("shapes");
  const classes = [".s-goal", ".s-sum", ".p", ".f", ".o", ".ring", ".per", ".seg", ".eico"];
  const css = classes.map((one) => `${one}{background:#eee}`).join("\n");
  const body = classes.map((one) => `<div class="${one.slice(1)}"></div>`).join("");
  writeFileSync(path.join(root, "index.html"), `<!doctype html><html><head><style>${css}</style></head><body>${body}</body></html>`);
  writeFileSync(path.join(root, "more.html"), `<!doctype html><html><head></head><body>${body}</body></html>`);
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(path.join(canvasDir, "shots", "home"), { recursive: true });
  writeFileSync(path.join(canvasDir, "settings.json"), JSON.stringify({ appUrl: "http://127.0.0.1:1" }));
  const page = box(0, 0, 402, 874);
  const bar = box(20, 200, 300, 6);
  /* What owners/dom.js records of a box: its tag, its parent, the parent's box and the classes beside it (`shapes`). */
  const built = (t, u, extra = {}) => [{ t, u, ...extra, i: [0] }];
  const story = (cls, words) => record("div[role=dialog]", [page], { roles: ["div[role=dialog]"], label: "Review", v: [said(page, words)], shapes: built("div[role=dialog]", "body", { w: "story" }) });
  const budget = (id) => ({
    screenId: id,
    url: "/",
    file: `${id}.webp`,
    w: 402,
    h: 874,
    drew: {
      /* Three segments filling one bar, which is no part. */
      ".p": record("i", [box(20, 200, 200, 6)], { near: "This month", shapes: built("i", ".tr", { ub: bar }) }),
      ".f": record("i", [box(223, 200, 60, 6)], { near: "This month", shapes: built("i", ".tr", { ub: bar }) }),
      ".o": record("i", [box(286, 200, 34, 6)], { near: "This month", shapes: built("i", ".tr", { ub: bar }) }),
      /* A bar holding the Period control. */
      ".per": record("div", [box(20, 300, 362, 107)], { roles: ["div[role=group]", "button"], shapes: built("div", ".trends") }),
      ".seg": record("div[role=group]", [box(20, 310, 362, 40)], { roles: ["div[role=group]", "button"], label: "Period", by: [".per"], v: [said(box(20, 310, 362, 40), "QuarterHalf-yearYear")], shapes: built("div[role=group]", ".per") }),
      /* A mark that shows only a picture. */
      ".eico": record("div", [box(169, 500, 64, 64)], { v: [{ c: [{ i: "svg" }], n: 1, b: box(169, 500, 64, 64) }], shapes: built("div", ".empty-state") }),
    },
  });
  const goals = (id) => ({
    screenId: id,
    url: "/",
    file: `${id}.webp`,
    w: 402,
    h: 874,
    drew: {
      /* The same class `.p` as the arc of a ring: another tag, another parent. */
      ".ring": record("span", [box(20, 600, 68, 68)], { near: "Goals", v: [said(box(20, 600, 68, 68), "Oct")], shapes: built("span", ".gring") }),
      ".p": record("circle", [box(20, 600, 65, 65)], { by: [".ring"], shapes: built("circle", "svg") }),
      /* The same class `.o` as a tip's dots: drawn in another parent, it is no segment of the bar. */
      ".o": record("i", [box(30, 700, 9, 9)], { near: "Review", shapes: built("i", ".tip") }),
    },
  });
  const shots = [
    { ...budget("home"), drew: { ...budget("home").drew, ".s-goal": story(".s-goal", "You saved $1,280 for Savings") } },
    { ...budget("home-2"), drew: { ...budget("home-2").drew, ".s-goal": story(".s-goal", "You saved $903 for Savings") } },
    { ...goals("goals"), drew: { ...goals("goals").drew, ".s-sum": story(".s-sum", "August, in shortIncome$3,050") } },
    { ...goals("goals-2"), drew: { ...goals("goals-2").drew, ".s-sum": story(".s-sum", "July, in shortIncome$2,750") } },
  ];
  writeFileSync(path.join(canvasDir, "shots", "home", "manifest.json"), JSON.stringify({ shots }));
  const run = await runTool([path.join(TOOL, "system-generate.mjs"), "--scope", "all"], root, 60_000);
  assert.equal(run.code, 0, run.text);
  const plan = JSON.parse(readFileSync(path.join(canvasDir, "generated", "system-plan.json"), "utf8"));
  const byPart = (part) => plan.sets.filter((one) => one.part === part);
  /* One Review sheet, its variants named by their words; no twin, so nothing for the Cleanup tab. */
  const [review] = byPart(".story");
  assert.ok(review, JSON.stringify(plan.sets.map((one) => [one.part, one.name])));
  assert.equal(review.name, "Review");
  assert.deepEqual(review.variants.map((one) => one.label).sort(), ["In short", "You saved"]);
  assert.deepEqual(review.classes, [".s-goal", ".s-sum"]);
  assert.equal(review.twin, undefined);
  assert.deepEqual(byPart(".s-goal"), [], "a variant is no part of its own");
  /* The bar is the part, its segments are not. */
  const [bar2] = byPart(".tr");
  assert.equal(bar2?.name, "This month bar");
  assert.deepEqual(bar2.variants[0].from.box, bar, "its picture is the whole bar");
  assert.deepEqual(byPart(".f"), []);
  assert.deepEqual([...bar2.classes].sort(), [".f", ".o", ".p"]);
  const dots = byPart(".o");
  assert.equal(dots.length, 1, "the dots in the tip stay a part of their own");
  assert.deepEqual(dots[0].variants[0].from.box, box(30, 700, 9, 9));
  /* `.p` built as a ring's arc is a part of its own, told apart from the bar. */
  const arcs = byPart(".p");
  assert.equal(arcs.length, 1);
  assert.deepEqual(arcs[0].variants[0].from.box, box(20, 600, 65, 65));
  assert.doesNotMatch(arcs[0].name, /This month/);
  /* Names from what they hold and show. */
  assert.equal(byPart(".per")[0]?.name, "Period bar");
  assert.equal(byPart(".eico")[0]?.name, "Icon");
  for (const one of plan.sets) assert.equal(one.twin?.by ?? "none", "none", `${one.part}: ${one.name} needs nothing to tell it apart`);
});

test("when both scopes hold the same screens, the estimate says there is no scope to ask about and how to build it", { skip: NO_SKILL_DEPS }, async () => {
  const { root } = plainProject("one-scope");
  const run = await runTool([path.join(TOOL, "system-generate.mjs"), "--estimate"], root, 60_000);
  assert.equal(run.code, 0, run.text);
  assert.match(run.text, /both scopes hold the same screens \(home, 2 screens\), so there is no scope to ask about/);
  assert.match(run.text, /snap\.mjs --system-scope all/);
  assert.match(run.text, /"Building the Design System from all 2 screens of the app"/);
  assert.doesNotMatch(run.text, /this canvas \(/, "no second number to choose between");
});

test("a touch-only app's Design System has no Hover column: a touch screen has no hover; Focus and the rest stay", { skip: NO_SKILL_DEPS }, async () => {
  const columnsOf = async (settings) => {
    const { root, canvasDir } = plainProject("touch");
    writeFileSync(path.join(canvasDir, "settings.json"), JSON.stringify({ appUrl: "http://127.0.0.1:1", ...settings }));
    const run = await runTool([path.join(TOOL, "system-generate.mjs"), "--scope", "all"], root, 60_000);
    assert.equal(run.code, 0, run.text);
    const plan = JSON.parse(readFileSync(path.join(canvasDir, "generated", "system-plan.json"), "utf8"));
    return plan.sets.find((one) => one.part === ".sp-x").columns;
  };
  assert.deepEqual(await columnsOf({ devices: { phone: { touch: true, only: true } } }), ["default", "focus"], "phone only, by touch");
  assert.deepEqual(await columnsOf({}), ["default", "hover", "focus"], "a desktop app keeps Hover");
  assert.deepEqual(await columnsOf({ devices: { phone: { touch: true } } }), ["default", "hover", "focus"], "phone and desktop both: Hover stays");
});

test("a class word that is no word on its screens and no design word is left out of a plain part's name", { skip: NO_SKILL_DEPS }, async () => {
  const { root, canvasDir } = plainProject("words");
  const run = await runTool([path.join(TOOL, "system-generate.mjs"), "--scope", "all"], root, 60_000);
  assert.equal(run.code, 0, run.text);
  const plan = JSON.parse(readFileSync(path.join(canvasDir, "generated", "system-plan.json"), "utf8"));
  const name = Object.fromEntries(plan.sets.map((one) => [one.part, one.name]));
  assert.equal(name[".gcard"], "Goals card", "the heading it sits under, not the class");
  assert.equal(name[".rpill"], "Payment badge");
  assert.equal(name[".tear"], "Payment indicator");
  assert.equal(name[".bigs-hero"], "Left in categories card", "the words it always shows");
  assert.equal(name[".hud"], "Status message", "its role's own name");
  assert.equal(name[".tm"], "All your money card");
});

test("a Next plan carries no plain fields: no job and no twin mark on a component's set", async () => {
  const { systemPlan } = await tool("system-generate.mjs");
  const set = (part, extra = {}) => ({ id: "a", name: "A", group: "Buttons", source: "components/a.tsx", part, job: "button", twin: { of: "A", by: null }, columns: ["default"], variants: [], ...extra });
  const next = systemPlan([set("Button")]).sets[0];
  assert.equal(Object.hasOwn(next, "job"), false);
  assert.equal(Object.hasOwn(next, "twin"), false);
  const plain = systemPlan([set(".btn", { source: "index.html" })], { specimen: "cuts" }).sets[0];
  assert.equal(plain.job, "button");
  assert.deepEqual(plain.twin, { of: "A", by: null });
});

/* ------------------------------------------------------------------ the Cleanup tab from a plain app's records */

/** A Design System manifest for a plan, each set with one Default cell. */
const manifestOf = (plan) => ({
  sets: plan.sets.map((one) => ({
    id: one.id,
    name: one.name,
    group: one.group,
    source: one.source,
    part: one.part,
    blocks: [{ id: "variants", title: "Variants", rows: [{ id: "default", label: "Default" }], columns: [{ id: "default", label: "Default" }], cells: { "variants/default/default": { w: 40, h: 20, hash: `h-${one.id}` } } }],
  })),
});
const planSet = (id, name, job, extra = {}) => ({
  id,
  name,
  group: "Indicators",
  source: "index.html",
  part: `.${id}`,
  job,
  columns: ["default"],
  variants: [{ id: "default", label: "Default", screens: ["home/home"], from: { canvas: "home", file: "home.webp", box: { x: 0, y: 0, w: 40, h: 20 } }, size: { w: 40, h: 20 } }],
  ...extra,
});
const look = (fill, height, text = "none") => `rgb(${fill})|${text}|0px none|2px|picture|${height}px||`;
const shotsOf = (drew) => [{ canvas: "home", screenId: "home", file: "home.webp", scale: 2, drew }];

test("parts nothing plain tells apart are one Cleanup item; dialogs told apart by their words are none", async () => {
  const { plainItems } = await tool("cleanup.mjs");
  const plan = {
    specimen: "cuts",
    sets: [
      planSet("p", "This month indicator", "indicator", { twin: { of: "This month indicator", by: null } }),
      planSet("o", "This month indicator 2", "indicator", { twin: { of: "This month indicator", by: null } }),
      planSet("f", "This month indicator 3", "indicator", { twin: { of: "This month indicator", by: null } }),
      planSet("s-sum", "Review “in short”", "dialog", { group: "Dialogs and sheets", twin: { of: "Review", by: "words" }, variants: [{ id: "default", label: "Default", screens: ["home/home"], size: { w: 402, h: 874 } }] }),
      planSet("s-goal", "Review “You saved”", "dialog", { group: "Dialogs and sheets", twin: { of: "Review", by: "words" }, variants: [{ id: "default", label: "Default", screens: ["home/home"], size: { w: 402, h: 874 } }] }),
      /* Told apart by where they are drawn, and drawn differently: nothing to clean up. */
      planSet("sbtn", "Close button in Review", "button", { twin: { of: "Close button", by: "place" } }),
      planSet("sp-x", "Close button in Add spending", "button", { twin: { of: "Close button", by: "place" } }),
    ],
  };
  const shots = shotsOf({ ".p": { boxes: [box(0, 0, 200, 6)] }, ".o": { boxes: [box(200, 0, 10, 6)] }, ".f": { boxes: [box(210, 0, 60, 6)] }, ".s-sum": { boxes: [box(0, 0, 402, 874)] } });
  const looks = { sbtn: look("224, 224, 224", 54, "rgb(32, 40, 40)"), "sp-x": look("232, 240, 232", 32, "rgb(104, 120, 120)") };
  const items = plainItems({ plan, system: manifestOf(plan), shots, looks, copyLooks: {} });
  assert.deepEqual(
    items.map((one) => `${one.kind}: ${one.title} | ${one.suggestion}`),
    [
      "alike: Nothing tells This month indicator, This month indicator 2 and This month indicator 3 apart | Merge them into one This month indicator, with a variant for each",
    ],
  );
  const [segments] = items;
  assert.deepEqual(segments.pictures.map((one) => one.src), ["_system/p/variants--default--default.png", "_system/o/variants--default--default.png", "_system/f/variants--default--default.png"]);
  assert.deepEqual(segments.screens, [{ canvas: "home", screenId: "home", boxes: [box(0, 0, 200, 6), box(200, 0, 10, 6), box(210, 0, 60, 6)] }], "where they are drawn, each outlined");
  assert.deepEqual(segments.files, ["index.html"]);
  assert.equal(new Set(items.map((one) => one.id)).size, items.length);
  assert.deepEqual(plainItems({ plan, system: manifestOf(plan), shots, looks, copyLooks: {} }).map((one) => one.id), items.map((one) => one.id), "ids hold across runs");
});

test("two parts of one job whose pictures look alike are an item; a class drawn by hand that looks like a part's variant is another; nothing else is", async () => {
  const { plainItems } = await tool("cleanup.mjs");
  const plan = {
    specimen: "cuts",
    sets: [
      planSet("round", "Round button", "button", { group: "Buttons" }),
      planSet("gh", "Delete last digit button", "button", { group: "Buttons" }),
      planSet("key", "Keypad key", "button", { group: "Buttons" }),
      /* Rows hold content: their look is not what they are, so two rows with one fill are no item. */
      planSet("nav-row", "Navigation row", "row", { group: "Lists and rows" }),
      planSet("sort-row", "Sort row", "row", { group: "Lists and rows" }),
      /* Dialogs of one title but two sizes: two dialogs, no item. */
      planSet("lock", "Lock “Create a password”", "dialog", { twin: { of: "Lock", by: "words" }, variants: [{ id: "default", label: "Default", screens: ["home/home"], size: { w: 402, h: 874 } }] }),
      planSet("lock-2", "Lock “Password is on”", "dialog", { twin: { of: "Lock", by: "words" }, variants: [{ id: "default", label: "Default", screens: ["home/home"], size: { w: 402, h: 400 } }] }),
    ],
  };
  const quiet = look("248, 248, 248", 38, "rgb(32, 40, 40)");
  const looks = { round: quiet, gh: look("248, 248, 248", 38, "rgb(32, 40, 40)").replace("2px", "2px"), key: look("248, 248, 248", 62, "rgb(32, 40, 40)"), "nav-row": look("248, 248, 248", 50), "sort-row": look("248, 248, 248", 50) };
  /* `.sx` is no part: a button drawn by its own one-off class, looking exactly like the Round button. `.zz` looks like nothing. */
  const shots = shotsOf({ ".round": { boxes: [box(10, 10, 38, 38)] }, ".gh": { boxes: [box(60, 10, 38, 38)] }, ".sx": { root: "button", boxes: [box(300, 20, 38, 38)] }, ".zz": { root: "button", boxes: [box(300, 80, 50, 20)] } });
  const copyLooks = { "home/home#.sx#0": quiet, "home/home#.zz#0": look("10, 10, 10", 20, "rgb(255, 255, 255)") };
  const items = plainItems({ plan, system: manifestOf(plan), shots, looks, copyLooks });
  assert.deepEqual(
    items.map((one) => `${one.kind}: ${one.title} | ${one.suggestion}`),
    [
      "copies: 1 hand-drawn button looks like Round button · Default | Replace it with Round button, variant Default",
      "alike: Round button and Delete last digit button look and work alike | Merge them into one Round button, with Delete last digit button as a variant",
    ],
  );
  const [copies, alike] = items;
  assert.deepEqual(copies.screens, [{ canvas: "home", screenId: "home", boxes: [box(300, 20, 38, 38)] }]);
  assert.equal(copies.crop.length, 1, "its crop is cut from the screen");
  assert.equal(alike.confidence, "lower", "looks read from pictures: a person checks before merging");
  assert.deepEqual(alike.pictures.map((one) => one.set), ["round", "gh"]);
});

test("on a plain app a copy is only what looks like a part: never a part's own control or box, nor a row with a key's look", async () => {
  const { plainItems } = await tool("cleanup.mjs");
  const sized = (w, h) => ({ variants: [{ id: "default", label: "Default", screens: ["home/home"], from: { canvas: "home", file: "home.webp", box: box(0, 0, w, h) }, size: { w, h } }] });
  const plan = {
    specimen: "cuts",
    sets: [
      planSet("round", "Round button", "button", { group: "Buttons", ...sized(38, 38) }),
      planSet("key", "Keypad key", "button", { group: "Buttons", ...sized(85, 50) }),
      planSet("seg", "Segmented control", "toggle", { group: "Toggles and tabs", ...sized(184, 40) }),
    ],
  };
  const quiet = look("248, 248, 248", 38, "rgb(32, 40, 40)");
  const keyLook = look("248, 248, 248", 50, "rgb(32, 40, 40)");
  const shots = [
    {
      canvas: "home",
      screenId: "home",
      file: "home.webp",
      scale: 2,
      drew: {
        ".round": { root: "button", boxes: [box(10, 10, 38, 38)] },
        ".key": { root: "button", boxes: [box(10, 60, 85, 50)] },
        ".seg": { root: "div[role=group]", boxes: [box(10, 120, 184, 40)] },
        /* A wide row with a key's fill, type and height. */
        ".ed-card": { root: "button", boxes: [box(10, 200, 362, 50)] },
        /* A class drawn on the very box of a part: that part. */
        ".zz": { root: "button", boxes: [box(10, 10, 38, 38)] },
      },
      copies: {
        button: [
          /* The segmented control's own buttons, and two buttons a toast draws itself. */
          { ...box(20, 125, 60, 30), by: ".seg", look: "x" },
          { ...box(300, 300, 38, 38), by: ".hud", look: "x" },
          { ...box(300, 350, 38, 38), by: ".hud", look: "x" },
        ],
      },
    },
  ];
  const looks = { round: quiet, key: keyLook, seg: look("224, 224, 224", 40) };
  const copyLooks = { "home/home#.ed-card#0": keyLook, "home/home#.zz#0": quiet, "home/home#.seg button#0": quiet, "home/home#.hud button#1": quiet, "home/home#.hud button#2": quiet };
  const items = plainItems({ plan, system: manifestOf(plan), shots, looks, copyLooks });
  assert.deepEqual(
    items.map((one) => `${one.kind}: ${one.title} | ${one.suggestion}`),
    ["copies: 2 hand-drawn buttons look like Round button · Default | Replace them with Round button, variant Default"],
  );
  assert.deepEqual(items[0].screens, [{ canvas: "home", screenId: "home", boxes: [box(300, 300, 38, 38), box(300, 350, 38, 38)] }]);
});

test("the audit of a plain app measures each part's look from its screen picture and writes the items", { skip: NO_SKILL_DEPS, timeout: 120_000 }, async () => {
  const { chromium } = await import("playwright");
  const { writeAudit } = await tool("cleanup.mjs");
  const { jobOf } = await tool("components.mjs");
  const canvasDir = path.join(scratch("audit"), "design-canvas");
  mkdirSync(path.join(canvasDir, "shots", "home"), { recursive: true });
  mkdirSync(path.join(canvasDir, "generated"), { recursive: true });
  const browser = await chromium.launch();
  try {
    /* A screen: two round grey buttons drawn by two classes, a third by a one-off class, and a dark pill that is none of them. */
    const page = await browser.newPage({ viewport: { width: 200, height: 100 }, deviceScaleFactor: 2 });
    const dot = (x, y, w, h, color, radius = 19) => `<div style="position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px;background:${color};border-radius:${radius}px"></div>`;
    await page.setContent(`<body style="margin:0;background:#fff">${dot(10, 10, 38, 38, "#ddd")}${dot(60, 10, 38, 38, "#ddd")}${dot(110, 10, 38, 38, "#ddd")}${dot(10, 60, 80, 30, "#123", 6)}</body>`);
    writeFileSync(path.join(canvasDir, "shots", "home", "home.png"), await page.screenshot());
    await page.close();
    const from = (x, y, w, h) => ({ canvas: "home", file: "home.png", box: box(x, y, w, h) });
    const plan = {
      specimen: "cuts",
      sets: [
        planSet("round", "Round button", "button", { group: "Buttons", variants: [{ id: "default", label: "Default", screens: ["home/home"], from: from(10, 10, 38, 38), size: { w: 38, h: 38 } }] }),
        planSet("gh", "Delete last digit button", "button", { group: "Buttons", variants: [{ id: "default", label: "Default", screens: ["home/home"], from: from(60, 10, 38, 38), size: { w: 38, h: 38 } }] }),
        planSet("pill", "Pill", "pill or badge", { group: "Badges", variants: [{ id: "default", label: "Default", screens: ["home/home"], from: from(10, 60, 80, 30), size: { w: 80, h: 30 } }] }),
      ],
    };
    writeFileSync(path.join(canvasDir, "generated", "system-plan.json"), JSON.stringify(plan));
    const drew = { ".round": { file: "index.html", root: "button", boxes: [box(10, 10, 38, 38)] }, ".gh": { file: "index.html", root: "button", boxes: [box(60, 10, 38, 38)] }, ".sx": { file: "index.html", root: "button", boxes: [box(110, 10, 38, 38)] }, ".pill": { file: "index.html", root: "span", boxes: [box(10, 60, 80, 30)] } };
    /* A capture's raw buttons that look like no part: on a plain app they are no item (never "share one look"). */
    const copies = { button: [{ ...box(10, 60, 80, 30), by: ".card", look: "rgb(17, 34, 51)|rgb(255, 255, 255)|0px none|6px|14px 400|30px|0px 0px|" }] };
    writeFileSync(path.join(canvasDir, "shots", "home", "manifest.json"), JSON.stringify({ shots: [{ screenId: "home", file: "home.png", scale: 2, drew, copies }] }));
    const system = manifestOf(plan);
    const index = { components: { "index.html": { exports: [".round", ".gh", ".sx", ".pill"], importers: 3, imports: [] } } };
    const result = await writeAudit({ canvasDir, index, system, shared: {}, jobOf, browser });
    const titles = result.items.map((one) => `${one.kind}: ${one.title}`);
    assert.deepEqual(titles, ["copies: 1 hand-drawn button looks like Round button · Default", "alike: Round button and Delete last digit button look and work alike"]);
    const written = JSON.parse(readFileSync(path.join(canvasDir, "generated", "cleanup.json"), "utf8"));
    assert.equal(written.items.length, 2);
    assert.ok(written.items[0].pictures.some((one) => one.src.startsWith("_cleanup/")), "the hand-drawn one is cut out of its screen");
  } finally {
    await browser.close();
  }
});

test("an item the audit no longer finds stays on the Cleanup tab, marked fixed with its last pictures, while a note on it waits for Approve", { skip: NO_SKILL_DEPS, timeout: 60_000 }, async () => {
  const { chromium } = await import("playwright");
  const { writeAudit } = await tool("cleanup.mjs");
  const { jobOf } = await tool("components.mjs");
  const canvasDir = path.join(scratch("held"), "design-canvas");
  for (const dir of ["generated", "comments", path.join("shots", "_cleanup"), path.join("shots", "home")]) mkdirSync(path.join(canvasDir, dir), { recursive: true });
  writeFileSync(path.join(canvasDir, "shots", "home", "manifest.json"), JSON.stringify({ shots: [] }));
  /* The last audit offered the Done button; the agent fixed it, so this audit finds nothing. */
  const done = { id: "copies-c700a6cdb8", kind: "copies", title: "Done button looks like Sheet text button", suggestion: "Replace it with Sheet text button", pictures: [{ src: "_cleanup/copies-c700a6cdb8-0.png", w: 40, h: 20, caption: "home" }], screens: [{ canvas: "home", screenId: "home", boxes: [box(1, 2, 40, 20)] }], files: ["src/pocket.html"] };
  writeFileSync(path.join(canvasDir, "generated", "cleanup.json"), JSON.stringify({ items: [done] }));
  writeFileSync(path.join(canvasDir, "shots", "_cleanup", "copies-c700a6cdb8-0.png"), "png");
  const note = (extra = {}) => ({ id: "c5", screenId: "cleanup:copies-c700a6cdb8", note: "Use the text button", createdAt: "2026-11-14T00:00:00Z", consumedAt: "2026-11-14T01:00:00Z", ...extra });
  const comments = (list) => writeFileSync(path.join(canvasDir, "comments", "design-system.json"), JSON.stringify({ comments: list }));
  const browser = await chromium.launch();
  try {
    const audit = () => writeAudit({ canvasDir, index: { components: {} }, system: { sets: [] }, shared: {}, jobOf, browser });
    comments([note()]);
    const held = await audit();
    assert.deepEqual(held.items.map((one) => [one.id, one.fixed, one.suggestion]), [["copies-c700a6cdb8", true, "Fixed, waiting for the note on it to be approved"]]);
    assert.deepEqual(held.items[0].pictures, done.pictures, "its last pictures");
    assert.ok(readFileSync(path.join(canvasDir, "shots", "_cleanup", "copies-c700a6cdb8-0.png")), "and their files");
    /* The check reads the note as sitting on the Cleanup tab, which holds its card until it is approved. */
    const { planPins } = await tool("comment-integrity.mjs");
    assert.deepEqual(planPins({ comments: [note()], declared: new Map(), successors: {} }).refused, [], "no frame is missing: the note's item is on the Cleanup tab");
    /* An item the last audit had already dropped comes back from the note's own record. */
    writeFileSync(path.join(canvasDir, "generated", "cleanup.json"), JSON.stringify({ items: [] }));
    comments([note({ label: "Done button looks like Sheet text button", route: "src/pocket.html" })]);
    const back = await audit();
    assert.deepEqual(back.items.map((one) => [one.id, one.kind, one.title, one.fixed, one.files]), [["copies-c700a6cdb8", "copies", "Done button looks like Sheet text button", true, ["src/pocket.html"]]]);
    /* A like is no note; once the note is approved (deleted), the item leaves at the next audit. */
    comments([note({ kind: "like" })]);
    assert.deepEqual((await audit()).items, []);
  } finally {
    await browser.close();
  }
});

test("a comment drawn and saved on a Cleanup item, and on a Design System sheet, is drawn there: its box and its pin", { skip: NO_SKILL_DEPS, timeout: 180_000 }, async () => {
  const { chromium } = await import("playwright");
  const { sampleProject, startCanvas } = await tool("design-ref/current.mjs");
  const { createServer } = await import("node:net");
  const port = await new Promise((done) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port: free } = probe.address();
      probe.close(() => done(free));
    });
  });
  const project = sampleProject();
  /* The sample's setup cleanup (tool/design-ref/cleanup-sample/), served by the real server from the project. */
  const sample = path.join(TOOL, "design-ref", "cleanup-sample");
  mkdirSync(path.join(project.canvasDir, "generated"), { recursive: true });
  mkdirSync(path.join(project.canvasDir, "shots", "_cleanup"), { recursive: true });
  writeFileSync(path.join(project.canvasDir, "generated", "cleanup.json"), readFileSync(path.join(sample, "cleanup.json")));
  for (const name of ["copies-sample-0.png", "copies-sample-1.png"]) writeFileSync(path.join(project.canvasDir, "shots", "_cleanup", name), readFileSync(path.join(sample, name)));
  const canvas = await startCanvas({ port, project });
  const browser = await chromium.launch();
  try {
    let page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    await page.goto(`${canvas.base}/design-canvas/design-system`);
    await page.waitForSelector("[data-canvas-toolbar]");
    const tabTo = (label) => page.locator("[data-canvas-toolbar] button", { hasText: new RegExp(`^${label}`) }).click();
    /** Draws a box on `target`, writes a note and saves it; returns the pins drawn inside `home`. */
    const comment = async (target, home, words) => {
      /* Comment mode stays on after a save: pressed again it would turn off. */
      if ((await page.locator(".cursor-crosshair").count()) === 0) await page.locator("[data-canvas-toolbar] button", { hasText: "Comment" }).click();
      const box = await target.boundingBox();
      await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.6, { steps: 8 });
      await page.mouse.up();
      await page.locator("textarea").last().fill(words);
      await page.locator("button", { hasText: /^Save$/ }).last().click();
      await page.waitForSelector(`${home} [data-canvas-pin]`, { timeout: 10_000 });
      return page.evaluate((selector) => {
        const pin = document.querySelector(`${selector} [data-canvas-pin]`);
        const outline = pin?.parentElement?.querySelector(":scope > [data-canvas-outline-clip] > [data-canvas-outline-tone]");
        return { pins: document.querySelectorAll(`${selector} [data-canvas-pin]`).length, outlined: Boolean(outline && outline !== pin && outline.style.width.endsWith("%")) };
      }, home);
    };
    await tabTo("Cleanup");
    await page.waitForSelector("[data-canvas-cleanup-card]", { state: "attached" });
    const item = await page.locator("[data-canvas-cleanup-card]").first().getAttribute("data-canvas-cleanup-card");
    const onItem = await comment(page.locator(`[data-canvas-cleanup-card="${item}"]`), `[data-canvas-cleanup-card="${item}"]`, "Use the shared part here");
    assert.deepEqual(onItem, { pins: 1, outlined: true }, "the Cleanup item carries its box and its pin");
    /* A fresh page on the Design System tab, its parts at rest: a new browser tab, since a reload of the same one comes back
       to the tab and place it left. */
    await page.close();
    page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    await page.goto(`${canvas.base}/design-canvas/design-system`);
    await page.waitForSelector("[data-canvas-system-set]", { state: "attached" });
    await page.waitForTimeout(1500);
    const set = await page.locator("[data-canvas-system-set]").first().getAttribute("data-canvas-system-set");
    const onSheet = await comment(page.locator(`[data-canvas-system-set="${set}"] [data-canvas-system-sheet]`).first(), `[data-canvas-system-set="${set}"]`, "Tighter padding");
    assert.equal(onSheet.pins, 1, "the sheet carries its pin");
    assert.equal(onSheet.outlined, true, "and its box");
  } finally {
    await browser.close();
    await canvas.close();
    project.remove();
  }
});

/* ------------------------------------------------------------------ the capture names a plain part by its class */

test("on a plain page the capture records how each box is built: its tag, its parent and the base class beside it", { skip: NO_SKILL_DEPS, timeout: 60_000 }, async () => {
  const { chromium } = await import("playwright");
  const { drawnPartNames, drawnParts } = await tool("drawn-parts.mjs");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 400, height: 400 } });
    await page.setContent(
      "<style>.story{position:absolute;left:0;top:0;width:200px;height:100px}.s-goal{background:#123}.tr{position:absolute;left:0;top:150px;display:flex;width:300px;height:6px}.p{background:#fff;fill:#0a0}.f{background:#999}</style>" +
        '<div class="story s-goal" role="dialog" aria-label="Review">You saved</div>' +
        '<div class="tr"><i class="p" style="display:block;width:200px;height:6px"></i><i class="f" style="display:block;width:100px;height:6px"></i></div>' +
        '<svg style="position:absolute;left:0;top:200px" width="60" height="60"><circle class="p" cx="30" cy="30" r="28"></circle></svg>',
    );
    const index = { components: { "index.html": { exports: [".s-goal", ".p", ".f"], importers: 2 } } };
    const measured = await drawnParts(page, drawnPartNames(index, { sets: [] }), { origin: { x: 0, y: 0 }, picture: { w: 400, h: 400 }, stack: { kind: "plain", ownerReader: "dom" } });
    assert.ok(measured, "the plain page is read");
    assert.ok(measured.copies, "its raw controls are kept before any Design System exists");
    const shapes = (cls) => (measured.drew[cls]?.shapes ?? []).map(({ i, ub, ...one }) => ({ ...one, n: i.length, ...(ub ? { ub } : {}) }));
    assert.deepEqual(shapes(".s-goal"), [{ t: "div[role=dialog]", w: "story", n: 1 }], "its tag and role, and the base class beside it");
    assert.deepEqual(
      shapes(".p").map(({ t, u, ub }) => ({ t, u, ub })),
      [
        { t: "i", u: ".tr", ub: box(0, 150, 300, 6) },
        { t: "circle", u: "svg", ub: box(0, 200, 60, 60) },
      ],
      "one class built two ways, each with its parent and the parent's box",
    );
  } finally {
    await browser.close();
  }
});

test("on a plain app each set is found by its own class, with the job its plan gives it; a Next manifest reads as before", async () => {
  const { drawnPartNames } = await tool("drawn-parts.mjs");
  const index = { components: { "src/app.html": { exports: [".key", ".row", ".sp-x"], importers: 3 }, "components/ui/button.tsx": { exports: ["Button"], importers: 4 } } };
  const set = (id, name, source, extra = {}) => ({ id, name, source, blocks: [{ cells: { "variants/default/default": { look: "rgb(1, 1, 1)|x|y|z|14px 400|32px|0|" } } }], ...extra });
  const names = drawnPartNames(index, {
    sets: [set("key", "Keypad key", "src/app.html", { part: ".key", job: "button" }), set("row", "Row in All your money card", "src/app.html", { part: ".row", job: "row" }), set("button", "Button", "components/ui/button.tsx")],
  });
  assert.deepEqual(names.parts[".key"], ["key"], "a class is its own set, not every set of the page it is written in");
  assert.deepEqual(names.parts[".row"], ["row"]);
  assert.equal(names.parts[".sp-x"], undefined, "a class with no set is no part");
  assert.equal(names.jobs.key, "button");
  assert.equal(names.jobs.row, "row", "the plan's job, not the last word of a name");
  /* A part made of other classes: its variants' classes find it, and its own class stays unknown to the page's reader. */
  const merged = drawnPartNames({ components: { "src/app.html": { exports: [".s-goal", ".s-sum"], importers: 3 } } }, { sets: [set("story", "Review", "src/app.html", { part: ".story", job: "dialog", classes: [".s-goal", ".s-sum"] })] });
  assert.deepEqual(merged.parts[".s-goal"], ["story"]);
  assert.ok(!merged.project.includes(".story"), "the reader keeps reading each variant's own class");
  const older = drawnPartNames(index, { sets: [set("key", "Keypad key", "src/app.html", { part: ".key", group: "Buttons" })] });
  assert.equal(older.jobs.key, "button", "a set photographed before its plan carried its job is read by its group");
  assert.deepEqual(names.parts.Button, ["button"]);
  assert.equal(names.jobs.button, "button");
  assert.ok(names.looks.key && names.looks.button);
  assert.equal(names.looks.row, undefined, "a row's look is its content");
});

test("a part kept as photographed takes its plan's name, group and class again", async () => {
  const { keptWithPlan } = await tool("system-generate.mjs");
  const kept = { id: "sp-x", name: "Close button (sp-x)", group: "Buttons", source: "src/app.html", part: ".sp-x", stamp: "s", code: "c", blocks: [{ id: "variants", rows: [{ id: "default", label: "Default", screens: 2 }], cells: {} }] };
  const plan = { id: "sp-x", name: "Close button in Add spending", group: "Buttons", source: "src/app.html", part: ".sp-x", job: "button", variants: [{ id: "default", label: "Default", screens: ["a", "b"] }] };
  const out = keptWithPlan(kept, plan);
  assert.equal(out.name, "Close button in Add spending");
  assert.equal(out.job, "button");
  assert.equal(out.stamp, "s", "its pictures and stamps stay");
  assert.deepEqual(out.blocks, kept.blocks);
  /* A Next set keeps exactly what it had. */
  const next = { id: "button", name: "Button", group: "Buttons", source: "components/ui/button.tsx", blocks: [] };
  assert.deepEqual(keptWithPlan(next, { id: "button", name: "Button", group: "Buttons", source: "components/ui/button.tsx", variants: [] }), next);
});

/* ------------------------------------------------------------------ one request builds the Design System from records it can use */

test("a snap asked for the Design System of a plain app captures first when the frames record less than it is built from", async () => {
  const { plainRecordsStale } = await tool("snap.mjs");
  const canvasDir = path.join(scratch("stale"), "design-canvas");
  mkdirSync(path.join(canvasDir, "shots", "home"), { recursive: true });
  mkdirSync(path.join(canvasDir, "shots", "_system"), { recursive: true });
  const write = (shots) => writeFileSync(path.join(canvasDir, "shots", "home", "manifest.json"), JSON.stringify({ shots }));
  const shaped = { screenId: "a", drew: { ".key": { boxes: [box(0, 0, 10, 10)], shapes: [{ t: "button", i: [0] }] } } };
  const older = { screenId: "b", drew: { ".key": { boxes: [box(0, 0, 10, 10)] } } };
  const none = { screenId: "c" };
  write([shaped, older, none]);
  assert.equal(plainRecordsStale(canvasDir), 2, "a frame recorded before shapes, and one recording nothing");
  write([shaped]);
  assert.equal(plainRecordsStale(canvasDir), 0);
  /* Recorded when the stylesheet index knew other parts (`.btn` was none, it is one now): read again too. */
  const { knownOf } = await tool("drawn-parts.mjs");
  const before = knownOf({ files: [".key", ".row"] });
  const now = knownOf({ files: [".btn", ".key", ".row"] });
  assert.notEqual(before, now);
  assert.equal(knownOf({ files: [".row", ".key"] }), before, "the order the index lists them in says nothing");
  write([{ ...shaped, known: before }]);
  assert.equal(plainRecordsStale(canvasDir, now), 1);
  assert.equal(plainRecordsStale(canvasDir, before), 0);
  const source = readFileSync(path.join(TOOL, "snap.mjs"), "utf8");
  /* The order: captured first, then the sets written and photographed, then the parts put in place, then the canvases checked. */
  const start = source.indexOf("firstPass.set(canvas.slug, capture);");
  let at = start;
  const order = ["firstPass.set(canvas.slug, capture);", "await writeSets();", "systemRun = photographSystem();", '"--parts-in-place"', "await checkOne(canvas)"].map((one) => (at = source.indexOf(one, at)));
  assert.ok(order.every((one) => one >= 0), `the snap's order: ${order}`);
  assert.match(source, /const everything = has\("all"\) \|\| capturesFirst;/, "the explorer's cache stands in for no record a frame lacks");
});

test("a plain app's parts are put in place in every frame from what it recorded: a class's own boxes, a variant's, a bar's parent", async () => {
  const { plainPartsInPlace } = await tool("system-generate.mjs");
  const canvasDir = path.join(scratch("in-place"), "design-canvas");
  mkdirSync(path.join(canvasDir, "shots", "home"), { recursive: true });
  mkdirSync(path.join(canvasDir, "generated"), { recursive: true });
  const variant = { id: "default", label: "Default", screens: [] };
  writeFileSync(
    path.join(canvasDir, "generated", "system-plan.json"),
    JSON.stringify({
      specimen: "cuts",
      sets: [
        { id: "key", name: "Keypad key", group: "Buttons", source: "index.html", part: ".key", job: "button", variants: [variant] },
        { id: "story", name: "Review", group: "Dialogs and sheets", source: "index.html", part: ".story", job: "dialog", classes: [".s-goal"], variants: [variant] },
        { id: "tr", name: "This month bar", group: "Indicators", source: "index.html", part: ".tr", job: "indicator", classes: [".p", ".o"], variants: [variant] },
        { id: "p", name: "Ring indicator", group: "Indicators", source: "index.html", part: ".p", job: "indicator", form: "circle", variants: [variant] },
      ],
    }),
  );
  const bar = box(0, 100, 300, 6);
  const shot = {
    screenId: "home",
    drew: {
      ".key": { boxes: [box(0, 0, 80, 50)], shapes: [{ t: "button", u: ".kp", i: [0] }] },
      ".s-goal": { boxes: [box(0, 0, 402, 874)], shapes: [{ t: "div[role=dialog]", u: "body", w: "story", i: [0] }] },
      ".p": { boxes: [box(0, 100, 200, 6), box(0, 300, 60, 60)], shapes: [{ t: "i", u: ".tr", ub: bar, i: [0] }, { t: "circle", u: "svg", i: [1] }] },
      ".o": { boxes: [box(200, 100, 100, 6), box(30, 500, 9, 9)], shapes: [{ t: "i", u: ".tr", ub: bar, i: [0] }, { t: "i", u: ".tip", i: [1] }] },
    },
  };
  writeFileSync(path.join(canvasDir, "shots", "home", "manifest.json"), JSON.stringify({ shots: [shot] }));
  assert.equal(plainPartsInPlace(canvasDir), 1);
  const [written] = JSON.parse(readFileSync(path.join(canvasDir, "shots", "home", "manifest.json"), "utf8")).shots;
  assert.deepEqual(written.parts, {
    key: [box(0, 0, 80, 50)],
    story: [box(0, 0, 402, 874)],
    tr: [bar],
    p: [box(0, 300, 60, 60)],
  });
});

/* ------------------------------------------------------------------ a shared button that paints only through its variants */

const BUTTONS_CSS = `:root { --accent: #2E6E72; --on-accent: #F6FBFA; --surface: #F9FBFA; --fg: #1F2829; --line: #DCE3E2; }
.btn { border-radius: 16px; padding: 15px 20px; font-weight: 600; text-align: center; }
.btn.primary { background: var(--accent); color: var(--on-accent); }
.btn.quiet { background: var(--surface); color: var(--fg); box-shadow: inset 0 0 0 1px var(--line); }
.btn.small { padding: 10px 14px; border-radius: 12px; font-size: 14px; }
.btn:active { opacity: 0.75; }
.tint { color: var(--accent); font-weight: 500; }
.tint.danger-t { color: #B04A3C; }
.tab { padding: 4px; color: #333; }
.note { color: #666; }
.save-btn { display: block; width: 100%; border-radius: 14px; padding: 14px 20px; font-weight: 600; background: #2F7074; color: #F6FBFA; }
.copy-btn { border-radius: 10px; padding: 9px 16px; font-size: 14px; font-weight: 600; background: var(--surface); color: var(--fg); box-shadow: inset 0 0 0 1px #D9E1E0; }
.set-btn { border-radius: 14px; padding: 11px 13px; font-size: 14px; font-weight: 600; background: #F8FAF9; color: var(--fg); box-shadow: inset 0 0 0 1px var(--line); }
.done-btn { color: #2D6C70; font-weight: 600; font-size: 16px; padding: 2px 0; }
.inc { height: 60px; padding: 0 20px 0 15px; border-radius: 999px; background: var(--accent); color: var(--on-accent); }
.round { width: 38px; height: 38px; border-radius: 50%; background: #fff; color: var(--fg); }
.sp-x { width: 32px; height: 32px; border-radius: 50%; background: rgba(0, 0, 0, 0.06); color: #687878; }
`;
const BUTTONS_PAGE = `<!doctype html><html><head><style>${BUTTONS_CSS}</style></head><body>
<div class="tabs" role="tablist"><button class="tab" role="tab">Budget</button></div>
<button class="btn primary">Save</button><button class="btn quiet">Cancel</button><button class="btn quiet small">Copy</button>
<button class="tint">Edit</button><button class="tint danger-t">Remove</button><span class="note">Saved</span>
<button class="save-btn">Save</button><button class="copy-btn">Copy backup</button><button class="set-btn">Set</button><button class="done-btn">Done</button>
<button class="inc">Spend</button><button class="round">x</button><button class="sp-x">x</button>
</body></html>`;

test("a base class paints through its variants, and a button's text color is its paint: both are parts", async () => {
  const { readCssIndex } = await tool("lang/css.mjs");
  const { sourceIndex } = await tool("platforms/web-plain.mjs");
  const root = scratch("paints");
  writeFileSync(path.join(root, "index.html"), BUTTONS_PAGE);
  const { classes } = readCssIndex(root);
  assert.equal(classes.btn.paints, true, ".btn.primary paints, so .btn does");
  assert.equal(classes.tint.paints, true, "a button whose look is its text color");
  assert.equal(classes["done-btn"].paints, true);
  assert.equal(classes.tab.paints, false, "a tab's text color is type, not a part of its own (its job is tabs)");
  assert.equal(classes.note.paints, false, "text color on no button is type");
  const source = sourceIndex(root, {});
  const exports = source.components["index.html"].exports;
  for (const name of [".btn", ".tint", ".done-btn", ".save-btn"]) assert.ok(exports.includes(name), name);
  for (const name of [".tab", ".note"]) assert.ok(!exports.includes(name), name);
});

test("a class that draws a part's variant again, within small differences of corners, padding and color, is a hand-drawn copy; nothing else is", async () => {
  const { classStyles } = await tool("lang/css-look.mjs");
  const { plainItems } = await tool("cleanup.mjs");
  const styles = classStyles([{ file: "index.html", text: BUTTONS_CSS }]);
  const set = (part, name, extra = {}) => planSet(part.slice(1), name, "button", { group: "Buttons", part, ...extra });
  const plan = {
    specimen: "cuts",
    sets: [
      set(".btn", "Button", { variants: [{ id: "primary", label: "Primary", screens: ["home/home"] }, { id: "quiet", label: "Quiet", screens: ["home/home"] }] }),
      set(".tint", "Text button"),
      set(".save-btn", "Save button"),
      set(".copy-btn", "Copy backup button"),
      set(".set-btn", "Set button"),
      set(".done-btn", "Done button"),
      set(".inc", "Spend button"),
      set(".round", "Round button"),
      set(".sp-x", "Close button"),
    ],
  };
  const shots = shotsOf({ ".save-btn": { root: "button", boxes: [box(0, 0, 362, 52)] } });
  const items = plainItems({ plan, system: manifestOf(plan), shots, looks: {}, copyLooks: {}, styles });
  assert.deepEqual(
    items.map((one) => `${one.kind}: ${one.title} | ${one.suggestion}`),
    [
      "copies: Save button looks like Button, primary | Replace it with Button, primary",
      "copies: Copy backup button looks like Button, quiet, small | Replace it with Button, quiet, small",
      "copies: Set button looks like Button, quiet, small | Replace it with Button, quiet, small",
      "copies: Done button looks like Text button | Replace it with Text button",
    ],
  );
  assert.deepEqual(items[0].screens, [{ canvas: "home", screenId: "home", boxes: [box(0, 0, 362, 52)] }]);
  assert.equal(items[0].confidence, undefined, "read from the stylesheet, not guessed from a picture");
});

/* ------------------------------------------------------------------ the Design System check says what it checked */

test("the Design System check counts the parts and pictures it checked; a canvas's check counts its frames as before", async () => {
  const { checkedLine } = await tool("check-canvas.mjs");
  assert.equal(checkedLine({ slug: "design-system", system: true, frames: 0, cards: [{ cells: 3 }, { cells: 1 }], seconds: 1.5 }), "2 part(s) and 4 picture(s) checked on design-system in 1.5s");
  assert.equal(checkedLine({ slug: "home", system: false, frames: 242, cards: [], seconds: 38.2 }), "242 frame(s) checked on home in 38.2s");
});

/* ------------------------------------------------------------------ "Where it's used" for an item about parts */

test("a Cleanup item that names where its parts are drawn is shown there; one that does not falls back to its parts' uses", { skip: NO_SKILL_DEPS }, async () => {
  const esbuild = (await import(pathToFileURL(path.join(SKILL, "node_modules", "esbuild", "lib", "main.js")).href)).default;
  const dir = scratch("route");
  const file = path.join(dir, "shots-route.mjs");
  await esbuild.build({ entryPoints: [path.join(SKILL, "core", "shots-route.ts")], bundle: true, format: "esm", platform: "node", outfile: file, logLevel: "silent", packages: "external" });
  const { cleanupUses } = await import(pathToFileURL(file).href);
  const canvas = { slug: "home", title: "Home", labels: new Map([["home", "Home"]]), shots: [{ screenId: "home", hash: "h", w: 390, h: 844, file: "home.webp" }] };
  const items = [
    { id: "a", kind: "alike", pictures: [{ set: "p" }], screens: [{ canvas: "home", screenId: "home", boxes: [box(0, 0, 200, 6)] }] },
    { id: "b", kind: "alike", pictures: [{ set: "q" }], screens: [] },
  ];
  const uses = cleanupUses(items, [canvas], { q: [{ canvas: "home", screenId: "home", boxes: [box(1, 1, 2, 2)] }] });
  assert.deepEqual(uses.a[0].boxes, [box(0, 0, 200, 6)]);
  assert.deepEqual(uses.b[0].boxes, [box(1, 1, 2, 2)], "a Next item reads its parts' uses as before");
});
