/**
 * A frame is judged loading by what its picture shows, and the capture waits for a page that is still loading while it makes
 * progress (`VISIBLE_LOADING`, `holdWhileLoading`, shoot.mjs and capture.mjs):
 *   - a loading line the picture does not show (hidden, clipped to a pixel for screen readers, under another surface) is no loading
 *     mark: the shot records none, though its words hold the line;
 *   - ten pages loading one slow shared resource at once (each answer waits longer the more pages ask at the same time) are all
 *     photographed loaded, in one batch of ten lanes;
 *   - a page that never loads is taken once more alone after its batch, then photographed as it is with its loading mark recorded,
 *     which check-canvas names;
 *   - a page already loaded is not held at all.
 *
 * Runs the real `capture.mjs` in a scratch project against a small server of its own. Needs Playwright and esbuild, which a
 * project carries and the skill does not: point CANVAS_TEST_PROJECT at a project that has both (only its node_modules is used).
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/capture-loading.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { stillLoadingLine } from "../check-canvas.mjs";
import { toolArgs } from "./skill-tools.mjs";

const PROJECT = process.env.CANVAS_TEST_PROJECT;
const made = [];
const servers = [];
after(() => {
  for (const one of servers) one.close();
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const head = "<!doctype html><html><head><meta charset='utf-8'><title>Video</title><style>body{font:16px sans-serif;margin:24px}</style></head><body><h1>Video</h1>";
/* Loaded, with a loading line the picture does not show: hidden, clipped for screen readers, and under a card laid over it. */
const HIDDEN =
  `${head}<p>Timeline ready, three clips</p>` +
  "<p hidden>Loading video…</p>" +
  "<p style='position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)'>Loading video…</p>" +
  "<div style='position:relative;height:60px'><p style='margin:0'>Loading video…</p><div style='position:absolute;inset:0;background:#fff'>Preview</div></div>" +
  "</body></html>";
const LOADED = `${head}<p>Timeline ready, three clips</p></body></html>`;
const NEVER = `${head}<p>Loading video…</p></body></html>`;
/* Says "Loading video…" until the shared resource answers; each page then names itself, since different pages that come out
   byte-identical are refused as a loading screen served to all of them. */
const SHARED = (n) =>
  `${head}<p id='state'>Loading video…</p><script>fetch('/resource?page=${n}').then(function (r) { return r.text(); }).then(function (t) { document.getElementById('state').textContent = 'Timeline ready, ' + t + ' on page ${n}'; });</script></body></html>`;

/** The fixture: each answer of /resource waits `PER_PAGE_MS` for every page asking for it at the same time. */
const PER_PAGE_MS = 800;
async function fixture() {
  let waiting = 0;
  const server = http.createServer((request, response) => {
    const route = request.url.split("?")[0];
    if (route === "/resource") {
      waiting += 1;
      const delay = PER_PAGE_MS * waiting;
      setTimeout(() => {
        waiting -= 1;
        response.writeHead(200, { "content-type": "text/plain" });
        response.end("three clips");
      }, delay);
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    const shared = /^\/shared-(\d+)$/.exec(route);
    response.end(shared ? SHARED(shared[1]) : route === "/hidden" ? HIDDEN : route === "/never" ? NEVER : LOADED);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  return `http://127.0.0.1:${server.address().port}`;
}

function project(screens) {
  const dir = mkdtempSync(path.join(tmpdir(), "capture-loading-"));
  made.push(dir);
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(dir, "node_modules"));
  mkdirSync(path.join(dir, "design-canvas", "project"), { recursive: true });
  const declaration = { title: "Video", note: "Frames of a page that loads a video.", viewport: { w: 1024, h: 700 }, frameScale: 0.8, flows: [{ id: "video", title: "Video", note: "Frames", screens, edges: [] }] };
  writeFileSync(path.join(dir, "design-canvas", "project", "flows.ts"), `export const CANVASES = ${JSON.stringify({ video: declaration }, null, 2)};\n`);
  return dir;
}
const screen = (id, route) => ({ id, label: id, note: "A frame", route, kind: "Video", expect: ["Video"], oneViewport: true });

function capture(dir, url, lanes) {
  return new Promise((resolve) => {
    let out = "";
    const started = Date.now();
    const child = spawn(process.execPath, toolArgs("capture.mjs", dir, ["--canvas", "video", "--url", url, "--no-login-check", "--lanes", String(lanes), "--delta-out", path.join(dir, "delta")]), { cwd: dir });
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    child.on("close", (code) => resolve({ code, out, seconds: (Date.now() - started) / 1000 }));
  });
}
const shotsOf = (dir) => JSON.parse(readFileSync(path.join(dir, "design-canvas", "shots", "video", "manifest.json"), "utf8")).shots;
const summed = (out) => /time in frames, summed: .*/.exec(out)?.[0] ?? "";
const loadingTime = (out) => Number(/loading ([\d.]+)s/.exec(summed(out))?.[1] ?? 0);
const skip = PROJECT ? false : "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test";

test("a loading line the picture does not show is no loading mark, and a loaded page is not held", { skip, timeout: 300_000 }, async () => {
  const url = await fixture();
  const dir = project([screen("hidden", "/hidden"), ...Array.from({ length: 5 }, (_, k) => screen(`loaded-${k + 1}`, "/loaded"))]);
  const run = await capture(dir, url, 6);
  console.log(`capture-loading, loaded pages: ${run.seconds.toFixed(1)} s in all; ${summed(run.out)}`);
  const shots = shotsOf(dir);
  const hidden = shots.find((one) => one.screenId === "hidden");
  assert.ok(hidden, run.out.slice(-2000));
  assert.equal(stillLoadingLine(hidden.words), "Loading video…", "its words hold the line");
  assert.equal(hidden.loading, undefined, "but its picture shows none, so no loading mark is recorded");
  assert.doesNotMatch(run.out, /taken again alone after this batch/);
  assert.ok(loadingTime(run.out) < 0.5, `no frame was held: ${summed(run.out)}`);
});

test("ten pages loading one slow shared resource at once are all photographed loaded", { skip, timeout: 300_000 }, async () => {
  const url = await fixture();
  const dir = project(Array.from({ length: 10 }, (_, k) => screen(`shared-${k + 1}`, `/shared-${k + 1}`)));
  const run = await capture(dir, url, 10);
  console.log(`capture-loading, ten shared: ${run.seconds.toFixed(1)} s in all; ${summed(run.out)}`);
  const shots = shotsOf(dir);
  assert.equal(shots.length, 10, run.out.slice(-3000));
  for (const one of shots) {
    assert.match((one.words ?? []).join("\n"), /Timeline ready, three clips/, `${one.screenId} is photographed loaded`);
    assert.equal(one.loading, undefined, `${one.screenId} records no loading mark`);
  }
});

test("a page that never loads is taken alone twice more, then fails by name and is not written", { skip, timeout: 300_000 }, async () => {
  const url = await fixture();
  const dir = project([screen("never", "/never"), screen("loaded", "/loaded")]);
  const run = await capture(dir, url, 2);
  console.log(`capture-loading, never: ${run.seconds.toFixed(1)} s in all; ${summed(run.out)}`);
  assert.equal(run.out.split("\n").filter((line) => /^hold never .*still showing "Loading video…" when photographed, taken again alone after this batch/.test(line)).length, 1, run.out.slice(-3000));
  assert.equal(run.out.split("\n").filter((line) => /^hold never .*\(try 2\), taken a last time alone after a longer wait/.test(line)).length, 1, run.out.slice(-3000));
  assert.match(run.out, /^FAIL never +never finished loading in 3 tries, no picture written/m);
  assert.equal(shotsOf(dir).find((one) => one.screenId === "never"), undefined, "nothing of it is written");
  assert.match(run.out, /1 frame\(s\) never finished loading and were not written: never\. Once the app shows them loaded, take exactly these again: .*capture\.mjs --canvas video --only never/);
  assert.notEqual(run.code, 0);
});
