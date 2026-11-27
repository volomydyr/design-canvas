/**
 * A plain static server drops connections when several pages load at once (`python3 -m http.server` keeps a listen queue of
 * five): a page then draws without its stylesheet or script. Such a page is never kept as a good picture.
 *
 *   node --test tool/tests/capture-dropped-files.test.mjs
 *
 * 1. Against a server that drops stylesheet and script requests over a small number in flight, a capture of several frames at
 *    once says in one line that it opens fewer pages at once, takes the dropped frames again, and ends with every frame
 *    photographed with its script's words, each frame that had a file dropped taken again alone.
 * 2. A frame whose script is dropped on every try fails by name with that reason after the existing tries, writes no picture,
 *    and is never reported as a step the declaration no longer describes.
 * 3. A stylesheet from another host that fails is said in one line; the frame is neither taken again nor failed.
 * 4. The words and the lane arithmetic of `load-failures.mjs`.
 *
 * Each capture runs the real `capture.mjs` against a small server in this process, with the skill's own Playwright.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import { brokenLoadWhat, CONNECTION_FAILURE, fewerLanes, fewerLanesLine } from "../load-failures.mjs";
import { NO_SKILL_DEPS } from "./skill-tools.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const skip = NO_SKILL_DEPS ? { skip: NO_SKILL_DEPS } : { timeout: 240_000 };

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/* ------------------------------------------------------------------ the server */

/** Stylesheet and script requests answered at once at most; one more is dropped, as a full listen queue drops it. */
const LIMIT = 2;
const state = { inFlight: 0, dropped: 0, served: 0 };
let server;
let base;
/** Another host whose files always fail: an outside font or CDN that is down. */
let outsideServer;
let outsideBase;
const page = (n, script = `/a.js?${n}`) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>Fixture</title><link rel="stylesheet" href="/s.css?${n}"></head>` +
  `<body style="font:16px sans-serif"><main id="m"></main><script src="${script}"></script></body></html>`;
before(async () => {
  if (NO_SKILL_DEPS) return;
  server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const at = url.pathname;
    res.setHeader("connection", "close");
    if (at === "/never.js") {
      state.dropped += 1;
      req.socket.destroy();
      return;
    }
    if (at === "/s.css" || at === "/a.js") {
      if (state.inFlight >= LIMIT) {
        state.dropped += 1;
        req.socket.destroy();
        return;
      }
      state.inFlight += 1;
      setTimeout(() => {
        state.inFlight -= 1;
        state.served += 1;
        if (at === "/s.css") {
          res.writeHead(200, { "content-type": "text/css" });
          res.end("body { background: rgb(20, 90, 160); color: white }");
        } else {
          res.writeHead(200, { "content-type": "text/javascript" });
          res.end(`document.getElementById("m").innerHTML = "<h1>Page " + ${JSON.stringify(url.search.slice(1))} + "</h1><p>Drawn by its script</p>";`);
        }
      }, 250);
      return;
    }
    const n = /^\/p(\d+)$/.exec(at)?.[1];
    res.writeHead(200, { "content-type": "text/html" });
    if (at === "/always") return res.end(page("always", "/never.js"));
    if (at === "/outside")
      return res.end(page("outside").replace("</head>", `<link rel="stylesheet" href="${outsideBase}/font.css"></head>`));
    return res.end(page(n ?? "0"));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  outsideServer = http.createServer((req) => req.socket.destroy());
  await new Promise((resolve) => outsideServer.listen(0, "127.0.0.1", resolve));
  outsideBase = `http://127.0.0.1:${outsideServer.address().port}`;
});
after(() => {
  server?.close();
  outsideServer?.close();
});

/* ------------------------------------------------------------------ a scratch project and a capture run */

const frame = (id, route, expect) => ({ id, label: id, route, url: route, view: "flow", expect: [expect], network: [], sparse: true, oneViewport: true });

function project(screens) {
  const root = mkdtempSync(path.join(tmpdir(), "canvas-capture-dropped-"));
  made.push(root);
  writeFileSync(path.join(root, "package.json"), "{}\n");
  const canvas = path.join(root, "design-canvas");
  mkdirSync(path.join(canvas, "shots", "dropped"), { recursive: true });
  const screensFile = path.join(root, "screens.json");
  writeFileSync(screensFile, JSON.stringify({ viewport: { w: 800, h: 600 }, screens, network: [], explorations: [], successors: {} }));
  return { root, canvas, screensFile };
}

function capture({ root, screensFile }, lanes) {
  let out = "";
  const child = spawn(
    process.execPath,
    [path.join(TOOL, "capture.mjs"), "--canvas", "dropped", "--screens-file", screensFile, "--url", base, "--no-warm", "--no-login-check", "--no-delta", "--all", "--lanes", String(lanes), "--project", root],
    { cwd: root, env: { ...process.env, CLAUDECODE: "", CANVAS_LANES: "" } },
  );
  child.stdout.on("data", (chunk) => (out += chunk));
  child.stderr.on("data", (chunk) => (out += chunk));
  return new Promise((resolve) => child.on("close", (code) => resolve({ code, out })));
}

const lastRun = (canvas) => {
  const file = path.join(canvas, "rounds", "dropped", "last-run.json");
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
};
const manifest = (canvas) => JSON.parse(readFileSync(path.join(canvas, "shots", "dropped", "manifest.json"), "utf8"));

/* ------------------------------------------------------------------ 1. dropped under load, then taken alone */

test("frames whose stylesheet or script a busy server dropped are taken again, with fewer pages at once, and every picture is whole", skip, async () => {
  Object.assign(state, { inFlight: 0, dropped: 0, served: 0 });
  const ids = [1, 2, 3, 4, 5, 6];
  const one = project(ids.map((n) => frame(`p${n}`, `/p${n}`, `Page ${n}`)));
  const { code, out } = await capture(one, 6);
  /* The server really dropped files: otherwise this test proves nothing. */
  assert.ok(state.dropped > 0, `the server dropped no file, so nothing was proved:\n${out}`);
  assert.equal(code, 0, out);
  /* One line, said once per lowering, naming the new number. */
  const lines = out.split("\n").filter((line) => line.startsWith("fewer pages at once:"));
  assert.ok(lines.length >= 1, out);
  assert.match(lines[0], /while 6 pages loaded at once: (stylesheet \/s\.css|script \/a\.js) \(ERR_[A-Z_]+\), so the rest of this run opens 3 at a time/);
  assert.match(out, /hold p\d\s+had (its|\d+ of its) /);
  assert.deepEqual(lastRun(one.canvas)?.failed ?? [], [], out);
  const shots = manifest(one.canvas).shots;
  for (const n of ids) {
    const shot = shots.find((entry) => entry.screenId === `p${n}`);
    assert.ok(shot, `p${n} has no picture:\n${out}`);
    /* The script's words are in the picture, so the script ran. */
    assert.equal(shot.claims.every((claim) => claim.met), true, `p${n}: ${JSON.stringify(shot.claims)}`);
    assert.ok(existsSync(path.join(one.canvas, "shots", "dropped", shot.file)));
  }
  /* Taken again alone, so no frame's picture was kept from a page that drew without a file. */
  assert.doesNotMatch(out, /^(STEP|FAIL) /m, out);
});

/* ------------------------------------------------------------------ 2. dropped on every try */

test("a frame whose script is dropped on every try fails by name with that reason and writes no picture", skip, async () => {
  Object.assign(state, { inFlight: 0, dropped: 0, served: 0 });
  const one = project([frame("always", "/always", "Page always")]);
  const { code, out } = await capture(one, 1);
  assert.notEqual(code, 0, out);
  assert.match(out, /FAIL always\s+never finished loading in 3 tries/);
  assert.match(out, /always: never finished loading in 3 tries: on the last one it had its script \/never\.js \(ERR_[A-Z_]+\) fail to load, so it drew without it/);
  assert.doesNotMatch(out, /^STEP /m, out);
  assert.deepEqual(lastRun(one.canvas)?.failed ?? [], ["always"], out);
  assert.equal(existsSync(path.join(one.canvas, "shots", "dropped", "always.webp")), false);
  /* With one page at a time there is nothing to lower. */
  assert.doesNotMatch(out, /^fewer pages at once:/m);
});

/* ------------------------------------------------------------------ 3. a file from another host */

test("a file from another host that fails is said in one line and never retakes or fails the frame", skip, async () => {
  Object.assign(state, { inFlight: 0, dropped: 0, served: 0 });
  const one = project([frame("outside", "/outside", "Page outside")]);
  const { code, out } = await capture(one, 2);
  assert.equal(code, 0, out);
  assert.match(out, /^note outside: a file from another host did not load \(stylesheet 127\.0\.0\.1:\d+\/font\.css \(ERR_[A-Z_]+\)\); the picture is kept as the page drew it$/m);
  assert.equal(out.split("\n").filter((line) => line.startsWith("note outside:")).length, 1, out);
  assert.match(out, /^ok\s+outside/m);
  assert.doesNotMatch(out, /^(hold|FAIL|STEP|fewer pages at once)/m, out);
  assert.deepEqual(lastRun(one.canvas)?.failed ?? [], [], out);
});

/* ------------------------------------------------------------------ 4. the words */

test("only a server's connection failures count, and the words name the file", () => {
  for (const why of ["net::ERR_CONNECTION_REFUSED", "net::ERR_CONNECTION_RESET", "net::ERR_EMPTY_RESPONSE", "net::ERR_SOCKET_NOT_CONNECTED"]) assert.match(why, CONNECTION_FAILURE);
  for (const why of ["net::ERR_ABORTED", "net::ERR_BLOCKED_BY_CLIENT", "net::ERR_FAILED", "net::ERR_NAME_NOT_RESOLVED", "net::ERR_INTERNET_DISCONNECTED"]) assert.doesNotMatch(why, CONNECTION_FAILURE);
  assert.deepEqual([8, 6, 3, 2, 1].map(fewerLanes), [4, 3, 1, 1, 1]);
  assert.equal(brokenLoadWhat([]), null);
  assert.equal(
    brokenLoadWhat([{ type: "stylesheet", url: "http://127.0.0.1:8000/app.css", why: "ERR_CONNECTION_RESET" }], "http://127.0.0.1:8000"),
    "had its stylesheet /app.css (ERR_CONNECTION_RESET) fail to load, so it drew without it",
  );
  assert.equal(
    brokenLoadWhat(
      [
        { type: "stylesheet", url: "http://127.0.0.1:8000/app.css", why: "ERR_CONNECTION_RESET" },
        { type: "font", url: "https://fonts.example/a.woff2", why: "ERR_CONNECTION_REFUSED" },
      ],
      "http://127.0.0.1:8000",
    ),
    "had 2 of its files fail to load (stylesheet /app.css (ERR_CONNECTION_RESET), font fonts.example/a.woff2 (ERR_CONNECTION_REFUSED)), so it drew without them",
  );
  assert.match(fewerLanesLine(8, 4, [{ type: "script", url: "http://h/app.js", why: "ERR_CONNECTION_REFUSED" }], "http://h"), /^fewer pages at once: .* while 8 pages loaded at once: script \/app\.js \(ERR_CONNECTION_REFUSED\), so the rest of this run opens 4 at a time/);
});
