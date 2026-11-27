/**
 * A saved sign-in is proved on one frame, and a dead one stops the whole run at once.
 *
 *   node --test tool/tests/sign-in-proof.test.mjs
 *
 * An expired session does not always redirect: an app whose access token has expired asks for a new one (a session refresh), the
 * write guard blocks that request, and the app waits for an answer that never comes. Every frame then hangs to its timeout. So:
 *
 *   1. A session refresh is recognized by the blocked request's label (`isSessionRefresh` in network.mjs), narrowly: an operation
 *      or an address that refreshes a token or a session, and never a data refresh, a push token or a sign-in.
 *   2. The write guard stops the whole process at the first blocked session refresh when the run uses a saved session, with the
 *      refresh command and the tool's closing line. A request listed in `allowWrites` is not blocked, so it never stops a run.
 *   3. The first frame's check (`checkLoginRedirect`) lasts until the page has asked for its data, so a refresh sent after the
 *      first moments still stops the run before a second frame opens.
 *
 * The browser half runs a small script in a child process (the stop ends the process it is in) against a page served here.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import * as guards from "../browser-guards.mjs";
import * as network from "../network.mjs";
import { NO_SKILL_DEPS } from "./skill-tools.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = path.join(TOOL, "..");
const browserTest = NO_SKILL_DEPS ? { skip: NO_SKILL_DEPS } : { timeout: 60_000 };

/* Read through the modules, so a missing export fails its own tests and not the file. */
const isSessionRefresh = (label) => network.isSessionRefresh(label);
const sessionRefreshMessage = (label, where) => guards.sessionRefreshMessage(label, where);

const temp = mkdtempSync(path.join(tmpdir(), "canvas-sign-in-proof-"));
after(() => rmSync(temp, { recursive: true, force: true }));
const STATE = path.join(temp, "auth-state.json");
writeFileSync(STATE, JSON.stringify({ cookies: [], origins: [] }));

/* ------------------------------------------------------------------ 1. what a session refresh is */

test("a session refresh is recognized by its operation or its address", () => {
  for (const label of [
    "mutation RefreshToken",
    "mutation refreshToken",
    "mutation REFRESH_TOKEN",
    "mutation RefreshAccessToken",
    "mutation RefreshSession",
    "mutation TokenRefresh",
    "unknown RefreshToken",
    "query Viewer, mutation RefreshToken",
    "POST app.test/auth/refresh",
    "POST app.test/api/auth/refresh",
    "POST app.test/api/session/refresh",
    "POST app.test/api/auth/refresh-token",
    "POST app.test/api/auth/refresh_token",
    "POST app.test/token/refresh",
    "POST app.test/oauth/token",
    "POST auth.app.test/oauth2/token",
    "POST app.test/connect/token",
    "POST project.supabase.co/auth/v1/token",
    "POST securetoken.googleapis.com/v1/token",
    "POST app.test/token",
  ])
    assert.equal(isSessionRefresh(label), true, label);
});

test("a data refresh, a sign-in, a sign-out, a push token and an unreadable request are not a session refresh", () => {
  for (const label of [
    "mutation Token",
    "mutation Login",
    "mutation Logout",
    "mutation SaveTask",
    "mutation RefreshProducts",
    "mutation RefreshInventory",
    "mutation RefreshStoreToken",
    "mutation RevokeToken",
    "mutation CreateApiToken",
    "query RefreshToken",
    "POST app.test/api/inventory/refresh",
    "POST app.test/api/feeds/refresh",
    "POST app.test/api/push/token",
    "POST app.test/api/devices/token",
    "POST app.test/api/token",
    "POST app.test/api/auth/login",
    "POST app.test/api/auth/logout",
    "POST app.test/api/auth/session",
    "POST app.test/api/auth/verify",
    "POST app.test/graphql (no readable operation)",
    "POST (unreadable address)",
    "",
    undefined,
  ])
    assert.equal(isSessionRefresh(label), false, String(label));
});

/* ------------------------------------------------------------------ 2. the line it stops with */

test("the stop line names the blocked refresh and the exact command that saves the session again", () => {
  const line = sessionRefreshMessage("mutation RefreshToken", { storageState: "design-canvas/auth-state.json", appUrl: "http://localhost:3000" });
  assert.match(line, /blocked the app's session refresh \(mutation RefreshToken\)/);
  assert.match(line, /the saved session in design-canvas\/auth-state\.json has expired/);
  assert.match(line, /Refresh it with "node \S*tool\/sign-in\.mjs --url http:\/\/localhost:3000 --file design-canvas\/auth-state\.json" and run this again$/);
  assert.doesNotMatch(line, /allowWrites/, "an operation name is not part of an address, so allowWrites cannot let it through");
});

test("a refresh sent to an address also names the allowWrites alternative, for an app that refreshes a fresh session", () => {
  const line = sessionRefreshMessage("POST localhost:3000/api/auth/refresh", { storageState: "design-canvas/auth-state.json", appUrl: "http://localhost:3000" });
  assert.match(line, /Refresh it with "node \S*tool\/sign-in\.mjs --url http:\/\/localhost:3000 --file design-canvas\/auth-state\.json"/);
  assert.match(line, /"allowWrites": \["\/api\/auth\/refresh"\]/);
});

test("a refresh on another app's port saves that app's login into the same file and keeps the project's", () => {
  const line = sessionRefreshMessage("mutation RefreshToken", { storageState: "design-canvas/auth-state.json", appUrl: "http://localhost:3101", otherApp: true });
  assert.match(line, /"node \S*tool\/sign-in\.mjs --url http:\/\/localhost:3101 --file design-canvas\/auth-state\.json --keep"/);
});

/* ------------------------------------------------------------------ 3. a run in a real browser */

/**
 * The run a tool makes, small: one first frame proved by `checkLoginRedirect`, then two lanes of three frames each, every frame in
 * a context of its own from `openContext`. Each page sends what its `kind` says once it has loaded (after `delay` ms). The script
 * prints "probe passed" after the first frame, "frames N" at the end, and what reached the server.
 */
const RUN = `
import http from "node:http";
const guards = await import(${JSON.stringify(pathToFileURL(path.join(TOOL, "browser-guards.mjs")).href)});
const network = await import(${JSON.stringify(pathToFileURL(path.join(TOOL, "network.mjs")).href)});
const { chromium } = await import("playwright");
const { kind, delay = 0, state, allow } = JSON.parse(process.env.RUN_PLAN);
const sends = {
  "refresh-operation": 'fetch("/graphql", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ operationName: "RefreshToken", query: "mutation RefreshToken { token { accessToken } }" }) })',
  "refresh-address": 'fetch("/api/auth/refresh", { method: "POST", body: "{}" })',
  save: 'fetch("/graphql", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ operationName: "SaveTask", query: "mutation SaveTask { saveTask { ok } }" }) })',
};
const reached = [];
const server = http.createServer((req, res) => {
  reached.push(req.method + " " + req.url);
  if (req.url.startsWith("/frame/")) {
    res.setHeader("content-type", "text/html");
    res.end("<!doctype html><title>f</title><p>Frame</p><script>addEventListener('load', () => setTimeout(() => " + sends[kind] + ".catch(() => {}), " + delay + "))</script>");
  } else res.end("{}");
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const base = "http://127.0.0.1:" + server.address().port;
process.on("exit", () => console.log("reached " + reached.filter((one) => !one.startsWith("GET /favicon")).join(" | ")));
guards.setClosing((reason, print = console.log) => print("RUN FAIL: " + reason));
network.parseNetwork([], "the canvas", { canvas: true });
if (allow) network.allowWrites([allow]);
const browser = await guards.launchBrowser(chromium, { who: "run", camera: false });
const open = () => guards.openContext(browser, {}, { who: "run", storageState: state, origin: base, camera: false, clipboard: false });
const first = await open();
const probe = await first.newPage();
await probe.goto(base + "/frame/0", { waitUntil: "domcontentloaded" });
await guards.checkLoginRedirect(probe, base + "/frame/0", { who: "run", storageState: state, appUrl: base });
await first.close();
console.log("probe passed");
const queue = [1, 2, 3, 4, 5, 6];
await Promise.all([0, 1].map(async () => {
  for (let n = queue.shift(); n; n = queue.shift()) {
    const own = await open();
    const page = await own.newPage();
    await page.goto(base + "/frame/" + n, { waitUntil: "load" });
    await page.waitForTimeout(200 + delay);
    await own.close();
  }
}));
console.log("frames " + reached.filter((one) => one.startsWith("GET /frame/")).length);
await guards.closeBrowser(browser);
process.exit(0);
`;

function run(plan) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const child = spawn(process.execPath, ["--input-type=module", "-e", RUN], { cwd: ROOT, env: { ...process.env, RUN_PLAN: JSON.stringify(plan) } });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (err += chunk));
    child.on("close", (code) => resolve({ code, out, err, seconds: (Date.now() - startedAt) / 1000 }));
  });
}

const framesOpened = (out) => (/reached (.*)/.exec(out)?.[1] ?? "").split(" | ").filter((one) => one.startsWith("GET /frame/"));

test("a blocked session refresh on the first frame stops the whole run before a second frame opens", browserTest, async () => {
  const result = await run({ kind: "refresh-operation", state: STATE });
  assert.equal(result.code, 2, `${result.out}\n${result.err}`);
  assert.match(result.out, /run: write guard blocked mutation RefreshToken/);
  assert.match(result.err, /^run: the write guard blocked the app's session refresh \(mutation RefreshToken\)/m);
  assert.match(result.err, new RegExp(`Refresh it with "node \\S*tool/sign-in\\.mjs --url http://127\\.0\\.0\\.1:\\d+ --file ${STATE.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}" and run this again`));
  assert.match(result.err, /RUN FAIL: the saved session has expired\s*$/, "the tool's closing line is the last line");
  assert.doesNotMatch(result.out, /probe passed/);
  assert.deepEqual(framesOpened(result.out), ["GET /frame/0"], "only the frame that proved the session was opened");
  assert.doesNotMatch(result.out, /POST \/graphql/, "the refresh never reached the server");
});

test("a refresh sent after the first moments of the first frame still stops the run during that frame's check", browserTest, async () => {
  const result = await run({ kind: "refresh-operation", state: STATE, delay: 1800 });
  assert.equal(result.code, 2, `${result.out}\n${result.err}`);
  assert.doesNotMatch(result.out, /probe passed/, "the first frame's check waits until the page has asked for its data");
  assert.deepEqual(framesOpened(result.out), ["GET /frame/0"]);
});

test("a blocked refresh to an address stops the run too, and says how to let a fresh session's refresh through", browserTest, async () => {
  const result = await run({ kind: "refresh-address", state: STATE });
  assert.equal(result.code, 2, `${result.out}\n${result.err}`);
  assert.match(result.err, /session refresh \(POST 127\.0\.0\.1:\d+\/api\/auth\/refresh\)/);
  assert.match(result.err, /"allowWrites": \["\/api\/auth\/refresh"\]/);
  assert.deepEqual(framesOpened(result.out), ["GET /frame/0"]);
});

test("a blocked save is blocked and the run goes on; so does a listed refresh, and a run with no saved session", browserTest, async () => {
  const [save, allowed, unsaved] = await Promise.all([
    run({ kind: "save", state: STATE }),
    run({ kind: "refresh-address", state: STATE, allow: "/api/auth/refresh" }),
    run({ kind: "refresh-operation" }),
  ]);
  assert.equal(save.code, 0, `${save.out}\n${save.err}`);
  assert.match(save.out, /run: write guard blocked mutation SaveTask/);
  assert.match(save.out, /frames 7/);
  assert.equal(allowed.code, 0, `${allowed.out}\n${allowed.err}`);
  assert.match(allowed.out, /POST \/api\/auth\/refresh/, "a request listed in allowWrites reaches the server and stops nothing");
  assert.equal(unsaved.code, 0, `${unsaved.out}\n${unsaved.err}`);
  assert.match(unsaved.out, /frames 7/, "with no saved session there is nothing to refresh, and the login redirect check covers a missing one");
});
