/**
 * A save the write guard refused is no state (explore.mjs), wherever the app's data lives: a press whose save went to the app's
 * own backend on another host the canvas reads from (another port of this machine, another app, a host in `allowReads`) and was
 * aborted shows the app's reaction to a refusal no person meets, so nothing it shows is kept. A blocked beacon to a third party
 * still changes nothing. Proved on a small one-page app whose backend answers on a second port.
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/explore-refused-saves.test.mjs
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
const listen = async (handler) => {
  const server = http.createServer(handler);
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  return `http://127.0.0.1:${server.address().port}`;
};

const app = (backend) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Bills</title>
<style>body{margin:0;font:16px/1.4 sans-serif} main{padding:12px} button{display:block;margin:6px 0}
.sheet{position:fixed;left:0;right:0;bottom:0;background:#fff;border-top:1px solid #999;padding:12px}</style></head><body>
<main id="main"><h1>Bills</h1><p id="note">Rent is due on the first</p>
<button type="button" id="save">Save the rent</button><button type="button" id="help">Help</button></main>
<section id="sheet" class="sheet" role="dialog" aria-modal="true" aria-labelledby="t" hidden><h2 id="t">Help</h2><p>Bills are paid from your account</p></section>
<script>
  const $ = (id) => document.getElementById(id);
  $("save").onclick = async () => {
    try {
      const answer = await fetch(${JSON.stringify(`${backend}/api/save`)}, { method: "POST", body: "{}" });
      $("note").textContent = answer.ok ? "Saved" : "Could not save, try again";
    } catch { $("note").textContent = "Could not save, try again"; }
  };
  $("help").onclick = () => { $("sheet").hidden = false; };
  addEventListener("keydown", (e) => { if (e.key === "Escape") $("sheet").hidden = true; });
</script></body></html>`;

const needsProject = (name, body) =>
  PROJECT && !NO_SKILL_DEPS ? test(name, { timeout: 600_000 }, body) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test" }, body);

needsProject("a save refused on the app's backend at another host is no state", async () => {
  const backend = await listen((request, response) => response.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" }).end("{}"));
  const html = app(backend);
  const base = await listen((request, response) => {
    if (new URL(request.url, "http://x").pathname !== "/") return response.writeHead(404).end();
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(html);
  });
  const root = mkdtempSync(path.join(tmpdir(), "explore-saves-"));
  made.push(root);
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(root, "node_modules"));
  write(root, "index.html", "<!doctype html><p>Bills</p>\n");
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: base, clock: "2026-11-13T18:40:00", devices: { phone: { touch: true, only: true } }, pictureScale: 1 }));
  const linesFile = path.join(root, "lines.json");
  const explored = await run(process.execPath, toolArgs("explore.mjs", root, ["--canvas", "bills", "--no-pictures"]), { cwd: root, env: { ...process.env, CANVAS_EXPLORE_LINES: linesFile } });
  assert.equal(explored.code, 0, explored.output);
  const out = JSON.parse(readFileSync(path.join(root, "design-canvas/generated/bills.json"), "utf8"));
  const lines = JSON.parse(readFileSync(linesFile, "utf8"));
  const screens = out.flows.flatMap((flow) => flow.screens).filter((one) => one.device === "phone");
  const list = screens.map((one) => `${one.id} [${(lines[one.id] ?? []).filter((line) => !line.startsWith("◉")).join(" | ")}]`).join("\n");
  assert.ok(screens.some((one) => (lines[one.id] ?? []).some((line) => line.includes("Bills are paid"))), `the Help sheet is kept:\n${list}`);
  assert.ok(/write\(s\) blocked: POST/.test(explored.output), `the save was refused:\n${explored.output.slice(-1500)}`);
  const kept = screens.filter((one) => (lines[one.id] ?? []).some((line) => line.includes("Could not save")));
  assert.deepEqual(kept.map((one) => one.id), [], `the page's reaction to a refused save is kept:\n${list}`);
});
