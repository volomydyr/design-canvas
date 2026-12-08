/**
 * The craft check in a real browser (craft-check.mjs `checkFrames`, `--url`, `--frames`): pages served from this test, opened at a
 * phone's size, measured as drawn. Starts Chromium; run it through heavy.sh.
 *
 *   node --test tool/tests/craft-check.browser.test.mjs
 *
 * What these tests prove:
 *   - A page with one of each fault: the broken things are refused by element (words cut off with no ellipsis, a table past the
 *     screen's edge, an emoji button, a picture that did not load, a blank canvas); pale words, pale words on a gradient read from
 *     the pixels, 10 px text and a small button are notes; white words on a band painted by a sibling are neither.
 *   - Headers and rows whose left edges sit 4 px apart are noted as edges, read from the page as drawn.
 *   - A plain app (public/index.html) is read from its served folder on disk with nothing listening at its address.
 *   - With a folder for pictures, each page's first screenful and whole page are saved after it is measured, the whole page as
 *     tall as its content; when Impeccable is installed (the copy a tried project holds), its findings come back with the page's.
 *   - A look switch that leaves today's screen drawn is refused as a direction that did not apply; small type is a note.
 *   - A clean page passes, with its notes printed and nothing refused.
 *   - A look switched on through `window.__canvasApp.look` is what is measured; an app with no look switch is said in one line.
 *   - The command line: `--url` ends CRAFT FAIL (exit 1) or CRAFT PASS (exit 0); `--frames <in> <out>` writes the results as JSON.
 *   - Every page reads `navigator.webdriver` as false, as on the canvas's capture; `--url` inside a project with a canvas opens the
 *     page as that project's frames of the device (touch from its settings, its own origin from disk) and saves `<label>.png` and
 *     `<label>-full.png` with --shots.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import { existsSync } from "node:fs";
import { homedir } from "node:os";

import { checkFrames } from "../craft-check.mjs";
import { WORK } from "./explore-start-helpers.mjs";

/* Scratch folders under the tests' work folder, removed after. */
const tmpdir = () => {
  mkdirSync(WORK, { recursive: true });
  return WORK;
};

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const HEAD = `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>
body { margin: 0; font: 16px/1.4 Helvetica, Arial, sans-serif; color: #1d1d1f; background: #fff; }
button { min-width: 48px; min-height: 48px; font: inherit; }
</style></head><body>`;
const PAGES = {
  "/faults": `${HEAD}
<header style="position: relative; height: 64px">
  <div style="position: absolute; inset: 0; background: #2a1f5c"></div>
  <h1 style="position: relative; margin: 0; padding: 16px; font-size: 22px; color: #fff">Budget</h1>
</header>
<p class="low" style="color: #a0a0a0; margin: 8px 16px">Left this month</p>
<div style="margin: 8px 16px; background: linear-gradient(#ffffff, #eeeeee); padding: 8px"><span class="paid" style="color: #c4c4c4">Paid in full</span></div>
<button class="gear" aria-label="Settings" style="min-width: 0; min-height: 0; width: 32px; height: 32px; padding: 0">S</button>
<small class="hint" style="font-size: 10px; display: block; margin: 8px 16px">per week</small>
<div class="row" style="width: 150px; overflow: hidden; white-space: nowrap; margin: 8px 16px"><span class="name">Groceries and household things</span></div>
<div class="table" style="width: 460px; background: #f4f4f4; margin: 8px 0">Budget table</div>
<button class="add">🛒</button>
<img class="hero" src="/missing.png" style="display: block; width: 120px; height: 120px" alt="">
<canvas class="trend" width="300" height="150" style="display: block; width: 300px; height: 150px"></canvas>
</body></html>`,
  "/clean": `${HEAD}
<header style="background: #2a1f5c; color: #fff; padding: 16px"><h1 style="margin: 0; font-size: 22px">Budget</h1></header>
<main style="padding: 16px">
  <p style="color: #3a3a3c">Left this month</p>
  <p style="font-size: 32px; font-weight: 700; margin: 0">$1,215</p>
  <button style="background: #2a1f5c; color: #fff; border: 0; border-radius: 12px; padding: 0 16px">Spend</button>
  <div style="width: 150px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis">Groceries and household things</div>
</main>
</body></html>`,
  "/looks": `${HEAD}<main id="main"><p>Today's screen</p></main>
<script>window.__canvasApp = { look(name) { document.getElementById("main").innerHTML = name === "tiny" ? '<small style="font-size: 9px">tiny words</small>' : '<p>Fine words, set at sixteen pixels</p>'; } };</script>
</body></html>`,
  "/stays": `${HEAD}<main id="main">${Array.from({ length: 10 }, (_, k) => `<p>Category row ${k}</p>`).join("")}</main>
<script>window.__canvasApp = { look() {} };</script>
</body></html>`,
  "/no-switch": `${HEAD}<main><p>No look switch here</p></main></body></html>`,
  "/edges": `${HEAD}<main style="padding: 0 0 0 19px">
  <h2 style="margin: 16px 0 8px; font-size: 17px">Spending</h2>
  <div class="row" style="margin-left: 4px; width: 340px; padding: 12px; background: #f2f2f7">Groceries</div>
  <h2 style="margin: 16px 0 8px; font-size: 17px">Goals</h2>
  <div class="row" style="margin-left: 4px; width: 340px; padding: 12px; background: #f2f2f7">Holiday</div>
</main></body></html>`,
  "/tall": `${HEAD}<main style="padding: 16px">${Array.from({ length: 80 }, (_, k) => `<p>Entry ${k}</p>`).join("")}
  <div style="height: 120px; background: linear-gradient(90deg, #7c3aed, #c026d3); color: #fff; padding: 16px">Upgrade</div></main>
<nav style="position: fixed; left: 0; right: 0; bottom: 0; height: 56px; background: #1d1d1f; color: #fff">Tabs</nav>
</body></html>`,
};

let server;
let base;
const made = [];
before(async () => {
  server = createServer((request, response) => {
    const page = PAGES[new URL(request.url, "http://x").pathname];
    if (!page) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server?.close();
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const PHONE = { w: 402, h: 874 };
/* The tool as a child process, awaited: a blocking spawn would hold this process, and with it the server the pages come from. */
const runTool = (args) =>
  new Promise((done) => {
    const child = spawn(process.execPath, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    const timer = setTimeout(() => child.kill("SIGKILL"), 120_000);
    child.on("close", (status) => {
      clearTimeout(timer);
      done({ status, stdout, stderr });
    });
  });
const frame = (route, more = {}) => ({ id: route.slice(1), label: route, route, steps: [], viewport: PHONE, device: "phone", ...more });

test("a page with one of each fault: the broken things refused by element, the measured ones noted; white words on a band pass", async () => {
  const results = await checkFrames({ base, frames: [frame("/faults")] });
  const result = results.faults;
  assert.ok(!result.problem, result.problem);
  const rules = new Set(result.refusals.map((one) => one.rule));
  for (const rule of ["clipped", "empty", "wide", "emoji"]) assert.ok(rules.has(rule), `${rule}: ${result.refusals.map((one) => one.line).join("\n")}`);
  for (const rule of ["target", "contrast", "small"]) assert.ok(!rules.has(rule), `${rule} is a note`);
  assert.ok(result.notes.some((one) => /the words "Left this month" \(p\.low\) are 2\.\d+ to 1/.test(one)), "contrast is noted");
  const lines = [...result.refusals.map((one) => one.line), ...result.notes].join("\n");
  assert.match(lines, /the words "Left this month" \(p\.low\) are 2\.\d+ to 1/);
  assert.match(lines, /the words "Paid in full" \(span\.paid\) are 1\.\d+ to 1/, "on a gradient, read from the pixels");
  assert.match(lines, /the control "S" \(button\.gear\) is 32 by 32 px/);
  assert.match(lines, /the words "per week" \(small\.hint\) are set at 10 px/);
  assert.match(lines, /the words "Groceries and household things" \(span\.name\) run \d+ px past their box \(div\.row/);
  assert.match(lines, /"Budget table" \(div\.table\) reaches 460 px on a 402 px screen/);
  assert.match(lines, /"🛒" \(button\.add\) draws an emoji as interface/);
  assert.match(lines, /the picture img\.hero takes 120 by 120 px and draws nothing \(its picture did not load\)/);
  assert.match(lines, /the canvas canvas\.trend takes 300 by 150 px and nothing is drawn on it/);
  assert.doesNotMatch(lines, /"Budget" \(h1\)/, "white words on the band painted behind them");
});

test("a clean page passes, and a look switched on is what is measured", async () => {
  const results = await checkFrames({ base, frames: [frame("/clean"), frame("/looks", { id: "fine", look: "fine" }), frame("/looks", { id: "tiny", look: "tiny" }), frame("/no-switch", { look: "fine" }), frame("/stays", { look: "pockets" })] });
  assert.deepEqual(results.stays.refusals.map((one) => one.rule), ["unapplied"], JSON.stringify(results.stays));
  assert.deepEqual(results.clean.refusals, [], JSON.stringify(results.clean.refusals));
  assert.deepEqual(results.fine.refusals, []);
  assert.deepEqual(results.tiny.refusals, []);
  assert.ok(results.tiny.notes.some((one) => /are set at 9 px: Impeccable: text under 12 px is hard to read/.test(one)), "small type is noted");
  assert.match(results["no-switch"].problem, /the app has no look switch \(window\.__canvasApp\.look\), so the look "fine" cannot be switched on/);
});

test("the command line: --url says CRAFT FAIL or CRAFT PASS, --frames writes its results", async () => {
  const tool = path.join(TOOL, "craft-check.mjs");
  const failing = await runTool([tool, "--url", `${base}/faults`, "--viewport", "402x874", "--device", "phone"]);
  assert.equal(failing.status, 1, failing.stdout + failing.stderr);
  assert.match(failing.stdout, /\nCRAFT FAIL \(\d+ line\(s\) to fix on 1 screen\(s\); \d+ note\(s\)\)\n$/);
  const passing = await runTool([tool, "--url", `${base}/clean`, "--viewport", "402x874"]);
  assert.equal(passing.status, 0, passing.stdout + passing.stderr);
  assert.match(passing.stdout, /CRAFT PASS \(1 screen\(s\) measured; \d+ note\(s\)\)\n$/);
  const dir = mkdtempSync(path.join(tmpdir(), "craft-frames-"));
  made.push(dir);
  writeFileSync(path.join(dir, "in.json"), JSON.stringify({ base, frames: [frame("/tiny-missing"), frame("/looks", { id: "tiny", look: "tiny" })] }));
  const written = await runTool([tool, "--frames", path.join(dir, "in.json"), path.join(dir, "out.json")]);
  assert.equal(written.status, 0, written.stderr);
  const out = JSON.parse(readFileSync(path.join(dir, "out.json"), "utf8"));
  assert.deepEqual(out.tiny.refusals, []);
  assert.ok(out.tiny.notes.some((one) => /set at 9 px/.test(one)) && out.tiny.notes.some((one) => /^most of this screen's words are set at 9 px/.test(one)), JSON.stringify(out.tiny.notes));
  assert.ok(Object.values(out).some((one) => one.notes?.some((note) => /^Impeccable is not installed/.test(note))), "said once when Impeccable is not installed");
  assert.ok(out["tiny-missing"], "a page the server does not have is still measured or named");
});

test("edges read from the drawn page; pictures saved after measuring; Impeccable's findings when it is installed", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "craft-shots-"));
  made.push(dir);
  const tried = process.env.CANVAS_IMPECCABLE ? path.resolve(process.env.CANVAS_IMPECCABLE) : path.join(homedir(), ".claude", "skills", "impeccable", "scripts", "impeccable");
  const impeccable = existsSync(tried) ? tried : false;
  const results = await checkFrames({ base, frames: [frame("/edges"), frame("/tall", { page: "history" })], shots: dir, impeccable });
  assert.ok(results.edges.notes.some((one) => /^left edges at 19 and 23 px: 2 at 19 \("Spending" \(h2\), "Goals" \(h2\)\) and 2 at 23 \("Groceries" \(div\.row\), "Holiday" \(div\.row\)\)/.test(one)), JSON.stringify(results.edges.notes));
  const heightOf = (file) => readFileSync(file).readUInt32BE(20);
  for (const name of ["edges.png", "edges-full.png", "history.png", "history-full.png"]) assert.ok(existsSync(path.join(dir, name)), name);
  assert.ok(heightOf(path.join(dir, "history-full.png")) > 2 * heightOf(path.join(dir, "history.png")), "the whole page is taller than its first screenful");
  if (impeccable) assert.ok(results.tall.notes.some((one) => /^Impeccable: /.test(one)) || results.tall.refusals.some((one) => one.rule === "impeccable"), JSON.stringify(results.tall));
});

test("a plain app is read from its served folder on disk, with nothing listening at its address", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "craft-plain-"));
  made.push(root);
  mkdirSync(path.join(root, "public", "looks"), { recursive: true });
  writeFileSync(path.join(root, "public", "index.html"), `${HEAD}<link rel="stylesheet" href="/looks/app.css"><main><p class="cut">Groceries and household things</p></main></body></html>`);
  writeFileSync(path.join(root, "public", "looks", "app.css"), ".cut { width: 120px; overflow: hidden; white-space: nowrap; margin: 16px; }\n");
  /* A port nothing listens on: every read of the app's own origin must come from the files. */
  const results = await checkFrames({ base: "http://127.0.0.1:9", root, frames: [frame("/", { id: "home" })], impeccable: false });
  assert.ok(!results.home.problem, results.home.problem);
  assert.deepEqual(results.home.refusals.map((one) => one.rule), ["clipped"], "the stylesheet from disk was applied");
  const away = await checkFrames({ base: "http://127.0.0.1:9", root, frames: [frame("/", { id: "home" })], impeccable: false, files: false });
  assert.ok(away.home.problem, "without the files, nothing answers");
});

/* A page that draws a fault for an automated browser or a mouse: clean only when it reads the browser as a person's phone. */
const AS_A_PERSON = `${HEAD}<main id="main"><p>Left this month</p></main>
<script>
  const touch = navigator.maxTouchPoints > 0 && matchMedia("(pointer: coarse)").matches;
  if (navigator.webdriver || !touch) document.getElementById("main").insertAdjacentHTML("beforeend", '<button class="bot">\u{1F6D2}</button>');
</script></body></html>`;

test("a page reads the browser as a person's; --url in a project opens as that project's phone frames, its pictures named by --label", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "craft-url-"));
  made.push(root);
  mkdirSync(path.join(root, "public"), { recursive: true });
  mkdirSync(path.join(root, "design-canvas"), { recursive: true });
  writeFileSync(path.join(root, "public", "index.html"), AS_A_PERSON);
  /* Nothing listens at the app's address: the page comes from the files, as a frame of the project's phone (taken by touch). */
  writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify({ appUrl: "http://127.0.0.1:9", devices: { phone: { touch: true } } }));
  const shots = path.join(root, "today-check");
  const tool = path.join(TOOL, "craft-check.mjs");
  const ran = await runTool([tool, "--url", "http://127.0.0.1:9/", "--device", "phone", "--label", "budget", "--shots", shots, "--project", root, "--no-detector"]);
  assert.equal(ran.status, 0, ran.stdout + ran.stderr);
  assert.match(ran.stdout, /CRAFT PASS \(1 screen\(s\) measured; \d+ note\(s\)\)\n$/);
  for (const name of ["budget.png", "budget-full.png"]) assert.ok(existsSync(path.join(shots, name)), name);

  /* The same page without the project's touch setting is a mouse page: its fault is drawn and refused. */
  writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify({ appUrl: "http://127.0.0.1:9" }));
  const mouse = await runTool([tool, "--url", "http://127.0.0.1:9/", "--device", "phone", "--project", root, "--no-detector"]);
  assert.equal(mouse.status, 1, mouse.stdout + mouse.stderr);
  assert.match(mouse.stdout, /^page: .*emoji/m);
});

test("today's app is photographed and never judged: a --shots folder named today, or --today, prints no refusal and no CRAFT FAIL", async () => {
  const tool = path.join(TOOL, "craft-check.mjs");
  const root = mkdtempSync(path.join(tmpdir(), "craft-today-"));
  made.push(root);
  const shots = path.join(root, "evidence", "home", "today");
  /* The page with one of each fault, as today's app: its pictures are the baseline, nothing in it is to fix. */
  const ran = await runTool([tool, "--url", `${base}/faults`, "--device", "phone", "--viewport", "402x874", "--label", "budget", "--shots", shots, "--no-detector"]);
  assert.equal(ran.status, 0, ran.stdout + ran.stderr);
  assert.doesNotMatch(ran.stdout, /CRAFT FAIL|CRAFT PASS|note:/);
  const lines = ran.stdout.trim().split("\n");
  assert.deepEqual(lines, [
    "budget: today's app as it is, photographed as the baseline beside the options; the craft check judges only what the exploration builds, so nothing here is to fix",
    "today's app photographed (1 screen(s), the baseline beside the options, not judged)",
  ]);
  for (const name of ["budget.png", "budget-full.png"]) assert.ok(existsSync(path.join(shots, name)), name);
  /* The flag says it for any folder; with a look switched on it is a direction, and the two together are refused. */
  const flagged = await runTool([tool, "--url", `${base}/faults`, "--viewport", "402x874", "--label", "spend", "--shots", path.join(root, "pictures"), "--today", "--no-detector"]);
  assert.equal(flagged.status, 0, flagged.stdout + flagged.stderr);
  assert.match(flagged.stdout, /^spend: today's app as it is/m);
  assert.ok(existsSync(path.join(root, "pictures", "spend.png")));
  const both = await runTool([tool, "--url", `${base}/faults`, "--today", "--look", "fine", "--no-detector"]);
  assert.equal(both.status, 2);
  assert.match(both.stderr, /--today photographs today's app as it is, and --look switches on a direction: leave one off/);
  /* A step that cannot be done is said as today's app not photographed, never as a craft failure. */
  const stuck = await runTool([tool, "--url", `${base}/faults`, "--viewport", "402x874", "--label", "keypad", "--steps", '[{"click":"Nowhere"}]', "--shots", shots, "--no-detector"]);
  assert.equal(stuck.status, 2, stuck.stdout + stuck.stderr);
  assert.match(stuck.stdout, /^keypad: today's app could not be photographed: step 1 \(click "Nowhere"\): no visible control named "Nowhere"/m);
  assert.match(stuck.stdout, /\ntoday's app: 1 screen\(s\) could not be photographed; their lines say why\n$/);
  assert.doesNotMatch(stuck.stdout, /CRAFT FAIL/);
});

test("checkFrames: a frame of today's app has no refusals and no notes, and an option beside it is still judged", async () => {
  const results = await checkFrames({ base, frames: [frame("/faults", { id: "today", kind: "today" }), frame("/faults")], impeccable: false });
  assert.deepEqual(results.today, { today: true, refusals: [], notes: [], counts: {}, steps: [] });
  assert.ok(results.faults.refusals.length > 0, "the same page as an option is judged");
});
