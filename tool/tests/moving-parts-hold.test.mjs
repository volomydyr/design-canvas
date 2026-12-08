/**
 * Content that moves on by itself holds still for the explorer and the capture, on an app of several pages (not a one-page app):
 * a slide that turns every 2 seconds by the time since its data came in (read from `performance.now()` in an animation frame
 * loop), and a story whose card turns every 2.5 seconds unless its Next button is pressed. Each part's data takes 3 seconds, so
 * every wait for it outlasts a turn. The page also has a splash: a timer set while it loads shows its welcome 2.5 seconds later,
 * and that one fires. Slow timers set once the page has settled are held (`HOLD_SLOW_TIMERS` with `fromSettle`) and the page's
 * time stands still once it has settled (`FREEZE_TIME`, shoot.mjs), so the same state photographs identically twice, the explorer
 * keeps one state, not two, and the welcome shows in both.
 *
 *   node --test tool/tests/moving-parts-hold.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

import { NO_SKILL_DEPS, toolArgs } from "./skill-tools.mjs";

const skip = NO_SKILL_DEPS ? { skip: NO_SKILL_DEPS } : { timeout: 300_000 };

const APP = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Wrapped</title>
<style>body{margin:0;font:16px/1.4 sans-serif} main{padding:12px} dialog{border:0;padding:16px}</style></head><body>
<main><h1>Wrapped</h1><p id="splash">Starting</p><p id="slide">Slide A</p><p id="data">Loading</p>
<button type="button" id="open">Open story</button><a href="/other.html">Other page</a></main>
<dialog id="story" aria-label="Story"><p id="card">Story card 1</p><p id="story-data">Loading</p><button type="button" id="next">Next</button></dialog>
<script>
  /* Each part's data takes 3 seconds, so every wait for it outlasts a turn. */
  /* The slide turns by the time since the data came in, so its turn falls after the capture's wait for that data. */
  let t0 = null;
  fetch("/data").then((r) => r.text()).then((text) => { document.getElementById("data").textContent = text; t0 = performance.now(); });
  /* A splash: the page shows its welcome two and a half seconds after it loads, on a timer set while it loads. */
  setTimeout(() => (document.getElementById("splash").textContent = "Welcome home"), 2500);
  requestAnimationFrame(function turn() {
    const slide = t0 === null ? "A" : "ABC"[Math.floor((performance.now() - t0) / 2000) % 3];
    const el = document.getElementById("slide");
    if (el.textContent !== "Slide " + slide) el.textContent = "Slide " + slide;
    requestAnimationFrame(turn);
  });
  let card = 1, timer = null;
  const show = () => {
    document.getElementById("card").textContent = "Story card " + card;
    clearTimeout(timer);
    if (card < 3) timer = setTimeout(() => { card += 1; show(); }, 2500);
  };
  document.getElementById("open").onclick = () => { card = 1; document.getElementById("story").showModal(); show();
    document.getElementById("story-data").textContent = "Loading";
    fetch("/story").then((r) => r.text()).then((text) => (document.getElementById("story-data").textContent = text)); };
  document.getElementById("next").onclick = () => { if (card < 3) { card += 1; show(); } };
</script></body></html>`;
const OTHER = `<!doctype html><html><head><meta charset="utf-8"><title>Other</title></head><body><h1>Other page</h1></body></html>`;

const made = [];
let server;
let base;
before(async () => {
  if (NO_SKILL_DEPS) return;
  server = http.createServer((request, response) => {
    const at = new URL(request.url, "http://x").pathname;
    if (at === "/" || at === "/index.html") return response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(APP);
    if (at === "/data" || at === "/story") return setTimeout(() => response.writeHead(200, { "content-type": "text/plain" }).end(at === "/data" ? "Data in" : "Story in"), 3000);
    if (at === "/other.html") return response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(OTHER);
    response.writeHead(404).end();
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  if (server) await new Promise((done) => server.close(done));
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const run = (args, cwd) =>
  new Promise((resolve) => {
    let output = "";
    const child = spawn(process.execPath, args, { cwd, env: { ...process.env, CLAUDECODE: "" }, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (code) => resolve({ code, output }));
  });

/** A plain app of two served pages, so neither tool treats it as a one-page app. */
function project(prefix) {
  const root = mkdtempSync(path.join(tmpdir(), prefix));
  made.push(root);
  writeFileSync(path.join(root, "package.json"), "{}\n");
  mkdirSync(path.join(root, "public"), { recursive: true });
  writeFileSync(path.join(root, "public", "index.html"), APP);
  writeFileSync(path.join(root, "public", "other.html"), OTHER);
  mkdirSync(path.join(root, "design-canvas"), { recursive: true });
  writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify({ appUrl: base, clock: "2026-10-31T09:41:00", pictureScale: 1 }));
  return root;
}

test("a page that turns by itself is photographed the same twice, where its steps left it", skip, async () => {
  const root = project("moving-capture-");
  mkdirSync(path.join(root, "design-canvas", "shots", "wrapped"), { recursive: true });
  const screensFile = path.join(root, "screens.json");
  const screens = [
    { id: "page", label: "Page", route: "/", url: "/", view: "flow", steps: [], expect: ["Welcome home", "Slide A", "Data in"], network: [], oneViewport: true },
    { id: "story", label: "Story", route: "/", url: "/", view: "flow", steps: [{ click: "Open story" }], expect: ["Story card 1", "Story in"], network: [], oneViewport: true },
  ];
  writeFileSync(screensFile, JSON.stringify({ viewport: { w: 600, h: 400 }, screens, network: [], explorations: [], successors: {} }));
  const args = toolArgs("capture.mjs", root, ["--canvas", "wrapped", "--screens-file", screensFile, "--url", base, "--no-warm", "--no-login-check", "--no-delta", "--lanes", "1"]);
  const pictures = [];
  for (let round = 0; round < 2; round += 1) {
    const { output } = await run(args, root);
    const manifest = JSON.parse(readFileSync(path.join(root, "design-canvas", "shots", "wrapped", "manifest.json"), "utf8"));
    const met = Object.fromEntries(manifest.shots.map((shot) => [shot.screenId, shot.claims.map((claim) => [claim.claim, claim.met])]));
    assert.deepEqual(met.page, [["Welcome home", true], ["Slide A", true], ["Data in", true]], output);
    assert.deepEqual(met.story, [["Story card 1", true], ["Story in", true]], output);
    const hashes = {};
    for (const shot of manifest.shots) hashes[shot.screenId] = createHash("sha256").update(readFileSync(path.join(root, "design-canvas", "shots", "wrapped", shot.file))).digest("hex");
    pictures.push(hashes);
  }
  assert.deepEqual(pictures[0], pictures[1], "each state photographs identically twice");
});

test("the explorer keeps one state for a page that turns by itself, and a story card only where Next was pressed", skip, async () => {
  const root = project("moving-explore-");
  const { code, output } = await run(toolArgs("explore.mjs", root, ["--canvas", "wrapped", "--routes", "/", "--no-pictures"]), root);
  assert.equal(code, 0, output);
  const out = JSON.parse(readFileSync(path.join(root, "design-canvas", "generated", "wrapped.json"), "utf8"));
  const screens = out.flows.flatMap((flow) => flow.screens);
  const list = JSON.stringify(screens.map((one) => [one.id, one.steps, one.expect]));
  const words = (one) => JSON.stringify([one.label, one.note, one.expect]);
  assert.ok(!screens.some((one) => /Slide [BC]|Starting/.test(words(one))), `nothing turned by itself: ${list}`);
  const pages = screens.filter((one) => one.steps.length === 0);
  assert.equal(pages.length, 1, `one state for the page at rest: ${list}`);
  assert.ok(screens.some((one) => /Story card 1/.test(words(one))), `the story's first card: ${list}`);
  for (const one of screens.filter((screen) => /Story card [23]/.test(words(screen))))
    assert.ok(one.steps.some((step) => Object.values(step).includes("Next")), `a later card is reached only by pressing Next: ${list}`);
});
