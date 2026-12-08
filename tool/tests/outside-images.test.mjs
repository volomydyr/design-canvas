/**
 * Letting pictures from another host load ("allowReads") explores nothing again (explore.mjs, network.mjs), and the capture takes
 * again only the frames whose pictures it reaches (capture.mjs, `changedSince`).
 *
 *   node --test tool/tests/outside-images.test.mjs
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/outside-images.test.mjs     (the explorer runs too)
 *
 *   1. `readsChangeLookOnly`: an entry added or removed for a host the pages load only pictures or fonts from changes nothing a
 *      page sends; a host they read data from does; with no record, nothing can be told. `foreignHost` and `allowedHostsOf`.
 *   2. The explorer on a small app whose pages show a picture from one host and read data from another: allowing the picture's
 *      host explores nothing again and says why; allowing the data host explores every page again, as any setting that changes
 *      what a page shows does.
 *   3. The capture: after allowing the host of a picture that never loaded, only the frame showing it is taken again; a run with
 *      nothing changed takes none.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { allowedHostsOf, allowReads, foreignHost, readsChangeLookOnly } from "../network.mjs";
import { NO_SKILL_DEPS, toolArgs, toolFile } from "./skill-tools.mjs";

/* ------------------------------------------------------------------ 1. the decision */

test("an allowReads change for a host the pages load only pictures from changes nothing a page sends", () => {
  const kinds = { "icons.duckduckgo.com": ["image"], "fonts.gstatic.com": ["font"], "api.example.com": ["fetch"], "cdn.example.com:8443": ["image", "script"] };
  assert.deepEqual(readsChangeLookOnly([], ["icons.duckduckgo.com"], kinds), { lookOnly: true, entries: ["icons.duckduckgo.com"] });
  assert.deepEqual(readsChangeLookOnly(["icons.duckduckgo.com"], [], kinds), { lookOnly: true, entries: ["icons.duckduckgo.com"] }, "taken out again");
  assert.equal(readsChangeLookOnly(["Fonts.gstatic.com"], ["fonts.gstatic.com", "ICONS.duckduckgo.com"], kinds).lookOnly, true, "names are read without case");
  assert.equal(readsChangeLookOnly([], ["never.seen.example"], kinds).lookOnly, true, "a host no page reached changes nothing");
  assert.equal(readsChangeLookOnly([], ["api.example.com"], kinds).lookOnly, false, "a host the pages read data from");
  assert.equal(readsChangeLookOnly([], ["icons.duckduckgo.com", "api.example.com"], kinds).lookOnly, false, "one data host among them is enough");
  assert.equal(readsChangeLookOnly([], ["cdn.example.com"], kinds).lookOnly, false, "a host without a port names it on any port, scripts included");
  assert.equal(readsChangeLookOnly([], ["cdn.example.com:9000"], kinds).lookOnly, true, "an entry with another port names another address");
  assert.deepEqual(readsChangeLookOnly([], ["icons.duckduckgo.com"], null), { lookOnly: false, entries: ["icons.duckduckgo.com"] }, "no record: nothing can be told");
});

test("the other hosts a page reaches are told apart from this machine and the apps, whatever allowReads says", () => {
  allowReads({ apps: ["http://localhost:3000", "https://admin.example.com"], hosts: ["icons.duckduckgo.com"] });
  try {
    assert.equal(foreignHost("https://icons.duckduckgo.com/ip3/www.example.com.ico", ["http://localhost:3000"]), "icons.duckduckgo.com");
    assert.equal(foreignHost("https://CDN.example.com:8443/a.png"), "cdn.example.com:8443");
    assert.equal(foreignHost("http://localhost:3000/api"), null);
    assert.equal(foreignHost("http://127.0.0.1:9/x"), null);
    assert.equal(foreignHost("https://admin.example.com/users"), null, "another app the settings name");
    assert.equal(foreignHost("https://app.test/a", ["https://app.test"]), null, "the pages' own");
    assert.equal(foreignHost("data:image/png;base64,AA"), null);
  } finally {
    allowReads({});
  }
  const sources = ["https://icons.duckduckgo.com/ip3/www.example.com.ico", "https://cdn.example.com:8443/a.png", "not an address"];
  assert.deepEqual(allowedHostsOf(sources, ["icons.duckduckgo.com"]), ["icons.duckduckgo.com"]);
  assert.deepEqual(allowedHostsOf(sources, ["cdn.example.com:8443", "ICONS.duckduckgo.com"]), ["cdn.example.com:8443", "icons.duckduckgo.com"]);
  assert.deepEqual(allowedHostsOf(sources, []), []);
});

/* ------------------------------------------------------------------ 2. the explorer */

const PROJECT = process.env.CANVAS_TEST_PROJECT;
const made = [];
const servers = [];
after(async () => {
  for (const server of servers) await new Promise((done) => server.close(done));
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/* Each page shows a picture from one host and reads its rows from another; neither answers here, which changes nothing below. */
const PICTURES = "pictures.example.invalid";
const DATA = "data.example.invalid";
const TITLES = { "/": "Home", "/sites": "Sites" };
const html = (title) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body style="font:16px sans-serif">
<main><h1>${title}</h1><img src="https://${PICTURES}/icon.png" width="16" height="16" alt=""><p id="rows">No rows</p>
<button onclick="document.getElementById('more').textContent='More about ${title}'">More</button><p id="more"></p></main>
<script>fetch("https://${DATA}/rows").then((r) => r.json()).then((d) => (document.getElementById("rows").textContent = d.rows + " rows")).catch(() => {});</script>
</body></html>`;

const needsProject = (name, body) =>
  PROJECT && !NO_SKILL_DEPS ? test(name, { timeout: 600_000 }, body) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test" }, body);

const run = (args, cwd) =>
  new Promise((resolve) => {
    let output = "";
    const child = spawn(process.execPath, args, { cwd, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (code) => resolve({ code, output }));
  });

needsProject("allowing a picture's host explores nothing again; allowing a data host explores every page again", async () => {
  const server = http.createServer((request, response) => {
    const at = new URL(request.url, "http://x").pathname;
    if (!TITLES[at]) return response.writeHead(404).end();
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(html(TITLES[at]));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  const root = mkdtempSync(path.join(tmpdir(), "outside-images-"));
  made.push(root);
  const write = (rel, text) => {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  };
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(root, "node_modules"));
  for (const route of Object.keys(TITLES)) write(`pages/${route === "/" ? "index" : route.slice(1)}.js`, "export default function Page() {\n  return null;\n}\n");
  write("design-canvas/settings.json", JSON.stringify({ appUrl: base }));
  const explore = () => run(toolArgs("explore.mjs", root, ["--canvas", "app", "--no-pictures"]), root);

  const first = await explore();
  assert.equal(first.code, 0, first.output.slice(-2500));
  const cache = JSON.parse(readFileSync(path.join(root, "design-canvas/rounds/explore-app.json"), "utf8"));
  assert.deepEqual(cache.outsideKinds?.[PICTURES], ["image"], `the picture's host is recorded: ${JSON.stringify(cache.outsideKinds)}`);
  assert.ok(cache.outsideKinds?.[DATA]?.includes("fetch"), "the data host is recorded with its read");

  write("design-canvas/settings.json", JSON.stringify({ appUrl: base, allowReads: [PICTURES] }));
  const second = await explore();
  assert.equal(second.code, 0, second.output.slice(-2500));
  assert.match(second.output, new RegExp(`explore: "allowReads" in design-canvas/settings\\.json changed only for hosts the pages load pictures or fonts from \\(${PICTURES.replace(/\./g, "\\.")}\\): no page is explored again for it`));
  assert.doesNotMatch(second.output, /^ok /m, "no page is explored");
  assert.match(second.output, /visit\(s\) unchanged since the last run, taken from it/);

  write("design-canvas/settings.json", JSON.stringify({ appUrl: base, allowReads: [PICTURES, DATA] }));
  const third = await explore();
  assert.equal(third.code, 0, third.output.slice(-2500));
  assert.match(third.output, /explore: design-canvas\/settings\.json changed what a page shows since the last run \(allowReads\): every page is explored again/);
  assert.match(third.output, /^ok /m, "the pages are explored again");
});

/* ------------------------------------------------------------------ 3. the capture */

test("after allowing a broken picture's host, the capture takes again only the frame that shows it", NO_SKILL_DEPS ? { skip: NO_SKILL_DEPS } : { timeout: 300_000 }, async () => {
  const page = (body) => `<!doctype html><html><head><meta charset="utf-8"><title>Fixture</title></head><body style="font:16px sans-serif">${body}</body></html>`;
  const server = http.createServer((request, response) => {
    const at = new URL(request.url, "http://x").pathname;
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    if (at === "/with-icon") return response.end(page(`<h1>With Icon</h1><img src="https://${PICTURES}/icon.png" width="32" height="32" alt="icon"><p>A site and its icon</p>`));
    return response.end(page("<h1>Plain Page</h1><p>Nothing from another host</p>"));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  const root = mkdtempSync(path.join(tmpdir(), "outside-images-capture-"));
  made.push(root);
  writeFileSync(path.join(root, "package.json"), "{}\n");
  mkdirSync(path.join(root, "design-canvas", "shots", "icons"), { recursive: true });
  const frame = (id, route, expect, extra = {}) => ({ id, label: id, route, url: route, view: "flow", expect: [expect], network: [], sparse: true, oneViewport: true, ...extra });
  const screensFile = path.join(root, "screens.json");
  writeFileSync(screensFile, JSON.stringify({ viewport: { w: 800, h: 600 }, screens: [frame("with-icon", "/with-icon", "With Icon", { brokenImages: [PICTURES] }), frame("plain", "/plain", "Plain Page")], network: [], explorations: [], successors: {} }));
  const settings = (more = {}) => writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify({ appUrl: base, ...more }));
  const capture = () =>
    run([toolFile("capture.mjs"), "--canvas", "icons", "--screens-file", screensFile, "--url", base, "--no-warm", "--no-login-check", "--no-delta", "--lanes", "1", "--project", root], root);
  const taken = (output) => output.split("\n").filter((line) => /^(ok|KEPT|FAIL)\s/.test(line)).map((line) => line.split(/\s+/)[1]).sort();
  const manifest = () => JSON.parse(readFileSync(path.join(root, "design-canvas", "shots", "icons", "manifest.json"), "utf8"));

  settings();
  const first = await capture();
  assert.deepEqual(taken(first.output), ["plain", "with-icon"], first.output.slice(-2500));
  const icon = manifest().shots.find((shot) => shot.screenId === "with-icon");
  assert.ok(icon.images?.sources?.some((one) => one.includes(PICTURES)), `the broken picture is on record: ${JSON.stringify(icon.images)}`);
  assert.equal(icon.readsFrom, undefined, "taken while its host was not allowed");

  settings({ allowReads: [PICTURES] });
  const second = await capture();
  assert.deepEqual(taken(second.output), ["with-icon"], second.output.slice(-2500));
  assert.match(second.output, /1 left alone/);
  assert.deepEqual(manifest().shots.find((shot) => shot.screenId === "with-icon").readsFrom, [PICTURES]);

  const third = await capture();
  assert.deepEqual(taken(third.output), [], third.output.slice(-2500));
});
