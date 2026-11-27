/**
 * A Svelte app's Design System and Cleanup, from what its pages carry (Svelte keeps no props a page can read):
 *
 *   - the Svelte owner reader's `handed` reads an instance's root element: its modifier classes and the states it shows, as
 *     switches named in plain words (tool/owners/svelte.js)
 *   - a part's variant cut from a screen keeps the look its instance was measured with on the live page (`l` on each hand-over,
 *     drawn-parts.mjs), as `from.look` in the plan (system-generate.mjs `partVariants`); a plain app's class parts keep their own
 *     look path and get none
 *   - the Design System capture writes that look on the cut cell (system-capture.mjs), which the Cleanup's look-alike check
 *     compares; a cut with none stays as before
 *
 *   node --test tool/tests/svelte-parts.test.mjs
 *
 * WEB_SVELTE_SKILL names another copy of the skill to read the same files from (to see the defects on a copy without the fixes).
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

import { NO_SKILL_DEPS, SKILL } from "./skill-tools.mjs";

const UNDER_TEST = process.env.WEB_SVELTE_SKILL ? path.resolve(process.env.WEB_SVELTE_SKILL) : SKILL;
const load = (rel) => import(pathToFileURL(path.join(UNDER_TEST, rel)).href);

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "svelte-parts-")));
  made.push(dir);
  return dir;
};

/** A tool run against `root`, killed past `limit` ms: `{ code, text }`. */
const runTool = (args, root, limit) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, [...args, "--project", root], { env: { ...process.env, CANVAS_ANSWERS_FILE: path.join(root, "answers.json") } });
    let text = "";
    child.stdout.on("data", (chunk) => (text += chunk));
    child.stderr.on("data", (chunk) => (text += chunk));
    child.on("close", (code) => resolve({ code, text }));
    setTimeout(() => child.kill("SIGKILL"), limit).unref();
  });

/** An element as the reader sees it: its classes, attributes and words. */
const element = (classes, attributes = {}, words = "", disabled = false) => ({
  classList: classes.split(/\s+/).filter(Boolean),
  getAttribute: (name) => attributes[name] ?? null,
  textContent: words,
  disabled,
});

test("the Svelte reader hands an instance's modifier classes and states as switches named in plain words", async () => {
  const svelteOwners = (await load("tool/owners/svelte.js")).default;
  const had = globalThis.document;
  /* The page's stylesheets: `.btn.primary` is styled together, `.card--featured` extends its base, `.px-4` is a utility. */
  globalThis.document = { styleSheets: [{ cssRules: [{ selectorText: ".btn" }, { selectorText: ".btn.primary:hover, .btn.danger" }, { selectorText: ".px-4" }, { cssRules: [{ selectorText: ".chip" }] }] }] };
  try {
    const reader = svelteOwners({ project: new Set(["Button"]), builtName: (name) => name });
    assert.ok(reader.handed({ file: "Button.svelte" }, element("btn primary", {}, " Add  expense ")), "an element is read");
    assert.deepEqual(reader.handed({}, element("btn primary", {}, " Add  expense ")), { p: { primary: true }, c: ["Add expense"] });
    assert.deepEqual(reader.handed({}, element("btn svelte-1abc23", {}, "Cancel")).p, {}, "a scoped-style hash is no variant");
    assert.deepEqual(reader.handed({}, element("btn px-4 shadow", {}, "Cancel")).p, {}, "classes no rule pairs with it are no variant");
    assert.deepEqual(reader.handed({}, element("card card--featured", {}, "")).p, { featured: true }, "a BEM modifier, by its own word");
    assert.deepEqual(reader.handed({}, element("chip", { "aria-pressed": "true" }, "Spending")).p, { pressed: true });
    assert.deepEqual(reader.handed({}, element("chip", { "aria-pressed": "false" }, "Bills")).p, {}, "a chip at rest");
    assert.deepEqual(reader.handed({}, element("btn", {}, "Sync with bank", true)).p, { disabled: true });
    assert.equal(reader.handed({}, null), null, "no element, nothing handed");
  } finally {
    globalThis.document = had;
  }
});

test("a part's variant keeps the look its instance was measured with, for the cut; a plain app's class part gets none", async () => {
  const { partVariants } = await load("tool/system-generate.mjs");
  const frame = { w: 1440 };
  const pictures = new Map([["home/home", { canvas: "home", file: "home.webp", frame }]]);
  const rest = "rgb(237, 241, 244)|rgb(29, 36, 51)|0px none rgb(29, 36, 51)|999px|15px 500|34px|6px 14px|15px 500";
  const primary = "rgb(47, 111, 94)|rgb(255, 255, 255)|1px solid rgb(47, 111, 94)|10px|15px 600|44px|10px 16px|15px 600";
  const button = partVariants(
    {
      part: "Button",
      screens: new Set(["home/home"]),
      pictures,
      handed: [
        { name: "Button", screen: "home/home", p: { primary: true }, c: ["Add expense"], n: 1, b: { x: 0, y: 0, w: 127, h: 43 }, l: primary, frame },
        { name: "Button", screen: "home/home", c: ["Cancel"], n: 1, b: { x: 0, y: 60, w: 84, h: 43 }, l: rest, frame },
      ],
    },
    { declared: { variant: {}, disabled: {} }, job: "button" },
  );
  assert.deepEqual(button.map((one) => one.label).sort(), ["Default", "Primary"], "the Svelte button's two variants");
  assert.equal(button.find((one) => one.label === "Primary").from.look, primary, "measured on its instance");
  assert.equal(button.find((one) => one.label === "Default").from.look, rest);
  const plain = partVariants({ part: ".btn", screens: new Set(["home/home"]), pictures, handed: [{ name: ".btn", screen: "home/home", c: ["Cancel"], n: 1, b: { x: 0, y: 60, w: 84, h: 43 }, l: rest, frame }] }, { job: "button" });
  assert.equal(Object.hasOwn(plain[0].from, "look"), false, "a plain app's class part keeps its own look path");
  const unmeasured = partVariants({ part: "Chip", screens: new Set(["home/home"]), pictures, handed: [{ name: "Chip", screen: "home/home", c: ["Bills"], n: 1, b: { x: 0, y: 0, w: 60, h: 33 }, frame }] }, { job: "pill or badge" });
  assert.equal(Object.hasOwn(unmeasured[0].from, "look"), false, "an instance recorded before looks were measured: no look");
});

test("a cut cell carries the look its variant was measured with; a cut with none stays as before", { skip: NO_SKILL_DEPS, timeout: 120_000 }, async () => {
  const root = scratch();
  const canvasDir = path.join(root, "design-canvas");
  for (const one of ["project", "generated", "shots/home"]) mkdirSync(path.join(canvasDir, one), { recursive: true });
  writeFileSync(path.join(root, "index.html"), "<!doctype html><title>Parts</title>\n");
  writeFileSync(path.join(canvasDir, "settings.json"), JSON.stringify({ appUrl: "http://127.0.0.1:9" }));
  writeFileSync(path.join(canvasDir, "project", "flows.ts"), 'export const CANVASES = { home: { title: "Home", viewport: { w: 400, h: 200 }, flows: [{ id: "main", title: "Main", screens: [{ id: "home", title: "Home", route: "/" }] }] } };\n');
  /* The screen's picture: two rounded marks, the parts the cuts are taken from. */
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 400, height: 200 } });
    await page.setContent('<body style="margin:0;background:#fff"><div style="position:absolute;left:10px;top:10px;width:80px;height:34px;border-radius:17px;background:#edf1f4"></div><div style="position:absolute;left:110px;top:10px;width:70px;height:34px;border-radius:17px;background:#1d2433"></div></body>');
    writeFileSync(path.join(canvasDir, "shots", "home", "home.png"), await page.screenshot());
  } finally {
    await browser.close();
  }
  writeFileSync(path.join(canvasDir, "shots", "home", "manifest.json"), JSON.stringify({ shots: [{ screenId: "home", url: "/", file: "home.png", w: 400, h: 200 }] }));
  const look = "rgb(237, 241, 244)|rgb(29, 36, 51)|0px none rgb(29, 36, 51)|999px|15px 500|34px|6px 14px|15px 500";
  const variant = (box, extra = {}) => ({ id: "default", label: "Default", screens: ["home/home"], replay: false, size: { w: box.w, h: box.h }, from: { canvas: "home", file: "home.png", box, ...extra } });
  writeFileSync(
    path.join(canvasDir, "generated", "system-plan.json"),
    JSON.stringify({
      specimen: "cuts",
      sets: [
        { id: "chip", name: "Chip", group: "Badges", source: "src/Chip.svelte", columns: ["default"], variants: [variant({ x: 10, y: 10, w: 80, h: 34 }, { look })] },
        { id: "pill", name: "Pill", group: "Badges", source: "src/Pill.svelte", columns: ["default"], variants: [variant({ x: 110, y: 10, w: 70, h: 34 })] },
      ],
    }),
  );
  const run = await runTool([path.join(UNDER_TEST, "tool", "system-capture.mjs"), "--lanes", "1"], root, 100_000);
  assert.equal(run.code, 0, run.text);
  const manifest = JSON.parse(readFileSync(path.join(canvasDir, "shots", "_system", "manifest.json"), "utf8"));
  const cell = (id) => manifest.sets.find((one) => one.id === id).blocks[0].cells["variants/default/default"];
  assert.equal(cell("chip").from, "home/home.png", "cut from its screen");
  assert.equal(cell("chip").look, look, "the look its instance was measured with");
  assert.equal(cell("pill").from, "home/home.png");
  assert.equal(Object.hasOwn(cell("pill"), "look"), false, "a cut with no recorded look has none, as before");
});
