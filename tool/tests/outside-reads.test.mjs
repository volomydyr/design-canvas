/**
 * Reads from other hosts, frozen for a run (outside-reads.mjs, routed by `guardWrites` in browser-guards.mjs): the first GET of an
 * address in a run reaches the other host once, and every later load in that run, in any context, gets the same answer from the
 * copy, while the other host's answer moves on. A new run reads fresh, once. An error answer and a network failure are kept too.
 *
 *   - the store, without a browser: one fetch for concurrent identical reads, shared on disk by two stores of one run (two
 *     processes), a new run fetching again, old runs removed past `KEEP_RUNS`
 *   - in a real browser (CANVAS_TEST_PROJECT names a project that has playwright): an app whose page fetches a rate from a second
 *     server standing in for another host, loaded in fresh contexts as the explorer and the capture lanes load it
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/outside-reads.test.mjs
 */
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const ROOT = mkdtempSync(path.join(tmpdir(), "canvas-outside-reads-"));
process.env.CANVAS_OUTSIDE_DIR = ROOT;
process.env.CANVAS_OUTSIDE_RUN = "run-a";
const { fulfilmentOf, KEEP_RUNS, outsideStore, storedRuns } = await import("../outside-reads.mjs");
const { openContext } = await import("../browser-guards.mjs");
const { allowReads, parseNetwork } = await import("../network.mjs");

test.after(() => rmSync(ROOT, { recursive: true, force: true }));

const PROJECT = process.env.CANVAS_TEST_PROJECT;
const needsProject = (name, run) =>
  PROJECT ? test(name, { timeout: 120_000 }, run) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright to run this test" }, run);

const answerWith = (n) => ({ status: 200, headers: { "content-type": "application/json" }, body: Buffer.from(JSON.stringify({ n })).toString("base64") });

/* ------------------------------------------------------------------ the store */

test("the store: concurrent identical reads fetch once, two stores of one run share the answer on disk, a new run fetches again", async () => {
  const root = mkdtempSync(path.join(ROOT, "store-"));
  let fetched = 0;
  const fetchOnce = async () => {
    fetched += 1;
    await new Promise((resolve) => setTimeout(resolve, 100));
    return answerWith(fetched);
  };
  const one = outsideStore({ root, run: "r1" });
  const other = outsideStore({ root, run: "r1" });
  const answers = await Promise.all([one.answer("GET https://x.test/rate", fetchOnce), one.answer("GET https://x.test/rate", fetchOnce), other.answer("GET https://x.test/rate", fetchOnce)]);
  assert.equal(fetched, 1, "one fetch for the run");
  assert.ok(answers.every((answer) => answer.body === answers[0].body));
  assert.equal((await outsideStore({ root, run: "r1" }).answer("GET https://x.test/rate", fetchOnce)).body, answers[0].body, "a later process of the run reads the copy");
  assert.equal(fetched, 1);
  const fresh = await outsideStore({ root, run: "r2" }).answer("GET https://x.test/rate", fetchOnce);
  assert.equal(fetched, 2, "a new run fetches once");
  assert.notEqual(fresh.body, answers[0].body);
  assert.equal(await outsideStore({ root, run: "r3", readOnly: true }).answer("GET https://x.test/rate", fetchOnce), null, "read only never fetches");
  assert.equal(fetched, 2);
});

test("the store: an error answer and a failure are kept; an unreadable one is not", async () => {
  const root = mkdtempSync(path.join(ROOT, "store-"));
  const store = outsideStore({ root, run: "r1" });
  let fetched = 0;
  const refusing = async () => {
    fetched += 1;
    return { status: 429, headers: {}, body: "" };
  };
  await store.answer("GET https://x.test/a", refusing);
  await outsideStore({ root, run: "r1" }).answer("GET https://x.test/a", refusing);
  assert.equal(fetched, 1, "a refusing service is asked once");
  let unreadable = 0;
  await store.answer("GET https://x.test/b", async () => ((unreadable += 1), null));
  await store.answer("GET https://x.test/b", async () => ((unreadable += 1), null));
  assert.equal(unreadable, 2, "an answer that could not be read is asked again");
});

test("the store: runs past the newest few are removed when a new run starts its folder", async () => {
  const root = mkdtempSync(path.join(ROOT, "store-"));
  for (let i = 0; i < KEEP_RUNS + 3; i++) {
    await outsideStore({ root, run: `run-${i}` }).answer("GET https://x.test/a", async () => answerWith(i));
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  assert.equal(readdirSync(root).length, KEEP_RUNS + 1);
  assert.equal(storedRuns(root)[0], `run-${KEEP_RUNS + 2}`);
});

test("a kept answer is fulfilled with the asking page's CORS origin", () => {
  const answer = { status: 200, headers: { "access-control-allow-origin": "http://127.0.0.1:3000" }, body: "" };
  const request = { headers: () => ({ origin: "http://127.0.0.1:4000" }) };
  assert.equal(fulfilmentOf(answer, request).headers["access-control-allow-origin"], "http://127.0.0.1:4000");
  assert.equal(fulfilmentOf({ ...answer, headers: { "access-control-allow-origin": "*" } }, request).headers["access-control-allow-origin"], "*");
});

/* ------------------------------------------------------------------ a real browser */

/** The app, and a second server standing in for another host whose answer changes on every hit (or refuses, on `/refuse`). */
async function servers() {
  const hits = { rate: 0, refuse: 0, save: 0 };
  const outside = createServer((req, res) => {
    res.setHeader("access-control-allow-origin", req.headers.origin ?? "*");
    res.setHeader("content-type", "application/json");
    if (req.url.startsWith("/rate")) return res.end(JSON.stringify({ rate: 40 + (hits.rate += 1) }));
    if (req.url === "/refuse") {
      hits.refuse += 1;
      res.statusCode = 429;
      return res.end("{}");
    }
    hits.save += 1;
    res.end("{}");
  });
  await new Promise((resolve) => outside.listen(0, "127.0.0.1", resolve));
  const port = outside.address().port;
  const app = createServer((req, res) => {
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end(`<!doctype html><p id="rate"></p><p id="refused"></p><p id="saved"></p><script>
      fetch('http://rates.example.test:${port}/rate?pair=usd', { cache: 'no-store' }).then((r) => r.json()).then((d) => { document.getElementById('rate').textContent = String(d.rate); });
      fetch('http://rates.example.test:${port}/refuse').then((r) => { document.getElementById('refused').textContent = String(r.status); });
      fetch('http://rates.example.test:${port}/save', { method: 'POST', body: '{}' }).then(() => 'sent', () => 'failed').then((t) => { document.getElementById('saved').textContent = t; });
    </script>`);
  });
  await new Promise((resolve) => app.listen(0, "127.0.0.1", resolve));
  return { base: `http://127.0.0.1:${app.address().port}`, hits, close: () => (app.close(), outside.close()) };
}

/** One load in a context of its own, as a capture lane or the explorer opens it: what the page shows. */
async function load(browser, base) {
  const context = await openContext(browser, {}, { who: "test", origin: base });
  try {
    const page = await context.newPage();
    await page.goto(base);
    await page.waitForFunction(() => ["rate", "refused", "saved"].every((id) => document.getElementById(id).textContent !== ""));
    return await page.evaluate(() => ({ rate: document.getElementById("rate").textContent, refused: document.getElementById("refused").textContent, saved: document.getElementById("saved").textContent }));
  } finally {
    await context.close();
  }
}

needsProject("in a real browser, a read from another host reaches it once per run however many loads, with the same answer each time; a new run reads fresh", async () => {
  const require = createRequire(path.join(PROJECT, "package.json"));
  const { chromium } = require("playwright");
  const net = await servers();
  allowReads({});
  parseNetwork([], "the canvas", { canvas: true });
  const browser = await chromium.launch({ args: ["--host-resolver-rules=MAP *.example.test 127.0.0.1"] });
  try {
    process.env.CANVAS_OUTSIDE_RUN = "browser-run-1";
    const first = await Promise.all([load(browser, net.base), load(browser, net.base)]);
    const later = [];
    for (let i = 0; i < 4; i++) later.push(await load(browser, net.base));
    const shown = [...first, ...later];
    assert.equal(net.hits.rate, 1, "one hit on the other host for six loads");
    assert.ok(shown.every((one) => one.rate === "41"), JSON.stringify(shown));
    assert.equal(net.hits.refuse, 1, "a refusing service is asked once");
    assert.ok(shown.every((one) => one.refused === "429"), "and refuses each load the same way");
    assert.ok(shown.every((one) => one.saved === "failed") && net.hits.save === 0, "a write to the other host is still refused");

    process.env.CANVAS_OUTSIDE_RUN = "browser-run-2";
    const fresh = [await load(browser, net.base), await load(browser, net.base)];
    assert.equal(net.hits.rate, 2, "a new run reads once");
    assert.ok(fresh.every((one) => one.rate === "42"), JSON.stringify(fresh));
  } finally {
    process.env.CANVAS_OUTSIDE_RUN = "run-a";
    await browser.close();
    net.close();
  }
});

needsProject("in a real browser, a network failure on the first read is kept: later loads fail the same way without waiting on the network", async () => {
  const require = createRequire(path.join(PROJECT, "package.json"));
  const { chromium } = require("playwright");
  allowReads({});
  parseNetwork([], "the canvas", { canvas: true });
  /* A port nothing listens on: the read fails as a refused connection. */
  const dead = createServer();
  await new Promise((resolve) => dead.listen(0, "127.0.0.1", resolve));
  const port = dead.address().port;
  await new Promise((resolve) => dead.close(resolve));
  const app = createServer((req, res) => {
    res.setHeader("content-type", "text/html");
    res.end(`<p id="v"></p><script>fetch('http://rates.example.test:${port}/rate').then(() => 'ok', () => 'failed').then((t) => { document.getElementById('v').textContent = t; });</script>`);
  });
  await new Promise((resolve) => app.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${app.address().port}`;
  const browser = await chromium.launch({ args: ["--host-resolver-rules=MAP *.example.test 127.0.0.1"] });
  process.env.CANVAS_OUTSIDE_RUN = "browser-run-failed";
  try {
    const shown = [];
    for (let i = 0; i < 2; i++) {
      const context = await openContext(browser, {}, { who: "test", origin: base });
      const page = await context.newPage();
      await page.goto(base);
      await page.waitForFunction(() => document.getElementById("v").textContent !== "");
      shown.push(await page.textContent("#v"));
      await context.close();
    }
    assert.deepEqual(shown, ["failed", "failed"]);
    const kept = readdirSync(path.join(ROOT, "browser-run-failed")).filter((name) => name.endsWith(".json"));
    assert.equal(kept.length, 1, "the failure is kept for the run");
  } finally {
    process.env.CANVAS_OUTSIDE_RUN = "run-a";
    await browser.close();
    app.close();
  }
});

