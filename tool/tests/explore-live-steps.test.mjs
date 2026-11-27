/**
 * The steps the explorer records for a frame (explore.mjs `stepFor`) still find their controls when the frame is photographed
 * again on a later load whose data has changed. It proves, on a small page whose labels hold live data (a credit count, a message
 * count, a sync time) and whose dialog gains a block above its buttons on the second load:
 *
 *   - no recorded step names a control by words that hold live data when a steadier handle exists (its test id, its words without
 *     the number, its name inside the open dialog, its place among the dialog's controls of that name)
 *   - every recorded frame, replayed on the second load by its own steps, shows the state the explorer recorded on the first
 *   - every recorded step list still parses (steps.mjs `parseSteps`), so the capture and the check read it as before
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/explore-live-steps.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { parseSteps, readSurfaceText, runSteps } from "../steps.mjs";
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

/* What changes between the two loads: the numbers in three labels, and a notice with a button of its own that the plan dialog shows above its buttons, so a
   position path into the dialog finds two controls there. */
const LOADS = [
  { credits: "745 credits", inbox: "3 new messages", synced: "Synced 10:42", notice: "" },
  { credits: "312 credits", inbox: "5 new messages", synced: "Synced 11:07", notice: "<div><div><button type='button'>Got it</button></div></div>" },
];
const page = (load) => `<!doctype html><html><head><meta charset="utf-8"><title>Account</title>
<style>body{margin:0;font:16px/1.4 sans-serif} main{padding:16px} button{display:block;margin:6px 0}
.dialog{position:fixed;inset:60px;background:#fff;border:1px solid #999;padding:16px}</style></head><body>
<main><h1>Account</h1>
<button type="button">${load.credits}</button>
<button type="button" data-testid="inbox-open">${load.inbox}</button>
<button type="button" class="sync">${load.synced}</button>
<button type="button" class="plan">Change plan</button>
<button type="button" class="details">Details</button>
<p id="said"></p></main>
<div class="dialog" role="dialog" aria-modal="true" aria-labelledby="dt" hidden><h2 id="dt"></h2><div class="body"></div></div>
<script>
  const dialog = document.querySelector(".dialog");
  const show = (title, body) => {
    document.getElementById("dt").textContent = title;
    dialog.querySelector(".body").innerHTML = body;
    dialog.hidden = false;
    for (const close of dialog.querySelectorAll(".close")) close.onclick = () => { dialog.hidden = true; };
    const more = dialog.querySelector(".more");
    if (more) more.onclick = () => show("Plan details", "<p>Seats and storage</p><div><button type='button' class='close'>Close</button></div>");
  };
  const [credits, inbox, sync, plan, details] = document.querySelectorAll("main button");
  credits.onclick = () => show("Credit history", "<p>Spent this month</p><div><button type='button' class='close'>Close</button></div>");
  inbox.onclick = () => show("Inbox", "<p>Your messages</p><div><button type='button' class='close'>Close</button></div>");
  sync.onclick = () => {
    show("Sync log", "<p>Last runs</p><ul><li>Morning <button type='button' class='retry'>Retry</button></li><li>Evening <button type='button' class='retry'>Retry</button></li></ul><div><button type='button' class='close'>Close</button></div>");
    for (const retry of dialog.querySelectorAll(".retry")) retry.onclick = () => show("Retry queued", "<p>It runs next</p><div><button type='button' class='close'>Close</button></div>");
  };
  plan.onclick = () => show("Plan options", ${JSON.stringify(load.notice)} + "<div><div><button type='button' class='more'>Details</button><button type='button' class='close'>Close</button></div></div>");
  details.onclick = () => { document.getElementById("said").textContent = "Account details shown"; };
  addEventListener("keydown", (e) => { if (e.key === "Escape") dialog.hidden = true; });
</script></body></html>`;

/* What tells the recorded states apart: the dialog titles. The page's own Details makes the dialog's Details one of two, and the
   sync log's two Retry buttons share their name inside the dialog. */
const MARKS = ["Credit history", "Inbox", "Sync log", "Plan options", "Plan details", "Retry queued"];
/* Words that hold the first load's live data: a step naming a control by them cannot find it on the second load. */
const LIVE = ["745", "3 new", "10:42"];

const needsProject = (name, body) =>
  PROJECT && !NO_SKILL_DEPS ? test(name, { timeout: 600_000 }, body) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test" }, body);

needsProject("frames recorded on one load are found again on a later load whose labels changed", async (t) => {
  let load = LOADS[0];
  const server = http.createServer((request, response) => {
    if (new URL(request.url, "http://x").pathname !== "/") return response.writeHead(404).end();
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page(load));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  const root = mkdtempSync(path.join(tmpdir(), "explore-live-steps-"));
  made.push(root);
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(root, "node_modules"));
  write(root, "index.html", "<!doctype html><p>Account</p>\n");
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: base, clock: "2026-11-13T18:40:00", pictureScale: 1 }));
  const linesFile = path.join(root, "lines.json");
  /* `--depth` explores it as an ordinary page of a larger app, the way a Next app's pages are explored. */
  const explored = await run(process.execPath, toolArgs("explore.mjs", root, ["--canvas", "account", "--depth", "2", "--no-pictures", "--no-tablet", "--no-phone"]), {
    cwd: root,
    env: { ...process.env, CANVAS_EXPLORE_LINES: linesFile },
  });
  assert.equal(explored.code, 0, explored.output);
  const out = JSON.parse(readFileSync(path.join(root, "design-canvas/generated/account.json"), "utf8"));
  const lines = JSON.parse(readFileSync(linesFile, "utf8"));
  const screens = out.flows.flatMap((flow) => flow.screens);
  const recorded = (id) => MARKS.filter((mark) => (lines[id] ?? []).some((line) => line.includes(mark)));
  const shown = (one) => `${one.id}: ${JSON.stringify(one.steps)} [${recorded(one.id)}]`;
  const list = screens.map(shown).join("\n");

  /* The page holds every state the test reasons about, so a pass is never a run that recorded nothing. */
  const reached = new Set(screens.flatMap((one) => recorded(one.id)));
  assert.deepEqual(MARKS.filter((mark) => !reached.has(mark)), [], `states never recorded:\n${list}`);

  const problems = [];
  for (const one of screens) {
    try {
      parseSteps(one.steps, one.id);
    } catch (error) {
      problems.push(`${one.id}: its steps do not parse: ${error.message}`);
    }
    const said = JSON.stringify(one.steps);
    for (const word of LIVE) if (said.includes(word)) problems.push(`${one.id}: a step names a control by live data "${word}": ${said}`);
  }

  load = LOADS[1];
  const { chromium } = createRequire(path.join(PROJECT, "package.json"))("playwright");
  const browser = await chromium.launch();
  try {
    for (const one of screens) {
      const tab = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      try {
        await tab.goto(base, { waitUntil: "domcontentloaded" });
        await runSteps(tab, one.steps);
        await tab.waitForTimeout(150);
        const text = await readSurfaceText(tab);
        const got = MARKS.filter((mark) => text.includes(mark));
        const want = recorded(one.id);
        if (want.some((mark) => !got.includes(mark))) problems.push(`${one.id}: on the second load its steps show [${got}], the explorer recorded [${want}]`);
      } catch (error) {
        problems.push(`${one.id}: on the second load its steps fail: ${String(error.message).split("\n")[0]}`);
      } finally {
        await tab.close();
      }
    }
  } finally {
    await browser.close();
  }
  t.diagnostic(`recorded steps:\n${list}`);
  assert.deepEqual(problems, [], `${problems.join("\n")}\n\n${list}`);
});
