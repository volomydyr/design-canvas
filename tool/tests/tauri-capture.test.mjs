/**
 * A Tauri app's pages are photographed in Safari's engine (page-engine.mjs, webkit-shot.mjs): the real `capture.mjs` on a
 * Tauri-shaped project (a web front end beside src-tauri/tauri.conf.json, no Rust build) writes WebP pictures of a page whose
 * own words say it was drawn by WebKit, at the window's size; the same page in a project without src-tauri is drawn by Chromium.
 *
 * Needs Playwright with its WebKit build and esbuild, which a project carries and the skill does not: point CANVAS_TEST_PROJECT at
 * a project that has both (only its node_modules is used).
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/tauri-capture.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { toolArgs } from "./skill-tools.mjs";

const PROJECT = process.env.CANVAS_TEST_PROJECT;
const made = [];
const servers = [];
after(() => {
  for (const one of servers) one.close();
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/* The page writes which engine drew it and at what width, so the picture's words prove both. */
const PAGE =
  "<!doctype html><html><head><meta charset='utf-8'><title>Notes</title><style>body{font:16px sans-serif;margin:24px}</style></head><body>" +
  "<h1>Notes</h1><p id='engine'></p><p id='width'></p>" +
  "<script>document.getElementById('engine').textContent = /Chrome\\//.test(navigator.userAgent) ? 'Drawn by Chromium' : /AppleWebKit/.test(navigator.userAgent) ? 'Drawn by WebKit' : 'Drawn by another engine';" +
  "document.getElementById('width').textContent = 'Window ' + window.innerWidth + ' wide';</script></body></html>";

async function server() {
  const one = http.createServer((request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(PAGE);
  });
  await new Promise((resolve) => one.listen(0, "127.0.0.1", resolve));
  servers.push(one);
  return `http://127.0.0.1:${one.address().port}`;
}

function project({ tauri }) {
  const dir = mkdtempSync(path.join(tmpdir(), "tauri-capture-"));
  made.push(dir);
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(dir, "node_modules"));
  if (tauri) {
    mkdirSync(path.join(dir, "src-tauri"), { recursive: true });
    writeFileSync(path.join(dir, "src-tauri", "tauri.conf.json"), JSON.stringify({ productName: "Notes", app: { windows: [{ title: "Notes", width: 1000, height: 680 }] } }));
  }
  mkdirSync(path.join(dir, "design-canvas", "project"), { recursive: true });
  const declaration = { title: "Notes", note: "The notes page.", viewport: { w: 1000, h: 680 }, frameScale: 0.8, flows: [{ id: "notes", title: "Notes", note: "Frames", screens: [{ id: "notes", label: "Notes", note: "The page", route: "/", kind: "Notes", expect: ["Notes"], oneViewport: true }], edges: [] }] };
  writeFileSync(path.join(dir, "design-canvas", "project", "flows.ts"), `export const CANVASES = ${JSON.stringify({ notes: declaration }, null, 2)};\n`);
  return dir;
}

function capture(dir, url) {
  return new Promise((resolve) => {
    let out = "";
    const child = spawn(process.execPath, toolArgs("capture.mjs", dir, ["--canvas", "notes", "--url", url, "--no-login-check", "--delta-out", path.join(dir, "delta")]), { cwd: dir });
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    child.on("close", (code) => resolve({ code, out }));
  });
}
const shotOf = (dir) => JSON.parse(readFileSync(path.join(dir, "design-canvas", "shots", "notes", "manifest.json"), "utf8")).shots.find((one) => one.screenId === "notes");
const isWebp = (file) => {
  const head = readFileSync(file).subarray(0, 12).toString("latin1");
  return head.startsWith("RIFF") && head.slice(8, 12) === "WEBP";
};
const skip = PROJECT ? false : "set CANVAS_TEST_PROJECT to a project that has playwright (with its WebKit build) and esbuild to run this test";

test("a Tauri app's page is photographed in Safari's engine at its window's width, as WebP; a plain web app's in Chromium", { skip, timeout: 300_000 }, async () => {
  const url = await server();

  const tauri = project({ tauri: true });
  const run = await capture(tauri, url);
  const shot = shotOf(tauri);
  assert.ok(shot, run.out.slice(-2500));
  const words = (shot.words ?? []).join("\n");
  assert.match(words, /Drawn by WebKit/, words);
  assert.match(words, /Window 1000 wide/, words);
  assert.ok(isWebp(path.join(tauri, "design-canvas", "shots", "notes", shot.file)), "the picture is WebP, as every capture writes");
  assert.ok(isWebp(path.join(tauri, "design-canvas", "shots", "notes", "small", shot.file)), "and so is its small copy");

  const web = project({ tauri: false });
  const plain = await capture(web, url);
  const other = shotOf(web);
  assert.ok(other, plain.out.slice(-2500));
  assert.match((other.words ?? []).join("\n"), /Drawn by Chromium/, "a plain web app keeps Chromium");
});
