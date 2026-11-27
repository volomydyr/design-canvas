/**
 * A page that can never show what its frames wait for stops early, and a page that is merely slow never does, on real pages:
 *
 *   node --test tool/tests/capture-early-stop.test.mjs
 *
 * 1. The rule alone (capture-breaker.mjs): a wait may end early only while three frames of one page wait on (or failed at) the
 *    same step and none of that page got past it.
 * 2. Frames of a page that sits completely still and lacks the target end their 120 s waits once it has been still for 30 s, the
 *    breaker trips, and the capture ends with ONE_CAUSE_EXIT well before the declared wait; the line says what was seen and the
 *    flag that keeps the whole wait. The running app check, on an app that lacks the target too, costs seconds.
 * 3. Pages that keep working and show the target after 70 s pass as before: one making requests, one changing its document, one
 *    silent on a timer of its own, and pages that only compute for 40 s, in a worker or on the main thread in chunks. A page whose
 *    worker sits idle is still, and stops early.
 * 4. One or two frames waiting on a still page keep their whole declared wait, and so does a page one frame of which got past the
 *    step; `--full-waits` keeps every wait whole.
 *
 * Each test runs the real `capture.mjs` against small servers in this process, with the skill's own Playwright.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import * as breakerModule from "../capture-breaker.mjs";
import { NO_SKILL_DEPS } from "./skill-tools.mjs";

const { createBreaker, ONE_CAUSE_EXIT } = breakerModule;
const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const skip = NO_SKILL_DEPS ? { skip: NO_SKILL_DEPS } : { timeout: 240_000 };

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/* ------------------------------------------------------------------ 1. the rule */

test("a wait may end early only while three frames of one page wait on or failed at the same step, and none got past it", () => {
  const breaker = createBreaker();
  const steps = [{ waitFor: "Shutter", seconds: 120 }, { click: "Shutter" }];
  assert.equal(typeof breaker.waiting, "function", "the breaker counts waits");
  const one = breaker.waiting("/cam", steps, 1, "a");
  const two = breaker.waiting("/cam", steps, 1, "b");
  assert.equal(breaker.futile("/cam", steps, 1), false, "two frames waiting: never");
  const three = breaker.waiting("/cam", steps, 1, "c");
  assert.equal(breaker.futile("/cam", steps, 1), true, "three frames waiting on the same step");
  assert.equal(breaker.futile("/other", steps, 1), false, "another page");
  assert.equal(breaker.futile("/cam", [{ waitFor: "Other", seconds: 120 }], 1), false, "another step");
  three();
  assert.equal(breaker.futile("/cam", steps, 1), false, "back to two once one stopped waiting");
  breaker.fail("/cam", steps, { id: "d", step: 1, kind: "missing", final: true });
  assert.equal(breaker.futile("/cam", steps, 1), true, "two waiting and one failed there");
  breaker.pass("/cam", steps, 1);
  assert.equal(breaker.futile("/cam", steps, 1), false, "never once a frame of the page got past the step");
  one();
  two();
});

test("the early end says what was seen and the one flag that keeps the whole wait", () => {
  assert.equal(breakerModule.STILL_MS, 30_000);
  assert.equal(breakerModule.FULL_WAITS_FLAG, "--full-waits");
  assert.match(breakerModule.stillReason(), /^the page was completely still for 30s \(no request, no change on the page, no work on the page, no timer due\).* and nothing matches, so the wait ended early; .* gets its whole wait with --full-waits$/);
});

/* ------------------------------------------------------------------ the servers */

const page = (body) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>Fixture</title><style>button{all:unset;display:inline-block;padding:4px 8px;border:1px solid #999;font:16px sans-serif}</style></head><body style="font:16px sans-serif">${body}</body></html>`;
/** The shutter, added to the page by a script, and what pressing it shows. */
const SHOW = "function show(){if(document.getElementById('b'))return;const b=document.createElement('button');b.id='b';b.textContent='Shutter';b.onclick=()=>{document.getElementById('o').textContent='Taken'};document.body.append(b)}";
const LATE_MS = 70_000;
/** Work for `ms` of processor time with no timer: a loop on the clock. */
const WORK = "function work(ms){const end=performance.now()+ms;let x=0;while(performance.now()<end)x+=Math.sqrt(x+1);return x}";
const COMPUTE_MS = 40_000;

const pages = {
  /* No shutter, ever, and nothing moves: the page cannot work. */
  "/dead": page("<h1>Dead Page</h1><p>Download the desktop app to take pictures</p>"),
  "/lonely": page("<h1>Lonely Page</h1><p>Nothing here</p>"),
  /* The shutter only with ?ok=1. */
  "/half": (query) => page(`<h1>Half Page</h1><p id="o"></p>${query.includes("ok=1") ? '<button onclick="document.getElementById(\'o\').textContent=\'Taken\'">Shutter</button>' : ""}`),
  /* Keeps asking the server, and shows the shutter once 70 s have passed. */
  "/busy": page(`<h1>Busy Page</h1><p id="o"></p><script>${SHOW};const t0=Date.now();setInterval(()=>fetch('/ping?'+Date.now()).then(()=>{if(Date.now()-t0>${LATE_MS})show()}),3000)</script>`),
  /* Changes its document every 5 s, with no request, and shows the shutter once 70 s have passed. */
  "/ticking": page(`<h1>Ticking Page</h1><p id="o"></p><p id="n">0</p><script>${SHOW};const t0=Date.now();setInterval(()=>{document.getElementById('n').textContent=String(Math.round((Date.now()-t0)/1000));if(Date.now()-t0>${LATE_MS})show()},5000)</script>`),
  /* Completely silent, on a timer of its own that shows the shutter after 70 s. */
  "/timer": page(`<h1>Timer Page</h1><p id="o"></p><script>${SHOW};setTimeout(show,${LATE_MS})</script>`),
  /* Computes for 40 s in a web worker, with no request, no change to the document and no timer, then shows the shutter. */
  "/worker-work": page(`<h1>Worker Page</h1><p id="o"></p><script>${SHOW};const w=new Worker(URL.createObjectURL(new Blob([${JSON.stringify(`${WORK};work(${COMPUTE_MS});postMessage("done")`)}],{type:"text/javascript"})));w.onmessage=show</script>`),
  /* The same on the main thread, in chunks that yield through message events. */
  "/main-work": page(`<h1>Main Page</h1><p id="o"></p><script>${SHOW};${WORK};const t0=performance.now();const c=new MessageChannel();c.port1.onmessage=()=>{work(40);if(performance.now()-t0<${COMPUTE_MS})c.port2.postMessage(0);else show()};c.port2.postMessage(0)</script>`),
  /* An idle worker and nothing else: the shutter never shows. */
  "/idle-worker": page(`<h1>Idle Worker Page</h1><script>new Worker(URL.createObjectURL(new Blob(["onmessage=()=>{}"],{type:"text/javascript"})))</script>`),
};

function serve() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    if (url.pathname === "/ping") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end("{}");
    }
    const one = pages[url.pathname];
    if (!one) {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200, { "content-type": "text/html" });
    return res.end(typeof one === "function" ? one(url.search) : one);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` })));
}

let build;
let app;
before(async () => {
  if (NO_SKILL_DEPS) return;
  build = await serve();
  /* The person's running app, which lacks the shutter too. */
  app = await serve();
});
after(() => {
  for (const one of [build, app]) one?.server.close();
});

/* ------------------------------------------------------------------ a scratch project and a capture run */

const frame = (id, route, seconds) => ({
  id,
  label: id,
  route: route.split("?")[0],
  url: route,
  view: "flow",
  expect: [],
  network: [],
  sparse: true,
  oneViewport: true,
  steps: [{ waitFor: "Shutter", seconds }, { click: "Shutter" }],
});

function project(screens, { settings = null } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "canvas-early-stop-"));
  made.push(root);
  writeFileSync(path.join(root, "package.json"), "{}\n");
  const canvas = path.join(root, "design-canvas");
  mkdirSync(path.join(canvas, "shots", "early"), { recursive: true });
  if (settings) writeFileSync(path.join(canvas, "settings.json"), JSON.stringify(settings));
  const screensFile = path.join(root, "screens.json");
  writeFileSync(screensFile, JSON.stringify({ viewport: { w: 800, h: 600 }, screens, network: [], explorations: [], successors: {} }));
  return { root, screensFile };
}

function capture({ root, screensFile }, { url, lanes, extra = [] }) {
  let out = "";
  const started = Date.now();
  const child = spawn(
    process.execPath,
    [path.join(TOOL, "capture.mjs"), "--canvas", "early", "--screens-file", screensFile, "--url", url, "--no-warm", "--no-login-check", "--no-delta", "--lanes", String(lanes), ...extra, "--project", root],
    { cwd: root, env: { ...process.env, CLAUDECODE: "" } },
  );
  child.stdout.on("data", (chunk) => (out += chunk));
  child.stderr.on("data", (chunk) => (out += chunk));
  return new Promise((resolve) => child.on("close", (code) => resolve({ code, out, seconds: (Date.now() - started) / 1000 })));
}

/** A frame's result line, by its id. */
const lineOf = (out, id) => out.split("\n").find((line) => new RegExp(`^(ok|STEP|FAIL|hold|KEPT)\\s+${id}\\s`).test(line)) ?? "";

/* ------------------------------------------------------------------ 2. a page that cannot work stops early */

test("a still page that lacks the target stops on one cause soon after 30 s still, not after the declared 120 s", skip, async () => {
  const screens = Array.from({ length: 8 }, (_, at) => frame(`dead-${at + 1}`, "/dead", 120));
  const run = await capture(project(screens, { settings: { appUrl: app.base } }), { url: build.base, lanes: 8 });
  assert.equal(run.code, ONE_CAUSE_EXIT, run.out);
  assert.ok(run.seconds < 60, `stopped after ${run.seconds} s`);
  const cause = run.out.split("\n").find((line) => line.startsWith("stopped on one cause: "));
  assert.match(cause, /^stopped on one cause: \d+ frame\(s\) of \/dead failed at step 1 \(waitFor "Shutter" for up to 120s\) the same way and no frame of that page got past it: no visible control named "Shutter" after \d+s of its 120s: the page was completely still for 30s .* --full-waits\. Matches: .* What the page showed is in design-canvas\/rounds\/early\/failed\//);
  /* The running app lacks it too: its check costs seconds, and says nothing of development. */
  const appCheck = Number((run.out.match(/running app check ([\d.]+)s/) ?? [])[1]);
  assert.ok(appCheck < 12, `the running app check took ${appCheck} s`);
  assert.doesNotMatch(run.out, /works only in development/);
});

test("--full-waits keeps every declared wait whole, on the same still page", skip, async () => {
  const screens = Array.from({ length: 3 }, (_, at) => frame(`full-${at + 1}`, "/dead", 40));
  const run = await capture(project(screens), { url: build.base, lanes: 3, extra: ["--full-waits"] });
  assert.equal(run.code, ONE_CAUSE_EXIT, run.out);
  for (const id of ["full-1", "full-2", "full-3"]) assert.match(lineOf(run.out, id), /no visible control named "Shutter" within 40s/, run.out);
  assert.ok(run.seconds >= 40, `ended after ${run.seconds} s`);
});

/* ------------------------------------------------------------------ 3. slow pages pass */

test("pages that keep working, or wait on a timer of their own, and show the target after 70 s pass as before", { ...skip, timeout: 300_000 }, async () => {
  const screens = ["/busy", "/ticking", "/timer"].flatMap((route) => Array.from({ length: 4 }, (_, at) => frame(`${route.slice(1)}-${at + 1}`, route, 120)));
  const run = await capture(project(screens), { url: build.base, lanes: 12 });
  assert.equal(run.code, 0, run.out);
  for (const one of screens) assert.match(lineOf(run.out, one.id), /^ok\s/, `${one.id}:\n${run.out}`);
  assert.doesNotMatch(run.out, /completely still/);
  assert.ok(run.seconds >= LATE_MS / 1000, `took ${run.seconds} s`);
});

test("pages that compute for 40 s with nothing else going on, in a worker or on the main thread in chunks, pass", { ...skip, timeout: 300_000 }, async () => {
  const screens = ["/worker-work", "/main-work"].flatMap((route) => Array.from({ length: 3 }, (_, at) => frame(`${route.slice(1)}-${at + 1}`, route, 120)));
  const run = await capture(project(screens), { url: build.base, lanes: 6 });
  assert.equal(run.code, 0, run.out);
  for (const one of screens) assert.match(lineOf(run.out, one.id), /^ok\s/, `${one.id}:\n${run.out}`);
  assert.doesNotMatch(run.out, /completely still/);
  assert.ok(run.seconds >= COMPUTE_MS / 1000, `took ${run.seconds} s`);
});

test("a page with an idle worker and nothing else, whose target never shows, still stops early", skip, async () => {
  const screens = Array.from({ length: 3 }, (_, at) => frame(`idle-worker-${at + 1}`, "/idle-worker", 120));
  const run = await capture(project(screens), { url: build.base, lanes: 3 });
  assert.equal(run.code, ONE_CAUSE_EXIT, run.out);
  assert.ok(run.seconds < 60, `stopped after ${run.seconds} s`);
  assert.match(run.out, /stopped on one cause: \d+ frame\(s\) of \/idle-worker failed at step 1 .* the page was completely still for 30s \(no request, no change on the page, no work on the page, no timer due\)/);
});

/* ------------------------------------------------------------------ 4. waits that stay whole */

test("one or two frames on a still page, and a page one frame of which got past the step, keep their whole wait", { ...skip, timeout: 300_000 }, async () => {
  const screens = [
    frame("lonely-1", "/lonely", 45),
    frame("lonely-2", "/lonely", 45),
    frame("half-ok", "/half?ok=1", 45),
    ...Array.from({ length: 4 }, (_, at) => frame(`half-${at + 1}`, "/half", 45)),
  ];
  const run = await capture(project(screens), { url: build.base, lanes: 7 });
  assert.notEqual(run.code, ONE_CAUSE_EXIT, run.out);
  assert.match(lineOf(run.out, "half-ok"), /^ok\s/, run.out);
  for (const id of ["lonely-1", "lonely-2", "half-1", "half-2", "half-3", "half-4"]) assert.match(lineOf(run.out, id), /no visible control named "Shutter" within 45s/, `${id}:\n${run.out}`);
  assert.doesNotMatch(run.out, /completely still/);
  assert.ok(run.seconds >= 45, `ended after ${run.seconds} s`);
});
