/**
 * A screen opened for the Design System's states taken in place (tool/system-open.mjs): a page held only by a file from another
 * server that does not answer is given up within its short wait, naming the file, and a later screen held by the same file
 * within the shorter one; a page still loading from the app's own server keeps waiting, and a page that loads is opened.
 */
import assert from "node:assert/strict";
import http from "node:http";
import { after, before, test } from "node:test";

import { NO_SKILL_DEPS } from "./skill-tools.mjs";

const servers = [];
let browser;

/** A local server: `answer(request, response)` handles each request. */
async function serve(answer) {
  const server = http.createServer(answer);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  return `http://127.0.0.1:${server.address().port}`;
}

let app;
let outside;
before(async () => {
  if (NO_SKILL_DEPS) return;
  /* Another server whose stylesheet never answers, and one whose stylesheet does. */
  const silent = await serve((request) => request.on("close", () => {}));
  const quick = await serve((request, response) => {
    response.setHeader("content-type", "text/css");
    response.end("body{margin:0}");
  });
  outside = { silent, quick };
  app = await serve((request, response) => {
    const at = new URL(request.url, "http://x");
    if (at.pathname === "/slow.css") {
      setTimeout(() => {
        response.setHeader("content-type", "text/css");
        response.end("p{color:red}");
      }, 1500);
      return;
    }
    const sheet = { silent: `${silent}/fonts.css`, quick: `${quick}/fonts.css`, slow: "/slow.css" }[at.searchParams.get("sheet")];
    response.setHeader("content-type", "text/html");
    response.end(`<!doctype html><html><head><link rel="stylesheet" href="${sheet}"></head><body><p>Pay</p><script>document.body.dataset.ran = "1"</script></body></html>`);
  });
  const { chromium } = await import("playwright");
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  for (const server of servers) {
    server.closeAllConnections?.();
    server.close();
  }
});

const waits = { outsideMs: 1200, stalledMs: 300, ownMs: 10000 };

test("a page held only by another server's file is given up within the short wait, and the next one within the shorter", { skip: NO_SKILL_DEPS, timeout: 30_000 }, async () => {
  const { openScreen } = await import("../system-open.mjs");
  const stalled = new Set();
  const timed = async () => {
    const page = await browser.newPage();
    const started = Date.now();
    try {
      await openScreen(page, `${app}/?sheet=silent`, { own: [app], stalled, waits });
      return { ms: Date.now() - started, error: null };
    } catch (error) {
      return { ms: Date.now() - started, error };
    } finally {
      await page.close();
    }
  };
  const first = await timed();
  assert.ok(first.error, "the page never loads, so it is given up");
  assert.match(first.error.message, /from another server that did not answer: 127\.0\.0\.1:\d+\/fonts\.css$/);
  assert.ok(first.ms < waits.outsideMs + 1500, `given up after its wait, not the page timeout: ${first.ms} ms`);
  assert.ok(stalled.has(`${outside.silent}/fonts.css`), "the file is remembered for the run's later screens");
  const second = await timed();
  assert.equal(second.error?.message, first.error.message, "the same reason, so it is said once");
  assert.ok(second.ms < waits.stalledMs + 1000, `the next screen it holds is given up sooner: ${second.ms} ms`);
});

test("a page loading from the app's own server keeps waiting past the short wait; one that loads is opened", { skip: NO_SKILL_DEPS, timeout: 30_000 }, async () => {
  const { openScreen } = await import("../system-open.mjs");
  for (const sheet of ["slow", "quick"]) {
    const page = await browser.newPage();
    try {
      const stalled = new Set();
      await openScreen(page, `${app}/?sheet=${sheet}`, { own: [app], stalled, waits });
      assert.equal(await page.evaluate(() => document.readyState), "complete", sheet);
      assert.equal(await page.evaluate(() => document.body.dataset.ran), "1", `${sheet}: its script ran`);
      assert.equal(stalled.size, 0, `${sheet}: nothing is remembered as stalled`);
    } finally {
      await page.close();
    }
  }
});
