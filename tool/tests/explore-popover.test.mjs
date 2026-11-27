/**
 * A popover or a menu that opens over a page already kept is framed as the screen shows it, like a toast (explore.mjs): its
 * frame is not a whole-page picture, so on a long page the popover is what the picture shows. A sheet that changes the page is
 * not one, and the page itself stays whole. Proved on a long one-page app with a popover that names no role and a menu.
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/explore-popover.test.mjs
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

const APP = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Bills</title>
<style>body{margin:0;font:16px/1.4 sans-serif} main{padding:12px;position:relative} button{display:block;margin:6px 0} .row{height:120px;border-bottom:1px solid #ddd}
.pop{position:absolute;top:60px;right:12px;background:#fff;border:1px solid #999;padding:8px;width:160px} .menu{position:fixed;top:120px;left:12px;background:#fff;border:1px solid #999;padding:8px;width:160px}
.sheet{position:fixed;left:0;right:0;bottom:0;background:#fff;border-top:1px solid #999;padding:12px}</style></head><body>
<main id="main"><h1>Bills</h1>
<button type="button" id="more">More</button><div id="pop" class="pop" hidden><p>Rename this list</p><p>Archive this list</p></div>
<button type="button" id="sort" aria-haspopup="menu">Sort</button>
<div id="menu" class="menu" role="menu" hidden><div role="menuitem">By name</div><div role="menuitem">By amount</div></div>
<button type="button" id="add">Add a bill</button>
${Array.from({ length: 30 }, (_, n) => `<div class="row">Month ${n + 1}</div>`).join("")}</main>
<section id="sheet" class="sheet" role="dialog" aria-modal="true" aria-labelledby="t" hidden><h2 id="t">New bill</h2><p>Name the bill and its amount</p></section>
<script>
  const $ = (id) => document.getElementById(id);
  $("more").onclick = () => { $("pop").hidden = !$("pop").hidden; };
  $("sort").onclick = () => { $("menu").hidden = !$("menu").hidden; };
  $("add").onclick = () => { $("sheet").hidden = false; };
  addEventListener("keydown", (e) => { if (e.key === "Escape") { $("pop").hidden = true; $("menu").hidden = true; $("sheet").hidden = true; } });
</script></body></html>`;

const needsProject = (name, body) =>
  PROJECT && !NO_SKILL_DEPS ? test(name, { timeout: 600_000 }, body) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test" }, body);

needsProject("a popover or a menu over a page already kept is framed at the screen", async () => {
  const server = http.createServer((request, response) => {
    if (new URL(request.url, "http://x").pathname !== "/") return response.writeHead(404).end();
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(APP);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  const root = mkdtempSync(path.join(tmpdir(), "explore-popover-"));
  made.push(root);
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(root, "node_modules"));
  write(root, "index.html", "<!doctype html><p>Bills</p>\n");
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: base, clock: "2026-11-13T18:40:00", devices: { phone: { touch: true, only: true } }, pictureScale: 1 }));
  const explored = await run(process.execPath, toolArgs("explore.mjs", root, ["--canvas", "bills", "--no-pictures"]), { cwd: root });
  assert.equal(explored.code, 0, explored.output);
  const out = JSON.parse(readFileSync(path.join(root, "design-canvas/generated/bills.json"), "utf8"));
  const screens = out.flows.flatMap((flow) => flow.screens).filter((one) => one.device === "phone");
  const list = JSON.stringify(screens.map((one) => [one.id, one.steps.map((step) => Object.values(step)[0]), one.expect, one.fullPage ?? false]));
  const by = (name) => screens.find((one) => one.steps.length === 1 && Object.values(one.steps[0])[0] === name);
  const page = screens.find((one) => one.steps.length === 0);
  assert.equal(page?.fullPage, true, `the page is photographed whole: ${list}`);
  const problems = [];
  for (const name of ["More", "Sort"]) {
    if (!by(name)) problems.push(`${name} opens no state`);
    else if (by(name).fullPage === true) problems.push(`what ${name} opens is photographed as the whole page`);
  }
  if (!by("Add a bill")) problems.push("the sheet is kept");
  assert.deepEqual(problems, [], list);
});
