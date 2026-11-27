/**
 * The sign-in window tells the truth about its own time and its own end, so the agent that started it never has to guess.
 *
 *   node --test tool/tests/sign-in-honest.test.mjs
 *
 *   1. Before anything runs, one line says the longest the command can take, a first download of the window's browser included, and
 *      that it is run in the background with at least that timeout. The number is the sum of the caps the tool holds itself to.
 *   2. The window's limit counts from when the window appears: a slow launch or a slow first page does not eat into it, and the
 *      window does not stay open past it either.
 *   3. The last line names which of three things happened: signed in, the person closed the window, or the time limit ran out.
 *   4. Stopped from outside (a caller's timeout), it says so on its way out and leaves no browser running; killed outright, the
 *      browser goes too.
 *
 * The person is played in a browser nobody sees (`DESIGN_CANVAS_SIGN_IN_HEADLESS=1`), as in sign-in-window.test.mjs.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

import { NO_SKILL_DEPS, toolFile } from "./skill-tools.mjs";

const browserTest = NO_SKILL_DEPS ? { skip: NO_SKILL_DEPS } : { timeout: 90_000 };
const temp = mkdtempSync(path.join(tmpdir(), "canvas-sign-in-honest-"));
after(() => rmSync(temp, { recursive: true, force: true }));

/* A made-up app: /login is a form that signs in, /home is the signed-in page, /slow answers after four seconds. */
let server;
let base;
before(async () => {
  server = http.createServer((request, response) => {
    const page = (body, headers = {}) => {
      response.writeHead(200, { "content-type": "text/html", ...headers });
      response.end(`<!doctype html><title>Ledger</title>${body}`);
    };
    if (request.method === "POST" && request.url === "/login") {
      response.writeHead(303, { location: "/home", "set-cookie": "session=abc; Path=/; HttpOnly" });
      return response.end();
    }
    if (request.url === "/login") return page(`<form method="post" action="/login"><button>Sign in</button></form>`);
    if (request.url === "/home") return page("<h1>Signed in</h1>");
    if (request.url === "/slow") return void setTimeout(() => page("<h1>Slow</h1>"), 4000);
    response.writeHead(404);
    response.end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

function project(name, settings) {
  const root = path.join(temp, name);
  mkdirSync(path.join(root, "design-canvas"), { recursive: true });
  writeFileSync(path.join(root, "design-canvas", "settings.json"), `${JSON.stringify(settings ?? { appUrl: base }, null, 2)}\n`);
  return root;
}

/** The tool as an agent runs it: no terminal, nothing on stdin, a browser nobody sees. `onLine` sees each line as it comes. */
function start(root, args, onLine = () => {}) {
  const child = spawn(process.execPath, [toolFile("sign-in.mjs"), ...args, "--project", root], {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, DESIGN_CANVAS_SIGN_IN_HEADLESS: "1" },
  });
  let out = "";
  let pending = "";
  const take = (chunk) => {
    out += chunk;
    pending += chunk;
    const lines = pending.split("\n");
    pending = lines.pop();
    for (const line of lines) onLine(line, child);
  };
  child.stdout.on("data", take);
  child.stderr.on("data", take);
  const ended = new Promise((resolve) => child.on("close", (code, signal) => resolve({ code, signal, out })));
  return { child, ended };
}

/** The browsers this run of the tool launched and that are still running: every one carries the tool's pid in its mark. */
function browsersOf(pid) {
  let table = "";
  try {
    table = execFileSync("ps", ["-axo", "pid=,command="], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  } catch {
    return [];
  }
  return table.split("\n").filter((line) => line.includes(`--design-canvas-run=${pid}`) && !line.includes("canvas-watchdog"));
}
const settle = async (check, ms = 8000) => {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return check();
};

/* ------------------------------------------------------------------ 1. the longest it can take, said first */

test("the line before anything runs: the longest the command can take, a first download included, and how to run it", async () => {
  const { longestLine, longestMs, SIGN_IN_CAPS } = await import("../sign-in.mjs");
  const { BROWSER_INSTALL_MS } = await import("../../scripts/seams.mjs");
  assert.equal(SIGN_IN_CAPS.downloadMs, BROWSER_INSTALL_MS, "the download cap counted is the one the download is held to");
  /* The default window: a first download, the launch, ten minutes of window, the closing. */
  const ms = longestMs(10);
  assert.equal(ms, SIGN_IN_CAPS.downloadMs + SIGN_IN_CAPS.launchMs + 10 * 60_000 + SIGN_IN_CAPS.closeMs);
  assert.equal(
    longestLine(10),
    `sign-in: this command takes at most ${Math.ceil(ms / 60_000)} minutes: up to ${SIGN_IN_CAPS.downloadMs / 60_000} minutes to download the window's ` +
      `browser the first time, then the window stays open up to 10 minutes from when it appears. Run it in the background with a ` +
      `timeout of at least ${Math.ceil(ms / 60_000)} minutes (${(Math.ceil(ms / 60_000) * 60_000).toLocaleString("en-US")} ms)`,
  );
  assert.ok(Math.ceil(ms / 60_000) * 60_000 > 700_000, "longer than the timeout that cut the window short");
});

test("run as an agent runs it, that line is the very first one, before the window opens", browserTest, async () => {
  const root = project("first-line");
  const { ended } = start(root, ["--url", `${base}/login`, "--minutes", "0.05"]);
  const { out } = await ended;
  const lines = out.trim().split("\n");
  assert.match(lines[0], /^sign-in: this command takes at most \d+ minutes: up to \d+ minutes to download the window's browser the first time/);
  assert.ok(lines.findIndex((line) => /a browser window is open on/.test(line)) > 0, out);
});

/* ------------------------------------------------------------------ 2. the limit counts from the window */

test("the window's limit counts from when the window appears, neither eaten by a slow launch or page nor stretched by them", browserTest, async () => {
  const { chromium } = await import("playwright");
  const { signIn } = await import("../sign-in.mjs");
  /* A launch that takes a second and a half, and a first page that answers after four seconds. */
  const slow = { launch: async (options) => (await new Promise((resolve) => setTimeout(resolve, 1500)), chromium.launch(options)) };
  const shown = [];
  const at = Date.now();
  const result = await signIn({
    chromium: slow,
    url: `${base}/slow`,
    file: path.join(temp, "slow", "auth-state.json"),
    headless: true,
    limitMs: 2000,
    onShown: (when) => shown.push(when),
  });
  const ended = Date.now();
  assert.equal(result.how, "time");
  assert.equal(shown.length, 1, "the window is announced once, when it appears");
  assert.ok(shown[0] - at >= 1400, "after the slow launch");
  assert.ok(ended - shown[0] >= 1900, `the window had its whole limit: ${ended - shown[0]} ms`);
  assert.ok(ended - shown[0] < 3900, `and no more, though the page was still loading: ${ended - shown[0]} ms`);
});

/* ------------------------------------------------------------------ 3. which of three things happened */

test("the last line names which of the three things happened", async () => {
  const { closingLine } = await import("../sign-in.mjs");
  const shown = "design-canvas/auth-state.json";
  const ten = { limit: "10 minutes" };
  const signed = closingLine({ saved: true, how: "closed", last: "http://localhost:3000/home", signInPage: false, ...ten }, { shown });
  assert.equal(signed.code, 0);
  assert.match(signed.line, /^sign-in: signed in\. The person closed the window, and the session is saved in design-canvas\/auth-state\.json/);
  const closed = closingLine({ saved: false, how: "closed", last: "http://localhost:3000/login", signInPage: true, ...ten }, { shown });
  assert.equal(closed.code, 1);
  assert.match(closed.line, /^sign-in: the person closed the window before signing in: nothing was saved\./);
  /* A browser quit is the person's doing or the browser's own end, never taken for one of them. */
  const quit = closingLine({ saved: false, how: "quit", last: "http://localhost:3000/login", signInPage: true, ...ten }, { shown });
  assert.match(quit.line, /^sign-in: the window's browser was quit \(by the person, or it stopped on its own\) before signing in: nothing was saved\./);
  const onLogin = closingLine({ saved: true, how: "closed", last: "http://localhost:3000/login", signInPage: true, ...ten }, { shown });
  assert.equal(onLogin.code, 1);
  assert.match(onLogin.line, /^sign-in: the person closed the window on the sign-in page \(\/login\), so the session saved in design-canvas\/auth-state\.json is not signed in\./);
  const time = closingLine({ saved: false, how: "time", last: "http://localhost:3000/login", signInPage: true, ...ten }, { shown });
  assert.equal(time.code, 1);
  assert.match(time.line, /^sign-in: the time limit ran out: nobody closed the window within 10 minutes of it appearing, so it was closed for the person\. Nothing was saved\./);
  const timeKept = closingLine({ saved: true, how: "time", last: "http://localhost:3000/home", signInPage: false, ...ten }, { shown });
  assert.equal(timeKept.code, 0);
  assert.match(timeKept.line, /^sign-in: the time limit ran out: nobody closed the window within 10 minutes of it appearing, so it was closed for the person\. The session it held is saved in design-canvas\/auth-state\.json/);
  for (const one of [signed, closed, quit, onLogin, time, timeKept]) assert.doesNotMatch(one.line, /—|–/);
});

/* ------------------------------------------------------------------ 4. stopped from outside */

test("stopped from outside, it says so and leaves no browser running", browserTest, async () => {
  const root = project("stopped");
  let pid = null;
  const { ended } = start(root, ["--url", `${base}/login`, "--minutes", "1"], (line, child) => {
    if (/a browser window is open on/.test(line) && pid === null) {
      pid = child.pid;
      setTimeout(() => child.kill("SIGTERM"), 500);
    }
  });
  const { code, out } = await ended;
  assert.equal(code, 143, out);
  assert.match(out.trim().split("\n").at(-1), /^sign-in: stopped from outside \(SIGTERM\) \d+ seconds? after the window appeared, before its 1-minute limit: the window is closed\. Nothing was saved\./);
  assert.doesNotMatch(out, /time limit ran out|closed by itself/);
  assert.ok(await settle(() => browsersOf(pid).length === 0), browsersOf(pid).join("\n"));
});

test("killed outright, the window's browser goes with it", browserTest, async () => {
  const root = project("killed");
  let pid = null;
  let seen = false;
  const { ended } = start(root, ["--url", `${base}/login`, "--minutes", "1"], (line, child) => {
    if (/a browser window is open on/.test(line) && pid === null) {
      pid = child.pid;
      seen = browsersOf(pid).length > 0;
      child.kill("SIGKILL");
    }
  });
  const { signal } = await ended;
  assert.equal(signal, "SIGKILL");
  assert.ok(seen, "a browser was running before the kill");
  assert.ok(await settle(() => browsersOf(pid).length === 0), browsersOf(pid).join("\n"));
});
