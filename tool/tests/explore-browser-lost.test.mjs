/**
 * A browser that closes under the explorer is opened again once, and the run goes on (explore.mjs, browser-lifecycle.mjs).
 *
 *   node --test tool/tests/explore-browser-lost.test.mjs
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/explore-browser-lost.test.mjs     (the explorer runs too)
 *
 *   1. The cause line: a browser killed while memory was short says this Mac most likely ended it for memory; killed with memory
 *      normal, crashed, or exited, each says so plainly.
 *   2. A small app of several pages: the explorer's browser is killed with SIGKILL after its first page, as the system kills it
 *      for memory. The browser is opened again, the run passes, and every page is in the output.
 *   3. Killed twice: the run ends on one line naming the second close, the pages finished before it are kept in the cache, and
 *      the next run takes them from there and explores only the rest.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { closedUnder, lostBrowserCause } from "../browser-lifecycle.mjs";
import { NO_SKILL_DEPS, toolArgs } from "./skill-tools.mjs";

/* ------------------------------------------------------------------ 1. the cause line */

const GB = 1024 ** 3;

test("a browser killed while memory was short is said to be ended by this Mac for memory", () => {
  const memory = { machine: { level: "normal", swapIn: 0 }, limits: { swapIn: 300 * 1024 ** 2 }, server: { port: 3056, bytes: 11.9 * GB, kept: "over" } };
  assert.equal(lostBrowserCause({ signal: "SIGKILL", code: null }, memory), "its process was killed (SIGKILL) while the server at :3056 held 11.9 GB: most likely this Mac ended it for memory");
  const pressed = { machine: { level: "critical", swapIn: 500 * 1024 ** 2 }, limits: { swapIn: 300 * 1024 ** 2 }, server: { port: 4000, bytes: 2 * GB } };
  assert.match(lostBrowserCause({ signal: "SIGKILL", code: null }, pressed), /while this Mac was under critical memory pressure, swapping in 500 MB\/s: most likely this Mac ended it for memory$/);
});

test("a kill with memory normal, a crash, an exit and an unknown end are each said plainly", () => {
  const calm = { machine: { level: "normal", swapIn: 0 }, limits: { swapIn: 1 }, server: { port: 3000, bytes: GB } };
  assert.match(lostBrowserCause({ signal: "SIGKILL", code: null }, calm), /^its process was killed \(SIGKILL\) from outside the run, .* though memory looked normal right after$/);
  assert.equal(lostBrowserCause({ signal: "SIGSEGV", code: null }, null), "its process crashed (SIGSEGV)");
  assert.equal(lostBrowserCause({ signal: null, code: 3 }, null), "its process exited with code 3");
  assert.equal(lostBrowserCause({ signal: null, code: null }, null), "it closed without its process saying why");
  assert.ok(closedUnder(new Error("browser.newContext: Target page, context or browser has been closed")));
  assert.ok(!closedUnder(new Error("page.goto: net::ERR_CONNECTION_REFUSED")));
});

/* ------------------------------------------------------------------ 2 and 3. the explorer on a small app */

const PROJECT = process.env.CANVAS_TEST_PROJECT;
const made = [];
const servers = [];
after(async () => {
  for (const server of servers) await new Promise((done) => server.close(done));
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const PAGES = ["/", "/alpha", "/beta", "/gamma", "/delta", "/epsilon"];
const titleOf = (route) => (route === "/" ? "Home" : route.slice(1, 2).toUpperCase() + route.slice(2));
/* Each page has three buttons that each show a panel of their own, so a page takes a few presses to explore. */
const html = (title) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>body{font:16px sans-serif;margin:0} main{padding:16px}</style></head><body>
<main><h1>${title}</h1><p>The ${title} page</p>
<button onclick="show('One')">Show one</button> <button onclick="show('Two')">Show two</button> <button onclick="show('Three')">Show three</button>
<section id="panel"></section></main>
<script>function show(n){document.getElementById("panel").innerHTML="<h2>${title} panel "+n+"</h2><p>Details for "+n+"</p>";}</script>
</body></html>`;

async function app() {
  const server = http.createServer((request, response) => {
    const at = new URL(request.url, "http://x").pathname;
    if (!PAGES.includes(at)) return response.writeHead(404).end();
    /* A little slow, as a dev server is: the kill lands while pages are still being explored. */
    setTimeout(() => response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(html(titleOf(at))), 150);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  return `http://127.0.0.1:${server.address().port}`;
}

function project(base) {
  const root = mkdtempSync(path.join(tmpdir(), "explore-browser-lost-"));
  made.push(root);
  const write = (rel, text) => {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  };
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(root, "node_modules"));
  for (const route of PAGES) write(`pages/${route === "/" ? "index" : route.slice(1)}.js`, "export default function Page() {\n  return null;\n}\n");
  write("design-canvas/settings.json", JSON.stringify({ appUrl: base }));
  return root;
}

/** The explorer run for real: `{ child, done, soFar }`, so a test can act while it runs. */
function explore(root) {
  let output = "";
  const child = spawn(process.execPath, toolArgs("explore.mjs", root, ["--canvas", "app", "--no-pictures", "--lanes", "2"]), { cwd: root, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) => (output += chunk));
  const done = new Promise((resolve) => child.on("close", (code) => resolve({ code, output })));
  return { child, done, soFar: () => output };
}

const until = async (check, what, ms = 120_000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};

/** The browser a process launched: its direct child leading its own group with Playwright's pipe flag. */
function browserOf(pid) {
  const rows = execFileSync("ps", ["-axo", "pid=,ppid=,pgid=,command="], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    .split("\n")
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line))
    .filter(Boolean);
  const found = rows.find((one) => Number(one[2]) === pid && one[1] === one[3] && one[4].includes("--remote-debugging-pipe"));
  return found ? Number(found[1]) : null;
}

/** Kill the explorer's browser and its whole process group, as the system does to free memory. Resolves to the pid killed. */
async function killBrowser(run) {
  let pid = null;
  await until(() => (pid = browserOf(run.child.pid)) !== null, "the explorer's browser");
  process.kill(-pid, "SIGKILL");
  return pid;
}

const routesIn = (root) => {
  const out = JSON.parse(readFileSync(path.join(root, "design-canvas/generated/app.json"), "utf8"));
  return new Set(out.flows.flatMap((flow) => flow.screens.map((one) => one.route)));
};
const visitLines = (output) => output.split("\n").filter((line) => /^(ok|kept) /.test(line));

const needsProject = (name, body) =>
  PROJECT && !NO_SKILL_DEPS ? test(name, { timeout: 600_000 }, body) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test" }, body);

needsProject("a browser killed mid-run is opened again once, and the run passes with every page", async () => {
  const root = project(await app());
  const run = explore(root);
  await until(() => visitLines(run.soFar()).length >= 1, "the first page explored");
  const first = await killBrowser(run);
  const { code, output } = await run.done;
  assert.equal(code, 0, output.slice(-3000));
  assert.match(output, /explore: the browser closed under the run \(its process was killed \(SIGKILL\)[^\n]*\); it is opened again, and each page it was exploring is explored again from its start \(\d+ page visit\(s\) finished are kept/);
  assert.doesNotMatch(output, /could not open|closed a second time/);
  assert.notEqual(browserOf(run.child.pid), first, "the killed browser is gone");
  const routes = routesIn(root);
  for (const route of PAGES) assert.ok(routes.has(route), `${route} is explored: ${[...routes].join(", ")}\n${output.slice(-2500)}`);
});

needsProject("killed twice, the run ends on one cause line and keeps what it explored; the next run explores only the rest", async () => {
  const root = project(await app());
  const run = explore(root);
  await until(() => visitLines(run.soFar()).length >= 1, "the first page explored");
  await killBrowser(run);
  await until(() => /it is opened again/.test(run.soFar()), "the browser opened again");
  const before = visitLines(run.soFar()).length;
  await until(() => visitLines(run.soFar()).length > before, "a page explored in the new browser");
  await killBrowser(run);
  const { code, output } = await run.done;
  assert.equal(code, 1, output.slice(-3000));
  const last = output.trim().split("\n").at(-1);
  assert.match(last, /^explore: the browser closed a second time \(its process was killed \(SIGKILL\)[^)]*\), so the run ends: (\d+) page visit\(s\) finished are kept in design-canvas\/rounds\/explore-app\.json, and the next run explores only the pages left$/, output.slice(-3000));
  const keptCount = Number(/(\d+) page visit\(s\) finished are kept/.exec(last)[1]);
  assert.ok(keptCount >= 2, `the pages finished before the second close are kept: ${last}`);
  const cache = JSON.parse(readFileSync(path.join(root, "design-canvas/rounds/explore-app.json"), "utf8"));
  assert.equal(Object.keys(cache.results).length, keptCount, "the cache holds every page visit finished");

  const next = await explore(root).done;
  assert.equal(next.code, 0, next.output.slice(-3000));
  assert.match(next.output, new RegExp(`\\(${keptCount} visit\\(s\\) unchanged since the last run, taken from it`), "the pages explored before are taken from the cache");
  assert.ok(visitLines(next.output).some((line) => line.startsWith("ok ")), "the pages left are explored");
  const routes = routesIn(root);
  for (const route of PAGES) assert.ok(routes.has(route), `${route} is explored: ${[...routes].join(", ")}`);
  assert.ok(existsSync(path.join(root, "design-canvas/generated/app.json")));
});
