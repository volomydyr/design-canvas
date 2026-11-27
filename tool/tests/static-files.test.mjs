/**
 * The app's static files served from memory (tool/static-files.mjs): a routed context keeps no HTTP cache, so without it every
 * fresh load asks the server for every script again, compressed anew. It proves, on a small Next-like server in a real browser,
 * behind the write guard:
 *
 *   - six loads in three fresh contexts ask the server for each static file once, uncompressed, and every load runs the script
 *   - an edited file at the same address (as a dev server serves it) reaches the loads after the kept copy's check, made with
 *     If-None-Match beside a load once the copy is due, so no load waits on it
 *   - another stack's files are never kept: each load asks the server
 *
 *   node --test tool/tests/static-files.test.mjs
 */
import assert from "node:assert/strict";
import http from "node:http";
import { gzipSync } from "node:zlib";
import { after, test } from "node:test";

import { NO_SKILL_DEPS } from "./skill-tools.mjs";

const servers = [];
let browser = null;
after(async () => {
  await browser?.close();
  for (const server of servers) await new Promise((done) => server.close(done));
});

/** A server whose page runs `/_next/static/chunks/app.js`; `script.version` is what the script writes on the page. */
async function app() {
  const script = { version: 1 };
  const seen = [];
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, "http://x");
    if (url.pathname === "/") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      response.end('<!doctype html><html><body><p id="out">loading</p><script src="/_next/static/chunks/app.js"></script></body></html>');
      return;
    }
    if (url.pathname === "/_next/static/chunks/app.js") {
      seen.push({ encoding: request.headers["accept-encoding"] ?? "", validator: request.headers["if-none-match"] ?? null });
      const etag = `W/"v${script.version}"`;
      if (request.headers["if-none-match"] === etag) return response.writeHead(304, { etag }).end();
      const body = Buffer.from(`document.getElementById("out").textContent = "version ${script.version}";`);
      const gzip = /gzip/.test(request.headers["accept-encoding"] ?? "");
      response.writeHead(200, { "content-type": "application/javascript; charset=UTF-8", "cache-control": "no-cache, must-revalidate", etag, ...(gzip ? { "content-encoding": "gzip" } : {}) });
      response.end(gzip ? gzipSync(body) : body);
      return;
    }
    response.writeHead(404).end();
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  return { base: `http://127.0.0.1:${server.address().port}`, script, seen };
}

const withBrowser = (name, body) => (NO_SKILL_DEPS ? test(name, { skip: NO_SKILL_DEPS }, body) : test(name, { timeout: 120_000 }, body));

/** Load the page in `contexts` fresh contexts, `loads` times each, behind the write guard; the words each load shows. */
async function loadAll({ base, stack = null, contexts = 3, loads = 2, freshMs }) {
  const { chromium } = await import("playwright");
  const { launchBrowser, openContext } = await import("../browser-guards.mjs");
  const { routeStaticFiles } = await import("../static-files.mjs");
  browser ??= await launchBrowser(chromium, { who: "static-files-test" });
  const shown = [];
  for (let n = 0; n < contexts; n += 1) {
    const context = await openContext(browser, {}, { who: "static-files-test", origin: base });
    await routeStaticFiles(context, { base, stack, ...(freshMs === undefined ? {} : { freshMs }) });
    const page = await context.newPage();
    for (let k = 0; k < loads; k += 1) {
      await page.goto(base, { waitUntil: "load" });
      await page.waitForFunction(() => document.getElementById("out")?.textContent !== "loading");
      shown.push(await page.textContent("#out"));
    }
    await context.close();
  }
  return shown;
}

withBrowser("six loads in three fresh contexts ask the server for a static file once, uncompressed", async () => {
  const served = await app();
  const shown = await loadAll({ base: served.base });
  assert.deepEqual(shown, Array(6).fill("version 1"), "every load ran the script");
  assert.equal(served.seen.length, 1, `asked once: ${JSON.stringify(served.seen)}`);
  assert.equal(served.seen[0].encoding, "identity", "asked without compression");
});

withBrowser("an edited file at the same address reaches the loads after its kept copy is checked, the check never waited for", async () => {
  const served = await app();
  const load = () => loadAll({ base: served.base, contexts: 1, loads: 1, freshMs: 300 });
  const pause = (ms) => new Promise((done) => setTimeout(done, ms));
  assert.deepEqual(await loadAll({ base: served.base, contexts: 1, loads: 2, freshMs: 300 }), ["version 1", "version 1"]);
  assert.equal(served.seen.length, 1, "kept while fresh");
  await pause(400);
  assert.deepEqual(await load(), ["version 1"], "the kept copy, a check started beside it");
  await pause(200);
  assert.equal(served.seen.at(-1).validator, 'W/"v1"', "checked with its validator");
  served.script.version = 2;
  await pause(400);
  assert.deepEqual(await load(), ["version 1"], "served at once while its check goes");
  await pause(200);
  assert.deepEqual(await load(), ["version 2"], "the edit reaches the load after the check");
});

withBrowser("another stack's files are never kept: every load asks the server", async () => {
  const served = await app();
  const shown = await loadAll({ base: served.base, stack: { kind: "vue" }, contexts: 2, loads: 2 });
  assert.deepEqual(shown, Array(4).fill("version 1"));
  assert.equal(served.seen.length, 4, `asked on every load: ${JSON.stringify(served.seen)}`);
});
