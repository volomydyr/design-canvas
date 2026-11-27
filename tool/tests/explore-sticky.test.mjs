/**
 * A state an earlier run kept stays while it still exists (explore.mjs, `explore-ids.mjs`): its recorded presses are pressed
 * again from a fresh load, and when they still reach a state no other kept state shows, it is kept under its id, whatever this
 * run's look-alike and order decisions would have folded. A state whose presses no longer reach anything is not kept. It
 * proves, on a small one-page app explored twice:
 *
 *   - a row added in front of a list whose rows open look-alike sheets, each with a History pressed on the first sheet only:
 *     the new row's sheet is kept, the History the first run kept is still kept, with its id and an arrow, and the new first
 *     sheet's History, a look-alike of it, is not a new state
 *   - a control taken out of the app: the sheet it opened is gone from the second run
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/explore-sticky.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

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

/**
 * Rows of one list, each opening a sheet of one look with its own name, and each sheet a History of its own: the History is
 * pressed on the first sheet in the app only (look-alikes), so which one is kept turns on the rows' order. `later` puts a row in
 * front and takes Notes out.
 */
const app = ({ later = false } = {}) => {
  const rows = later ? ["Gym", "Rent", "Water"] : ["Rent", "Water"];
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Bills</title>
<style>body{margin:0;font:16px/1.4 sans-serif} main{padding:12px} button{display:block;margin:6px 0}
.sheet{position:fixed;left:0;right:0;bottom:0;background:#fff;border-top:1px solid #999;padding:12px}</style></head><body>
<main id="main"><h1>Bills</h1>
<div class="rows">${rows.map((name) => `<button type="button" class="row" data-name="${name}">${name}</button>`).join("")}</div>
${later ? "" : '<button type="button" id="notes">Notes</button>'}</main>
<section id="sheet" class="sheet" role="dialog" aria-modal="true" aria-labelledby="t" hidden><h2 id="t">Bill</h2><div id="b"></div></section>
<script>
  const $ = (id) => document.getElementById(id);
  const sheet = (title, build) => { $("t").textContent = title; const b = $("b"); b.textContent = ""; build(b); $("sheet").hidden = false; };
  const p = (text) => { const e = document.createElement("p"); e.textContent = text; return e; };
  const bill = (name) => sheet(name, (b) => {
    b.append(p(name + " is paid every month"));
    const history = document.createElement("button"); history.type = "button"; history.textContent = "History";
    history.onclick = () => sheet("History", (h) => h.append(p(name + " payments this year")));
    b.append(history);
  });
  for (const row of document.querySelectorAll(".row")) row.onclick = () => bill(row.dataset.name);
  if ($("notes")) $("notes").onclick = () => sheet("Notes", (b) => b.append(p("Write down what this month was like")));
  addEventListener("keydown", (e) => { if (e.key === "Escape") $("sheet").hidden = true; });
</script></body></html>`;
};

const needsProject = (name, body) =>
  PROJECT && !NO_SKILL_DEPS ? test(name, { timeout: 600_000 }, body) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test" }, body);

needsProject("a state an earlier run kept stays while its presses still reach it; a gone one goes", async () => {
  let html = app();
  const server = http.createServer((request, response) => {
    if (new URL(request.url, "http://x").pathname !== "/") return response.writeHead(404).end();
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(html);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  const root = mkdtempSync(path.join(tmpdir(), "explore-sticky-"));
  made.push(root);
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(root, "node_modules"));
  write(root, "index.html", "<!doctype html><p>Bills</p>\n");
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: base, clock: "2026-11-13T18:40:00", devices: { phone: { touch: true, only: true } }, pictureScale: 1 }));
  const explore = async () => {
    const linesFile = path.join(root, "lines.json");
    const done = await run(process.execPath, toolArgs("explore.mjs", root, ["--canvas", "bills", "--all", "--no-pictures"]), { cwd: root, env: { ...process.env, CANVAS_EXPLORE_LINES: linesFile } });
    assert.equal(done.code, 0, done.output);
    const out = JSON.parse(readFileSync(path.join(root, "design-canvas/generated/bills.json"), "utf8"));
    const lines = JSON.parse(readFileSync(linesFile, "utf8"));
    const screens = out.flows.flatMap((flow) => flow.screens).filter((one) => one.device === "phone");
    const edges = out.flows.flatMap((flow) => flow.edges ?? []);
    const idOf = (words) => screens.find((one) => (lines[one.id] ?? []).some((line) => line.includes(words)))?.id ?? null;
    return { idOf, edges, all: screens.map((one) => `${one.id} [${(lines[one.id] ?? []).filter((line) => !line.startsWith("◉")).join(" | ")}]`) };
  };
  const first = await explore();
  const rent = first.idOf("Rent payments");
  assert.ok(rent, `the first run opens the first sheet's History:\n${first.all.join("\n")}`);
  assert.ok(!first.idOf("Water payments"), `a look-alike's History is pressed once:\n${first.all.join("\n")}`);
  assert.ok(first.idOf("Write down"), `the first run opens Notes:\n${first.all.join("\n")}`);
  html = app({ later: true });
  const second = await explore();
  const problems = [];
  if (!second.idOf("Gym is paid")) problems.push("the row added in front is not opened");
  if (second.idOf("Gym payments")) problems.push("a look-alike of the History the canvas holds is kept as a new state");
  if (second.idOf("Rent payments") !== rent) problems.push(`the History the first run kept: ${rent} became ${second.idOf("Rent payments")}`);
  else if (!second.edges.some((edge) => edge.to === rent)) problems.push(`${rent} kept with no arrow into it`);
  if (second.idOf("Write down")) problems.push("the Notes sheet is kept though its control is gone");
  assert.deepEqual(problems, [], `first:\n${first.all.join("\n")}\nsecond:\n${second.all.join("\n")}`);
});
