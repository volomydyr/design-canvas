/**
 * A run signed out by its own write guard says so, and a settings change explores again (explore.mjs, browser-guards.mjs,
 * network.mjs).
 *
 *   node --test tool/tests/signed-out.test.mjs
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/signed-out.test.mjs     (the explorer runs too)
 *
 *   1. A held request says it only reads by its own name or body (`readsByName`): verify, session, me, refresh. A sign-in never.
 *   2. With a saved session set, every page going to the sign-in page (or the start page doing so) closes the explorer on one line
 *      that names the held request by method and path and the exact "allowWrites" setting (`signedOutLine`); a request whose name
 *      says nothing sends the agent to the app's code first; with nothing held, the session expired. No session, no line.
 *   3. A small app whose pages go to /login unless POST /api/auth/verify answers: the explorer names the request and the setting;
 *      after "allowWrites" lets it through, the next run says the settings changed and explores every page again, signed in.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { heldAdvice, loginFixMessage, sessionSuspect, signedOutLine } from "../browser-guards.mjs";
import { readsByName } from "../network.mjs";
import { NO_SKILL_DEPS, toolArgs } from "./skill-tools.mjs";

/* ------------------------------------------------------------------ 1. a held request's own name */

test("a held request says it only reads by its name or its body, and a sign-in never does", () => {
  assert.equal(readsByName("POST localhost:3056/api/auth/verify"), "verify");
  assert.equal(readsByName("POST localhost:3056/api/users/me"), "me");
  assert.equal(readsByName("POST api.test/v1/session"), "session");
  assert.equal(readsByName("POST api.test/api/auth/refresh"), "refresh");
  assert.equal(readsByName("mutation VerifySession"), "verify");
  assert.equal(readsByName("POST api.test/api/check", JSON.stringify({ sessionToken: "abc.def" })), "session", "a JSON body's key");
  assert.equal(readsByName("POST api.test/rpc", JSON.stringify({ action: "whoami" })), "whoami", "a short word value");
  assert.equal(readsByName("POST api.test/rpc", "refresh_token=abc&x=1"), "refresh", "a form's field name");
  assert.equal(readsByName("POST api.test/api/orders"), null);
  assert.equal(readsByName("POST api.test/api/stats", JSON.stringify({ note: "a long value that mentions session in passing" })), null, "a long value is data, not a name");
  assert.equal(readsByName("POST api.test/api/auth/login"), null, "a sign-in writes");
  assert.equal(readsByName("POST api.test/api/auth/session/logout"), null, "a sign-out writes");
  assert.equal(readsByName("POST api.test/api/name"), null, "a part that merely holds the letters of me");
});

/* ------------------------------------------------------------------ 2. the line the explorer closes on */

const where = { storageState: "/p/design-canvas/auth-state.json", appUrl: "http://localhost:3056", root: "/p" };
const sent = (route) => ({ route, redirect: "/login", states: 0 });

test("every page sent to the sign-in page with a session set names the held request, the setting, and that it reads by its name", () => {
  const held = [{ label: "POST localhost:3056/__nextjs_original-stack-frames", count: 50, word: null }, { label: "POST localhost:3056/api/auth/verify", count: 43, word: "verify" }];
  const line = signedOutLine({ ...where, visits: [sent("/"), sent("/dashboard"), sent("/settings"), { route: "/login", redirect: null, states: 1 }], held });
  assert.match(line, /^signed out: every page went to the sign-in page \(\/login, 3 pages\) although a saved session is set \(design-canvas\/auth-state\.json\)/);
  assert.match(line, /held POST \/api\/auth\/verify \(x43\)/, "the request whose name says it checks the session, before one held more often");
  assert.match(line, /Its name says it checks the session \(verify\), so it only reads: let it through with "allowWrites": \["\/api\/auth\/verify"\] in design-canvas\/settings\.json/);
  assert.match(line, /refresh it with ".*sign-in\.mjs --url http:\/\/localhost:3056\/login --file design-canvas\/auth-state\.json"/);
  assert.doesNotMatch(line, /\n/, "one line");
});

test("a held request whose name says nothing sends the agent to the app's code, never says it reads", () => {
  const line = signedOutLine({ ...where, visits: [sent("/"), sent("/reports")], held: [{ label: "POST localhost:3056/api/boot", count: 4, word: null }] });
  assert.match(line, /held POST \/api\/boot \(x4\)/);
  assert.match(line, /Nothing in its name or body says it only reads: read the app's code for what POST \/api\/boot does, and only if it changes nothing, add "allowWrites": \["\/api\/boot"\]/);
  assert.doesNotMatch(line, /so it only reads/);
});

test("the start page sent to the sign-in page is enough, a sign-in post is never the suspect, and nothing held means expired", () => {
  const visits = [sent("/"), { route: "/about", redirect: null, states: 2 }];
  const held = [{ label: "POST localhost:3056/api/auth/login", count: 9, word: null }];
  const line = signedOutLine({ ...where, visits, held });
  assert.match(line, /^signed out: the app's start page \(\/\) went to the sign-in page \(\/login\)/);
  assert.match(line, /the write guard held nothing: the saved session has expired\. Refresh it with/);
  assert.equal(sessionSuspect(held), null);
});

test("no line without a session, or when a page other than the start page stayed signed in", () => {
  assert.equal(signedOutLine({ ...where, storageState: undefined, visits: [sent("/"), sent("/a")], held: [] }), null);
  assert.equal(signedOutLine({ ...where, visits: [{ route: "/", redirect: null, states: 3 }, sent("/admin")], held: [{ label: "POST x/api/auth/verify", count: 1, word: "verify" }] }), null);
  assert.equal(signedOutLine({ ...where, visits: [{ route: "/", redirect: "/home", states: 0 }], held: [] }), null, "a redirect elsewhere is not a sign-in");
});

test("the capture's own stop says the same about a held request", () => {
  const line = loginFixMessage({ from: "/account", to: "/login" }, { storageState: "/p/s.json", appUrl: "http://127.0.0.1:4100", blocked: ["POST 127.0.0.1:4100/api/session/verify"] });
  assert.match(line, /redirected to the login route \(\/login\) after the write guard blocked POST 127\.0\.0\.1:4100\/api\/session\/verify\./);
  assert.match(line, /Its name says it checks the session \(verify\), so it only reads: let it through with "allowWrites": \["\/api\/session\/verify"\]/);
  assert.match(heldAdvice({ label: "mutation CheckUser", count: 1, word: null }, { file: "s.json", refresh: "x", to: "/login" }), /GraphQL operation, and "allowWrites" names parts of an address/);
});

/* ------------------------------------------------------------------ 3. the explorer on an app that checks its session with a POST */

const PROJECT = process.env.CANVAS_TEST_PROJECT;
const made = [];
const servers = [];
after(async () => {
  for (const server of servers) await new Promise((done) => server.close(done));
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const run = (command, args, options = {}) =>
  new Promise((resolve) => {
    let output = "";
    const child = spawn(command, args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (code) => resolve({ code, output }));
  });

const TITLES = { "/": "Home", "/dashboard": "Dashboard", "/settings": "Settings" };
/* Each page asks the server who is signed in with a POST, as an app that keeps its session behind a check does; without an answer it
   sends the visitor to /login. */
const page = (title) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>body{font:16px sans-serif;margin:0} main{padding:16px}</style></head><body>
<main id="main"><p>Loading</p></main>
<script>
  fetch("/api/auth/verify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: "fixture" }) })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error("no"))))
    .then((d) => { document.getElementById("main").innerHTML = "<h1>${title}</h1><p>Signed in as " + d.user + "</p>"; })
    .catch(() => location.replace("/login"));
</script></body></html>`;
const LOGIN = `<!doctype html><html><head><meta charset="utf-8"><title>Sign in</title></head><body><main><h1>Sign in</h1><p>Use your work account</p></main></body></html>`;

const needsProject = (name, body) =>
  PROJECT && !NO_SKILL_DEPS ? test(name, { timeout: 600_000 }, body) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test" }, body);

needsProject("the explorer names the held session check and its setting, and a settings change explores every page again", async () => {
  let verified = 0;
  const server = http.createServer((request, response) => {
    const at = new URL(request.url, "http://x").pathname;
    if (at === "/api/auth/verify" && request.method === "POST") {
      verified += 1;
      return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ user: "Tester" }));
    }
    if (at === "/login") return response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(LOGIN);
    if (!TITLES[at]) return response.writeHead(404).end();
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page(TITLES[at]));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;

  const root = mkdtempSync(path.join(tmpdir(), "explore-signed-out-"));
  made.push(root);
  const write = (rel, text) => {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  };
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(root, "node_modules"));
  for (const route of [...Object.keys(TITLES), "/login"]) write(`pages/${route === "/" ? "index" : route.slice(1)}.js`, "export default function Page() {\n  return null;\n}\n");
  /* An empty saved session: the app here keeps none of its own, so only the guard decides whether a page stays. Test data. */
  write("design-canvas/session.json", JSON.stringify({ cookies: [], origins: [] }));
  const settings = { appUrl: base, storageState: "design-canvas/session.json" };
  write("design-canvas/settings.json", JSON.stringify(settings));
  const explore = () => run(process.execPath, toolArgs("explore.mjs", root, ["--canvas", "app", "--no-pictures"]), { cwd: root, env: process.env });

  const first = await explore();
  assert.equal(first.code, 0, first.output);
  assert.equal(verified, 0, "the guard held every check");
  const said = first.output.split("\n").find((line) => line.startsWith("explore: signed out: "));
  assert.ok(said, `the run says it was signed out:\n${first.output.slice(-2500)}`);
  assert.match(said, /every page went to the sign-in page \(\/login, 3 pages\) although a saved session is set \(design-canvas\/session\.json\)/);
  assert.match(said, /held POST \/api\/auth\/verify \(x\d+\)/);
  assert.match(said, /Its name says it checks the session \(verify\), so it only reads: let it through with "allowWrites": \["\/api\/auth\/verify"\] in design-canvas\/settings\.json/);
  assert.doesNotMatch(first.output, /"token"|fixture"/, "nothing of the request's body is printed");

  write("design-canvas/settings.json", JSON.stringify({ ...settings, allowWrites: ["/api/auth/verify"] }));
  const second = await explore();
  assert.equal(second.code, 0, second.output);
  assert.match(second.output, /explore: design-canvas\/settings\.json changed what a page shows since the last run \(allowWrites\): every page is explored again/);
  assert.doesNotMatch(second.output, /unchanged since the last run/, "nothing is taken from the run explored under the old settings");
  assert.doesNotMatch(second.output, /signed out:/);
  assert.ok(verified > 0, "the listed check reached the server");
  const out = JSON.parse(readFileSync(path.join(root, "design-canvas/generated/app.json"), "utf8"));
  const routes = new Set(out.flows.flatMap((flow) => flow.screens.map((one) => one.route)));
  for (const route of ["/dashboard", "/settings"]) assert.ok(routes.has(route), `${route} is explored signed in: ${[...routes].join(", ")}\n${second.output.slice(-2000)}`);

  const third = await explore();
  assert.equal(third.code, 0, third.output);
  assert.doesNotMatch(third.output, /changed what a page shows/);
  assert.match(third.output, /unchanged since the last run, taken from it/, "the same settings reuse what was explored");
});
