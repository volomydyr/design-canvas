/**
 * Tests for the picture limit in the share page's look in a browser (`proveShare` in share-proof.mjs): a machine too busy to
 * serve every picture inside one window still passes, and a picture that is missing, corrupt or never arrives still fails.
 *
 *   node --test tool/tests/share-proof-timer.test.mjs
 *
 * A tiny local server stands in for the canvas server: a share page of pictures, each picture answered one after another with
 * a fixed delay (as a busy machine serves them), and a stand-in canvas page the proof can open beside it. A headless browser runs
 * against it for a few seconds per test.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";

import { proveShare } from "../share-proof.mjs";
import { NO_SKILL_DEPS } from "./skill-tools.mjs";

/* A 1 by 1 PNG. */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const STEP_MS = 250;

const made = [];
let server;
let base;
const hung = [];
/* When the share page and then the canvas were asked for: the canvas is opened only once the share page's pictures are judged. */
const asked = {};

/* Pictures come back one at a time, STEP_MS apart, in the order they were asked for: a serial queue. */
let queue = Promise.resolve();
const served = (res) => {
  queue = queue.then(() => new Promise((done) => setTimeout(done, STEP_MS))).then(() => {
    res.writeHead(200, { "content-type": "image/png", "cache-control": "no-store" });
    res.end(PNG);
  });
};

const sharePage = (ids) =>
  `<!doctype html><meta charset="utf-8"><div id="world" style="width:800px;height:600px"><div class="section">${ids
    .map((id) => `<div data-frame="${id}"><img loading="lazy" src="/pic/${id}.png" width="40" height="40"></div>`)
    .join("")}</div></div>`;

/* The proof drives the canvas through window.__devCanvas and waits for one drawn frame with a loaded picture. */
const canvasPage = `<!doctype html><meta charset="utf-8"><script>let v = "explore"; window.__devCanvas = { setView: (x) => { v = x; }, view: () => v };</script>
<div data-canvas-screen><img data-canvas-shot src="/still.png" width="40" height="40"></div>`;

before(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    const share = url.pathname.match(/^\/share\/(.+)\/$/);
    if (share) asked.share = Date.now();
    if (url.pathname === "/canvas") asked.canvas = Date.now();
    if (share) return res.writeHead(200, { "content-type": "text/html" }).end(sharePage(share[1].split(",")));
    if (url.pathname === "/canvas") return res.writeHead(200, { "content-type": "text/html" }).end(canvasPage);
    if (url.pathname === "/still.png") return res.writeHead(200, { "content-type": "image/png" }).end(PNG);
    if (url.pathname.startsWith("/pic/corrupt")) return res.writeHead(200, { "content-type": "image/png" }).end("not a picture");
    if (url.pathname.startsWith("/pic/missing")) return res.writeHead(404).end();
    if (url.pathname.startsWith("/pic/hang")) return void hung.push(res);
    if (url.pathname.startsWith("/pic/")) return served(res);
    res.writeHead(404).end();
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  for (const res of hung) res.destroy();
  server?.closeAllConnections?.();
  server?.close();
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const prove = (ids, limitMs) => {
  const outDir = mkdtempSync(path.join(tmpdir(), "canvas-share-timer-"));
  made.push(outDir);
  const data = { views: [], today: {}, url: null, sections: [{ id: "s", frames: ids.map((id) => ({ id })) }] };
  return proveShare({ shareUrl: `${base}/share/${ids.join(",")}/`, canvasUrl: `${base}/canvas`, outDir, data, who: "share-proof-timer-test", limitMs });
};
const brokenLine = (problems) => problems.find((line) => line.includes("do not load or decode"));

describe("each picture on the share page gets its own limit, and a picture that ran out of time is tried once more", { skip: NO_SKILL_DEPS }, () => {
  test("a slow machine: twelve pictures served one after another take three times the limit, and the page passes", { timeout: 60_000 }, async () => {
    const ids = Array.from({ length: 12 }, (_, at) => `slow-${at}`);
    /* The last picture arrives at about 12 x 250 = 3000 ms; no single picture takes longer than the 1000 ms limit to come once its turn starts. */
    const proof = await prove(ids, 1000);
    assert.equal(brokenLine(proof.problems), undefined, proof.problems.join("\n"));
    assert.deepEqual(proof.problems, []);
    /* The ones still on their way when the first limit ran out passed on their second try, and are named. */
    assert.ok(proof.retried.length > 0 && proof.retried.every((id) => ids.includes(id)), JSON.stringify(proof.retried));
  });

  test("a corrupt picture and a missing picture still fail, named, beside pictures that pass", { timeout: 60_000 }, async () => {
    const proof = await prove(["fine-a", "corrupt-1", "missing-1", "fine-b"], 1000);
    assert.equal(brokenLine(proof.problems), "the share page has 2 picture(s) that do not load or decode: corrupt-1, missing-1");
    /* A picture that failed outright is not given a second try. */
    assert.deepEqual(proof.retried.filter((id) => !id.startsWith("fine")), []);
  });

  test("a picture that never arrives fails after its limit and one more try, not sooner and not never", { timeout: 60_000 }, async () => {
    const proof = await prove(["fine-c", "hang-1"], 1000);
    const judged = asked.canvas - asked.share;
    assert.equal(brokenLine(proof.problems), "the share page has 1 picture(s) that do not load or decode: hang-1");
    assert.ok(judged >= 2000, `the never-arriving picture was judged after ${judged} ms, less than its limit twice`);
    assert.ok(judged < 10_000, `the never-arriving picture was judged after ${judged} ms`);
  });
});
