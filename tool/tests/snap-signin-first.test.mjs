/**
 * A snap whose saved session no longer signs the app in stops in its first seconds, before the Design System and the explorer,
 * with the explorer's own line; an app without a sign-in pays one page load at most (snap-preflight.mjs `signInCheck`, snap.mjs).
 * The Design System's wait for its page ends as soon as that page shows the app's sign-in or an error (system-capture.mjs).
 *
 *   node --test tool/tests/snap-signin-first.test.mjs
 *
 *   1. Which page is checked: the run's first page that is neither a sign-in nor a sign-out page, "/" when none is named, none
 *      when every page is one of those.
 *   2. Nothing is loaded without a saved session, or when every page of the run is a sign-in page.
 *   3. An app whose pages go to /login unless POST /api/auth/verify answers, with a saved session set: snap stops with the
 *      explorer's line naming the held request and the "allowWrites" setting, in seconds, before the Design System or the explorer.
 *   4. The same app with that setting, and an app with no sign-in at all: one page load, no problem.
 *   5. A session refresh the guard blocks stops the check with the refresh line, listed as a problem, never ending the run alone.
 *   6. The Design System's page sent to the sign-in page, or answering with an error, ends its wait in seconds with the cause.
 *   7. An app whose data library retries the held check with growing pauses (1, 2, 4 s) before it goes to /login is still found
 *      signed out; one that keeps retrying and never goes gets the same advice after `SESSION_WAIT_MS`; a signed-in page whose
 *      only held request is an analytics beacon is neither slowed nor flagged.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { SESSION_WAIT_MS, signInCheck, signInCheckRoute, startChecks } from "../snap-preflight.mjs";
import { NO_SKILL_DEPS, toolArgs } from "./skill-tools.mjs";

const made = [];
const servers = [];
after(async () => {
  for (const server of servers) await new Promise((done) => server.close(done));
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/** A project folder whose design-canvas/ holds the settings given and an empty saved session (test data, no real login). */
function project(settings) {
  const root = mkdtempSync(path.join(tmpdir(), "snap-signin-first-"));
  made.push(root);
  mkdirSync(path.join(root, "design-canvas", "rounds"), { recursive: true });
  writeFileSync(path.join(root, "design-canvas", "session.json"), JSON.stringify({ cookies: [], origins: [] }));
  writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify(settings));
  return { root, canvasDir: path.join(root, "design-canvas") };
}

/** Run one of the skill's tools on a project: its exit code, everything it printed, and how long it took. */
function run(tool, root, args = []) {
  const started = Date.now();
  return new Promise((resolve) => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("CANVAS_")));
    const child = spawn(process.execPath, toolArgs(tool, root, args), { cwd: root, env });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (code) => resolve({ code, output, ms: Date.now() - started }));
  });
}

const html = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;
const LOGIN = html("Sign in", "<main><h1>Sign in</h1></main>");
/* A page that asks the server who is signed in with a POST before it shows anything, and sends the visitor to /login without an
   answer, as an app that keeps its session behind such a check does. `check` is the address it asks. */
const guarded = (title, check) =>
  html(
    title,
    `<main id="main"><p>Loading</p></main><script>
fetch("${check}", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })
  .then((r) => (r.ok ? r.json() : Promise.reject(new Error("no"))))
  .then((d) => { document.getElementById("main").innerHTML = "<h1>${title}</h1><p>" + d.user + "</p>"; })
  .catch(() => location.replace("/login"));
</script>`,
  );

/**
 * A local app: `pages` maps a path to its page; a POST to `check` answers who is signed in. `seen.documents` counts the pages
 * asked for, `seen.checks` the checks that reached it.
 */
async function app({ pages, check = "/api/auth/verify", status = {} }) {
  const seen = { documents: 0, checks: 0, paths: [] };
  const server = http.createServer((request, response) => {
    const at = new URL(request.url, "http://x").pathname;
    seen.paths.push(`${request.method} ${at}`);
    if (request.method === "POST" && at === check) {
      seen.checks += 1;
      return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ user: "Tester" }));
    }
    if (request.method !== "GET") return response.writeHead(405).end();
    if (at === "/favicon.ico") return response.writeHead(404).end();
    seen.documents += 1;
    if (status[at]) return response.writeHead(status[at], { "content-type": "text/html; charset=utf-8" }).end(html("Error", "<h1>Something went wrong</h1>"));
    const page = pages[at] ?? (at.startsWith("/design-canvas/") ? pages["/design-canvas/*"] : null);
    if (!page) return response.writeHead(404).end();
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  return { url: `http://127.0.0.1:${server.address().port}`, seen };
}

const browserTest = (name, body) => (NO_SKILL_DEPS ? test(name, { skip: NO_SKILL_DEPS }, body) : test(name, { timeout: 120_000 }, body));

/* ------------------------------------------------------------------ 1. which page */

test("the page checked is the run's first that is neither a sign-in nor a sign-out page, the start page when none is named", () => {
  assert.equal(signInCheckRoute(null), "/");
  assert.equal(signInCheckRoute([""]), "/", "an empty --routes value is no page");
  assert.equal(signInCheckRoute(["/login", "/logout", "/dashboard", "/settings"]), "/dashboard");
  assert.equal(signInCheckRoute(["/welcome", "/reports"], { loginRoute: "/welcome" }), "/reports", "the project's own sign-in route");
  assert.equal(signInCheckRoute(["/sign-in", "/auth/sign-out"]), null, "every page a sign-in or sign-out page: nothing to check");
});

/* ------------------------------------------------------------------ 2. nothing loaded */

test("no saved session, or only sign-in pages in the run: nothing is loaded", async () => {
  const signedOut = await app({ pages: { "/": guarded("Home", "/api/auth/verify"), "/login": LOGIN } });
  const none = project({ appUrl: signedOut.url });
  assert.deepEqual(await signInCheck({ root: none.root, canvasDir: none.canvasDir, settings: { appUrl: signedOut.url }, routes: null }), {});
  const session = project({ appUrl: signedOut.url, storageState: "design-canvas/session.json" });
  const settings = { appUrl: signedOut.url, storageState: path.join(session.root, "design-canvas", "session.json") };
  assert.deepEqual(await signInCheck({ root: session.root, canvasDir: session.canvasDir, settings, routes: ["/login"] }), {});
  assert.deepEqual(await signInCheck({ root: session.root, canvasDir: session.canvasDir, settings, plan: { kind: "device" }, routes: null }), {}, "a phone app on its device");
  assert.equal(signedOut.seen.documents, 0, `no page asked for: ${signedOut.seen.paths.join(", ")}`);
});

/* ------------------------------------------------------------------ 3. signed out: snap stops first */

browserTest("a saved session the write guard keeps from its POST check stops snap in seconds, before the Design System and the explorer", async () => {
  const signedOut = await app({ pages: { "/": guarded("Home", "/api/auth/verify"), "/dashboard": guarded("Dashboard", "/api/auth/verify"), "/login": LOGIN } });
  const { root } = project({ appUrl: signedOut.url, storageState: "design-canvas/session.json" });
  const { code, output, ms } = await run("snap.mjs", root);
  assert.equal(code, 2, output);
  assert.ok(ms < 15_000, `in seconds (${ms} ms):\n${output}`);
  assert.match(output, /thing\(s\) to fix before this run can start:/);
  const line = output.split("\n").find((one) => one.startsWith("  - signed out: "));
  assert.ok(line, `the explorer's line is listed:\n${output}`);
  assert.match(line, /went to the sign-in page \(\/login\) although a saved session is set \(design-canvas\/session\.json\)/);
  assert.match(line, /held POST \/api\/auth\/verify \(x\d+\)/);
  assert.match(line, /Its name says it checks the session \(verify\), so it only reads: let it through with "allowWrites": \["\/api\/auth\/verify"\] in design-canvas\/settings\.json/);
  assert.doesNotMatch(output, /photographing the Design System|exploring every page|installing the canvas|building into/, "nothing after the start checks ran");
  assert.equal(signedOut.seen.checks, 0, "the guard held the check");
  assert.ok(signedOut.seen.paths.filter((one) => one === "GET /").length <= 1, `the start page loaded once: ${signedOut.seen.paths.join(", ")}`);
});

/* ------------------------------------------------------------------ 4. signed in, and no sign-in at all */

browserTest("with the check let through, and for an app with no sign-in, the check passes on one page load", async () => {
  const signedOut = await app({ pages: { "/": guarded("Home", "/api/auth/verify"), "/login": LOGIN } });
  const allowed = project({ appUrl: signedOut.url, storageState: "design-canvas/session.json", allowWrites: ["/api/auth/verify"] });
  const settings = { appUrl: signedOut.url, storageState: path.join(allowed.root, "design-canvas", "session.json") };
  const kept = await signInCheck({ root: allowed.root, canvasDir: allowed.canvasDir, settings, routes: null });
  assert.equal(kept.problem, undefined, kept.problem);
  assert.equal(kept.note, undefined, kept.note);
  assert.equal(signedOut.seen.documents, 1, `one page: ${signedOut.seen.paths.join(", ")}`);
  assert.equal(signedOut.seen.checks, 1, "the listed check reached the app");

  const open = await app({ pages: { "/": html("Home", "<h1>Home</h1>"), "/reports": html("Reports", "<h1>Reports</h1>") } });
  const plain = project({ appUrl: open.url, storageState: "design-canvas/session.json" });
  const at = Date.now();
  const start = await startChecks({
    root: plain.root,
    canvasDir: plain.canvasDir,
    settings: { appUrl: open.url, storageState: path.join(plain.root, "design-canvas", "session.json") },
    plan: { kind: "web" },
    serverMode: async () => "dev",
    checkMemory: async () => null,
    signIn: { routes: null },
  });
  const ms = Date.now() - at;
  assert.deepEqual(start.problems, [], start.problems.join("\n"));
  assert.ok(!start.notes.some((one) => /sign-in check/.test(one)), start.notes.join("\n"));
  assert.equal(open.seen.documents, 1, `one page load at most: ${open.seen.paths.join(", ")}`);
  assert.ok(ms < 30_000, `${ms} ms`);
  const own = await signInCheck({ root: plain.root, canvasDir: plain.canvasDir, settings: { appUrl: open.url, storageState: path.join(plain.root, "design-canvas", "session.json") }, plan: { kind: "web" } });
  assert.ok(own.waitedMs < 4_000, `the page judged in about a second, the browser's start left out: ${own.waitedMs} ms`);
});

/* ------------------------------------------------------------------ 5. a blocked session refresh */

browserTest("a session refresh the guard blocks is listed with the refresh line, and the run's other checks still report", async () => {
  const refresh = await app({ pages: { "/": guarded("Home", "/api/auth/refresh"), "/login": LOGIN }, check: "/api/auth/refresh" });
  const { root, canvasDir } = project({ appUrl: refresh.url, storageState: "design-canvas/session.json" });
  const start = await startChecks({
    root,
    canvasDir,
    settings: { appUrl: refresh.url, storageState: path.join(root, "design-canvas", "session.json") },
    plan: { kind: "web" },
    serverMode: async () => "production",
    checkMemory: async () => null,
    signIn: { routes: null },
  });
  assert.ok(start.problems.some((one) => /is a production build/.test(one)), `the other start check is still there:\n${start.problems.join("\n")}`);
  const line = start.problems.find((one) => /session refresh/.test(one));
  assert.ok(line, start.problems.join("\n"));
  assert.match(line, /^the write guard blocked the app's session refresh \(POST [^)]*\/api\/auth\/refresh\).*Refresh it with ".*sign-in\.mjs/);
});

/* ------------------------------------------------------------------ 6. the Design System's page */

browserTest("the Design System's page sent to the sign-in page, or answering an error, ends its wait in seconds with the cause", async () => {
  const signedOut = await app({ pages: { "/design-canvas/*": guarded("Specimen", "/api/auth/verify"), "/login": LOGIN } });
  const one = project({ appUrl: signedOut.url, storageState: "design-canvas/session.json" });
  const out = await run("system-capture.mjs", one.root);
  assert.equal(out.code, 1, out.output);
  assert.ok(out.ms < 30_000, `in seconds, not the 240 s wait (${out.ms} ms)`);
  assert.match(out.output, /system-capture: nothing was shot: the Design System page went to the app's sign-in page \(\/login\) instead of drawing its parts: the browser is signed out, although a saved session is set/);

  const broken = await app({ pages: {}, status: { "/design-canvas/system/_": 500 } });
  const two = project({ appUrl: broken.url });
  const failed = await run("system-capture.mjs", two.root);
  assert.equal(failed.code, 1, failed.output);
  assert.ok(failed.ms < 30_000, `${failed.ms} ms`);
  assert.match(failed.output, /nothing was shot: the Design System page \/design-canvas\/system\/_ answered with an error \(500\) instead of drawing its parts/);
});

/* ------------------------------------------------------------------ 7. a check retried before the redirect */

/* A page whose data library retries the session check after each pause in `pauses` (ms), then sends the visitor to /login; with
   `forever`, it keeps retrying every two seconds and never goes. */
const retrying = (title, pauses, { forever = false } = {}) =>
  html(
    title,
    `<main id="main"><p>Loading</p></main><script>
const pauses = ${JSON.stringify(pauses)};
const ask = (n) => fetch("/api/auth/verify", { method: "POST", body: "{}" })
  .then((r) => (r.ok ? r.json() : Promise.reject(new Error("no"))))
  .then((d) => { document.getElementById("main").textContent = d.user; })
  .catch(() => {
    if (n < pauses.length) setTimeout(() => ask(n + 1), pauses[n]);
    else if (${forever}) setTimeout(() => ask(n), 2000);
    else location.replace("/login");
  });
ask(0);
</script>`,
  );

const checkOn = async (url, routes = null) => {
  const { root, canvasDir } = project({ appUrl: url, storageState: "design-canvas/session.json" });
  const at = Date.now();
  const out = await signInCheck({ root, canvasDir, settings: { appUrl: url, storageState: path.join(root, "design-canvas", "session.json") }, plan: { kind: "web" }, routes });
  return { ...out, ms: Date.now() - at };
};

browserTest("a held session check the app retries with growing pauses before /login is still found signed out, in seconds", async () => {
  const slow = await app({ pages: { "/": retrying("Home", [1000, 2000, 4000]), "/login": LOGIN } });
  const out = await checkOn(slow.url);
  assert.ok(out.problem, JSON.stringify(out));
  assert.match(out.problem, /^signed out: every page went to the sign-in page \(\/login\) although a saved session is set \(design-canvas\/session\.json\), and the write guard held POST \/api\/auth\/verify \(x4\)/);
  assert.match(out.problem, /let it through with "allowWrites": \["\/api\/auth\/verify"\] in design-canvas\/settings\.json/);
  assert.ok(out.waitedMs < 12_000, `judged once the app gave up, about 7 s in: ${out.waitedMs} ms`);
  assert.equal(slow.seen.paths.filter((one) => one === "GET /").length, 1, `the page loaded once: ${slow.seen.paths.join(", ")}`);
});

browserTest("a page that keeps retrying its held session check and never goes to sign-in gets the same advice after the wait", async () => {
  const stuck = await app({ pages: { "/": retrying("Home", [1000, 2000], { forever: true }), "/login": LOGIN } });
  const out = await checkOn(stuck.url);
  assert.ok(out.problem, JSON.stringify(out));
  assert.match(out.problem, new RegExp(`^signed out: / was still waiting on its session check after ${SESSION_WAIT_MS / 1000} s although a saved session is set \\(design-canvas/session\\.json\\), and the write guard held POST /api/auth/verify \\(x\\d+\\)`));
  assert.match(out.problem, /Its name says it checks the session \(verify\), so it only reads: let it through with "allowWrites": \["\/api\/auth\/verify"\] in design-canvas\/settings\.json and run this again\. If the sign-in page still opens after that/);
  assert.ok(out.waitedMs >= SESSION_WAIT_MS && out.waitedMs < SESSION_WAIT_MS + 12_000, `${out.waitedMs} ms`);
});

browserTest("a signed-in page whose only held request is an analytics beacon is neither slowed nor flagged", async () => {
  const beacon = html("Home", `<h1>Home</h1><script>fetch("/api/send", { method: "POST", body: JSON.stringify({ type: "event" }) }).catch(() => {});</script>`);
  const plain = await app({ pages: { "/": beacon } });
  const out = await checkOn(plain.url);
  assert.equal(out.problem, undefined, out.problem);
  assert.equal(out.note, undefined, out.note);
  assert.ok(out.waitedMs < 4_000, `not held for the session wait: ${out.waitedMs} ms`);
  assert.equal(plain.seen.documents, 1, plain.seen.paths.join(", "));
});
