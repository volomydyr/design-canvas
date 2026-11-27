/**
 * A frame that asks for the whole page (`fullPage: true`) is photographed down to the page's end, however many screens that is,
 * and stops only at 8000px (`MAX_PAGE_H` in shoot.mjs). Proved with the real `capture.mjs` on pages of the lengths long frames
 * have in real canvases: three and a half to nine screens on a desktop, nine on a phone.
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/whole-page-length.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { MAX_PAGE_H } from "../shoot.mjs";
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
const needsProject = (name, body) =>
  PROJECT && !NO_SKILL_DEPS ? test(name, { timeout: 600_000 }, body) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test" }, body);

/** A page exactly `h` pixels tall: a heading at its top and a band of color with words in it along its bottom. */
const tallPage = (h) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Tall</title>
<style>body{margin:0;font:16px/1.4 sans-serif} .page{position:relative;height:${h}px;background:linear-gradient(#ffffff,#e9ecef)}
h1{margin:0;padding:12px} .end{position:absolute;left:0;right:0;bottom:0;height:40px;margin:0;background:#c2255c;color:#fff}</style></head>
<body><div class="page"><h1>Top of the page</h1><p class="end">End of the page</p></div></body></html>`;

const run = (command, args, options = {}) =>
  new Promise((resolve) => {
    let output = "";
    const child = spawn(command, args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (code) => resolve({ code, output }));
  });

/* Lengths taken from long whole-page frames of real canvases, in screens of their own viewport. */
const FRAMES = [
  { id: "three-and-a-half", viewport: { w: 1440, h: 900 }, h: 3281 },
  { id: "almost-four", viewport: { w: 1440, h: 900 }, h: 3510 },
  { id: "four-and-a-half", viewport: { w: 1440, h: 900 }, h: 4149 },
  { id: "phone-nine", viewport: { w: 402, h: 874 }, h: 7866 },
  { id: "past-the-limit", viewport: { w: 1440, h: 900 }, h: 9000 },
];

needsProject("a whole page is photographed down to its end, three screens or nine, and stops only at 8000px", async () => {
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, "http://x");
    if (url.pathname !== "/tall") return response.writeHead(404).end();
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(tallPage(Number(url.searchParams.get("h"))));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  const root = mkdtempSync(path.join(tmpdir(), "whole-page-length-"));
  made.push(root);
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(root, "node_modules"));
  mkdirSync(path.join(root, "design-canvas", "project"), { recursive: true });
  writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify({ appUrl: base }));
  const screens = FRAMES.map((one) => ({
    id: one.id,
    label: one.id,
    note: "A long page",
    route: `/tall?h=${one.h}`,
    kind: "Long",
    expect: ["Top of the page"],
    fullPage: true,
    ...(one.viewport.w === 1440 ? {} : { viewport: one.viewport }),
  }));
  const declaration = { title: "Long", note: "Long pages.", viewport: { w: 1440, h: 900 }, frameScale: 0.8, flows: [{ id: "long", title: "Long", note: "Long pages.", screens, edges: [] }] };
  writeFileSync(path.join(root, "design-canvas", "project", "flows.ts"), `export const CANVASES = ${JSON.stringify({ long: declaration }, null, 2)};\n`);
  const captured = await run(process.execPath, toolArgs("capture.mjs", root, ["--canvas", "long", "--url", base, "--no-login-check", "--no-warm", "--all", "--delta-out", path.join(root, "delta")]), { cwd: root });
  assert.equal(captured.code, 0, captured.output);
  const manifest = JSON.parse(readFileSync(path.join(root, "design-canvas", "shots", "long", "manifest.json"), "utf8"));
  const heights = Object.fromEntries(manifest.shots.map((shot) => [shot.screenId, shot.h]));
  for (const one of FRAMES) {
    const shot = manifest.shots.find((entry) => entry.screenId === one.id);
    assert.ok(shot?.wholePage, `${one.id} is photographed whole: ${JSON.stringify(heights)}`);
    assert.equal(shot.h, Math.min(one.h, MAX_PAGE_H), `${one.id}: a page ${one.h}px tall at ${one.viewport.w}x${one.viewport.h} is photographed ${Math.min(one.h, MAX_PAGE_H)}px tall: ${JSON.stringify(heights)}`);
  }
  assert.doesNotMatch(captured.output, /asks for the whole page, but/, "no frame here has a surface open");
});
