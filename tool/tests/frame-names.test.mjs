/**
 * The controls under a frame are found by their names: the switch to the original screen and the frame's Open.
 *
 *   DESIGN_REF_PORT=<a free port> node --test tool/tests/frame-names.test.mjs
 *
 * A screen reader and browser automation find a control by its role and its accessible name. The switch is an icon button, so its
 * name comes from `aria-label`, never from its tooltip; Open is a link whose name keeps the visible word first. Both carry the
 * frame's label, so one frame's control is told from another's. Nothing about how they look changes: design-ui.test.mjs holds that.
 *
 * The sample canvas of the design test (tool/tests/fixtures/design-sample-current/), served by the canvas's own server over
 * tool/app/dist/, in one browser.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { browserSkip, withPort } from "./browser-port.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

test("the shipped canvas page carries the names the source gives", () => {
  const source = readFileSync(path.join(SKILL, "core", "canvas-frame.tsx"), "utf8");
  assert.match(source, /aria-label=\{`\$\{turned \? "Show the redesign" : "Show the original, before the redesign"\}: \$\{screen\.label\}`\}/);
  /* Open's name is made once and given to both of its forms. */
  assert.match(source, /const openName = `Open \$\{flipped \? flipped\.screen\.label : \(name \?\? screen\.label\)\}`;/);
  assert.equal(source.match(/aria-label=\{openName\}/g)?.length, 2, "both forms of Open carry the name");
  const built = readFileSync(path.join(SKILL, "tool", "app", "dist", "canvas.js"), "utf8");
  assert.match(built, /Show the original, before the redesign"\}: \$\{/, "tool/app/dist is rebuilt from the source");
  assert.match(built, /`Open \$\{/);
});

test("the switch and Open are found by role and name on every frame that has them", { skip: browserSkip, timeout: 180_000 }, async () => {
  const { sampleProject, startCanvas } = await import(pathToFileURL(path.join(SKILL, "tool", "design-ref", "current.mjs")).href);
  const { chromium } = await import(pathToFileURL(path.join(SKILL, "tool", "design-ref", "node_modules", "playwright", "index.mjs")).href);
  await withPort(async (port) => {
    const project = sampleProject();
    const server = await startCanvas({ port, project });
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      await page.goto(`${server.base}/design-canvas/sample`);
      await page.waitForSelector("[data-canvas-toolbar]");
      await page.locator("[data-canvas-toolbar] button", { hasText: /^Exploration$/ }).click();
      await page.waitForSelector('[data-canvas-screen="list-cards"] [data-canvas-today]');

      const frame = page.locator('[data-canvas-screen="list-cards"]');
      const label = await frame.locator("[data-canvas-today]").evaluate((button) => button.closest("[data-canvas-screen]")?.querySelector("img")?.getAttribute("alt") ?? "");
      assert.ok(label, "the frame has a label");
      const toggle = page.getByRole("button", { name: `Show the original, before the redesign: ${label}`, exact: true });
      assert.equal(await toggle.count(), 1, "one switch carries this frame's name");
      assert.equal(await page.getByRole("link", { name: `Open ${label}`, exact: true }).count(), 1, "one Open carries this frame's name");

      /* Every switch and every Open on the page has a name of its own kind. */
      const unnamed = await page.evaluate(() => ({
        switches: [...document.querySelectorAll("[data-canvas-today], [data-canvas-today-missing]")].filter((one) => !/^Show the (original, before the redesign|redesign): ./.test(one.getAttribute("aria-label") ?? "")).length,
        opens: [...document.querySelectorAll("[data-canvas-open]")].filter((one) => !/^Open ./.test(one.getAttribute("aria-label") ?? "")).length,
        total: document.querySelectorAll("[data-canvas-open]").length,
      }));
      assert.ok(unnamed.total > 0, "the page draws frames with Open");
      assert.deepEqual({ switches: unnamed.switches, opens: unnamed.opens }, { switches: 0, opens: 0 });

      /* A press by its name works, and the name follows what the switch does next. */
      await toggle.click({ force: true });
      assert.equal(await page.getByRole("button", { name: `Show the redesign: ${label}`, exact: true }).getAttribute("aria-pressed"), "true");
    } finally {
      await browser.close();
      await server.close();
      project.remove();
    }
  });
});
