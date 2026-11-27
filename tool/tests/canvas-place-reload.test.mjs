/**
 * A reload keeps the reviewer's place: on the canvas's own server, over the design sample. Zoomed into a section of the
 * Exploration tab, a reload opens there again; an edit to the screen list while no agent works moves nothing and says nothing;
 * a reload opens the new list at the same place; a new browser tab opens as always; a link in the address still wins.
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/canvas-place-reload.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { browserSkip, withPort } from "./browser-port.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const { sampleProject, startCanvas } = await import(pathToFileURL(path.join(SKILL, "tool", "design-ref", "current.mjs")).href);
const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");

const dev = (page, fn, ...args) => page.evaluate(([fn, args]) => window.__devCanvas[fn](...args), [fn, args]);
const ready = async (page) => {
  await page.waitForSelector("[data-canvas-toolbar]");
  await page.waitForFunction(() => window.__devCanvas && document.querySelector("[data-canvas-screen] img[data-canvas-shot]"));
  await page.waitForTimeout(900);
};
const near = (a, b, what) => {
  assert.ok(Math.abs(a.z - b.z) < 1e-6, `${what}: zoom ${a.z} against ${b.z}`);
  assert.ok(Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1, `${what}: place ${a.x},${a.y} against ${b.x},${b.y}`);
};

test("a reload keeps the place, and an edit on disk moves nothing until a reload", { skip: browserSkip, timeout: 300_000 }, async () => {
  const project = sampleProject();
  await withPort(async (port) => {
    const canvas = await startCanvas({ port, project });
    const browser = await chromium.launch();
    try {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      await page.goto(`${canvas.base}/design-canvas/sample`);
      await ready(page);
      const opening = await dev(page, "read");

      /* Zoomed into a section of the Exploration tab. */
      await dev(page, "setView", "explore");
      await page.waitForTimeout(700);
      const first = await page.locator("[data-canvas-screen]").first().getAttribute("data-canvas-screen");
      await dev(page, "goTo", first);
      await page.waitForTimeout(700);
      await dev(page, "zoomBy", 1.25);
      await page.waitForTimeout(700);
      const there = await dev(page, "read");

      await page.reload();
      await ready(page);
      assert.equal(await dev(page, "view"), "explore");
      near(await dev(page, "read"), there, "after a reload");

      /* An edit on disk while no agent works: nothing on the canvas moves, and nothing is said. The page offers to refresh itself
         only when an agent's round finishes (agent-status.test.mjs). */
      const flows = path.join(project.canvasDir, "project", "flows.ts");
      const was = readFileSync(flows, "utf8");
      const titles = () => page.locator("figure[data-canvas-screen] figcaption").allTextContents();
      const before = await titles();
      writeFileSync(flows, was.replace('label: "Welcome"', 'label: "Welcome back"'));
      await page.waitForTimeout(6000);
      assert.equal(await page.locator("[data-canvas-changed], [data-canvas-finished], [data-canvas-refreshing]").count(), 0, "nothing is said");
      near(await dev(page, "read"), there, "with the list changed on disk");
      assert.deepEqual(await titles(), before, "nothing on the canvas changed");

      /* A reload: the new list, the same place. */
      await page.reload();
      await ready(page);
      assert.equal(await dev(page, "view"), "explore");
      near(await dev(page, "read"), there, "after a reload into the new list");

      /* A new browser tab opens as always. */
      const fresh = await context.newPage();
      await fresh.goto(`${canvas.base}/design-canvas/sample`);
      await ready(fresh);
      assert.notEqual(await dev(fresh, "view"), "explore");
      near(await dev(fresh, "read"), opening, "a new tab");

      /* A link in the address wins over the kept place. */
      await page.goto(`${canvas.base}/design-canvas/sample#flows-screen-sign-in`);
      await ready(page);
      assert.equal(await dev(page, "view"), "flows");
      await context.close();
    } finally {
      await browser.close();
      await canvas.close();
      project.remove();
    }
  });
});
