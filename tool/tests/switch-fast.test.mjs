/**
 * A tab switch on a canvas of 300 screens with a review's history of notes shows the new view whole at once: the first frame that
 * draws it holds every frame, the stage stays covered for no more than a few frames, and the fade starts within a bounded time of
 * the press. On the switch-speed lab (switch-lab.mjs), with every animation frame from the press sampled in the page.
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/switch-fast.test.mjs
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { browserSkip, withPort } from "./browser-port.mjs";
import { buildSwitchLab } from "./switch-lab.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
const SIZE = 300;
/** Generous on a loaded machine, and far below a wait that grows with the frames. */
const OPAQUE_LIMIT_MS = 250;
const FADE_LIMIT_MS = 150 + 450;

test("a tab switch on 300 screens draws the whole view at once and starts the fade", { skip: browserSkip, timeout: 600_000 }, async () => {
  const root = mkdtempSync(path.join(tmpdir(), "canvas-switch-"));
  const before = process.env.CANVAS_ANSWERS_FILE;
  try {
    await buildSwitchLab({ out: root, sizes: [SIZE] });
    process.env.CANVAS_ANSWERS_FILE = path.join(root, "machine", "answers.json");
    await withPort(async (port) => {
      const { canvasApp, listen } = await import(pathToFileURL(path.join(SKILL, "tool", "server", "app.mjs")).href);
      const app = await canvasApp({ projectRoot: root, recapture: () => null });
      const close = await listen(app.handle, port);
      const browser = await chromium.launch();
      try {
        const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
        await page.goto(`http://127.0.0.1:${port}/design-canvas/s${SIZE}`);
        await page.waitForFunction(() => document.querySelector("[data-canvas-world]")?.style.visibility === "visible", null, { timeout: 60_000 });
        /* Everything drawn in full and at rest before the press. */
        await page.waitForFunction(() => !document.querySelector("[data-canvas-busy]"), null, { timeout: 60_000 });
        await page.waitForTimeout(1500);
        await page.evaluate(() => {
          const rec = (window.__switch = { frames: [], press: null });
          window.addEventListener("pointerdown", () => (rec.press = performance.now()), true);
          const sample = (now) => {
            const world = document.querySelector("[data-canvas-world]");
            const first = world?.querySelector("figure[data-canvas-screen]");
            const veil = document.querySelector("[data-canvas-surface] > [aria-hidden].pointer-events-none.absolute.inset-0:not(.grid)");
            rec.frames.push({
              t: now,
              full: world?.querySelectorAll("figure[data-canvas-screen]").length ?? 0,
              sig: first ? `${first.getAttribute("data-canvas-screen")}@${first.parentElement?.style.left},${first.parentElement?.style.top}` : "",
              veil: veil ? Number(getComputedStyle(veil).opacity) : 0,
            });
            if (rec.frames.length < 600) requestAnimationFrame(sample);
          };
          requestAnimationFrame(sample);
        });
        const other = (await page.locator("[data-canvas-toolbar] button[aria-pressed='false']", { hasText: /^User Flows/ }).count()) > 0 ? "User Flows" : "Grouped Screens";
        await page.locator("[data-canvas-toolbar] button", { hasText: new RegExp(`^${other}`) }).first().click();
        await page.waitForTimeout(4000);
        const { frames, press } = await page.evaluate(() => window.__switch);
        assert.ok(press, "the press was seen");
        const after = frames.filter((one) => one.t >= press).map((one) => ({ ...one, t: one.t - press }));
        const was = after[0].sig;
        const total = after[0].full;
        const drawn = after.find((one) => one.sig !== was && one.full > 0);
        assert.ok(drawn, "the new view was drawn");
        /* The whole view at once. */
        assert.equal(drawn.full, total, `the first frame of the new view draws ${drawn.full} of ${total} frames`);
        /* The stage covered for a few frames at most, and the fade on its way soon after the press. */
        const opaque = after.filter((one) => one.veil >= 0.99);
        const covered = opaque.length ? opaque[opaque.length - 1].t - opaque[0].t : 0;
        assert.ok(covered <= OPAQUE_LIMIT_MS, `the stage stayed covered for ${Math.round(covered)} ms (${opaque.length} frames)`);
        const fading = after.find((one) => one.t >= drawn.t && one.veil < 0.99);
        assert.ok(fading && fading.t <= FADE_LIMIT_MS, `the fade in started ${fading ? Math.round(fading.t) : "never"} ms after the press`);
      } finally {
        await browser.close();
        app.stop?.();
        await close();
      }
    });
  } finally {
    if (before === undefined) delete process.env.CANVAS_ANSWERS_FILE;
    else process.env.CANVAS_ANSWERS_FILE = before;
    rmSync(root, { recursive: true, force: true });
  }
});
