/**
 * A state that differs from a page already kept only by a toast is framed as the screen shows it (explore.mjs): its frame is not
 * a whole-page picture, so on a long page the toast is what the picture shows, not one more copy of the long page. The page
 * itself is still photographed whole. Proved on a small one-page app whose long page puts up a toast after a save.
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/explore-toast.test.mjs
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
<style>body{margin:0;font:16px/1.4 sans-serif} main{padding:12px} button{display:block;margin:6px 0} .row{height:120px;border-bottom:1px solid #ddd}
.toast{position:fixed;top:40px;left:20px;right:20px;background:#333;color:#fff;padding:8px}</style></head><body>
<main id="main"></main><div id="toast" class="toast" role="status" hidden></div>
<script>
  const S = JSON.parse(localStorage.getItem("bills") || '{"paid":0}');
  function draw() {
    const main = document.getElementById("main"); main.textContent = "";
    const h = document.createElement("h1"); h.textContent = "Bills"; main.append(h);
    const p = document.createElement("p"); p.textContent = "Rent paid " + S.paid + " times"; main.append(p);
    const pay = document.createElement("button"); pay.type = "button"; pay.textContent = "Pay rent";
    pay.onclick = () => { S.paid += 1; localStorage.setItem("bills", JSON.stringify(S)); draw(); const t = document.getElementById("toast"); t.textContent = "Rent paid"; t.hidden = false; setTimeout(() => { t.hidden = true; }, 2600); };
    main.append(pay);
    for (let n = 1; n <= 30; n += 1) { const r = document.createElement("div"); r.className = "row"; r.textContent = "Month " + n; main.append(r); }
  }
  draw();
</script></body></html>`;

const needsProject = (name, body) =>
  PROJECT && !NO_SKILL_DEPS ? test(name, { timeout: 600_000 }, body) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test" }, body);

needsProject("a toast over a page already kept is framed at the screen, the page whole", async () => {
  const server = http.createServer((request, response) => {
    if (new URL(request.url, "http://x").pathname !== "/") return response.writeHead(404).end();
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(APP);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  const root = mkdtempSync(path.join(tmpdir(), "explore-toast-"));
  made.push(root);
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(root, "node_modules"));
  write(root, "index.html", "<!doctype html><p>Bills</p>\n");
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: base, clock: "2026-11-13T18:40:00", devices: { phone: { touch: true, only: true } }, pictureScale: 1 }));
  const explored = await run(process.execPath, toolArgs("explore.mjs", root, ["--canvas", "bills"]), { cwd: root });
  assert.equal(explored.code, 0, explored.output);
  const out = JSON.parse(readFileSync(path.join(root, "design-canvas/generated/bills.json"), "utf8"));
  const screens = out.flows.flatMap((flow) => flow.screens).filter((one) => one.device === "phone");
  const list = JSON.stringify(screens.map((one) => [one.id, one.steps, one.expect, one.fullPage ?? false]));
  const page = screens.find((one) => one.steps.length === 0);
  const toast = screens.find((one) => one.steps.some((step) => Object.values(step)[0] === "Pay rent"));
  assert.ok(page && toast, `the page and the state after paying: ${list}`);
  assert.equal(page.fullPage, true, `the page is photographed whole: ${list}`);
  assert.notEqual(toast.fullPage, true, `the toast's state is framed at the screen: ${list}`);
  /* Its picture, when the explorer handed one over, is the screen's height. */
  const index = JSON.parse(readFileSync(path.join(root, "design-canvas/rounds/explored/bills/index.json"), "utf8"));
  const entry = index.shots[toast.id]?.entry;
  if (entry) {
    assert.equal(entry.wholePage, false, JSON.stringify(entry).slice(0, 300));
    assert.ok(entry.h <= 874, `${entry.h} tall`);
  }
});
