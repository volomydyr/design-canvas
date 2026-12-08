/**
 * A page's own files from other hosts (outside-reads.mjs `servePart`, routed by `guardWrites` in browser-guards.mjs): a font
 * stylesheet, a font, a CDN script or stylesheet, an image from another host is fetched once per run and every later load gets
 * that copy; one that does not change (`lastingPart`) is kept for the project, so later runs get it with no fetch. A first fetch that has not answered after `PART_CUTOFF_MS` is failed for the page, kept as failed for the run, and
 * named once, so no navigation waits on it again. The app's own files are never cut, however slow.
 *
 *   - which requests are page parts from another host, without a browser (`isOutsidePart` in network.mjs)
 *   - in a real browser (CANVAS_TEST_PROJECT names a project that has playwright): an app whose <head> loads a stylesheet from a
 *     second server that never answers and one from a third that does, loaded in fresh contexts as the explorer and the capture
 *     lanes load it; and an app on a non-loopback name whose own stylesheet answers after the cutoff
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/outside-parts.test.mjs
 */
import assert from "node:assert/strict";
import dns from "node:dns";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const ROOT = mkdtempSync(path.join(tmpdir(), "canvas-outside-parts-"));
process.env.CANVAS_OUTSIDE_DIR = ROOT;
process.env.CANVAS_OUTSIDE_RUN = "parts-a";
const { PART_CUTOFF_MS, cutLine, partName } = await import("../outside-reads.mjs");
const { openContext } = await import("../browser-guards.mjs");
const { allowReads, isOutsidePart, isOutsideRead, parseNetwork, readVerdict } = await import("../network.mjs");

test.after(() => rmSync(ROOT, { recursive: true, force: true }));

const PROJECT = process.env.CANVAS_TEST_PROJECT;
const needsProject = (name, run) =>
  PROJECT ? test(name, { timeout: 120_000 }, run) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright to run this test" }, run);

/* ------------------------------------------------------------------ the decision */

const asked = (url, type, method = "GET") => ({ url: () => url, resourceType: () => type, method: () => method });

test("a script, stylesheet, font or image from another host is an outside page part; the app's own, a document and media are not", () => {
  allowReads({ apps: ["https://admin.example.com"], hosts: ["api.staging.example.com"] });
  const origins = ["http://app.example.test:3000"];
  for (const type of ["stylesheet", "font", "script", "image"]) assert.equal(isOutsidePart(asked("https://fonts.googleapis.com/css2?family=Inter", type), { origins }), true, type);
  assert.equal(isOutsidePart(asked("https://fonts.googleapis.com/css2", "document"), { origins }), false, "a frame from another site loads as before");
  assert.equal(isOutsidePart(asked("https://cdn.example.com/clip.mp4", "media"), { origins }), false, "media is read in ranges");
  assert.equal(isOutsidePart(asked("http://127.0.0.1:5173/src/main.css", "stylesheet"), { origins }), false, "this machine");
  assert.equal(isOutsidePart(asked("http://localhost:3000/app.js", "script"), { origins }), false);
  assert.equal(isOutsidePart(asked("http://app.example.test:3000/app.css", "stylesheet"), { origins }), false, "the app's own host");
  assert.equal(isOutsidePart(asked("https://admin.example.com/logo.png", "image"), { origins }), false, "another app's host");
  assert.equal(isOutsidePart(asked("https://api.staging.example.com/a.js", "script"), { origins }), false, "a host the project lists");
  assert.equal(isOutsidePart(asked("data:font/woff2;base64,AAAA", "font"), { origins }), false);
  assert.equal(isOutsidePart(asked("https://fonts.googleapis.com/css2", "stylesheet", "POST"), { origins }), false);
  assert.equal(isOutsideRead(asked("https://fonts.googleapis.com/css2", "stylesheet"), { origins }), false, "not a data read");
  assert.deepEqual(readVerdict(asked("https://fonts.googleapis.com/css2", "stylesheet"), { origins }), { refuse: false }, "never refused");
  allowReads({});
});

test("the cut line names the host and file, without the query", () => {
  assert.equal(partName("https://fonts.googleapis.com/css2?family=Inter:wght@400"), "fonts.googleapis.com/css2");
  assert.match(cutLine("https://fonts.googleapis.com/css2?family=Inter", 6000), /did not answer within 6 s.*fonts\.googleapis\.com\/css2$/);
});

/* ------------------------------------------------------------------ a real browser */

/* The tool's own fetch resolves names in this process, as the browser resolves them by its host rules. */
const lookup = dns.promises.lookup;
const mapTestHosts = ({ unknown = [] } = {}) => {
  dns.promises.lookup = (host, options) => {
    if (unknown.includes(host)) return Promise.reject(Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: "ENOTFOUND" }));
    if (!/\.example\.test$/i.test(host)) return lookup.call(dns.promises, host, options);
    const one = { address: "127.0.0.1", family: 4 };
    if (options?.all) return Promise.resolve(options.family === 6 ? [] : [one]);
    return Promise.resolve(one);
  };
};
const unmapTestHosts = () => (dns.promises.lookup = lookup);
const HOST_RULES = "--host-resolver-rules=MAP *.example.test 127.0.0.1";

const listen = (server) => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
const shut = (server) => {
  server.closeAllConnections?.();
  server.close();
};

/** The app, a server standing in for a font host that takes requests and never answers, and a CDN that answers. */
async function servers() {
  const hits = { dead: 0, cdn: 0 };
  const dead = createServer(() => {
    hits.dead += 1;
  });
  const deadPort = await listen(dead);
  const cdn = createServer((req, res) => {
    hits.cdn += 1;
    res.setHeader("content-type", "text/css");
    res.end("#x { color: rgb(1, 2, 3); }");
  });
  const cdnPort = await listen(cdn);
  const app = createServer((req, res) => {
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end(`<!doctype html><html><head>
      <link rel="stylesheet" href="http://fonts.example.test:${deadPort}/css2?family=Inter:wght@400">
      <link rel="stylesheet" href="http://cdn.example.test:${cdnPort}/style.css">
      </head><body><p id="x">hello</p><script>document.body.dataset.ran = "yes";</script></body></html>`);
  });
  const appPort = await listen(app);
  return { base: `http://127.0.0.1:${appPort}`, deadPort, hits, close: () => [app, dead, cdn].forEach(shut) };
}

/** Everything `console.log` prints while `work` runs (the guard's lines go there), and what `work` returns. */
async function printed(work) {
  const lines = [];
  const log = console.log;
  console.log = (...parts) => lines.push(parts.join(" "));
  try {
    return { result: await work(), lines };
  } finally {
    console.log = log;
  }
}

/** One load in a context of its own: how long until DOMContentLoaded, and what the page drew. */
async function load(browser, base) {
  const context = await openContext(browser, {}, { who: "test", origin: base });
  try {
    const page = await context.newPage();
    const started = Date.now();
    await page.goto(base, { waitUntil: "domcontentloaded", timeout: 30_000 });
    const ms = Date.now() - started;
    const shown = await page.evaluate(() => ({ ran: document.body.dataset.ran, color: getComputedStyle(document.getElementById("x")).color }));
    return { ms, ...shown };
  } finally {
    await context.close();
  }
}

needsProject("in a real browser, a <head> stylesheet from a host that never answers is cut within the cutoff, once per run; one that answers is fetched once and reused, by later runs too (kept for the project); a new run asks the dead host again", async () => {
  const require = createRequire(path.join(PROJECT, "package.json"));
  const { chromium } = require("playwright");
  const net = await servers();
  allowReads({});
  parseNetwork([], "the canvas", { canvas: true });
  mapTestHosts();
  const browser = await chromium.launch({ args: [HOST_RULES] });
  try {
    process.env.CANVAS_OUTSIDE_RUN = "parts-run-1";
    const { result: first, lines } = await printed(async () => {
      const one = await load(browser, net.base);
      const later = [];
      for (let i = 0; i < 3; i++) later.push(await load(browser, net.base));
      return { one, later };
    });
    assert.ok(first.one.ms >= PART_CUTOFF_MS - 500 && first.one.ms < PART_CUTOFF_MS + 2_000, `first load waits the cutoff, then goes on: ${first.one.ms} ms`);
    assert.equal(first.one.ran, "yes", "the page's script ran");
    assert.equal(first.one.color, "rgb(1, 2, 3)", "the stylesheet that answered is applied");
    for (const one of first.later) {
      assert.ok(one.ms < 1_500, `a later load of the run does not wait on the dead host: ${one.ms} ms`);
      assert.equal(one.color, "rgb(1, 2, 3)", "the kept stylesheet is served");
      assert.equal(one.ran, "yes");
    }
    assert.equal(net.hits.dead, 1, "the host that never answers is asked once in the run");
    assert.equal(net.hits.cdn, 1, "the host that answers is asked once in the run");
    const cut = lines.filter((line) => line.includes("did not answer"));
    assert.equal(cut.length, 1, `said once: ${JSON.stringify(lines)}`);
    assert.ok(cut[0].includes(`fonts.example.test:${net.deadPort}/css2`) && !cut[0].includes("family="), cut[0]);

    process.env.CANVAS_OUTSIDE_RUN = "parts-run-2";
    const { result: fresh } = await printed(() => load(browser, net.base));
    assert.equal(net.hits.cdn, 1, "a new run serves the answering host's stylesheet from the project's copy");
    assert.equal(net.hits.dead, 2, "and asks the dead host again");
    assert.equal(fresh.color, "rgb(1, 2, 3)");
    assert.ok(fresh.ms < PART_CUTOFF_MS + 2_000, `${fresh.ms} ms`);
  } finally {
    process.env.CANVAS_OUTSIDE_RUN = "parts-a";
    unmapTestHosts();
    await browser.close();
    net.close();
  }
});

needsProject("in a real browser, the app's own stylesheet on a non-loopback name that answers after the cutoff is never cut", async () => {
  const require = createRequire(path.join(PROJECT, "package.json"));
  const { chromium } = require("playwright");
  allowReads({});
  parseNetwork([], "the canvas", { canvas: true });
  let own = 0;
  const app = createServer((req, res) => {
    if (req.url.startsWith("/slow.css")) {
      own += 1;
      setTimeout(() => {
        res.setHeader("content-type", "text/css");
        res.end("#x { color: rgb(4, 5, 6); }");
      }, PART_CUTOFF_MS + 1_000);
      return;
    }
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end(`<!doctype html><html><head><link rel="stylesheet" href="/slow.css"></head><body><p id="x">hello</p><script>document.body.dataset.ran = "yes";</script></body></html>`);
  });
  const port = await listen(app);
  const base = `http://app.example.test:${port}`;
  const browser = await chromium.launch({ args: [HOST_RULES] });
  process.env.CANVAS_OUTSIDE_RUN = "parts-own";
  try {
    const { result, lines } = await printed(() => load(browser, base));
    assert.ok(result.ms >= PART_CUTOFF_MS + 500, `the page waited for its own server: ${result.ms} ms`);
    assert.equal(result.color, "rgb(4, 5, 6)", "the app's own slow stylesheet is applied");
    assert.equal(own, 1);
    assert.ok(!lines.some((line) => line.includes("did not answer")), JSON.stringify(lines));
  } finally {
    process.env.CANVAS_OUTSIDE_RUN = "parts-a";
    await browser.close();
    shut(app);
  }
});

needsProject("in a real browser, a page part this process cannot fetch itself (a name only the browser resolves) is sent on by the browser once per run and reused", async () => {
  const require = createRequire(path.join(PROJECT, "package.json"));
  const { chromium } = require("playwright");
  allowReads({});
  parseNetwork([], "the canvas", { canvas: true });
  let hits = 0;
  const cdn = createServer((req, res) => {
    hits += 1;
    res.setHeader("content-type", "text/css");
    res.end("#x { color: rgb(7, 8, 9); }");
  });
  const cdnPort = await listen(cdn);
  const app = createServer((req, res) => {
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end(`<!doctype html><html><head><link rel="stylesheet" href="http://only-browser.example.test:${cdnPort}/style.css"></head><body><p id="x">hello</p><script>document.body.dataset.ran = "yes";</script></body></html>`);
  });
  const base = `http://127.0.0.1:${await listen(app)}`;
  /* The browser reaches the host by its host rules; this process is told the name does not exist. */
  mapTestHosts({ unknown: ["only-browser.example.test"] });
  const browser = await chromium.launch({ args: [HOST_RULES] });
  process.env.CANVAS_OUTSIDE_RUN = "parts-browser-only";
  try {
    const shown = [];
    for (let i = 0; i < 3; i++) shown.push(await load(browser, base));
    assert.ok(shown.every((one) => one.color === "rgb(7, 8, 9)" && one.ran === "yes"), JSON.stringify(shown));
    assert.equal(hits, 1, "the browser's own fetch is kept for the run");
  } finally {
    process.env.CANVAS_OUTSIDE_RUN = "parts-a";
    unmapTestHosts();
    await browser.close();
    shut(app);
    shut(cdn);
  }
});
