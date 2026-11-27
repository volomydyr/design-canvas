/**
 * What the explorer records replays (explore.mjs): every state it keeps shows, from a fresh load and its own steps, what the
 * explorer saw there, and every arrow's press, made from its state's own steps, reaches the state the arrow points at. A tab
 * that works on from where a press left it holds what earlier presses left in the app; none of that reaches the canvas. It
 * proves, on a small one-page app with a control that changes nothing visible but what a later press shows (`Arm`):
 *
 *   - no kept state shows what only the armed app shows, unless its own steps arm it
 *   - no arrow is drawn from a press that only the armed app answers that way (Save leading to "1 selected")
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/explore-replay.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { readSurfaceText, runSteps } from "../steps.mjs";
import { NO_SKILL_DEPS, toolArgs } from "./skill-tools.mjs";

const PROJECT = process.env.CANVAS_TEST_PROJECT;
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

/* Arm changes nothing a person sees; afterwards a sheet's Save puts up the banner Select one puts up, and the sheet says so. */
const APP = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Bills</title>
<style>body{margin:0;font:16px/1.4 sans-serif} main{padding:12px} button{display:block;margin:6px 0}
.sheet{position:fixed;left:0;right:0;bottom:0;background:#fff;border-top:1px solid #999;padding:12px} .banner{background:#eef;padding:6px}</style></head><body>
<main id="main"><h1>Bills</h1>
<button type="button" id="arm">Arm</button>
<button type="button" id="rent">Rent</button>
<button type="button" id="water">Water</button>
<button type="button" id="one">Select one</button>
<div id="banner" class="banner" hidden><span>1 selected</span><button type="button" id="clear">Clear</button></div></main>
<section id="sheet" class="sheet" role="dialog" aria-modal="true" aria-labelledby="t" hidden><h2 id="t"></h2><p id="b"></p><p id="m" hidden>Marked for payment</p><button type="button" id="save">Save</button></section>
<script>
  let armed = false;
  const $ = (id) => document.getElementById(id);
  $("arm").onclick = () => { armed = true; };
  const open = (name) => { $("t").textContent = name; $("b").textContent = name + " for this month"; $("m").hidden = !armed; $("sheet").hidden = false; };
  $("rent").onclick = () => open("Rent");
  $("water").onclick = () => open("Water");
  $("save").onclick = () => { $("sheet").hidden = true; if (armed) $("banner").hidden = false; };
  $("one").onclick = () => { $("banner").hidden = false; };
  $("clear").onclick = () => { $("banner").hidden = true; };
  addEventListener("keydown", (e) => { if (e.key === "Escape") $("sheet").hidden = true; });
</script></body></html>`;

const MARKS = ["Marked for payment", "1 selected"];

const needsProject = (name, body) =>
  PROJECT && !NO_SKILL_DEPS ? test(name, { timeout: 600_000 }, body) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test" }, body);

needsProject("every kept state and every arrow replays to what the explorer recorded", async () => {
  const server = http.createServer((request, response) => {
    if (new URL(request.url, "http://x").pathname !== "/") return response.writeHead(404).end();
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(APP);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  const root = mkdtempSync(path.join(tmpdir(), "explore-replay-"));
  made.push(root);
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(root, "node_modules"));
  write(root, "index.html", "<!doctype html><p>Bills</p>\n");
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: base, clock: "2026-11-13T18:40:00", devices: { phone: { touch: true, only: true } }, pictureScale: 1 }));
  const linesFile = path.join(root, "lines.json");
  const explored = await run(process.execPath, toolArgs("explore.mjs", root, ["--canvas", "bills", "--no-pictures"]), { cwd: root, env: { ...process.env, CANVAS_EXPLORE_LINES: linesFile, CANVAS_EXPLORE_DECISIONS: path.join(root, "decisions.tsv") } });
  assert.equal(explored.code, 0, explored.output);
  const out = JSON.parse(readFileSync(path.join(root, "design-canvas/generated/bills.json"), "utf8"));
  const lines = JSON.parse(readFileSync(linesFile, "utf8"));
  const screens = out.flows.flatMap((flow) => flow.screens).filter((one) => one.device === "phone");
  const edges = out.flows.flatMap((flow) => flow.edges ?? []);
  const recorded = (id) => MARKS.filter((mark) => (lines[id] ?? []).some((line) => line.includes(mark)));

  const { chromium } = createRequire(path.join(PROJECT, "package.json"))("playwright");
  const browser = await chromium.launch();
  const problems = [];
  try {
    /* What a fresh load shows after `steps`: the open sheet's words when one is open, else the page's, as the explorer reads. */
    const replay = async (steps) => {
      const page = await browser.newPage({ viewport: { width: 402, height: 874 } });
      try {
        await page.goto(base, { waitUntil: "domcontentloaded" });
        await runSteps(page, steps);
        await page.waitForTimeout(150);
        const sheet = await page.evaluate(() => (document.getElementById("sheet").hidden ? null : document.getElementById("sheet").innerText));
        const text = sheet ?? (await readSurfaceText(page));
        return MARKS.filter((mark) => text.includes(mark));
      } finally {
        await page.close();
      }
    };
    for (const one of screens) {
      const got = await replay(one.steps);
      if (JSON.stringify(got) !== JSON.stringify(recorded(one.id))) problems.push(`state ${one.id} (${one.steps.map((step) => Object.values(step)[0]).join(" > ")}): recorded ${recorded(one.id)}, its steps show ${got}`);
    }
    for (const edge of edges) {
      const from = screens.find((one) => one.id === edge.from);
      const name = edge.label.replace(/^(Presses|Opens|Searches|Points) /, "");
      if (!from) continue;
      const got = await replay([...from.steps, { click: name }]);
      if (JSON.stringify(got) !== JSON.stringify(recorded(edge.to))) problems.push(`arrow ${edge.from} --${edge.label}--> ${edge.to}: the press shows ${got}, the arrow's state ${recorded(edge.to)}`);
    }
  } finally {
    await browser.close();
  }
  const list = screens.map((one) => `${one.id}: ${one.steps.map((step) => Object.values(step)[0]).join(" > ")} [${recorded(one.id)}]`).join("\n");
  assert.deepEqual(problems, [], `${problems.join("\n")}\n${list}\n${edges.map((one) => `${one.from} -> ${one.to} ${one.label}`).join("\n")}`);
});
