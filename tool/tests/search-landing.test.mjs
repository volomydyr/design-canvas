/**
 * Finding text lands the same however fast the words are typed: the fit that brings the first match into view reads the bars at
 * their resting place, so a search typed while its own panel is still rising lands exactly where one typed after it rose does.
 * On the canvas's own server over the design sample, in fresh pages.
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/search-landing.test.mjs
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { browserSkip, withPort } from "./browser-port.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const { sampleProject, startCanvas } = await import(pathToFileURL(path.join(SKILL, "tool", "design-ref", "current.mjs")).href);
const { settle } = await import(pathToFileURL(path.join(SKILL, "tool", "design-ref", "render.mjs")).href);
const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");

test("a search lands the same whether it is typed during its panel's rise or after", { skip: browserSkip, timeout: 300_000 }, async () => {
  const project = sampleProject();
  await withPort(async (port) => {
    const canvas = await startCanvas({ port, project });
    const browser = await chromium.launch();
    try {
      const land = async (waitForPanel) => {
        const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, reducedMotion: "no-preference" });
        const page = await context.newPage();
        await page.goto(`${canvas.base}/design-canvas/sample`);
        await page.waitForSelector("[data-canvas-toolbar]");
        await settle(page);
        await page.locator("[data-canvas-toolbar] button", { hasText: /^Grouped Screens$/ }).click();
        await settle(page);
        await page.keyboard.press("ControlOrMeta+f");
        await page.locator("[data-canvas-search-field] input").waitFor();
        if (waitForPanel) await settle(page);
        await page.keyboard.type("item");
        await settle(page);
        const camera = await page.evaluate(() => window.__devCanvas.read());
        await context.close();
        return camera;
      };
      const rested = await land(true);
      for (let run = 0; run < 3; run += 1) {
        const fast = await land(false);
        assert.ok(Math.abs(fast.y - rested.y) < 0.01 && Math.abs(fast.x - rested.x) < 0.01 && Math.abs(fast.z - rested.z) < 1e-6, `typed during the rise: ${JSON.stringify(fast)}, after it: ${JSON.stringify(rested)}`);
      }
    } finally {
      await browser.close();
      await canvas.close();
      project.remove();
    }
  });
});
