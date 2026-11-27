/**
 * The Cleanup tab's controls take presses on every kind of item: "Where It's Used" opens the screens it is seen on, "Fix It" files
 * the item's answer for Claude (its button turns pressed and the review file records it), and "Keep As Is" marks it kept, after
 * which the tab's count of items left drops by one. Nothing drawn on the item (its comment layer) may sit over these buttons.
 *
 *   DESIGN_REF_PORT=<a free port> node --test tool/tests/cleanup-controls.test.mjs
 *
 * The sample canvas of the design test (tool/tests/fixtures/design-sample-current/), with a Cleanup file of one item of each kind,
 * served by the canvas's own server over tool/app/dist/.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { browserSkip, withPort } from "./browser-port.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const picture = (cell, caption) => ({ src: `_system/button/${cell.replace(/\//g, "--")}.png`, w: 120, h: 40, caption, set: "button", cell, hash: "x" });
const ITEMS = [
  {
    id: "copies-a",
    kind: "copies",
    title: "3 buttons drawn by hand",
    suggestion: "Use Button for them",
    pictures: [picture("states/primary/rest", "Home")],
    screens: [{ canvas: "sample", screenId: "home", boxes: [{ x: 40, y: 40, w: 120, h: 40 }, { x: 200, y: 40, w: 120, h: 40 }] }],
    files: [],
  },
  { id: "alike-a", kind: "alike", title: "Button and Icon Button look alike", suggestion: "Merge them", pictures: [picture("states/primary/rest", "Button"), picture("states/secondary/rest", "Icon Button")], screens: [], files: [] },
  { id: "names-a", kind: "names", title: "Two files named Button", suggestion: "Rename one", pictures: [picture("states/secondary/rest", "Button")], screens: [], files: [] },
  { id: "unused-a", kind: "unused", title: "Nothing uses Secondary", suggestion: "Remove it", pictures: [picture("states/secondary/hover", "Secondary")], screens: [], files: [] },
];

test("Where It's Used, Fix It and Keep As Is work on every kind of Cleanup item", { skip: browserSkip, timeout: 300_000 }, async () => {
  const { sampleProject, startCanvas } = await import(pathToFileURL(path.join(SKILL, "tool", "design-ref", "current.mjs")).href);
  const { chromium } = await import(pathToFileURL(path.join(SKILL, "tool", "design-ref", "node_modules", "playwright", "index.mjs")).href);
  await withPort(async (port) => {
    const project = sampleProject();
    const canvasDir = path.join(project.root, "design-canvas");
    mkdirSync(path.join(canvasDir, "generated"), { recursive: true });
    writeFileSync(path.join(canvasDir, "generated", "cleanup.json"), JSON.stringify({ builtAt: "2026-11-27T00:00:00.000Z", items: ITEMS }));
    const server = await startCanvas({ port, project });
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
      await page.goto(`${server.base}/design-canvas/design-system`);
      await page.waitForSelector("[data-canvas-toolbar]", { state: "attached" });
      const tab = page.locator("[data-canvas-toolbar] button[aria-pressed]", { hasText: /^Cleanup/ }).first();
      await tab.click();
      await page.waitForSelector("[data-canvas-cleanup-item]", { state: "attached" });
      const left = async () => Number(/\((\d+) left\)/.exec(await tab.innerText())?.[1] ?? 0);
      assert.equal(await left(), ITEMS.length);
      for (const [at, item] of ITEMS.entries()) {
        await page.evaluate((id) => window.__devCanvas?.goTo(`cleanup:${id}`), item.id);
        await page.waitForTimeout(800);
        const card = page.locator(`[data-canvas-cleanup-item="${item.id}"]`);
        /* Where It's Used, on an item some screen shows: pressed, the screens open large. */
        const uses = card.locator("[data-canvas-part-uses]");
        if (await uses.count()) {
          await uses.click();
          await page.waitForSelector("[data-canvas-evidence-large]", { timeout: 5000 });
          await page.keyboard.press("Escape");
          await page.waitForSelector("[data-canvas-evidence-large]", { state: "detached" });
        } else assert.ok(item.kind !== "copies" && item.kind !== "alike", `${item.kind}: an item seen on a screen offers Where It's Used`);
        /* Fix It: pressed, and filed for Claude in the review file. */
        await card.locator('[data-canvas-verdict="like"]').click();
        await page.waitForFunction((id) => document.querySelector(`[data-canvas-cleanup-item="${id}"] [data-canvas-verdict="like"]`)?.getAttribute("aria-pressed") === "true", item.id);
        await page.waitForTimeout(400);
        const filed = JSON.parse(readFileSync(path.join(canvasDir, "comments", "design-system.json"), "utf8")).comments;
        assert.ok(filed.some((one) => one.screenId === `cleanup:${item.id}`), `${item.kind}: Fix It is filed`);
        assert.equal(await left(), ITEMS.length - at, `${item.kind}: Fix It keeps the item counted`);
        /* Keep As Is: pressed, and the count of items left drops by one. */
        await card.locator('[data-canvas-verdict="dislike"]').click();
        await page.waitForFunction((id) => document.querySelector(`[data-canvas-cleanup-item="${id}"] [data-canvas-verdict="dislike"]`)?.getAttribute("aria-pressed") === "true", item.id);
        assert.equal(await left(), ITEMS.length - at - 1, `${item.kind}: Keep As Is takes it off the count`);
      }
    } finally {
      await browser.close();
      await server.close();
      project.remove();
    }
  });
});
