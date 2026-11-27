/**
 * Tests for the decode limit in the share page's look in a browser (`proveShare` in share-proof.mjs): Chrome refuses
 * `img.decode()` with an EncodingError once too many decoded pictures are held at the same time, although each picture is
 * fine. A page of many pictures must still pass, and a picture that is missing, corrupt or never decodes must still fail.
 *
 *   node --test tool/tests/share-decode-limit.test.mjs
 *
 * A tiny local server stands in for the canvas server. Its share page carries a stand-in for Chrome's limit: at most `CAP`
 * decoded pictures may be held at once (a picture in the page holds its decode for good; a short-lived copy holds it until its
 * address is taken away), and every decode past that is refused the way Chrome refuses it. Pictures named `undecodable-*` load
 * but never decode. A headless browser runs against it for a few seconds per test.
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

/* Chrome's decode limit, small enough that a batch of copies runs into it. */
const LIMIT = (cap) => `<script>
(() => {
  const real = HTMLImageElement.prototype.decode;
  let held = 0;
  window.__refused = 0;
  const refuse = () => {
    window.__refused += 1;
    return Promise.reject(new DOMException("The source image cannot be decoded.", "EncodingError"));
  };
  HTMLImageElement.prototype.decode = function () {
    if (/undecodable-/.test(this.src)) return real.call(this).then(refuse);
    if (held >= ${cap}) return refuse();
    held += 1;
    if (!this.isConnected) {
      const release = new MutationObserver(() => {
        release.disconnect();
        held -= 1;
      });
      release.observe(this, { attributes: true, attributeFilter: ["src"] });
    }
    return real.call(this).catch((error) => {
      held -= 1;
      throw error;
    });
  };
})();
</script>`;

const made = [];
let server;
let base;

const sharePage = (ids, cap) =>
  `<!doctype html><meta charset="utf-8">${LIMIT(cap)}<div id="world" style="width:800px;height:600px"><div class="section">${ids
    .map((id) => `<div data-frame="${id}"><img loading="lazy" src="/pic/${id}.png" width="40" height="40"></div>`)
    .join("")}</div></div>`;

const canvasPage = `<!doctype html><meta charset="utf-8"><script>let v = "explore"; window.__devCanvas = { setView: (x) => { v = x; }, view: () => v };</script>
<div data-canvas-screen><img data-canvas-shot src="/still.png" width="40" height="40"></div>`;

before(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    const share = url.pathname.match(/^\/share\/(\d+)\/(.+)\/$/);
    if (share) return res.writeHead(200, { "content-type": "text/html" }).end(sharePage(share[2].split(","), Number(share[1])));
    if (url.pathname === "/canvas") return res.writeHead(200, { "content-type": "text/html" }).end(canvasPage);
    if (url.pathname.startsWith("/pic/corrupt")) return res.writeHead(200, { "content-type": "image/png" }).end("not a picture");
    if (url.pathname.startsWith("/pic/missing")) return res.writeHead(404).end();
    if (url.pathname === "/still.png" || url.pathname.startsWith("/pic/")) return res.writeHead(200, { "content-type": "image/png" }).end(PNG);
    res.writeHead(404).end();
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server?.closeAllConnections?.();
  server?.close();
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const prove = (ids, cap) => {
  const outDir = mkdtempSync(path.join(tmpdir(), "canvas-share-decode-"));
  made.push(outDir);
  const data = { views: [], today: {}, url: null, sections: [{ id: "s", frames: ids.map((id) => ({ id })) }] };
  return proveShare({ shareUrl: `${base}/share/${cap}/${ids.join(",")}/`, canvasUrl: `${base}/canvas`, outDir, data, who: "share-decode-limit-test", limitMs: 2000 });
};
const brokenLine = (problems) => problems.find((line) => line.includes("do not load or decode"));

describe("a page with more pictures than the browser decodes at once still passes, and a broken picture still fails", { skip: NO_SKILL_DEPS }, () => {
  test("sixty pictures under a limit of two decodes held at once: every picture passes, the refused ones on their second try", { timeout: 60_000 }, async () => {
    const ids = Array.from({ length: 60 }, (_, at) => `fine-${at}`);
    const proof = await prove(ids, 2);
    assert.equal(brokenLine(proof.problems), undefined, proof.problems.join("\n"));
    assert.deepEqual(proof.problems, []);
    /* The limit did bite: some copies were refused in their batch and passed alone once the others were released. */
    assert.ok(proof.retried.length > 0 && proof.retried.every((id) => ids.includes(id)), JSON.stringify(proof.retried));
  });

  test("a corrupt, a missing and an undecodable picture still fail, named, among many that pass under the limit", { timeout: 60_000 }, async () => {
    const ids = [...Array.from({ length: 30 }, (_, at) => `fine-${at}`), "corrupt-1", "missing-1", "undecodable-1"];
    const proof = await prove(ids, 2);
    assert.equal(brokenLine(proof.problems), "the share page has 3 picture(s) that do not load or decode: corrupt-1, missing-1, undecodable-1");
    assert.deepEqual(proof.retried.filter((id) => !id.startsWith("fine")), []);
  });
});
