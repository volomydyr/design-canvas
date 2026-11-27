/**
 * A one-page app's states ask for the whole page (`fullPage`) only where the page itself is what they show (explore.mjs): a
 * state with a dialog, sheet, menu or popover open does not ask, because the capture photographs it one screen tall whatever it
 * asks. So the capture of an explored canvas prints no "asks for the whole page, but a dialog..." note for the explorer's own
 * frames, while a frame a person declares that way keeps the note (capture-network.test.mjs, "one viewport is the picture").
 * Proved on a small one-page app with a long page, a dialog and a menu.
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/explore-open-surface.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { NO_SKILL_DEPS, stopCanvasServer, toolArgs } from "./skill-tools.mjs";

const PROJECT = process.env.CANVAS_TEST_PROJECT;
const made = [];
const servers = [];
after(async () => {
  for (const server of servers) await new Promise((done) => server.close(done));
  for (const dir of made) {
    stopCanvasServer(dir);
    rmSync(dir, { recursive: true, force: true });
  }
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

/* A long list with a button that opens a dialog, one that opens a menu, and one that changes the page itself. */
const APP = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Notes</title>
<style>body{margin:0;font:16px/1.4 sans-serif} main{padding:12px} button{display:block;margin:6px 0} .row{height:120px;border-bottom:1px solid #ddd}
.dialog{position:fixed;inset:80px 20px auto 20px;background:#fff;border:1px solid #333;padding:16px}
.menu{position:fixed;top:60px;right:20px;background:#fff;border:1px solid #333;padding:8px}</style></head><body>
<main id="main"></main><div id="layer"></div>
<script>
  let shown = "Inbox";
  let layer = null;
  function draw() {
    const main = document.getElementById("main"); main.textContent = "";
    const h = document.createElement("h1"); h.textContent = shown; main.append(h);
    const add = (name, onclick) => { const b = document.createElement("button"); b.type = "button"; b.textContent = name; b.onclick = onclick; main.append(b); };
    add("Show archive", () => { shown = shown === "Inbox" ? "Archive" : "Inbox"; draw(); });
    add("Open note settings", () => { layer = "dialog"; drawLayer(); });
    add("Sort by", () => { layer = "menu"; drawLayer(); });
    for (let n = 1; n <= 30; n += 1) { const r = document.createElement("div"); r.className = "row"; r.textContent = shown + " note " + n; main.append(r); }
  }
  function drawLayer() {
    const box = document.getElementById("layer"); box.textContent = "";
    if (layer === "dialog") {
      box.innerHTML = '<div class="dialog" role="dialog" aria-modal="true" aria-label="Note settings"><h2>Note settings</h2><p>Font size and color</p><button type="button" id="close">Close settings</button></div>';
      document.getElementById("close").onclick = () => { layer = null; drawLayer(); };
    } else if (layer === "menu") {
      box.innerHTML = '<div class="menu" role="menu"><div role="menuitem" tabindex="0">Newest first</div><div role="menuitem" tabindex="0">Oldest first</div></div>';
      for (const item of box.querySelectorAll("[role=menuitem]")) item.onclick = () => { layer = null; drawLayer(); };
    }
  }
  draw();
</script></body></html>`;

const needsProject = (name, body) =>
  PROJECT && !NO_SKILL_DEPS ? test(name, { timeout: 600_000 }, body) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test" }, body);

needsProject("a state with a dialog or menu open does not ask for the whole page, so its capture prints no note", async () => {
  const server = http.createServer((request, response) => {
    if (new URL(request.url, "http://x").pathname !== "/") return response.writeHead(404).end();
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(APP);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  const root = mkdtempSync(path.join(tmpdir(), "explore-open-surface-"));
  made.push(root);
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(root, "node_modules"));
  write(root, "index.html", "<!doctype html><p>Notes</p>\n");
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: base, clock: "2026-11-13T18:40:00", devices: { phone: { touch: true, only: true } }, pictureScale: 1 }));
  const explored = await run(process.execPath, toolArgs("explore.mjs", root, ["--canvas", "notes"]), { cwd: root });
  assert.equal(explored.code, 0, explored.output);
  const out = JSON.parse(readFileSync(path.join(root, "design-canvas/generated/notes.json"), "utf8"));
  const screens = out.flows.flatMap((flow) => flow.screens).filter((one) => one.device === "phone");
  const list = JSON.stringify(screens.map((one) => [one.id, one.steps, one.stateKind, one.fullPage ?? false]));
  const pressed = (name) => screens.find((one) => one.steps.length > 0 && Object.values(one.steps.at(-1))[0] === name);
  const page = screens.find((one) => one.steps.length === 0);
  const archive = pressed("Show archive");
  const dialog = pressed("Open note settings");
  const menu = pressed("Sort by");
  assert.ok(page && archive && dialog && menu, `the page, the archive, the dialog and the menu: ${list}`);
  assert.equal(page.fullPage, true, `the page is photographed whole: ${list}`);
  assert.equal(archive.fullPage, true, `the page in another arrangement is photographed whole: ${list}`);
  assert.equal(dialog.fullPage, undefined, `the dialog's state does not ask for the whole page: ${list}`);
  assert.equal(menu.fullPage, undefined, `the menu's state does not ask for the whole page: ${list}`);
  /* Every state with a surface open, whatever opened it: none asks. */
  for (const one of screens.filter((entry) => ["dialog", "alertdialog", "menu", "listbox"].includes(entry.stateKind))) assert.notEqual(one.fullPage, true, `${one.id}: ${list}`);

  /* The capture of the explored canvas, as snap declares it: no note, the open states one screen tall, the long page whole. */
  const declaration = { title: "Notes", note: "Every state", viewport: { w: 1440, h: 900 }, frameScale: 0.8, ...(out.devices ? { devices: out.devices } : {}), kinds: out.kinds, flows: out.flows };
  write(root, "design-canvas/project/flows.ts", `export const CANVASES = ${JSON.stringify({ notes: declaration }, null, 2)};\n`);
  const captured = await run(process.execPath, toolArgs("capture.mjs", root, ["--canvas", "notes", "--url", base, "--no-login-check", "--no-warm", "--all", "--delta-out", path.join(root, "delta")]), { cwd: root });
  assert.equal(captured.code, 0, captured.output);
  assert.doesNotMatch(captured.output, /asks for the whole page, but a dialog/, "no frame the explorer wrote gets the note");
  const shots = JSON.parse(readFileSync(path.join(root, "design-canvas/shots/notes/manifest.json"), "utf8")).shots;
  const shotOf = (one) => shots.find((shot) => shot.screenId === one.id);
  assert.ok(shotOf(page)?.wholePage, `the long page is photographed whole: ${JSON.stringify(shotOf(page))?.slice(0, 300)}`);
  for (const one of [dialog, menu]) {
    const shot = shotOf(one);
    assert.ok(shot && !shot.wholePage && shot.h <= 874, `${one.id} is one screen: ${JSON.stringify(shot)?.slice(0, 300)}`);
  }
});
