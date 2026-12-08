/**
 * `snap.mjs --canvas <slug>` on a canvas that exists reruns it in place: the canvases the run declares, captures and checks
 * (`runCanvases`) are that one canvas under its own slug, never a second "<slug>-2" for the same page, and no other canvas.
 *
 *   node --test tool/tests/snap-rerun-canvas.test.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { runCanvases } from "../snap.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const screen = (id, route, label, extra = {}) => ({ id, label, route, kind: "whatever", steps: [], expect: [], ...extra });
const run = {
  generatedAt: "2026-11-30T00:00:00.000Z",
  pages: ["/trends", "/history"],
  kinds: [],
  flows: [
    { id: "page-trends", title: "Trends", screens: [screen("trends", "/trends", "Trends"), screen("trends-year", "/trends", "Year", { steps: [{ click: "Year" }] })], edges: [{ from: "trends", to: "trends-year", label: "Year" }] },
    { id: "page-history", title: "History", screens: [screen("history", "/history", "History")], edges: [], groupedOnly: true },
  ],
};

test("a rerun of the trends canvas is the trends canvas alone", () => {
  const canvasDir = path.join(mkdtempSync(path.join(tmpdir(), "snap-rerun-")), "design-canvas");
  made.push(path.dirname(canvasDir));
  mkdirSync(path.join(canvasDir, "generated"), { recursive: true });
  /* The explorer writes the run under the slug the run was given. */
  writeFileSync(path.join(canvasDir, "generated", "trends.json"), JSON.stringify(run));
  assert.deepEqual(runCanvases({ canvasDir, slug: "trends", single: "trends" }), ["trends"]);
  /* A whole run of the same pages makes both canvases, under the same slugs. */
  writeFileSync(path.join(canvasDir, "generated", "product.json"), JSON.stringify(run));
  assert.deepEqual(runCanvases({ canvasDir, slug: "product" }), ["trends", "history"]);
});
