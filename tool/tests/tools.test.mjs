/**
 * Tests for the two modules the tools share: browser-guards.mjs (what capture.mjs and check-canvas.mjs must agree on)
 * and review-store.mjs (what review-build.mjs and review-comments.mjs must agree on). They need no browser, no app and no
 * dependencies, so they run in the skill's own checkout:
 *
 *   node --test tool/tests/tools.test.mjs
 *
 * The core's tests are a separate suite (vitest, inside a project the canvas is installed into), because they need React.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { cameraArgs, gpuArgs, launchBrowser, loadDismissals, loginRedirect, openContext, safeLine, waitForServedFrames } from "../browser-guards.mjs";
import { closeBrowser } from "../browser-lifecycle.mjs";
import { describeChange, inside, pageCommentId, plainName, sayChange, snapshotReview, takeLive, vetComments } from "../review-store.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const made = [];
const scratch = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "canvas-tools-test-"));
  made.push(dir);
  return dir;
};
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/* ------------------------------------------------------------------ a crash never prints the session */

test("safeLine keeps the first line only", () => {
  const error = new Error("browser.newContext: Target closed\nCall log:\n  - options: {\"storageState\":{\"cookies\":[1]}}");
  assert.equal(safeLine(error), "browser.newContext: Target closed");
});

test("safeLine scrubs every cookie and localStorage value of the storage state out of the line", () => {
  const dir = scratch();
  const state = path.join(dir, "auth-state.json");
  writeFileSync(
    state,
    JSON.stringify({
      cookies: [{ name: "sid", value: "COOKIE-SECRET-VALUE-123", domain: "localhost", path: "/" }],
      origins: [{ origin: "http://localhost:3000", localStorage: [{ name: "jwt", value: "LOCAL-SECRET-TOKEN-456" }] }],
    }),
  );
  const line = safeLine(new Error("bad header COOKIE-SECRET-VALUE-123 and LOCAL-SECRET-TOKEN-456 in one line"), state);
  assert.ok(!line.includes("COOKIE-SECRET-VALUE-123"), line);
  assert.ok(!line.includes("LOCAL-SECRET-TOKEN-456"), line);
  assert.match(line, /\[redacted\]/);
});

test("safeLine withholds a line that still looks like session data", () => {
  assert.match(safeLine(new Error('context options {"cookies":[{"name":"sid"}]}')), /withheld/);
  assert.match(safeLine(new Error("token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc leaked")), /withheld/);
});

test("safeLine caps a very long line", () => {
  assert.ok(safeLine(new Error("x".repeat(2000))).length <= 240);
});

/* ------------------------------------------------------------------ the login redirect */

test("loginRedirect names a redirect to a sign-in route, and only that", () => {
  assert.deepEqual(loginRedirect("http://x/home", "http://x/login?next=/home"), { from: "/home", to: "/login" });
  assert.deepEqual(loginRedirect("http://x/home", "http://x/auth/sign-in"), { from: "/home", to: "/auth/sign-in" });
  assert.deepEqual(loginRedirect("http://x/", "http://x/users/sign_in"), { from: "/", to: "/users/sign_in" });
  assert.equal(loginRedirect("http://x/home", "http://x/home"), null, "no redirect");
  assert.equal(loginRedirect("http://x/login", "http://x/login"), null, "a screen that IS the login page");
  assert.equal(loginRedirect("http://x/login", "http://x/sign-in"), null, "asked for a login route, landed on another");
  assert.equal(loginRedirect("http://x/home", "http://x/dashboard"), null, "an ordinary redirect");
  assert.equal(loginRedirect("http://x/home", "http://x/auth/profile"), null, "bare /auth is a real screen in many apps");
  assert.equal(loginRedirect("http://x/home", "http://x/enter"), null, "a route called something else is not guessed");
  assert.deepEqual(loginRedirect("http://x/home", "http://x/enter", "/enter"), { from: "/home", to: "/enter" }, "unless it is named once");
  assert.deepEqual(loginRedirect("http://x/home", "http://x/enter/step-2", "/enter/"), { from: "/home", to: "/enter/step-2" });
  assert.equal(loginRedirect("http://x/entered", "http://x/entered", "/enter"), null);
  assert.equal(loginRedirect("http://x/home", "http://x/entered", "/enter"), null, "a prefix is a path prefix, not a string prefix");
});

test("requireStorageState stops a run with exit code 2 and one line, without printing the file", () => {
  const dir = scratch();
  const state = path.join(dir, "auth-state.json");
  writeFileSync(state, JSON.stringify({ not: "a storage state", secret: "SHOULD-NEVER-PRINT" }));
  const run = (file) =>
    spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { requireStorageState } from ${JSON.stringify(path.join(HERE, "..", "browser-guards.mjs"))};
         requireStorageState("capture", ${JSON.stringify(file)}, "http://localhost:3000");`,
      ],
      { encoding: "utf8" },
    );
  const missing = run(path.join(dir, "absent.json"));
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /does not exist/);
  assert.match(missing.stderr, /sign in once with "node \S*tool\/sign-in\.mjs --url http:\/\/localhost:3000 --file /);
  assert.equal(missing.stderr.trim().split("\n").length, 1);
  const wrong = run(state);
  assert.equal(wrong.status, 2);
  assert.ok(!wrong.stderr.includes("SHOULD-NEVER-PRINT"));
  assert.equal(wrong.stderr.trim().split("\n").length, 1);
});

/* ------------------------------------------------------------------ declared dismissals */

test("loadDismissals reads the bare-array form, the per-canvas form and the wildcard together", () => {
  const dir = scratch();
  writeFileSync(path.join(dir, "dismiss.json"), JSON.stringify([{ localStorage: { promo: "1" } }, { click: "Got it" }]));
  assert.deepEqual(loadDismissals(dir, "anything", "t"), {
    seeds: { promo: "1" },
    clicks: [{ click: "Got it", within: null }],
    file: path.join(dir, "dismiss.json"),
  });
  writeFileSync(
    path.join(dir, "dismiss.json"),
    JSON.stringify({
      "*": [{ localStorage: { welcome: true } }],
      trips: [{ click: "Maybe later", within: "[role=dialog]" }],
      other: [{ click: "Not mine" }],
    }),
  );
  const got = loadDismissals(dir, "trips", "t");
  assert.deepEqual(got.seeds, { welcome: "true" }, "a non-string value is stored as JSON");
  assert.deepEqual(got.clicks, [{ click: "Maybe later", within: "[role=dialog]" }], "another canvas's steps are not applied");
  assert.deepEqual(loadDismissals(scratch(), "trips", "t"), { seeds: {}, clicks: [], file: null }, "no file, no steps");
});

test("a dismiss.json step that is neither kind stops the run with exit code 2", () => {
  const dir = scratch();
  writeFileSync(path.join(dir, "dismiss.json"), JSON.stringify([{ tap: "Got it" }]));
  const run = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { loadDismissals } from ${JSON.stringify(path.join(HERE, "..", "browser-guards.mjs"))};
       loadDismissals(${JSON.stringify(dir)}, "x", "capture");`,
    ],
    { encoding: "utf8" },
  );
  assert.equal(run.status, 2);
  assert.match(run.stderr, /step 1 is neither/);
});

/* ------------------------------------------------------------------ a stranger's ids never reach a path */

test("plainName accepts letters, digits, dash and underscore and nothing else", () => {
  for (const good of ["p3", "opt-a", "report_open-2", "A1"]) assert.equal(plainName(good), true, good);
  for (const bad of ["", "../x", "a/b", "a\\b", "a.b", "a b", "p3\n", ".", "..", "%2e%2e", "p3\0", 7, null, undefined, {}, "x".repeat(121)])
    assert.equal(plainName(bad), false, JSON.stringify(bad));
});

test("vetComments refuses a record whose id, frame or box could do harm, and keeps the rest", () => {
  const region = { x: 1, y: 2, w: 3, h: 4 };
  const { usable, refused } = vetComments([
    { id: "p1", frame: "opt-a", region },
    { id: "../../pwned", frame: "opt-a", region },
    { id: "p3", frame: "../../etc/passwd", region },
    { id: "p4", frame: "opt-a", region: "not a box" },
    { id: "p5", frame: "opt-a", region: { x: 1, y: 2, w: NaN, h: 4 } },
    null,
    { id: "constructor", frame: "opt-b", region },
    { id: "p6", frame: "opt-b", region },
  ]);
  assert.deepEqual(usable.map((one) => one.id), ["p1", "p6"]);
  assert.equal(refused.length, 6);
  assert.match(refused[0].why, /id .* is not one the page mints/);
  assert.match(refused[1].why, /frame .* is not a plain name/);
  assert.match(refused[2].why, /box/);
  assert.match(refused[5].why, /id .* is not one the page mints/);
});

test("pageCommentId accepts only the ids the shared page mints, p and a number", () => {
  for (const good of ["p1", "p3", "p40", "p123456"]) assert.equal(pageCommentId(good), true, good);
  for (const bad of ["", "p", "P1", "c40", "p1a", "p-1", "p1.png", "p1/..", "../p1", "p1\n", "p1\0", "constructor", "__proto__", "p".concat("1".repeat(13)), 1, null, undefined, {}])
    assert.equal(pageCommentId(bad), false, JSON.stringify(bad));
});

test("review-comments refuses a crafted comment id and writes nothing outside its comments folder", () => {
  const project = scratch();
  const out = path.join(project, "design-canvas", "review", "t");
  mkdirSync(out, { recursive: true });
  const data = { sections: [{ title: "Options", frames: [{ id: "opt-a", label: "A", w: 10, h: 10 }] }] };
  writeFileSync(path.join(out, "index.html"), `<script id="canvas-data" type="application/json">${JSON.stringify(data)}</script>`);
  const region = { x: 1, y: 1, w: 5, h: 5 };
  const live = path.join(project, "live-review.json");
  writeFileSync(
    live,
    JSON.stringify({
      comments: [
        { id: "../../../../escaped", frame: "opt-a", region, note: "climb" },
        { id: "c40", frame: "opt-a", region, note: "a canvas id, not a page id" },
        { id: "p1", frame: "opt-a", region, note: "answered", answer: { text: "done", at: "2026-10-28T00:00:00Z" } },
      ],
    }),
  );
  const run = spawnSync(process.execPath, [path.join(HERE, "..", "review-comments.mjs"), "list", "--canvas", "t", "--file", live, "--project", project], { encoding: "utf8" });
  assert.equal(run.status, 1, `${run.stdout}\n${run.stderr}`);
  assert.match(run.stderr, /REFUSED a record \("\.\.\/\.\.\/\.\.\/\.\.\/escaped"\)/);
  assert.match(run.stderr, /REFUSED a record \("c40"\)/);
  assert.match(run.stdout, /no open comments \(1 answered, 2 refused\)/);
  assert.equal(existsSync(path.join(project, "escaped.png")), false);
  assert.equal(existsSync(path.join(out, "comments")), false);
});

test("inside refuses a path that leaves its base", () => {
  const base = scratch();
  assert.equal(inside(base, "shots", "a.webp"), path.join(base, "shots", "a.webp"));
  assert.throws(() => inside(base, "..", "x.png"), /outside/);
  assert.throws(() => inside(base, "comments", "../../x.png"), /outside/);
  /* The picture path is checked against the comments folder itself, so a name cannot land beside it either. */
  assert.throws(() => inside(path.join(base, "comments"), "../review.json"), /outside/);
});

/* ------------------------------------------------------------------ snapshots and what changed elsewhere */

test("describeChange and sayChange name what was added, removed and edited, whatever the key order", () => {
  const before = { comments: [{ id: "p1", note: "a", by: "x" }, { id: "p2", note: "b" }, { id: "p3", note: "c" }] };
  const after = { comments: [{ by: "x", note: "a", id: "p1" }, { id: "p3", note: "changed" }, { id: "p4", note: "new" }] };
  const change = describeChange(before, after);
  assert.deepEqual(change, { added: ["p4"], removed: ["p2"], edited: ["p3"] });
  assert.equal(sayChange(change), "1 new (p4), 1 removed (p2), 1 edited (p3)");
});

test("the team page never reuses a deleted comment's id, so a removal is reported as one", () => {
  /* The page numbers from maxId as well as from the comments it holds (review/page.html, nextId). */
  const page = readFileSync(path.join(HERE, "..", "review", "page.html"), "utf8");
  assert.match(page, /function nextId\(\) \{ return "p" \+ \(Math\.max\(review\.maxId \|\| 0, highest\(review\.comments\)\) \+ 1\); \}/);
  const before = { comments: [{ id: "p1", note: "a" }, { id: "p2", note: "b" }, { id: "p3", note: "c" }], maxId: 3 };
  const after = { comments: [{ id: "p1", note: "a" }, { id: "p2", note: "b" }, { id: "p4", note: "d" }], maxId: 4 };
  assert.deepEqual(describeChange(before, after), { added: ["p4"], removed: ["p3"], edited: [] });
});

test("snapshotReview keeps every distinct version once, byte for byte, and never rewrites one", () => {
  const out = scratch();
  const one = '{\n  "comments": [{"id":"p1"}]\n}\n';
  const two = '{\n  "comments": [{"id":"p1"},{"id":"p2"}]\n}\n';
  const first = snapshotReview(out, one, "live");
  assert.equal(first.wrote, true);
  assert.equal(readFileSync(first.file, "utf8"), one);
  assert.equal(snapshotReview(out, one, "live").wrote, false, "the same bytes again adds nothing");
  const second = snapshotReview(out, two, "answered");
  assert.equal(second.wrote, true);
  assert.equal(snapshotReview(out, one, "live").wrote, false, "an older version coming back is still the same version");
  assert.equal(readdirSync(path.join(out, "snapshots")).length, 2);
});

test("takeLive reports a removed comment, keeps the live copy, and makes it the working review.json", () => {
  const out = scratch();
  const lines = [];
  const log = console.log;
  console.log = (line) => lines.push(String(line));
  try {
    takeLive({ who: "t", outDir: out, liveText: JSON.stringify({ comments: [{ id: "p1" }, { id: "p2" }] }), source: "live", relativeTo: out });
    takeLive({ who: "t", outDir: out, liveText: JSON.stringify({ comments: [{ id: "p1" }, { id: "p9" }] }), source: "live", relativeTo: out });
  } finally {
    console.log = log;
  }
  assert.ok(lines.some((line) => /first snapshot/.test(line)));
  assert.ok(lines.some((line) => /changed elsewhere/.test(line) && /1 new \(p9\)/.test(line) && /1 removed \(p2\)/.test(line)));
  assert.ok(lines.some((line) => /WARNING/.test(line) && /p2/.test(line)), "a removed comment is a warning");
  assert.deepEqual(JSON.parse(readFileSync(path.join(out, "review.json"), "utf8")).comments.map((one) => one.id), ["p1", "p9"]);
  assert.equal(existsSync(path.join(out, "snapshots")), true);
  mkdirSync(path.join(out, "x"), { recursive: true });
});

test("no output line names the retired --changed flag; only the capture's own note that it is still accepted mentions it", () => {
  const toolDir = path.join(HERE, "..");
  const scriptsDir = path.join(HERE, "..", "..", "scripts");
  const files = [
    ...readdirSync(toolDir).filter((name) => name.endsWith(".mjs")).map((name) => path.join(toolDir, name)),
    ...readdirSync(scriptsDir).filter((name) => name.endsWith(".mjs")).map((name) => path.join(scriptsDir, name)),
  ];
  const offenders = [];
  for (const file of files)
    readFileSync(file, "utf8")
      .split("\n")
      .forEach((line, at) => {
        if (!line.includes("--changed")) return;
        /* A comment line is documentation, not output. */
        if (/^\s*(\*|\/\/|\/\*)/.test(line)) return;
        offenders.push(`${path.basename(file)}:${at + 1}`);
      });
  assert.deepEqual(offenders, []);
});

test("a run waits for a dev server that has not reloaded the declaration yet, and gives up after its bound", async () => {
  /* The server learns the new frame on the third ask. */
  let asks = 0;
  const reloading = async () => (++asks >= 3 ? new Set(["a", "b", "new"]) : new Set(["a", "b"]));
  assert.deepEqual(await waitForServedFrames(reloading, ["a", "b", "new"], { timeoutMs: 2_000, intervalMs: 10 }), []);
  assert.equal(asks, 3);
  /* One that never learns it: the ids still unknown come back once the bound has passed. */
  const started = Date.now();
  assert.deepEqual(await waitForServedFrames(async () => new Set(["a"]), ["a", "new"], { timeoutMs: 100, intervalMs: 20 }), ["new"]);
  assert.ok(Date.now() - started >= 100);
  /* Nothing to wait for: one ask. */
  let once = 0;
  assert.deepEqual(await waitForServedFrames(async () => (once++, new Set(["a"])), ["a"]), []);
  assert.equal(once, 1);
});

/* ------------------------------------------------------------------ the camera */

const cameraProject = process.env.CANVAS_TEST_PROJECT;
let cameraChromium = null;
if (cameraProject) {
  try {
    cameraChromium = createRequire(path.join(cameraProject, "package.json"))("playwright").chromium;
  } catch {
    cameraChromium = null;
  }
}

test("the capture browser has a camera: a page that films gets a live track without a prompt", cameraChromium ? {} : { skip: "set CANVAS_TEST_PROJECT to a project that has playwright to run the browser tests" }, async () => {
  assert.ok(cameraArgs().includes("--use-fake-device-for-media-stream") && cameraArgs().includes("--use-fake-ui-for-media-stream") && cameraArgs().includes("--enable-gpu"));
  assert.equal(cameraArgs("/p/clip.y4m").at(-1), "--use-file-for-fake-video-capture=/p/clip.y4m");
  /* Served from this machine's own address, as an app is: a camera is offered only to a secure context. */
  const server = http.createServer((request, response) => response.writeHead(200, { "content-type": "text/html" }).end("<video autoplay muted playsinline></video>"));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await launchBrowser(cameraChromium, { who: "camera-test" });
  try {
    const context = await openContext(browser, {}, { who: "camera-test" });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const state = await page.evaluate(async () => {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      const video = document.querySelector("video");
      video.srcObject = stream;
      await new Promise((resolve) => (video.onloadeddata = resolve));
      return { track: stream.getVideoTracks()[0].readyState, width: video.videoWidth };
    });
    assert.equal(state.track, "live");
    assert.ok(state.width > 0, "frames arrive");
  } finally {
    await closeBrowser(browser);
    server.close();
  }
});

test("a browser that proves Open has no camera: no fake device, no permission, as a reviewer's may have neither", cameraChromium ? {} : { skip: "set CANVAS_TEST_PROJECT to a project that has playwright to run the browser tests" }, async () => {
  assert.ok(!gpuArgs().some((one) => one.includes("fake")) && gpuArgs().includes("--enable-gpu"));
  const server = http.createServer((request, response) => response.writeHead(200, { "content-type": "text/html" }).end("<p>page</p>"));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await launchBrowser(cameraChromium, { who: "camera-test", cameraFeed: "/p/clip.y4m", camera: false });
  try {
    const context = await openContext(browser, {}, { who: "camera-test", camera: false });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const state = await page.evaluate(async () => ({
      labels: (await navigator.mediaDevices.enumerateDevices()).filter((one) => one.kind === "videoinput" && one.label).length,
      permission: (await navigator.permissions.query({ name: "camera" })).state,
    }));
    assert.equal(state.labels, 0, "no named camera");
    assert.notEqual(state.permission, "granted");
  } finally {
    await closeBrowser(browser);
    server.close();
  }
});
