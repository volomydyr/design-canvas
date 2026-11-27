/**
 * The top's fold at narrow windows, on the lab canvas (lab-canvas.mjs) served by the canvas's own server: at every width from 700 to
 * 800 in steps of 5, three loads of the canvas each draw it (no failure screen), with one top bar and one review row, and settle
 * on the same fold.
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/top-fold-widths.test.mjs
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { browserSkip, withPort } from "./browser-port.mjs";
import { buildLabCanvas } from "./lab-canvas.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");

/** The page at rest: no finite animation running for a dozen frames. */
const rest = (page) =>
  page.evaluate(async () => {
    const frame = () => new Promise((done) => requestAnimationFrame(() => done()));
    const deadline = performance.now() + 8000;
    for (let still = 0; still < 12 && performance.now() < deadline; ) {
      await frame();
      const moving = document.getAnimations().some((one) => (one.playState === "running" || one.playState === "pending") && one.effect?.getTiming?.().iterations !== Infinity);
      still = moving ? 0 : still + 1;
    }
  });

test("from 700 to 800 wide, three loads each draw the canvas with one top bar and one row, on one fold", { skip: browserSkip, timeout: 1_200_000 }, async () => {
  const out = mkdtempSync(path.join(tmpdir(), "canvas-top-fold-"));
  const before = process.env.CANVAS_ANSWERS_FILE;
  try {
    await buildLabCanvas({ out, queues: true });
    process.env.CANVAS_ANSWERS_FILE = path.join(out, "machine", "answers.json");
    await withPort(async (port) => {
      const { canvasApp, listen } = await import(pathToFileURL(path.join(SKILL, "tool", "server", "app.mjs")).href);
      const app = await canvasApp({ projectRoot: out, recapture: () => null });
      const close = await listen(app.handle, port);
      const browser = await chromium.launch();
      try {
        const context = await browser.newContext({ viewport: { width: 800, height: 800 }, deviceScaleFactor: 1 });
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        for (let width = 700; width <= 800; width += 5) {
          await page.setViewportSize({ width, height: 800 });
          const folds = [];
          for (let load = 0; load < 3; load += 1) {
            await page.goto(`http://127.0.0.1:${port}/design-canvas/sample`);
            await page.waitForFunction(() => document.querySelector("[data-canvas-toolbar]") || /The canvas stopped with an error/.test(document.body.innerText), null, { timeout: 30_000 });
            await rest(page);
            const seen = await page.evaluate(() => ({
              failed: /The canvas stopped with an error/.test(document.body.innerText) ? document.body.innerText.slice(0, 4000) : null,
              toolbars: document.querySelectorAll("[data-canvas-toolbar]").length,
              rows: document.querySelectorAll("[data-canvas-review-row]").length,
              fold: document.querySelector("[data-canvas-toolbar]")?.getAttribute("data-canvas-fold") ?? null,
            }));
            assert.equal(seen.failed, null, `${width} wide, load ${load + 1}: no failure screen`);
            assert.deepEqual([seen.toolbars, seen.rows], [1, 1], `${width} wide, load ${load + 1}: one top bar and one row`);
            folds.push(seen.fold);
          }
          assert.equal(new Set(folds).size, 1, `${width} wide: one fold on every load (${folds.join(", ")})`);
        }
        assert.deepEqual(errors, []);
        await context.close();
      } finally {
        await browser.close();
        app.stop?.();
        await close();
      }
    });
  } finally {
    if (before === undefined) delete process.env.CANVAS_ANSWERS_FILE;
    else process.env.CANVAS_ANSWERS_FILE = before;
    rmSync(out, { recursive: true, force: true });
  }
});
