/**
 * A state's claims are lines its picture shows (explore.mjs): a line in a dialog's scrolling panel, below the panel's fold and
 * under the dialog's fixed Cancel and Apply bar, is in the page and in no picture, so it is never kept as a claim, while a line
 * the dialog shows still is. Proved outside a whole-app run (`--depth`), where every state is one screenful.
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/r38-xmotion-claims.test.mjs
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

/* The dialog fills the window: its list scrolls inside it, and the line at the list's end sits below the list's fold, under a
   bar fixed to the window's bottom. */
const APP = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Media</title>
<style>body{margin:0;font:16px/1.4 sans-serif} main{padding:12px}
.dialog{position:fixed;inset:0;background:#fff;display:flex;flex-direction:column}
.scroll{flex:1;overflow:auto;padding:12px 12px 80px} .row{height:90px;border-bottom:1px solid #ddd}
.bar{position:fixed;left:0;right:0;bottom:0;height:64px;background:#f4f4f4;display:flex;gap:8px;align-items:center;padding:0 12px}</style></head><body>
<main><h1>Media</h1><button type="button" id="open">Choose the order</button></main>
<script>
  document.getElementById("open").onclick = () => {
    const d = document.createElement("div");
    d.className = "dialog"; d.setAttribute("role", "dialog"); d.setAttribute("aria-modal", "true"); d.setAttribute("aria-label", "Order");
    const s = document.createElement("div"); s.className = "scroll";
    const hidden = document.createElement("p"); hidden.textContent = "Reset to automatic"; hidden.style.order = "2";
    const box = document.createElement("div"); box.style.display = "flex"; box.style.flexDirection = "column";
    const top = document.createElement("p"); top.textContent = "Drag to reorder"; top.style.order = "0";
    const rows = document.createElement("div"); rows.style.order = "1";
    for (let n = 1; n <= 14; n += 1) { const r = document.createElement("div"); r.className = "row"; rows.append(r); }
    box.append(hidden, top, rows); s.append(box); d.append(s);
    const bar = document.createElement("div"); bar.className = "bar";
    for (const word of ["Cancel", "Apply"]) { const b = document.createElement("button"); b.type = "button"; b.textContent = word; b.onclick = () => d.remove(); bar.append(b); }
    d.append(bar);
    document.body.append(d);
  };
</script></body></html>`;

const needsProject = (name, body) =>
  PROJECT && !NO_SKILL_DEPS ? test(name, { timeout: 600_000 }, body) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test" }, body);

needsProject("a line under a dialog's fixed bar is never a claim, a line the dialog shows is", async () => {
  const server = http.createServer((request, response) => {
    if (new URL(request.url, "http://x").pathname !== "/") return response.writeHead(404).end();
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(APP);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  const root = mkdtempSync(path.join(tmpdir(), "r38-claims-"));
  made.push(root);
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(root, "node_modules"));
  write(root, "index.html", "<!doctype html><p>Media</p>\n");
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: base, clock: "2026-11-13T18:40:00", pictureScale: 1 }));
  const explored = await run(process.execPath, toolArgs("explore.mjs", root, ["--canvas", "media", "--depth", "1", "--no-pictures"]), { cwd: root });
  assert.equal(explored.code, 0, explored.output);
  const out = JSON.parse(readFileSync(path.join(root, "design-canvas/generated/media.json"), "utf8"));
  const screens = out.flows.flatMap((flow) => flow.screens);
  const list = JSON.stringify(screens.map((one) => [one.id, one.steps, one.expect, one.fullPage ?? false]));
  const dialog = screens.find((one) => one.steps.some((step) => Object.values(step)[0] === "Choose the order"));
  assert.ok(dialog, `the state after opening the dialog: ${list}`);
  assert.ok(!dialog.expect.includes("Reset to automatic"), `the line under the bar is no claim: ${list}`);
  assert.ok(dialog.expect.includes("Drag to reorder"), `the line the dialog shows is: ${list}`);
});
