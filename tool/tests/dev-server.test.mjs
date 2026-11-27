/**
 * A round against a production build (tool/dev-server.mjs): the probe tells a Next dev server from `next start` in one or two
 * requests, the round, the snap, the exploration round and the preflight's live pass refuse a production build in seconds and
 * name the dev command, a native app and an explicit production build are exempt, capture-run never probes, and an exploration
 * round's measured time is quoted as the time to expect only when it was measured against the dev server.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";

import { checkDevServer, devCommand, serverMode } from "../dev-server.mjs";
import { measuredLine, recordRoundTime } from "../explore-map.mjs";

const TOOL_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const made = [];
const servers = [];
after(() => {
  for (const server of servers) server.close();
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/** A short wait for the upgrade a production server never answers, so the suite stays fast. */
const QUICK = { upgradeTimeoutMs: 300, requestTimeoutMs: 2_000 };

/**
 * A server on a free port. `kind` answers the way each was measured to answer:
 *   dev     the HMR upgrade at /_next/webpack-hmr gets 101 at once; /__nextjs_launch-editor with no file is a 400 from the dev
 *           middleware (no X-Powered-By); a page is compiled first, which the probe must never ask for
 *   dev16   Next 16's dev server, webpack or Turbopack (`next dev --turbo`): the same, but the upgrade is answered at /_next/hmr
 *           and /_next/webpack-hmr is left unanswered
 *   start   `next start`: the upgrade is never answered; every request gets X-Powered-By: Next.js, an unknown path a 404 page
 *   plain   another kind of server: a 200 with no Next header, the upgrade ignored
 */
async function fake(kind) {
  const seen = { pages: 0, paths: [] };
  const server = http.createServer((req, res) => {
    seen.paths.push(req.url);
    if (kind === "plain") {
      res.writeHead(200, { "content-type": "text/html" }).end("<p>hello</p>");
      return;
    }
    if (kind.startsWith("dev") && req.url.startsWith("/__nextjs_launch-editor")) {
      res.writeHead(400).end("Bad Request");
      return;
    }
    if (kind.startsWith("dev")) seen.pages += 1;
    const known = req.url === "/" || req.url.startsWith("/login");
    res
      .writeHead(known ? 200 : 404, {
        "x-powered-by": "Next.js",
        "cache-control": kind.startsWith("dev") ? "no-store, must-revalidate" : "private, no-cache, no-store, max-age=0, must-revalidate",
        "content-type": "text/html",
      })
      .end("<!doctype html><p>page</p>");
  });
  server.on("upgrade", (req, socket) => {
    seen.paths.push(`upgrade ${req.url}`);
    /* As Next's WebSocket server does: a key that is not 16 bytes in base64 is refused with a 400. */
    const hmr = (kind === "dev" && req.url === "/_next/webpack-hmr") || (kind === "dev16" && req.url === "/_next/hmr");
    if (hmr && !/^[+/0-9A-Za-z]{22}==$/.test(req.headers["sec-websocket-key"] ?? "")) {
      socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      return;
    }
    if (hmr) {
      const accept = createHash("sha1").update(`${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
      socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
      return;
    }
    if (kind === "plain") socket.destroy();
    /* `next start`: the upgrade is held open and never answered. */
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  return { url: `http://127.0.0.1:${server.address().port}`, seen };
}

/** A project folder: package.json with the given scripts and dependencies, and design-canvas/settings.json naming `appUrl`. */
function project({ appUrl, scripts = { dev: "next dev --port 3040", build: "next build", start: "next start" }, dependencies = { next: "14.2.18" }, files = {} }) {
  const root = mkdtempSync(path.join(tmpdir(), "dev-server-"));
  made.push(root);
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "tasks", scripts, dependencies }));
  mkdirSync(path.join(root, "design-canvas", "rounds"), { recursive: true });
  writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify({ appUrl }));
  for (const [file, text] of Object.entries(files)) writeFileSync(path.join(root, file), text);
  return root;
}

/** Run a tool on a project; resolves with its exit code, everything it printed and how long it took. */
function run(tool, args, root) {
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(TOOL_DIR, tool), ...args, "--project", root], { cwd: root, env: Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("CANVAS_"))) });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (code) => resolve({ code, output, ms: Date.now() - started }));
  });
}

/* ------------------------------------------------------------------ the probe */

test("the probe tells a dev server by its HMR upgrade, and never asks it for a page", async () => {
  const dev = await fake("dev");
  assert.equal(await serverMode(dev.url, QUICK), "dev");
  assert.equal(dev.seen.pages, 0, `no page compiled: ${dev.seen.paths.join(", ")}`);
  assert.ok(dev.seen.paths.length <= 2, `one or two requests: ${dev.seen.paths.join(", ")}`);
});

test("the probe tells Next 16's dev server (webpack or Turbopack) by its HMR upgrade at /_next/hmr, and never asks it for a page", async () => {
  const dev = await fake("dev16");
  assert.equal(await serverMode(dev.url, QUICK), "dev");
  assert.ok(dev.seen.paths.includes("upgrade /_next/hmr"), `the Next 16 path asked: ${dev.seen.paths.join(", ")}`);
  assert.equal(dev.seen.pages, 0, `no page compiled: ${dev.seen.paths.join(", ")}`);
  assert.ok(dev.seen.paths.length <= 2, `one or two requests: ${dev.seen.paths.join(", ")}`);
});

test("the probe tells next start: the upgrade goes unanswered and Next answers its 404 page", async () => {
  const start = await fake("start");
  const at = Date.now();
  assert.equal(await serverMode(start.url, QUICK), "production");
  assert.ok(Date.now() - at < 3_000, `in seconds (${Date.now() - at} ms)`);
  assert.ok(start.seen.paths.length <= 3, `the two upgrades and one request: ${start.seen.paths.join(", ")}`);
});

test("another kind of server, or nothing at the address, cannot be told and is not called production", async () => {
  const plain = await fake("plain");
  assert.equal(await serverMode(plain.url, QUICK), "unknown");
  assert.equal(await serverMode("http://127.0.0.1:9", QUICK), "unknown");
  assert.equal(await serverMode("not an address", QUICK), "unknown");
});

/* ------------------------------------------------------------------ the refusal, one function every tool calls */

test("a production build is refused in plain words that name the dev command and the port it serves on", async () => {
  const start = await fake("start");
  const root = project({ appUrl: start.url });
  const { mode, problem } = await checkDevServer({ appUrl: start.url, root, ...QUICK });
  assert.equal(mode, "production");
  assert.match(problem, new RegExp(`^${start.url.replace(/[.]/g, "\\.")} is a production build \\(next start\\)`));
  assert.match(problem, /needs the dev server/);
  assert.match(problem, /`npm run dev`/);
  assert.match(problem, /serves on :3040/, "the dev script's own port, since it is not the one appUrl names");
  assert.doesNotMatch(problem, /[\u2013\u2014]/);
  assert.ok(problem.split(/(?<=[.])\s/).length <= 2, `one or two sentences: ${problem}`);
});

test("the dev command follows the project's package manager, and Next's own when there is no dev script", () => {
  const pnpm = project({ appUrl: "http://localhost:3040", files: { "pnpm-lock.yaml": "" } });
  assert.equal(devCommand(pnpm).command, "pnpm dev");
  assert.equal(devCommand(pnpm).port, 3040);
  const none = project({ appUrl: "http://localhost:3000", scripts: { build: "next build" } });
  assert.equal(devCommand(none).command, "npx next dev");
});

test("the dev server passes; a native app, an explicit production build and a server it cannot tell are never refused", async () => {
  const dev = await fake("dev");
  const start = await fake("start");
  const plain = await fake("plain");
  assert.deepEqual(await checkDevServer({ appUrl: dev.url, root: project({ appUrl: dev.url }), ...QUICK }), { mode: "dev", problem: null });
  const native = project({ appUrl: start.url, dependencies: { "react-native": "0.79.0", expo: "53.0.0" } });
  assert.deepEqual(await checkDevServer({ appUrl: start.url, root: native, ...QUICK }), { mode: "simulator", problem: null });
  assert.deepEqual(await checkDevServer({ appUrl: start.url, root: project({ appUrl: start.url }), build: true, ...QUICK }), { mode: "production", problem: null });
  assert.deepEqual(await checkDevServer({ appUrl: plain.url, root: project({ appUrl: plain.url }), ...QUICK }), { mode: "unknown", problem: null });
});

test("capture-run, which captures a production build on purpose, never probes for the dev server", () => {
  for (const file of ["capture-run.mjs", "production-app.mjs"]) assert.doesNotMatch(readFileSync(path.join(TOOL_DIR, file), "utf8"), /dev-server\.mjs|checkDevServer/, file);
  for (const file of ["round.mjs", "explore-round.mjs", "preflight.mjs"]) assert.match(readFileSync(path.join(TOOL_DIR, file), "utf8"), /checkDevServer\(/, file);
  /* snap asks it among its start checks, which list every blocker together (snap-preflight.mjs). */
  assert.match(readFileSync(path.join(TOOL_DIR, "snap.mjs"), "utf8"), /startChecks\(/, "snap.mjs");
  assert.match(readFileSync(path.join(TOOL_DIR, "snap-preflight.mjs"), "utf8"), /productionLine\(/, "snap-preflight.mjs");
});

/* ------------------------------------------------------------------ each tool stops in seconds */

for (const [tool, args] of [
  ["round.mjs", ["--canvas", "tasks"]],
  ["snap.mjs", ["--canvas", "tasks"]],
  ["snap.mjs", ["--explore", "tasks"]],
  ["explore-round.mjs", ["--canvas", "tasks"]],
  ["preflight.mjs", ["--canvas", "tasks", "--live"]],
]) {
  test(`${tool} ${args.join(" ")} stops in seconds on a production build, before anything is built or photographed`, async () => {
    const start = await fake("start");
    const root = project({ appUrl: start.url });
    const { code, output, ms } = await run(tool, args, root);
    assert.equal(code, 2, output);
    assert.match(output, /is a production build \(next start\)/);
    assert.match(output, /`npm run dev`/);
    assert.ok(ms < 10_000, `${ms} ms`);
  });
}

/* ------------------------------------------------------------------ the measured time */

test("a round's time is recorded with the server it ran against", () => {
  const root = project({ appUrl: "http://localhost:3040" });
  const canvasDir = path.join(root, "design-canvas");
  recordRoundTime(canvasDir, "tasks", { frames: 27, seconds: 1258.4, phases: { capture: 1100 }, mode: "production" });
  const record = JSON.parse(readFileSync(path.join(canvasDir, "rounds", "explore-tasks.timing.json"), "utf8"));
  assert.equal(record.mode, "production");
  assert.equal(record.frames, 27);
  assert.ok(/recordRoundTime\(CANVAS_DIR, slug, \{[^}]*mode: server\.mode/.test(readFileSync(path.join(TOOL_DIR, "explore-round.mjs"), "utf8")), "explore-round records the mode its check found");
});

test("a time measured against a production build is never quoted as the time a dev round takes", () => {
  const root = project({ appUrl: "http://localhost:3040" });
  const canvasDir = path.join(root, "design-canvas");
  recordRoundTime(canvasDir, "tasks", { frames: 27, seconds: 1258, mode: "production" });
  const line = measuredLine(canvasDir, "tasks");
  assert.doesNotMatch(line, /^Measured here/);
  assert.doesNotMatch(line, /Quote that/);
  assert.match(line, /production build/);
  assert.match(line, /no time is quoted/i);
});

test("a time with no server recorded (an older round) is not quoted either", () => {
  const root = project({ appUrl: "http://localhost:3040" });
  const canvasDir = path.join(root, "design-canvas");
  writeFileSync(path.join(canvasDir, "rounds", "explore-tasks.timing.json"), JSON.stringify({ at: "2026-11-10T09:00:00.000Z", frames: 27, seconds: 1258 }));
  const line = measuredLine(canvasDir, "tasks");
  assert.doesNotMatch(line, /Quote that/);
  assert.match(line, /no time is quoted/i);
});

test("a dev round's time is quoted, and preferred to a production one of the same canvas", () => {
  const root = project({ appUrl: "http://localhost:3040" });
  const canvasDir = path.join(root, "design-canvas");
  recordRoundTime(canvasDir, "other", { frames: 26, seconds: 118, mode: "dev" });
  recordRoundTime(canvasDir, "tasks", { frames: 27, seconds: 1258, mode: "production" });
  const line = measuredLine(canvasDir, "tasks");
  assert.match(line, /^Measured here: the last round of other built 26 frame\(s\) in 118s against the dev server/);
  assert.match(line, /Quote that/);
  recordRoundTime(canvasDir, "tasks", { frames: 27, seconds: 131, mode: "dev" });
  assert.match(measuredLine(canvasDir, "tasks"), /^Measured here: the last round of tasks built 27 frame\(s\) in 131s against the dev server/);
});
