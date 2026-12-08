/**
 * A capture that is stopped, or meets a cold server, leaves the canvas as it was: no frame hidden, no frame owed for nothing.
 *
 *   node --test tool/tests/capture-stops.test.mjs
 *
 * 1. A run stopped before it finished (a signal, or its browser killed under it once the round that started it is gone, which is
 *    what a stopped round's watchdog does) records none of the frames it did not finish as failed (`rounds/<slug>/last-run.json`).
 *    A browser killed while its run goes on (the system ending it for memory) is opened again once and every frame is taken.
 * 2. A page that does not open on the first visit to its route in a run (a cold dev server compiling it) is opened once more
 *    and the frame taken again, alone, before it counts as failed.
 * 3. A frame with a good picture whose retake fails keeps showing the good picture: a retake that never holds still is not
 *    written over it.
 *
 * Each test runs the real `capture.mjs` against a small server in this process, with the skill's own Playwright.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import { NO_SKILL_DEPS } from "./skill-tools.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const skip = NO_SKILL_DEPS ? { skip: NO_SKILL_DEPS } : { timeout: 180_000 };

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/* ------------------------------------------------------------------ the server */

const page = (body) => `<!doctype html><html><head><meta charset="utf-8"><title>Fixture</title></head><body style="font:16px sans-serif">${body}</body></html>`;
const state = { coldSeen: 0, hung: [] };
let server;
let base;
before(async () => {
  if (NO_SKILL_DEPS) return;
  server = http.createServer((req, res) => {
    const at = new URL(req.url, "http://x").pathname;
    if (at === "/hang") {
      /* Never answered: the page is still opening when the run is stopped. */
      state.hung.push(res);
      return;
    }
    if (at === "/cold" && state.coldSeen++ === 0) {
      /* The first request to a route a cold server is still compiling: dropped. */
      req.socket.destroy();
      return;
    }
    res.writeHead(200, { "content-type": "text/html" });
    if (at === "/tick") return res.end(page('<h1>Ticking</h1><p id="t">0</p><script>let n=0;setInterval(()=>{document.getElementById("t").textContent=String(++n)},40)</script>'));
    return res.end(page(`<h1>Cold Route</h1><p>${at}</p>`));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  for (const res of state.hung) res.destroy();
  server?.close();
});

/* ------------------------------------------------------------------ a scratch project and a capture run */

const frame = (id, route, expect) => ({ id, label: id, route, url: route, view: "flow", expect: [expect], network: [], sparse: true, oneViewport: true });

function project(screens, { shots = [] } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "canvas-capture-stops-"));
  made.push(root);
  writeFileSync(path.join(root, "package.json"), "{}\n");
  const canvas = path.join(root, "design-canvas");
  mkdirSync(path.join(canvas, "shots", "stops"), { recursive: true });
  const screensFile = path.join(root, "screens.json");
  writeFileSync(screensFile, JSON.stringify({ viewport: { w: 800, h: 600 }, screens, network: [], explorations: [], successors: {} }));
  if (shots.length) {
    writeFileSync(path.join(canvas, "shots", "stops", "manifest.json"), JSON.stringify({ shots }));
    for (const shot of shots) writeFileSync(path.join(canvas, "shots", "stops", shot.file), "a good picture");
  }
  return { root, canvas, screensFile };
}

/** `capture.mjs` run for real: resolves to `{ code, out }`; `child` and `soFar()` for a test that acts while it runs. */
function capture({ root, screensFile }, extra = [], env = {}) {
  let out = "";
  const child = spawn(
    process.execPath,
    [path.join(TOOL, "capture.mjs"), "--canvas", "stops", "--screens-file", screensFile, "--url", base, "--no-warm", "--no-login-check", "--no-delta", "--lanes", "1", ...extra, "--project", root],
    { cwd: root, env: { ...process.env, CLAUDECODE: "", ...env } },
  );
  child.stdout.on("data", (chunk) => (out += chunk));
  child.stderr.on("data", (chunk) => (out += chunk));
  const done = new Promise((resolve) => child.on("close", (code) => resolve({ code, out })));
  return { child, done, soFar: () => out };
}

const until = async (check, what, ms = 60_000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
};
const lastRun = (canvas) => {
  const file = path.join(canvas, "rounds", "stops", "last-run.json");
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
};
const manifest = (canvas) => JSON.parse(readFileSync(path.join(canvas, "shots", "stops", "manifest.json"), "utf8"));

/** The browser a process launched: its direct child leading its own group with Playwright's pipe flag. */
function browserOf(pid) {
  const rows = execFileSync("ps", ["-axo", "pid=,ppid=,pgid=,command="], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    .split("\n")
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line))
    .filter(Boolean);
  const found = rows.find((one) => Number(one[2]) === pid && one[1] === one[3] && one[4].includes("--remote-debugging-pipe"));
  return found ? Number(found[1]) : null;
}

/* ------------------------------------------------------------------ 1. a stopped run */

test("a run stopped by a signal while a page is opening records no failed frame", skip, async () => {
  const one = project([frame("hang-signal", "/hang", "Never")]);
  const run = capture(one);
  await until(() => /capturing 1 screen/.test(run.soFar()), "the capture to start its frames");
  await new Promise((resolve) => setTimeout(resolve, 500));
  run.child.kill("SIGTERM");
  const { code, out } = await run.done;
  assert.notEqual(code, 0, out);
  assert.equal(lastRun(one.canvas)?.failed?.includes("hang-signal") ?? false, false, out);
});

test("a run whose browser is killed after the round that started it is gone records the frames it did not finish as stopped, never as failed", skip, async () => {
  const one = project([frame("hang-killed", "/hang", "Never")]);
  /* A stand-in for the round that started the capture (`CANVAS_OWNER_PID`): gone before the browser, as when a round is stopped. */
  const owner = spawn("sleep", ["60"]);
  const run = capture(one, [], { CANVAS_OWNER_PID: String(owner.pid) });
  await until(() => /capturing 1 screen/.test(run.soFar()), "the capture to start its frames");
  let browser = null;
  await until(() => (browser = browserOf(run.child.pid)) !== null, "the capture's browser");
  await new Promise((resolve) => setTimeout(resolve, 500));
  owner.kill("SIGKILL");
  await new Promise((resolve) => setTimeout(resolve, 300));
  process.kill(-browser, "SIGKILL");
  const { out } = await run.done;
  assert.deepEqual(lastRun(one.canvas)?.failed ?? [], [], out);
  assert.match(out, /hang-killed/);
  assert.doesNotMatch(out, /it is opened again/, "a stopped run's browser is never opened again");
});

test("a browser killed while its run goes on is opened again once and every frame is taken", skip, async () => {
  const frames = Array.from({ length: 8 }, (_, n) => frame(`alive-${n}`, `/page-${n}`, "Cold Route"));
  const one = project(frames);
  const run = capture(one);
  await until(() => /^ok\s+alive-/m.test(run.soFar()), "a first frame taken");
  let browser = null;
  await until(() => (browser = browserOf(run.child.pid)) !== null, "the capture's browser");
  process.kill(-browser, "SIGKILL");
  const { code, out } = await run.done;
  assert.match(out, /capture: the browser closed under the run \(its process was killed \(SIGKILL\)[^\n]*it is opened again/, out);
  assert.equal(out.match(/it is opened again/g).length, 1, out);
  assert.equal(code, 0, out);
  assert.deepEqual(lastRun(one.canvas)?.failed ?? [], [], out);
  assert.deepEqual(manifest(one.canvas).shots.map((shot) => shot.screenId).sort(), frames.map((one) => one.id).sort(), out);
});

/* ------------------------------------------------------------------ 2. a cold first visit */

test("a page that does not open on its route's first visit is opened again and the frame taken alone before it can fail", skip, async () => {
  state.coldSeen = 0;
  const one = project([frame("cold-route", "/cold", "Cold Route")]);
  const { code, out } = await capture(one).done;
  assert.equal(code, 0, out);
  assert.match(out, /ok\s+cold-route/);
  assert.deepEqual(lastRun(one.canvas)?.failed ?? [], [], out);
  assert.equal(manifest(one.canvas).shots.find((shot) => shot.screenId === "cold-route")?.claims.every((claim) => claim.met), true);
});

/* ------------------------------------------------------------------ 3. a failed retake of a frame with a good picture */

test("a retake that never holds still keeps the frame's good picture on the canvas; a frame with none gets the failed one", skip, async () => {
  const good = { screenId: "tick", file: "tick.webp", w: 800, h: 600, claims: [{ claim: "Ticking", met: true }], stable: true, animated: false, controls: [], stamp: { decl: "older", sources: {} } };
  const one = project([frame("tick", "/tick", "Ticking"), frame("tick-new", "/tick", "Ticking")], { shots: [good] });
  const { out } = await capture(one, ["--all"]).done;
  const shots = manifest(one.canvas).shots;
  /* The good picture stays, so the canvas keeps showing the frame (`withoutFailed` hides a shot that did not hold still). */
  assert.deepEqual(shots.find((shot) => shot.screenId === "tick"), good, out);
  assert.equal(readFileSync(path.join(one.canvas, "shots", "stops", "tick.webp"), "utf8"), "a good picture");
  /* A frame with no picture before has nothing better to show: its unstable picture is written and stays hidden, as it was. */
  assert.equal(shots.find((shot) => shot.screenId === "tick-new")?.stable, false, out);
  assert.deepEqual(lastRun(one.canvas)?.failed?.sort(), ["tick", "tick-new"], out);
});
