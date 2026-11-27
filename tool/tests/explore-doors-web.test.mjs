/**
 * The web explorer (explore.mjs) on a small item page whose doors are shaped the way product pages often draw them:
 *
 *   - section actions with no role and no label, named only by their text ("Add", and "Edit" in two sections)
 *   - each opens a sheet with no dialog role, after a short delay (as after an exit motion), with a control of its own inside
 *   - the two "Edit" actions share their name and their place in their sections, yet open different sheets: two doors, not one
 *     list's rows
 *   - "Add part" inside the first sheet lets it go and opens a second sheet: the second level
 *   - a link to a second page, which has a sheet of its own
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/explore-doors-web.test.mjs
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

const STYLE = `<style>body{margin:0;font:16px/1.4 sans-serif} main{padding:16px} .head{display:flex;justify-content:space-between}
.act{color:#167f8b;cursor:pointer} .sheet{position:fixed;left:0;right:0;bottom:0;background:#fff;border-top:1px solid #999;padding:16px}</style>`;
const ITEM = `<!doctype html><html><head><meta charset="utf-8"><title>Blue mug</title>${STYLE}</head><body><main>
<h1>Blue mug</h1>
<section><div class="head"><h2>Parts</h2><span class="act add">Add</span></div><p>Handle</p></section>
<section><div class="head"><h2>Labels</h2><span class="act labels">Edit</span></div><p>No labels yet</p></section>
<section><div class="head"><h2>Places</h2><span class="act places">Edit</span></div><p>Kitchen shelf</p></section>
<p><a href="/receipt">Receipt from Corner Store</a></p>
</main><div class="sheet" hidden></div>
<script>
const sheet = document.querySelector(".sheet");
const close = () => { sheet.hidden = true; sheet.innerHTML = ""; };
const open = (html, wire) => { sheet.innerHTML = html; sheet.hidden = false; for (const c of sheet.querySelectorAll(".close")) c.onclick = close; wire?.(); };
const later = (ms, fn) => setTimeout(fn, ms);
document.querySelector(".add").onclick = () => later(400, () => open("<p>Name this part</p><span class='act part'>Add part</span> <span class='act close'>Cancel</span>", () => {
  sheet.querySelector(".part").onclick = () => { close(); later(400, () => open("<p>Part saved</p><span class='act close'>Done</span>")); };
}));
document.querySelector(".labels").onclick = () => later(400, () => open("<p>Choose labels for this item</p><span class='act fragile'>Mark as Fragile</span> <span class='act close'>Done</span>", () => {
  sheet.querySelector(".fragile").onclick = () => { sheet.querySelector("p").textContent = "Fragile is on"; };
}));
document.querySelector(".places").onclick = () => later(400, () => open("<p>Places for this item</p><span class='act garage'>Also in the garage</span> <span class='act close'>Done</span>", () => {
  sheet.querySelector(".garage").onclick = () => { sheet.querySelector("p").textContent = "Kitchen and garage"; };
}));
</script></body></html>`;
const RECEIPT = `<!doctype html><html><head><meta charset="utf-8"><title>Receipt</title>${STYLE}</head><body><main>
<h1>Receipt</h1><p>Bought at Corner Store</p><span class="act store">Store</span></main>
<div class="sheet" hidden><p>Pick the store</p><p>Market Hall</p><span class="act done">Done</span></div>
<script>const s = document.querySelector(".sheet"); document.querySelector(".store").onclick = () => { s.hidden = false; }; s.querySelector(".done").onclick = () => { s.hidden = true; };</script>
</body></html>`;

const needsProject = (name, body) =>
  PROJECT && !NO_SKILL_DEPS ? test(name, { timeout: 600_000 }, body) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test" }, body);

needsProject("every door of a page is found: text-only section actions, two that share a name, the sheet's own control, a second page", async () => {
  const server = http.createServer((request, response) => {
    const where = new URL(request.url, "http://x").pathname;
    const body = where === "/" ? ITEM : where === "/receipt" ? RECEIPT : null;
    if (!body) return response.writeHead(404).end();
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  const root = mkdtempSync(path.join(tmpdir(), "explore-doors-web-"));
  made.push(root);
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(root, "node_modules"));
  write(root, "index.html", "<!doctype html><p>Item</p>\n");
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: base, clock: "2026-11-13T18:40:00", pictureScale: 1 }));
  const linesFile = path.join(root, "lines.json");
  const explored = await run(process.execPath, toolArgs("explore.mjs", root, ["--canvas", "item", "--depth", "2", "--no-pictures", "--no-tablet", "--no-phone"]), {
    cwd: root,
    env: { ...process.env, CANVAS_EXPLORE_LINES: linesFile },
  });
  assert.equal(explored.code, 0, explored.output);
  const out = JSON.parse(readFileSync(path.join(root, "design-canvas/generated/item.json"), "utf8"));
  const lines = JSON.parse(readFileSync(linesFile, "utf8"));
  const screens = out.flows.flatMap((flow) => flow.screens);
  const list = screens.map((one) => `${one.id} ${one.route}: ${JSON.stringify(one.steps)}`).join("\n");
  const showing = (words) => screens.filter((one) => (lines[one.id] ?? []).some((line) => line.includes(words)));
  for (const words of ["Name this part", "Choose labels for this item", "Places for this item", "Part saved", "Fragile is on", "Kitchen and garage", "Pick the store"])
    assert.ok(showing(words).length > 0, `no state shows "${words}":\n${list}`);
  /* "Part saved" is the second level: reached by pressing the section action, then the sheet's own control. */
  assert.ok(showing("Part saved").some((one) => one.steps.length === 2), `the second sheet is reached by two presses:\n${list}`);
});
