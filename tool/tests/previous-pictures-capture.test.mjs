/**
 * The real capture keeps each changed frame's earlier picture (tool/previous-pictures.mjs) where the canvas serves it from: a page
 * photographed, changed, photographed again leaves its first picture in `shots/<slug>/previous/`, named by the picture it came
 * before; a third run that changes another page leaves it there; a page that did not change keeps nothing.
 *
 *   node --test tool/tests/previous-pictures-capture.test.mjs
 *
 * Runs the real `capture.mjs` against a small server in this process, with the skill's own Playwright.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import { NO_SKILL_DEPS } from "./skill-tools.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const skip = NO_SKILL_DEPS ? { skip: NO_SKILL_DEPS } : { timeout: 300_000 };
const hashOf = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);

/* What each page says; a run changes it between captures. */
const words = { "/": "Welcome back", "/list": "Three items" };
const page = (text) => `<!doctype html><html><head><meta charset="utf-8"><title>Lab</title></head><body style="margin:0;font:24px sans-serif;background:#fff">
<main style="padding:40px"><h1 style="margin:0 0 16px">${text}</h1><p>Plain page with a short list of things to do this week</p>
<ul><li>Order labels for the shelf</li><li>Call the supplier about the van</li><li>Count the stock in the back room</li><li>Pay the rent before Friday</li></ul></main></body></html>`;

let server;
let base;
const made = [];
before(async () => {
  if (NO_SKILL_DEPS) return;
  server = http.createServer((req, res) => {
    const at = new URL(req.url, "http://x").pathname;
    res.writeHead(200, { "content-type": "text/html" });
    res.end(page(words[at] ?? "Not here"));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server?.close();
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const screen = (id, route) => ({ id, label: id, route, url: route, view: "flow", steps: [], expect: [], network: [], oneViewport: true });

function project(settings = null) {
  const root = mkdtempSync(path.join(tmpdir(), "canvas-previous-"));
  made.push(root);
  writeFileSync(path.join(root, "package.json"), "{}\n");
  mkdirSync(path.join(root, "design-canvas", "shots", "lab"), { recursive: true });
  if (settings) writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify(settings));
  const screensFile = path.join(root, "screens.json");
  writeFileSync(screensFile, JSON.stringify({ viewport: { w: 600, h: 400 }, screens: [screen("home", "/"), screen("list", "/list")], network: [], explorations: [], successors: {} }));
  return { root, screensFile };
}

function capture({ root, screensFile }) {
  let out = "";
  const child = spawn(
    process.execPath,
    [path.join(TOOL, "capture.mjs"), "--canvas", "lab", "--screens-file", screensFile, "--url", base, "--all", "--no-warm", "--no-login-check", "--lanes", "1", "--no-next", "--project", root],
    { cwd: root, env: { ...process.env, CLAUDECODE: "" } },
  );
  child.stdout.on("data", (chunk) => (out += chunk));
  child.stderr.on("data", (chunk) => (out += chunk));
  return new Promise((resolve) => child.on("close", (code) => resolve({ code, out })));
}

const shotsDir = (root) => path.join(root, "design-canvas", "shots", "lab");
const manifest = (root) => Object.fromEntries(JSON.parse(readFileSync(path.join(shotsDir(root), "manifest.json"), "utf8")).shots.map((shot) => [shot.screenId, shot]));
const previousDir = (root) => path.join(root, "design-canvas", "shots", "lab", "previous");
const index = (root) => {
  try {
    return JSON.parse(readFileSync(path.join(previousDir(root), "index.json"), "utf8")).frames;
  } catch {
    return {};
  }
};

/**
 * The reviewer opens the canvas for the first time, as the canvas's comments route records it (`viewedAt`), on the round that
 * passed: what the reviewer's page is served (`recordPassed`), so its pictures are ones they were shown.
 */
async function firstVisit(canvasDir, slug = "main") {
  const { commentPaths, readCommentFile, writeCommentFile } = await import("../../core/comment-file.mjs");
  const { recordPassed } = await import("../passed-state.mjs");
  recordPassed(canvasDir, slug);
  const paths = commentPaths(canvasDir, slug);
  const file = await readCommentFile(paths);
  await writeCommentFile(paths, { ...file, viewedAt: new Date().toISOString(), waiting: {} }, "first visit");
}

test("a changed page's first picture is kept for the canvas, and stays through a later run of other pages", skip, async () => {
  const one = project();
  words["/"] = "Welcome back";
  words["/list"] = "Three items";
  const first = await capture(one);
  assert.ok(existsSync(path.join(shotsDir(one.root), "home.webp")), first.out);
  const homeFirst = readFileSync(path.join(shotsDir(one.root), "home.webp"));
  assert.deepEqual(index(one.root), {}, "nothing earlier on a first capture");
  await firstVisit(path.join(one.root, "design-canvas"), "lab");

  words["/"] = "Good morning, here is your day";
  const second = await capture(one);
  const kept = index(one.root);
  assert.deepEqual(Object.keys(kept), ["home"], second.out);
  assert.equal(kept.home.hash, hashOf(homeFirst));
  assert.equal(kept.home.current, manifest(one.root).home.hash, "named by the picture it came before");
  assert.ok(readFileSync(path.join(previousDir(one.root), "home.webp")).equals(homeFirst));
  assert.deepEqual([kept.home.w, kept.home.h], [manifest(one.root).home.w, manifest(one.root).home.h]);

  words["/list"] = "Four items";
  const third = await capture(one);
  const later = index(one.root);
  assert.deepEqual(Object.keys(later).sort(), ["home", "list"], third.out);
  assert.equal(later.home.hash, hashOf(homeFirst), "the home page's earlier picture survives a run that changed another page");
  assert.equal(later.home.current, manifest(one.root).home.hash);
});

test("on a canvas photographed at 2x the earlier picture keeps its own scale", skip, async () => {
  const one = project({ pictureScale: 2 });
  words["/"] = "Welcome back";
  words["/list"] = "Three items";
  await capture(one);
  const first = readFileSync(path.join(shotsDir(one.root), "home.webp"));
  await firstVisit(path.join(one.root, "design-canvas"), "lab");
  words["/"] = "Good evening, here is your day";
  const second = await capture(one);
  const kept = index(one.root);
  assert.equal(kept.home?.hash, hashOf(first), second.out);
  assert.equal(kept.home.scale, 2);
  assert.equal(manifest(one.root).home.scale, 2);
  assert.deepEqual([kept.home.w, kept.home.h], [manifest(one.root).home.w, manifest(one.root).home.h], "sizes in CSS pixels, as the manifest's");
});
