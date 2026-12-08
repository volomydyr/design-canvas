/**
 * A state that a fresh load and its own presses do not show again at once keeps what was found from it (`reachState` in
 * explore.mjs): before a state, or one press from it, is given up, it is reached once more from a fresh load and watched until it
 * holds still, as the press that first found it was. One that still does not show is said in the closing note with every press
 * from it that was not made, so a loss is never silent.
 *
 * Proved on a small one-page app: a pot's settings sheet fills in only once its data comes back, a second after the press
 * (the press that found it waited for that; a quick reach reads the sheet still empty), with "Add a date" and "Change picture"
 * behind it; a Categories sheet that scrolls inside, with "Change main" below its fold; an Export press that takes no presses for a moment
 * after its sheet opens, so the first two quick presses do not go through and the third, given longer, does; an Archive press
 * that is always covered; and a mood sheet that shows another mood on every visit (the server answers the next one), with a
 * press behind it. Explored with pictures (the presses listed with each picture) and without (each state listed from a fresh
 * load).
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/r36-xagain.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { after, test } from "node:test";

import { NO_SKILL_DEPS, SKILL, toolArgs } from "./skill-tools.mjs";

const PROJECT = process.env.CANVAS_TEST_PROJECT;
/* Scratch projects live in the skill's own work folder, removed once the tests end. */
const SCRATCH = path.join(SKILL, ".work");
const made = [];
const servers = [];
after(async () => {
  for (const server of servers) await new Promise((done) => server.close(done));
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const write = (root, rel, text) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), text);
};
const run = (command, args, options = {}) =>
  new Promise((resolve) => {
    let output = "";
    const child = spawn(command, args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (code) => resolve({ code, output }));
  });

const APP = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Pots</title>
<style>body{margin:0;font:16px/1.4 sans-serif} main{padding:12px} button{display:block;margin:6px 0}
.sheet{position:fixed;left:0;right:0;bottom:0;background:#fff;border-top:1px solid #999;padding:12px;max-height:420px;overflow:auto}
.filler{height:90px;margin:0;border-bottom:1px solid #eee} .held{position:relative} .veil{position:absolute;inset:0}</style></head><body>
<main id="main"><h1>Pots</h1><p>Two pots this month</p>
<button id="car" type="button">Car pot</button><button id="mood" type="button">Mood of the day</button><button id="cats" type="button">Categories</button>
<div class="held"><button id="archive" type="button">Archive</button><div class="veil"></div></div></main>
<section id="sheet" class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" hidden><h2 id="sheet-title"></h2><div id="sheet-body"></div></section>
<script>
  const $ = (id) => document.getElementById(id);
  const button = (text, onclick) => { const b = document.createElement("button"); b.type = "button"; b.textContent = text; b.onclick = onclick; return b; };
  const para = (text) => { const p = document.createElement("p"); p.textContent = text; return p; };
  function sheet(title, build) { $("sheet-title").textContent = title; const body = $("sheet-body"); body.textContent = ""; build(body); $("sheet").hidden = false; }
  addEventListener("keydown", (e) => { if (e.key === "Escape") $("sheet").hidden = true; });
  /* Export takes no presses for a moment after the sheet opens, until the pot's history is back: a quick press cannot go
     through, and nothing the sheet shows changes when it can. */
  $("car").onclick = () => sheet("Car pot", (b) => {
    const exp = button("Export", () => sheet("Exported", (c) => c.append(para("Car pot history saved"))));
    exp.style.pointerEvents = "none";
    b.append(para("Saved for a new car"), button("Settings", settings), exp);
    fetch("/history").then(() => { exp.style.pointerEvents = ""; });
  });
  /* A long sheet that scrolls inside: Change main sits below its fold. */
  $("cats").onclick = () => sheet("Categories", (b) => {
    for (const name of ["Food", "Rent", "Water", "Phone", "Gym", "Books", "Gifts", "Trips"]) { const p = para(name + " every month"); p.className = "filler"; b.append(p); }
    const head = document.createElement("h3"); head.textContent = "Goals"; b.append(head, button("Change main", () => sheet("Main goal", (c) => c.append(para("Pick the goal that gets what is left")))));
  });
  /* The settings fill in once their data is back. */
  function settings() {
    sheet("Car settings", () => undefined);
    fetch("/detail").then((r) => r.json()).then((d) => {
      if ($("sheet-title").textContent !== "Car settings") return;
      $("sheet-body").append(para("Goal " + d.goal), button("Add a date", () => sheet("By when?", (b) => { b.append(button("June 2028", () => sheet("Date set", (c) => c.append(para("By June 2028")))), button("May 2027", () => sheet("Date set", (c) => c.append(para("By May 2027"))))); })), button("Change picture", () => sheet("Pick a picture", (b) => { b.append(button("Use car", () => undefined), button("Use house", () => undefined)); })));
    });
  }
  /* Another mood on every visit: the server answers the next one each time. */
  $("mood").onclick = () => fetch("/mood").then((r) => r.json()).then((d) => {
    sheet("Mood", (b) => { b.append(para("Feeling " + d.mood), button("Write it down", () => sheet("Written", (c) => c.append(para("Saved in your diary"))))); });
  });
</script></body></html>`;

const needsProject = (name, body) =>
  PROJECT && !NO_SKILL_DEPS ? test(name, { timeout: 900_000 }, body) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test" }, body);

/* Never the same twice in a run: a number spelled out, so no reach ever meets a mood again. */
const ONES = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const moodOf = (n) => `${["Calm", "Bright", "Sleepy", "Brave", "Curious"][n % 5]} ${ONES[Math.floor(n / 5) % 10]} ${ONES[Math.floor(n / 50) % 10]}`;
const serve = async () => {
  let moods = 0;
  const server = http.createServer((request, response) => {
    const at = new URL(request.url, "http://x").pathname;
    if (at === "/") return response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(APP);
    if (at === "/mood") return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ mood: moodOf(moods++) }));
    if (at === "/history") return void setTimeout(() => response.writeHead(200, { "content-type": "application/json" }).end("{}"), 2500);
    if (at === "/detail") return void setTimeout(() => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ goal: "$1,200" })), 1000);
    return response.writeHead(404).end();
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  return `http://127.0.0.1:${server.address().port}`;
};
const project = (base) => {
  mkdirSync(SCRATCH, { recursive: true });
  const root = mkdtempSync(path.join(SCRATCH, "r36-xagain-"));
  made.push(root);
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(root, "node_modules"));
  write(root, "index.html", "<!doctype html><p>Pots</p>\n");
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: base, clock: "2026-11-13T18:40:00", devices: { phone: { touch: true, only: true } }, pictureScale: 1 }));
  return root;
};
const pressed = (screen, words) => screen.steps.some((step) => step.click === words);

for (const [how, args] of [
  ["with pictures", []],
  ["without pictures", ["--no-pictures"]],
]) {
  needsProject(`a state that shows again only once its data is back keeps its presses (${how}); one that never does names them`, async (t) => {
    const root = project(await serve());
    const explored = await run(process.execPath, toolArgs("explore.mjs", root, ["--canvas", "pots", ...args]), { cwd: root, env: process.env });
    assert.equal(explored.code, 0, explored.output);
    const out = JSON.parse(readFileSync(path.join(root, "design-canvas/generated/pots.json"), "utf8"));
    const screens = out.flows.flatMap((flow) => flow.screens).filter((one) => one.device === "phone");
    const list = screens.map((one) => `${one.id} ${JSON.stringify(one.steps)}`).join("\n");
    assert.ok(screens.some((one) => pressed(one, "Settings")), `the settings sheet is kept:\n${list}`);
    assert.ok(screens.some((one) => pressed(one, "Add a date")), `"By when?" behind the settings is kept:\n${list}\n${explored.output.slice(-3000)}`);
    assert.ok(screens.some((one) => pressed(one, "Change picture")), `"Pick a picture" behind the settings is kept:\n${list}`);
    assert.ok(screens.some((one) => pressed(one, "Add a date") && pressed(one, "June 2028")), `a date picked under "By when?" is kept:\n${list}`);
    /* A press below a long sheet's fold is made, by a scroll step and the press. */
    const main = screens.find((one) => pressed(one, "Change main"));
    assert.ok(main, `"Main goal" below the sheet's fold is kept:\n${list}`);
    assert.ok(main.steps.some((step) => step.scroll === "Change main"), JSON.stringify(main.steps));
    /* A press the browser cannot make quickly twice is made on its third, longer try. */
    assert.ok(screens.some((one) => pressed(one, "Export")), `"Exported" behind a press covered for a moment is kept:\n${list}\n${explored.output.slice(-3000)}`);
    /* The mood never shows again: what was not pressed from it is named. */
    const note = explored.output.split("\n").find((line) => line.includes("did not show again"));
    assert.ok(note, `the mood that changes on every visit is said:\n${explored.output.slice(-3000)}`);
    assert.match(note, /Write it down/, note);
    /* A press the browser can never make is named with why. */
    assert.match(note, /"Archive" \(the browser could not press it\)/, note);
    assert.doesNotMatch(note, /Car settings|Add a date|Change main|Export/, note);
    /* The extra reach is paid only where the first two missed. */
    const phases = explored.output.split("\n").find((line) => line.startsWith("time by phase")) ?? "";
    const again = /again \d+s \((\d+)\)/.exec(phases);
    assert.ok(again && Number(again[1]) > 0, phases);
    t.diagnostic(note);
    t.diagnostic(phases);
  });
}
