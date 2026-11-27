/**
 * What the capture does when a page cannot work, when the write guard stops a request, when a network rule matches nothing and
 * when a frame's steps change nothing, on real pages:
 *
 *   node --test tool/tests/capture-same-cause.test.mjs
 *
 * 1. Frames of one page that all fail at the same step stop after three: the rest of that page is not taken, the run says the one
 *    cause with the failed picture and ends with ONE_CAUSE_EXIT. Frames of other pages are taken as usual, and a page where one
 *    frame gets past the step is never stopped.
 * 2. On a dev server, where a new frame's failed step goes to the second pass alone, the page's other frames wait for that pass and
 *    only one of them is taken alone before the run stops.
 * 3. When the page gets past the step on the person's running app (settings `appUrl`) and not on the build the capture photographs,
 *    the run says so in one line naming the setting.
 * 4. Every frame whose page had a request stopped by the write guard says so on its own line, and a network rule that matched no
 *    request in the run is named at the end, with how to write a part of an address.
 * 5. A frame with steps and no claim whose screen is the same after its steps as before them fails, saying so; steps that only
 *    wait, a frame with a claim, and steps that change the page below the fold are not caught.
 *
 * Each test runs the real `capture.mjs` against small servers in this process, with the skill's own Playwright.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import { CAUSE_PREFIX, DEV_ONLY_PREFIX, ONE_CAUSE_EXIT, oneCauseOf } from "../capture-breaker.mjs";
import { NO_SKILL_DEPS } from "./skill-tools.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const skip = NO_SKILL_DEPS ? { skip: NO_SKILL_DEPS } : { timeout: 240_000 };

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/* ------------------------------------------------------------------ the servers */

const page = (body) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>Fixture</title><style>button{all:unset;display:inline-block;padding:4px 8px;border:1px solid #999;font:16px sans-serif}</style></head><body style="font:16px sans-serif">${body}</body></html>`;

const pages = {
  /* No shutter, ever: the page cannot work. */
  "/dead": page("<h1>Dead Page</h1><p>Nothing to press here</p>"),
  "/alive": page('<h1>Alive Page</h1><button onclick="document.getElementById(\'o\').textContent=\'Taken\'">Shutter</button><p id="o"></p>'),
  /* The shutter only with ?ok=1: one frame of the page gets past the step. */
  "/half": (query) => page(`<h1>Half Page</h1>${query.includes("ok=1") ? "<button>Shutter</button>" : ""}`),
  /* Sends a write on load, which the guard stops; the page draws the error it gets. */
  "/upload": page(
    '<h1>Upload Page</h1><p id="s">sending</p><button onclick="document.getElementById(\'s\').textContent=\'pressed\'">Again</button>' +
      "<script>fetch('/api/chunks_upload',{method:'POST',body:'x'}).then(()=>{document.getElementById('s').textContent='sent'},()=>{document.getElementById('s').textContent='Upload failed'})</script>",
  ),
  /* A button that does nothing, one that shows text, one that changes the page far below the fold. */
  "/still": page(
    '<h1>Still Page</h1><button>Nothing</button> <button onclick="document.getElementById(\'o\').textContent=\'Shown\'">Show</button> ' +
      '<button onclick="document.getElementById(\'far\').textContent=\'Far change\'">Below</button><p id="o"></p><div style="height:3000px"></div><p id="far">far</p>',
  ),
};

function serve({ shutter = false, dev = false } = {}) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    if (req.method !== "GET") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end("{}");
    }
    const one = pages[url.pathname];
    if (!one) {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200, { "content-type": "text/html" });
    /* The running app has the shutter where the build has none. */
    if (shutter && url.pathname === "/dead") return res.end(page("<h1>Dead Page</h1><button>Shutter</button>"));
    return res.end(typeof one === "function" ? one(url.search) : one);
  });
  /* A dev server, as `serverMode` tells one: Next's hot-reload socket upgrades. */
  if (dev)
    server.on("upgrade", (req, socket) => {
      if (req.url.startsWith("/_next/webpack-hmr")) socket.end("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n");
      else socket.destroy();
    });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` })));
}

let build;
let app;
let devServer;
before(async () => {
  if (NO_SKILL_DEPS) return;
  build = await serve();
  app = await serve({ shutter: true });
  devServer = await serve({ dev: true });
});
after(() => {
  for (const one of [build, app, devServer]) one?.server.close();
});

/* ------------------------------------------------------------------ a scratch project and a capture run */

const frame = (id, route, more = {}) => ({ id, label: id, route: route.split("?")[0], url: route, view: "flow", expect: [], network: [], sparse: true, oneViewport: true, ...more });
const shutterSteps = [{ waitFor: "Shutter", seconds: 2 }, { click: "Shutter" }];

function project(screens, { network = [], settings = null } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "canvas-same-cause-"));
  made.push(root);
  writeFileSync(path.join(root, "package.json"), "{}\n");
  const canvas = path.join(root, "design-canvas");
  mkdirSync(path.join(canvas, "shots", "cause"), { recursive: true });
  if (settings) writeFileSync(path.join(canvas, "settings.json"), JSON.stringify(settings));
  const screensFile = path.join(root, "screens.json");
  writeFileSync(screensFile, JSON.stringify({ viewport: { w: 800, h: 600 }, screens, network, explorations: [], successors: {} }));
  return { root, canvas, screensFile };
}

function capture({ root, screensFile }, { url, lanes = 1, extra = [] }) {
  let out = "";
  const started = Date.now();
  const child = spawn(
    process.execPath,
    [path.join(TOOL, "capture.mjs"), "--canvas", "cause", "--screens-file", screensFile, "--url", url, "--no-warm", "--no-login-check", "--no-delta", "--lanes", String(lanes), ...extra, "--project", root],
    { cwd: root, env: { ...process.env, CLAUDECODE: "" } },
  );
  child.stdout.on("data", (chunk) => (out += chunk));
  child.stderr.on("data", (chunk) => (out += chunk));
  return new Promise((resolve) => child.on("close", (code) => resolve({ code, out, seconds: (Date.now() - started) / 1000 })));
}

const lastRun = (canvas) => {
  const file = path.join(canvas, "rounds", "cause", "last-run.json");
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { failed: [] };
};
/** The frames the run tried and whose steps failed, by their result lines. */
const stepLines = (out) => out.split("\n").filter((line) => /^(STEP|hold)\s/.test(line));

/* ------------------------------------------------------------------ 1. one cause stops its page */

test("frames of one page that all fail the same step stop after three, with the one cause, the picture and exit code 5", skip, async () => {
  const dead = Array.from({ length: 8 }, (_, at) => frame(`dead-${at + 1}`, "/dead", { steps: shutterSteps }));
  const alive = [frame("alive-1", "/alive", { steps: [{ click: "Shutter" }], expect: ["Taken"] }), frame("alive-2", "/alive", { steps: [{ click: "Shutter" }], expect: ["Taken"] })];
  const one = project([...dead, ...alive]);
  const { code, out } = await capture(one, { url: build.base, lanes: 1 });
  assert.equal(code, ONE_CAUSE_EXIT, out);
  const { cause } = oneCauseOf(out);
  assert.ok(cause, out);
  assert.match(cause, /of \/dead failed at step 1 \(waitFor "Shutter" for up to 2s\) the same way/);
  const picture = /What the page showed is in (\S+\.webp)\./.exec(cause)?.[1];
  assert.ok(picture && existsSync(path.join(one.root, picture)), cause);
  assert.match(cause, /5 more frame\(s\) of that page were not taken and are not recorded as failed/);
  /* Three tried and failed, the rest never opened and not owed; the other page's frames are taken. */
  assert.equal(stepLines(out).length, 3, out);
  assert.equal(lastRun(one.canvas).failed.length, 3, out);
  assert.ok(lastRun(one.canvas).failed.every((id) => id.startsWith("dead-")));
  assert.match(out, /ok\s+alive-1/);
  assert.match(out, /ok\s+alive-2/);
});

test("a page where one frame gets past the step is never stopped: every frame of it is taken and fails on its own", skip, async () => {
  const one = project([frame("half-ok", "/half?ok=1", { steps: [{ waitFor: "Shutter", seconds: 2 }] }), ...Array.from({ length: 4 }, (_, at) => frame(`half-${at + 1}`, "/half", { steps: [{ waitFor: "Shutter", seconds: 2 }] }))]);
  const { code, out } = await capture(one, { url: build.base, lanes: 1 });
  assert.equal(code, 1, out);
  assert.equal(oneCauseOf(out).cause, null, out);
  assert.equal(lastRun(one.canvas).failed.length, 4, out);
});

/* ------------------------------------------------------------------ 2. the second pass on a dev server */

test("on a dev server the page's frames wait for the second pass, which takes one alone before the run stops", skip, async () => {
  const one = project(Array.from({ length: 7 }, (_, at) => frame(`cam-${at + 1}`, "/dead", { steps: shutterSteps })));
  const { code, out } = await capture(one, { url: devServer.base, lanes: 2 });
  assert.equal(code, ONE_CAUSE_EXIT, out);
  const second = out.slice(out.indexOf("second pass, one at a time"));
  assert.ok(out.includes("second pass, one at a time"), out);
  /* Exactly one frame is taken alone: it fails again, which is final, and the rest of the page is not taken. */
  assert.equal(second.split("\n").filter((line) => /^STEP\s/.test(line)).length, 1, out);
  assert.ok(oneCauseOf(out).cause, out);
  /* The frames that failed in the first pass did fail: they stay owed; the ones never taken do not. */
  const failed = lastRun(one.canvas).failed;
  assert.ok(failed.length >= 3 && failed.length <= 4, out);
});

/* ------------------------------------------------------------------ 3. works only in development */

test("a page that gets past the step on the running app and not on the build says so in one line naming the setting", skip, async () => {
  const one = project(Array.from({ length: 3 }, (_, at) => frame(`cam-${at + 1}`, "/dead", { steps: [{ waitFor: "Shutter", seconds: 2 }] })), { settings: { appUrl: app.base } });
  const { code, out } = await capture(one, { url: build.base, lanes: 3 });
  assert.equal(code, ONE_CAUSE_EXIT, out);
  const { cause, devOnly } = oneCauseOf(out);
  assert.ok(cause, out);
  assert.ok(devOnly?.startsWith(DEV_ONLY_PREFIX), out);
  assert.match(devOnly, new RegExp(`/dead gets past step 1 \\(waitFor "Shutter" for up to 2s\\) on your running app at ${app.base.replace(/\./g, "\\.")}`));
  assert.match(devOnly, /"captureFrom": "dev"/);
});

/* ------------------------------------------------------------------ 4. a stopped write on its frame, a rule that matched nothing */

test("every frame whose page had a write stopped says so on its line, and a rule that matched nothing is named at the end", skip, async () => {
  const one = project(
    [
      frame("upload-plain", "/upload", { expect: ["Upload Page"] }),
      frame("upload-again", "/upload", { expect: ["Upload Page"] }),
      frame("upload-steps", "/upload", { steps: [{ click: "Again" }], expect: ["pressed"] }),
      frame("alive-plain", "/alive", { expect: ["Alive Page"] }),
    ],
    { network: [{ answer: "chunks_upload", data: {} }] },
  );
  const { out } = await capture(one, { url: build.base, lanes: 2 });
  for (const id of ["upload-plain", "upload-again", "upload-steps"]) {
    const line = out.split("\n").find((one) => new RegExp(`^\\S+\\s+${id}\\s`).test(one)) ?? "";
    assert.match(line, /the write guard held POST \/api\/chunks_upload x1/, `${id}: ${line}\n${out}`);
    assert.match(line, /answer: "\/api\/chunks_upload"/, line);
  }
  const plain = out.split("\n").find((one) => /^\S+\s+alive-plain\s/.test(one)) ?? "";
  assert.doesNotMatch(plain, /write guard/, plain);
  assert.match(out, /the canvas's rule \{ answer: "chunks_upload" \} matched no request in this run: a value without "\/" is read as a GraphQL operation name/);
  assert.match(out, /The pages sent POST \/api\/chunks_upload: to match that address, write the rule with a "\/", as \{ answer: "\/chunks_upload" \}/);
});

/* ------------------------------------------------------------------ 5. steps that change nothing */

test("a frame with steps and no claim whose screen did not change fails as steps-no-change; waits, claims and changes below the fold do not", skip, async () => {
  const one = project([
    frame("no-change", "/still", { steps: [{ click: "Nothing" }] }),
    frame("shows", "/still", { steps: [{ click: "Show" }] }),
    frame("waits-only", "/still", { steps: [{ waitFor: "Nothing" }] }),
    frame("claimed", "/still", { steps: [{ click: "Nothing" }], expect: ["Still Page"] }),
    frame("below-fold", "/still", { steps: [{ click: "Below" }] }),
  ]);
  const { code, out } = await capture(one, { url: build.base, lanes: 2 });
  assert.equal(code, 1, out);
  assert.match(out, /STEP\s+no-change\s+step 1 \(click "Nothing"\): the screen did not change after its steps/);
  assert.match(out, /check the step targets/);
  for (const id of ["shows", "waits-only", "claimed", "below-fold"]) assert.match(out, new RegExp(`ok\\s+${id}\\s`), `${id}\n${out}`);
  assert.deepEqual(lastRun(one.canvas).failed, ["no-change"], out);
  assert.equal(out.includes(CAUSE_PREFIX), false);
});
