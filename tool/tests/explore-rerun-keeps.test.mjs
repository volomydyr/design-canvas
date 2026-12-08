/**
 * A rerun that only gives slow pages more time keeps every page explored fine and explores only what failed (explore.mjs, the
 * cache in design-canvas/rounds/explore-<slug>.json).
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/explore-rerun-keeps.test.mjs
 *
 *   1. A small app of four pages, one of which shows "Loading..." for a few seconds. A run with a short load time fails that page
 *      and explores the other three; a rerun with a longer load time keeps the three, says so in one line, and explores only the
 *      slow page. A third run with yet another load time explores nothing again.
 *   2. A rerun with other pages named (`--routes`), or another cap (`--depth`), explores every page again, as before.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { NO_SKILL_DEPS, toolArgs } from "./skill-tools.mjs";

const PROJECT = process.env.CANVAS_TEST_PROJECT;
const made = [];
const servers = [];
after(async () => {
  for (const server of servers) await new Promise((done) => server.close(done));
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/* The pages with a file of their own; `/slow` is reached only by the home page's link. */
const FILED = ["/", "/alpha", "/beta"];
const SLOW_MS = 4000;
const titleOf = (route) => (route === "/" ? "Home" : route.slice(1, 2).toUpperCase() + route.slice(2));
const html = (title, { slow = false, link = false } = {}) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>
<main id="main">${slow ? "<p>Loading...</p>" : `<h1>${title}</h1><p>The ${title} page</p><button onclick="show()">Show more</button><section id="panel"></section>`}${link ? '<nav><a href="/slow">Slow page</a></nav>' : ""}</main>
<script>
function show(){document.getElementById("panel").innerHTML="<h2>${title} details</h2><p>More about ${title}</p>";}
${slow ? `setTimeout(function(){document.getElementById("main").innerHTML='<h1>${title}</h1><p>The ${title} page, loaded</p>';}, ${SLOW_MS});` : ""}
</script>
</body></html>`;

async function app() {
  const server = http.createServer((request, response) => {
    const at = new URL(request.url, "http://x").pathname;
    if (![...FILED, "/slow"].includes(at)) return response.writeHead(404).end();
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(html(titleOf(at), { slow: at === "/slow", link: at === "/" }));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  return `http://127.0.0.1:${server.address().port}`;
}

function project(base) {
  const root = mkdtempSync(path.join(tmpdir(), "explore-rerun-keeps-"));
  made.push(root);
  const write = (rel, text) => {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  };
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(root, "node_modules"));
  for (const route of FILED) write(`pages/${route === "/" ? "index" : route.slice(1)}.js`, "export default function Page() {\n  return null;\n}\n");
  write("design-canvas/settings.json", JSON.stringify({ appUrl: base }));
  return root;
}

function explore(root, args) {
  let output = "";
  const child = spawn(process.execPath, toolArgs("explore.mjs", root, ["--canvas", "app", "--no-pictures", "--lanes", "2", ...args]), { cwd: root, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) => (output += chunk));
  return new Promise((resolve) => child.on("close", (code) => resolve({ code, output })));
}

/** Each visit line by its verb: `{ ok, kept, fail }`, the routes of each. */
const visits = (output) => {
  const out = { ok: [], kept: [], fail: [] };
  for (const line of output.split("\n")) {
    const found = /^(ok|kept|FAIL)\s+(\S+)/.exec(line);
    if (found) out[found[1].toLowerCase()].push(found[2]);
  }
  for (const list of Object.values(out)) list.sort();
  return out;
};
const cacheOf = (root) => JSON.parse(readFileSync(path.join(root, "design-canvas/rounds/explore-app.json"), "utf8"));
const routesIn = (root) => new Set(JSON.parse(readFileSync(path.join(root, "design-canvas/generated/app.json"), "utf8")).flows.flatMap((flow) => flow.screens.map((one) => one.route)));

const needsProject = (name, body) =>
  PROJECT && !NO_SKILL_DEPS ? test(name, { timeout: 600_000 }, body) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test" }, body);

needsProject("a rerun with a longer load time keeps the pages explored fine and explores only the one that timed out", async () => {
  const root = project(await app());

  const first = await explore(root, ["--load-seconds", "1"]);
  assert.equal(first.code, 0, first.output.slice(-3000));
  assert.deepEqual(visits(first.output), { ok: ["/", "/alpha", "/beta"], kept: [], fail: ["/slow"] }, first.output.slice(-3000));
  assert.match(first.output, /FAIL \/slow\s.*it never finished loading in 1s/);
  assert.deepEqual(Object.keys(cacheOf(root).results).sort(), ["/", "/alpha", "/beta"]);
  assert.deepEqual(cacheOf(root).failed, ["/slow"], "the visit that failed is recorded for the next run");

  const second = await explore(root, ["--load-seconds", "30"]);
  assert.equal(second.code, 0, second.output.slice(-3000));
  assert.match(second.output, /^explore: 3 page visit\(s\) explored fine in the last run are kept; 1 explored again \(1 that failed to open\)$/m);
  assert.deepEqual(visits(second.output), { ok: ["/slow"], kept: ["/", "/alpha", "/beta"], fail: [] }, second.output.slice(-3000));
  assert.match(second.output, /\(3 visit\(s\) unchanged since the last run, taken from it/);
  for (const route of ["/", "/alpha", "/beta", "/slow"]) assert.ok(routesIn(root).has(route), `${route} is in the output`);
  assert.deepEqual(cacheOf(root).failed, [], "nothing is left failed");
  assert.equal(Object.keys(cacheOf(root).results).length, 4);

  const third = await explore(root, ["--load-seconds", "45"]);
  assert.equal(third.code, 0, third.output.slice(-3000));
  assert.match(third.output, /^explore: 4 page visit\(s\) explored fine in the last run are kept; 0 explored again$/m);
  assert.deepEqual(visits(third.output), { ok: [], kept: ["/", "/alpha", "/beta", "/slow"], fail: [] }, third.output.slice(-3000));

  /* A page's code changes: that page is explored again, and so is the page no file of its own draws, stamped with every page's code. */
  writeFileSync(path.join(root, "pages/alpha.js"), "export default function Page() {\n  return 'alpha';\n}\n");
  const fourth = await explore(root, ["--load-seconds", "45"]);
  assert.equal(fourth.code, 0, fourth.output.slice(-3000));
  assert.match(fourth.output, /^explore: 2 page visit\(s\) explored fine in the last run are kept; 2 explored again \(2 whose code changed\)$/m);
  assert.deepEqual(visits(fourth.output), { ok: ["/alpha", "/slow"], kept: ["/", "/beta"], fail: [] }, fourth.output.slice(-3000));
});

needsProject("a rerun with other pages named or another cap still explores every page again", async () => {
  const root = project(await app());

  const first = await explore(root, ["--routes", "/,/alpha"]);
  assert.equal(first.code, 0, first.output.slice(-3000));
  assert.deepEqual(visits(first.output), { ok: ["/", "/alpha"], kept: [], fail: [] }, first.output.slice(-3000));

  const routes = await explore(root, ["--routes", "/,/beta"]);
  assert.equal(routes.code, 0, routes.output.slice(-3000));
  assert.deepEqual(visits(routes.output), { ok: ["/", "/beta"], kept: [], fail: [] }, routes.output.slice(-3000));
  assert.doesNotMatch(routes.output, /explored fine in the last run are kept|unchanged since the last run/);

  const depth = await explore(root, ["--routes", "/,/beta", "--depth", "1"]);
  assert.equal(depth.code, 0, depth.output.slice(-3000));
  assert.deepEqual(visits(depth.output), { ok: ["/", "/beta"], kept: [], fail: [] }, depth.output.slice(-3000));
  assert.doesNotMatch(depth.output, /explored fine in the last run are kept|unchanged since the last run/);
});
