/**
 * A new look's font on a product that sets its own once on body, and pages whose data arrives late, in a real browser: pages
 * served from this test, no dev server. Starts Chromium; run it on its own.
 *
 *   node --test tool/tests/r36-xstarter2.browser.test.mjs
 *
 * What these tests prove:
 *   - The starter's look element, on a page whose stylesheet sets `body { font-family: var(--app-font-family) }`, draws its words
 *     in the plan's font: the variable alone, set under data-look, does not reach them.
 *   - A page whose data answers after more than five seconds (a machine under load), showing "Loading..." and a blank chart until
 *     then, is read by the look check's reader (visual-world.mjs `readFrames`) and measured by the craft check (craft-check.mjs
 *     `checkFrames`) once its data is drawn: no "still loading" read, no chart refused as drawing nothing.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import path from "node:path";
import { after, before, test } from "node:test";

import { starterText } from "../explore-brief.mjs";
import { checkFrames } from "../craft-check.mjs";
import { readFrames } from "../visual-world.mjs";
import { scratch } from "./explore-start-helpers.mjs";

/** How long the late page's data takes: past the five seconds the readers used to wait. */
const LATE_MS = 5_800;

/** The starter's look element as the page draws it: its style object written as CSS. */
function lookElement() {
  const text = starterText({ label: "A", note: "B", lookName: "plan", newLook: true, entries: [["--app-font-family", '"Plan Sans", monospace']], fontVar: "--app-font-family" });
  const body = /style=\{\n\s*\{\n([\s\S]*?)\n\s*\} as CSSProperties/.exec(text)[1];
  const css = [...body.matchAll(/^\s*("?)([\w-]+)\1: (['"])(.*)\3,$/gm)].map(([, , name, , value]) => `${name.startsWith("--") ? name : name.replace(/[A-Z]/g, (one) => `-${one.toLowerCase()}`)}: ${value.replace(/&quot;/g, '"')}`).join("; ");
  return `<div data-look="plan" style='${css}'><p id="words">Visitors this week</p></div>`;
}

const PAGES = {
  "/font": () => `<!doctype html><html><head><style>:root { --app-font-family: Georgia, serif; } body { font-family: var(--app-font-family); }</style></head><body>${lookElement()}</body></html>`,
  "/late": () => `<!doctype html><html><head><style>body { margin: 0; font: 16px Helvetica, sans-serif; } canvas { display: block; }</style></head><body>
<main><p id="state">Loading...</p><canvas id="chart" width="600" height="300" style="width: 600px; height: 300px"></canvas></main>
<script>
fetch("/data").then((answer) => answer.json()).then((data) => {
  document.getElementById("state").textContent = "Visitors " + data.total;
  const g = document.getElementById("chart").getContext("2d");
  g.fillStyle = "#3355ff";
  data.values.forEach((value, k) => g.fillRect(20 + k * 70, 300 - value, 50, value));
});
</script></body></html>`,
};

let server;
let base;
before(async () => {
  server = createServer((request, response) => {
    const at = new URL(request.url, "http://x").pathname;
    if (at === "/data") {
      setTimeout(() => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ total: "1,234", values: [120, 200, 90, 260, 180, 240, 150] })), LATE_MS);
      return;
    }
    const page = PAGES[at];
    if (!page) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page());
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

const project = () => {
  const root = scratch("r36-browser");
  return { root, canvasDir: path.join(root, "design-canvas") };
};

test("the starter's look draws the plan's font on a product that sets its font once on body", async () => {
  const { root, canvasDir } = project();
  const reads = await readFrames({ base, frames: [{ id: "font", route: "/font", viewport: { w: 800, h: 600 }, mark: null }], settings: {}, root, canvasDir, slug: "main" });
  const words = reads.font.blocks.find((one) => one.text === "Visitors this week");
  assert.ok(words, JSON.stringify(reads.font).slice(0, 400));
  assert.equal(words.family, "Plan Sans", `the words are drawn in ${words.family}`);
});

test("a page whose data comes late is read and measured once its data is drawn", { timeout: 120_000 }, async () => {
  const { root, canvasDir } = project();
  const reads = await readFrames({ base, frames: [{ id: "late", route: "/late", viewport: { w: 800, h: 600 }, mark: null }], settings: {}, root, canvasDir, slug: "main" });
  assert.ok(!reads.late.problem, reads.late.problem);
  assert.equal(reads.late.loading ?? null, null, "read while it still said it was loading");
  assert.ok(reads.late.blocks.some((one) => one.text === "Visitors 1,234"), "its data is drawn");
  const results = await checkFrames({ base, frames: [{ id: "late", label: "late", route: "/late", viewport: { w: 800, h: 600 } }], impeccable: false });
  assert.ok(!results.late.problem, results.late.problem);
  assert.deepEqual(results.late.refusals.filter((one) => one.rule === "empty"), [], JSON.stringify(results.late.refusals));
});
