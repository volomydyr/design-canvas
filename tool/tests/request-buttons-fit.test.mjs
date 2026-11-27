/**
 * A request's two buttons (Add Original or a view's own request, and Copy) are never cut off: inside a frame with no original
 * they sit side by side where they fit and stack, centered, Add Original above Copy, where they do not (a phone frame), at any
 * zoom; the empty view's card does the same in a narrow window. Every button stays inside the box that holds it.
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/request-buttons-fit.test.mjs
 */
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { browserSkip, withPort } from "./browser-port.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const { sampleProject, startCanvas } = await import(pathToFileURL(path.join(SKILL, "tool", "design-ref", "current.mjs")).href);
const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");

/** The sample with one tablet frame more, drawn on a list picture: the three device widths a note is drawn in. */
function withTablet(project) {
  const flows = path.join(project.canvasDir, "project", "flows.ts");
  const source = readFileSync(flows, "utf8")
    .replace("devices: { phone: { w: 390, h: 844 } },", "devices: { phone: { w: 390, h: 844 }, tablet: { w: 834, h: 1112 } },")
    .replace(
      '          id: "item-list-phone",',
      '          id: "item-list-tablet",\n          label: "Items",\n          route: "/items",\n          kind: "Lists",\n          device: "tablet",\n          expect: ["Items"],\n        },\n        {\n          id: "item-list-phone",',
    );
  writeFileSync(flows, source);
  const shots = path.join(project.canvasDir, "shots", "sample");
  copyFileSync(path.join(shots, "item-list.webp"), path.join(shots, "item-list-tablet.webp"));
  const file = path.join(shots, "manifest.json");
  const manifest = JSON.parse(readFileSync(file, "utf8"));
  const list = manifest.shots.find((shot) => shot.screenId === "item-list");
  manifest.shots.push({ ...list, screenId: "item-list-tablet", file: "item-list-tablet.webp", w: 834, h: 1112, hash: "tablet0000000000" });
  writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
}

/** The boxes of a frame's note and its two buttons, after its original switch was pressed. */
async function noteOf(page, id, land = true) {
  if (land) {
    await page.evaluate((one) => window.__devCanvas.goTo(one), id);
    await page.waitForTimeout(600);
  }
  const frame = page.locator(`figure[data-canvas-screen="${id}"]`).first();
  await frame.locator("[data-canvas-today-missing]").click();
  await page.waitForSelector(`figure[data-canvas-screen="${id}"] [data-canvas-no-original] [data-canvas-request] button`);
  const note = await frame.locator("[data-canvas-no-original]").boundingBox();
  const [first, second] = await Promise.all((await frame.locator("[data-canvas-no-original] [data-canvas-request] button").all()).map((one) => one.boundingBox()));
  const words = await frame.locator("[data-canvas-no-original] [data-canvas-request] button").allTextContents();
  return { note, first, second, words };
}

const inside = (box, outer) => box.x >= outer.x - 0.5 && box.y >= outer.y - 0.5 && box.x + box.width <= outer.x + outer.width + 0.5 && box.y + box.height <= outer.y + outer.height + 0.5;
const center = (box) => box.x + box.width / 2;

test("a request's two buttons stack where they do not fit, and are never cut off", { skip: browserSkip, timeout: 300_000 }, async () => {
  const project = sampleProject();
  withTablet(project);
  await withPort(async (port) => {
    const canvas = await startCanvas({ port, project });
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      await page.goto(`${canvas.base}/design-canvas/sample`);
      await page.waitForSelector("[data-canvas-toolbar]");
      await page.waitForTimeout(1500);

      for (const [device, id, stacked] of [["phone", "item-list-phone", true], ["tablet", "item-list-tablet", false], ["desktop", "welcome", false]]) {
        await page.evaluate((one) => window.__devCanvas.setDevice(one), device);
        await page.waitForTimeout(700);
        for (const zoom of [1, 0.2]) {
          if (zoom !== 1) {
            await page.evaluate(() => window.__devCanvas.fit());
            await page.waitForTimeout(500);
          }
          const { note, first, second, words } = await noteOf(page, id, zoom === 1);
          const where = `${device} frame${zoom !== 1 ? ", fitted" : ""}`;
          assert.deepEqual(words.map((one) => one.trim()), ["Add Original", "Copy"], where);
          assert.ok(inside(first, note) && inside(second, note), `${where}: every button inside the note's box`);
          if (stacked) {
            assert.ok(second.y >= first.y + first.height - 0.5, `${where}: Copy under Add Original`);
            assert.ok(Math.abs(center(first) - center(second)) < 1.5 && Math.abs(center(first) - center(note)) < 1.5, `${where}: both centered`);
          } else assert.ok(Math.abs(first.y - second.y) < 0.5 && second.x > first.x + first.width, `${where}: side by side`);
          /* Back to the redesign, so the next press shows the note again. */
          await page.locator(`figure[data-canvas-screen="${id}"] [data-canvas-today-missing]`).first().click();
          await page.waitForTimeout(300);
        }
      }

      /* An empty view's card in a narrow window: the tablet of a canvas with no tablet screens (the plain sample's). */
      await browser.close();
      await canvas.close();
      const plain = sampleProject();
      const again = await startCanvas({ port, project: plain });
      const other = await chromium.launch();
      try {
        /* A wait listening on the canvas, so the card offers both of its buttons (with none it offers Copy Prompt alone). */
        const rounds = path.join(plain.canvasDir, "rounds", "sample");
        mkdirSync(rounds, { recursive: true });
        writeFileSync(path.join(rounds, `listening-${process.pid}.json`), `${JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() })}\n`);
        /* The narrowest window the canvas draws in (`NARROWEST` in tool/canvas-page.tsx). */
        const narrow = await other.newPage({ viewport: { width: 700, height: 760 } });
        await narrow.goto(`${again.base}/design-canvas/sample`);
        await narrow.waitForSelector("[data-canvas-toolbar]");
        await narrow.waitForTimeout(1500);
        await narrow.evaluate(() => window.__devCanvas.setDevice("tablet"));
        await narrow.waitForSelector("[data-canvas-empty] [data-canvas-request] button");
        const card = await narrow.locator("[data-canvas-empty] > div").boundingBox();
        const buttons = await Promise.all((await narrow.locator("[data-canvas-empty] [data-canvas-request] button").all()).map((one) => one.boundingBox()));
        assert.equal(buttons.length, 2);
        for (const box of buttons) {
          assert.ok(inside(box, card), "the card's buttons inside the card");
          assert.ok(box.x >= 0 && box.x + box.width <= 700, "and inside the window");
        }
      } finally {
        await other.close();
        await again.close();
        plain.remove();
      }
    } finally {
      await browser.close().catch(() => undefined);
      await canvas.close().catch(() => undefined);
      project.remove();
    }
  });
});
