/**
 * Signing in is something the agent starts and the person finishes: the skill's own tool opens a window, the person signs in and
 * closes it, and the session is saved where every capture reads it.
 *
 *   node --test tool/tests/sign-in-window.test.mjs
 *
 *   1. Every line that tells the agent how to sign in names the skill's own tool (tool/sign-in.mjs), never `npx playwright`, which
 *      can fetch a Playwright other than the skill's pinned one.
 *   2. The window saves the session as it closes: cookies and localStorage, readable by this user only, and the result says the
 *      window did not close on a sign-in page. The person is played here in a browser nobody sees.
 *   3. From a shell with no terminal, a window nobody signs in to ends on its own after the time limit, saves nothing, says so in
 *      one line and exits 1. A window left open after the app set a session ends the same way, keeps the session, names it in
 *      settings.json, and never prints it.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

import * as guards from "../browser-guards.mjs";
import { NO_SKILL_DEPS, toolFile } from "./skill-tools.mjs";

const browserTest = NO_SKILL_DEPS ? { skip: NO_SKILL_DEPS } : { timeout: 90_000 };
const temp = mkdtempSync(path.join(tmpdir(), "canvas-sign-in-window-"));
after(() => rmSync(temp, { recursive: true, force: true }));

/* A made-up app: /login is a form, POST /login sets the session cookie and sends the browser home, /home stores a token in
   localStorage, /welcome sets a cookie just for visiting. */
const SECRET = "s3cr3t-session-value-0042";
let server;
let base;
before(async () => {
  server = http.createServer((request, response) => {
    const page = (body, headers = {}) => {
      response.writeHead(200, { "content-type": "text/html", ...headers });
      response.end(`<!doctype html><title>Ledger</title>${body}`);
    };
    if (request.method === "POST" && request.url === "/login") {
      response.writeHead(303, { location: "/home", "set-cookie": `session=${SECRET}; Path=/; HttpOnly` });
      return response.end();
    }
    if (request.url === "/login") return page(`<form method="post" action="/login"><button>Sign in</button></form>`);
    if (request.url === "/home") return page(`<script>localStorage.setItem("token", "local-${SECRET}")</script><h1>Signed in</h1>`);
    if (request.url === "/welcome") return page(`<h1>Welcome</h1>`, { "set-cookie": `visit=${SECRET}; Path=/` });
    response.writeHead(404);
    response.end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

/* ------------------------------------------------------------------ 1. the lines name the skill's tool */

test("every sign-in line names the skill's own tool, never npx", () => {
  const where = { storageState: "design-canvas/auth-state.json", appUrl: "http://localhost:4000" };
  const lines = [
    guards.loginFixMessage({ from: "/dashboard", to: "/login" }, { ...where, blocked: [] }),
    guards.loginFixMessage({ from: "/dashboard", to: "/login" }, { storageState: null, appUrl: where.appUrl, blocked: [] }),
    guards.loginFixMessage({ from: "/tasks", to: "/login" }, { ...where, app: "original", blocked: [] }),
    guards.loginFixMessage({ from: "/tasks", to: "/login" }, { storageState: null, appUrl: where.appUrl, app: "original", blocked: [] }),
    guards.sessionRefreshMessage("mutation RefreshToken", where),
    guards.sessionRefreshMessage("mutation RefreshToken", { ...where, otherApp: true }),
    guards.forbidRemedy({ ...where, hits: 2 }),
  ];
  for (const line of lines) {
    assert.doesNotMatch(line, /npx|playwright open/, line);
    assert.match(line, /node \S*tool\/sign-in\.mjs --url http:\/\/localhost:4000\S* --file design-canvas\/auth-state\.json/, line);
  }
  /* A second app's login is saved beside the project's, and a popup dismissed in the window keeps the session it was dismissed in. */
  assert.match(lines[2], /--keep/);
  assert.match(lines[5], /--keep/);
  assert.match(lines[6], /--keep/);
  assert.doesNotMatch(lines[0], /--keep/);
});

test("the command quotes an address or a file a shell would split", () => {
  const command = guards.signInCommand({ file: "/Users/a b/design-canvas/auth-state.json", url: "http://localhost:3000/login?next=/home&x=1" });
  assert.match(command, / --url "http:\/\/localhost:3000\/login\?next=\/home&x=1" --file "\/Users\/a b\/design-canvas\/auth-state\.json"$/);
});

test("a missing session file stops a run with the sign-in command", () => {
  const missing = path.join(temp, "nowhere", "auth-state.json");
  const child = spawn(process.execPath, ["--input-type=module", "-e", `import { requireStorageState } from ${JSON.stringify(path.join(toolFile("browser-guards.mjs")))}; requireStorageState("capture", ${JSON.stringify(missing)}, "http://localhost:4000");`], { stdio: ["ignore", "pipe", "pipe"] });
  let err = "";
  child.stderr.on("data", (chunk) => (err += chunk));
  return new Promise((resolve) =>
    child.on("close", (code) => {
      assert.equal(code, 2);
      assert.match(err, /sign in once with "node \S*tool\/sign-in\.mjs --url http:\/\/localhost:4000 --file /);
      resolve();
    }),
  );
});

test("a sign-in route is told by its name or the project's login route", () => {
  assert.equal(guards.onSignInRoute("http://localhost:3000/auth/sign-in"), true);
  assert.equal(guards.onSignInRoute("http://localhost:3000/welcome", "/welcome"), true);
  assert.equal(guards.onSignInRoute("http://localhost:3000/dashboard"), false);
});

/* ------------------------------------------------------------------ 2. the window saves the session as it closes */

test("signing in and closing the window saves cookies and localStorage, for this user only", browserTest, async () => {
  const { chromium } = await import("playwright");
  const { signIn } = await import("../sign-in.mjs");
  const file = path.join(temp, "played", "auth-state.json");
  const result = await signIn({
    chromium,
    url: `${base}/login`,
    file,
    headless: true,
    limitMs: 60_000,
    onPage: async (page) => {
      await page.getByRole("button", { name: "Sign in" }).click();
      await page.waitForURL(`${base}/home`);
      await page.waitForFunction(() => localStorage.getItem("token"));
      await page.close();
    },
  });
  assert.deepEqual({ saved: result.saved, how: result.how, signInPage: result.signInPage }, { saved: true, how: "closed", signInPage: false });
  const state = JSON.parse(readFileSync(file, "utf8"));
  assert.ok(state.cookies.some((one) => one.name === "session" && one.value === SECRET), "the session cookie is saved");
  assert.deepEqual(state.origins.find((one) => one.origin === base)?.localStorage, [{ name: "token", value: `local-${SECRET}` }]);
  assert.equal(statSync(file).mode & 0o777, 0o600);
});

test("a window closed on the sign-in page says the session is not signed in", browserTest, async () => {
  const { chromium } = await import("playwright");
  const { closingLine, signIn } = await import("../sign-in.mjs");
  const file = path.join(temp, "early", "auth-state.json");
  /* A visit that sets a cookie, then back to the sign-in page, then closed. */
  const result = await signIn({
    chromium,
    url: `${base}/welcome`,
    file,
    headless: true,
    limitMs: 60_000,
    onPage: async (page) => {
      await page.goto(`${base}/login`);
      await page.close();
    },
  });
  assert.equal(result.signInPage, true);
  const { code, line } = closingLine(result, { shown: "design-canvas/auth-state.json" });
  assert.equal(code, 1);
  assert.match(line, /closed the window on the sign-in page \(\/login\), so the session saved in design-canvas\/auth-state\.json is not signed in/);
});

test("a session the file held and the window did not change is said to be unchanged, not saved", async () => {
  const { closingLine } = await import("../sign-in.mjs");
  const { code, line } = closingLine({ saved: false, kept: true, how: "closed", last: "http://localhost:3101/home", signInPage: false, limit: "10 minutes" }, { shown: "design-canvas/auth-state.json" });
  assert.equal(code, 1);
  assert.match(line, /^sign-in: the person closed the window, and nothing in the session changed, so design-canvas\/auth-state\.json holds what it held before\./);
});

/* ------------------------------------------------------------------ 3. from a shell with no terminal */

/** The tool run as an agent runs it: no terminal, nothing on stdin, a browser nobody sees. */
function run(project, args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [toolFile("sign-in.mjs"), ...args, "--project", project], {
      cwd: project,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, DESIGN_CANVAS_SIGN_IN_HEADLESS: "1" },
    });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    child.on("close", (code) => resolve({ code, out }));
  });
}

function project(name, settings) {
  const root = path.join(temp, name);
  mkdirSync(path.join(root, "design-canvas"), { recursive: true });
  if (settings) writeFileSync(path.join(root, "design-canvas", "settings.json"), `${JSON.stringify(settings, null, 2)}\n`);
  return root;
}

test("nobody signs in: the window closes itself at the limit, nothing is saved, one line says so", browserTest, async () => {
  const root = project("nobody", { appUrl: base });
  const at = Date.now();
  const { code, out } = await run(root, ["--url", `${base}/login`, "--minutes", "0.05"]);
  assert.equal(code, 1, out);
  assert.ok(Date.now() - at < 30_000, "it ends on its own");
  assert.match(out, /^sign-in: a browser window is open on http:\/\/127\.0\.0\.1:\d+\/login\. Sign in there, then close the window/m);
  assert.match(out.trim().split("\n").at(-1), /^sign-in: the time limit ran out: nobody closed the window within 3 seconds of it appearing, so it was closed for the person\. Nothing was saved/);
  assert.throws(() => statSync(path.join(root, "design-canvas", "auth-state.json")), /ENOENT/);
  assert.equal(JSON.parse(readFileSync(path.join(root, "design-canvas", "settings.json"), "utf8")).storageState, undefined);
});

test("a session the app set is kept at the limit, named in settings.json, and never printed", browserTest, async () => {
  const root = project("kept", { appUrl: base, clock: "2026-01-05T09:41:00" });
  const { code, out } = await run(root, ["--url", `${base}/welcome`, "--minutes", "0.05"]);
  assert.equal(code, 0, out);
  assert.match(out.trim().split("\n").at(-1), /^sign-in: the time limit ran out: nobody closed the window within 3 seconds of it appearing, so it was closed for the person\. The session it held is saved in design-canvas\/auth-state\.json, and design-canvas\/settings\.json now names it\./);
  assert.doesNotMatch(out, new RegExp(SECRET));
  const state = JSON.parse(readFileSync(path.join(root, "design-canvas", "auth-state.json"), "utf8"));
  assert.ok(state.cookies.some((one) => one.name === "visit"));
  const settings = JSON.parse(readFileSync(path.join(root, "design-canvas", "settings.json"), "utf8"));
  assert.deepEqual(settings, { appUrl: base, clock: "2026-01-05T09:41:00", storageState: "design-canvas/auth-state.json" });
});
