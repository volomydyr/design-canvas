/**
 * The Design System opens on the device its parts are drawn for: on the canvas's own server, over the design sample. A manifest
 * that names the phone opens on the phone tab with every part there and none on the desktop or the tablet, a fresh tab and a
 * reload kept on the desktop alike; a web app's manifest (no `device`) opens on the desktop with its parts, as before.
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/system-device-tab.test.mjs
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

const PLACE_KEY = "design-canvas:place:design-system";

const where = (page) =>
  page.evaluate(() => ({
    device: document.querySelector('[data-canvas-device][aria-pressed="true"]')?.getAttribute("data-canvas-device") ?? null,
    cards: document.querySelectorAll("[data-canvas-system-card]").length,
    empty: document.querySelector("[data-canvas-empty]") !== null,
  }));

const opened = async (page) => {
  await page.waitForSelector("[data-canvas-toolbar]");
  await page.waitForFunction(() => document.querySelector("[data-canvas-system-card]") || document.querySelector("[data-canvas-empty]"));
  await page.waitForTimeout(1200);
};

/** Each device pressed in turn: what each one holds. */
async function byDevice(page) {
  const seen = {};
  for (const device of ["desktop", "tablet", "phone"]) {
    await page.locator(`[data-canvas-device="${device}"]`).click();
    await page.waitForTimeout(1200);
    seen[device] = await where(page);
  }
  return seen;
}

/** A sample project whose Design System manifest names `device` (none: a web app's). */
function projectWith(device) {
  const project = sampleProject();
  const file = path.join(project.canvasDir, "shots", "_system", "manifest.json");
  const manifest = JSON.parse(readFileSync(file, "utf8"));
  delete manifest.device;
  writeFileSync(file, `${JSON.stringify(device ? { ...manifest, device } : manifest, null, 2)}\n`);
  return project;
}

async function withSystem(device, fn) {
  const project = projectWith(device);
  await withPort(async (port) => {
    const canvas = await startCanvas({ port, project });
    const browser = await chromium.launch();
    try {
      await fn({ browser, url: `${canvas.base}/design-canvas/design-system` });
    } finally {
      await browser.close();
      await canvas.close();
      project.remove();
    }
  });
}

test("a phone app's Design System opens on the phone tab, its parts only there", { skip: browserSkip, timeout: 300_000 }, async () => {
  await withSystem("phone", async ({ browser, url }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.goto(url);
    await opened(page);
    const first = await where(page);
    assert.equal(first.device, "phone", "a fresh tab opens on the phone");
    assert.ok(first.cards > 0 && !first.empty, "the parts are drawn on the phone");

    const seen = await byDevice(page);
    assert.ok(seen.phone.cards > 0 && !seen.phone.empty, "the phone holds the parts");
    for (const other of ["desktop", "tablet"]) assert.ok(seen[other].cards === 0 && seen[other].empty, `the ${other} holds no parts`);

    /* A place kept on the desktop (pressed before a reload, or kept before the manifest named its device): the phone again. */
    await page.locator('[data-canvas-device="desktop"]').click();
    await page.waitForTimeout(1200);
    await page.evaluate((key) => {
      window.dispatchEvent(new Event("pagehide"));
      const kept = JSON.parse(window.sessionStorage.getItem(key) ?? "null");
      if (!kept || kept.device !== "desktop") window.sessionStorage.setItem(key, JSON.stringify({ view: "system", device: "desktop", cx: 0, cy: 0, z: 0.5 }));
    }, PLACE_KEY);
    await page.reload();
    await opened(page);
    const reloaded = await where(page);
    assert.equal(reloaded.device, "phone", "a reload kept on the desktop opens on the phone");
    assert.ok(reloaded.cards > 0 && !reloaded.empty, "with the parts drawn");
    await context.close();
  });
});

test("a web app's Design System stays on the desktop", { skip: browserSkip, timeout: 300_000 }, async () => {
  await withSystem(null, async ({ browser, url }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.goto(url);
    await opened(page);
    const first = await where(page);
    assert.equal(first.device, "desktop", "a fresh tab opens on the desktop");
    assert.ok(first.cards > 0 && !first.empty, "the parts are drawn on the desktop");
    const seen = await byDevice(page);
    assert.ok(seen.desktop.cards > 0, "the desktop holds the parts");
    for (const other of ["tablet", "phone"]) assert.ok(seen[other].cards === 0 && seen[other].empty, `the ${other} holds no parts`);
    await context.close();
  });
});
