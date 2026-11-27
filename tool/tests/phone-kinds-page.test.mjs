/**
 * The canvas page on a phone tab that holds three kinds of phone (tool/tests/fixtures/phone-kinds): every frame is named
 * "<device or variant>: <screen>" from what the canvas declares, whatever words its label used, and each state's versions sit
 * together in one order (the regular phone, then folded, then unfolded). A canvas with one kind of phone keeps its names.
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/phone-kinds-page.test.mjs
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { browserSkip, withPort } from "./browser-port.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const FIXTURE = path.join(SKILL, "tool", "tests", "fixtures", "phone-kinds", "design-canvas");
const { sampleProject, startCanvas } = await import(pathToFileURL(path.join(SKILL, "tool", "design-ref", "current.mjs")).href);
const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
const { passRound } = await import(pathToFileURL(path.join(SKILL, "tool", "passed-state.mjs")).href);

/** Each drawn frame's id and the name under it, in the section's order. */
async function framesOf(page, slug) {
  await page.goto(`${page.base}/design-canvas/${slug}`);
  await page.waitForSelector("[data-canvas-group]");
  await page.waitForTimeout(800);
  const groups = await page.evaluate(() => window.__devCanvas.groups());
  const out = [];
  for (const id of groups.flatMap((group) => group.screens)) {
    const name = await page.locator(`figure[data-canvas-screen="${id}"] span.font-semibold`).first().textContent();
    out.push([id, name.trim()]);
  }
  return out;
}

test("a phone tab with three kinds of phone names each frame by its kind, in one order; one kind of phone keeps its names", { skip: browserSkip, timeout: 300_000 }, async () => {
  await withPort(async (port) => {
    const project = sampleProject({ fixture: FIXTURE, extras: true });
    /* The fixture has no pictures, so no round of it is adopted: its canvases are recorded as passed, as a round's tool records
       them, or the page leaves them out (passed-state.mjs). */
    assert.deepEqual(await passRound({ canvasDir: project.canvasDir, slugs: ["kinds", "one-phone"], covers: false }), []);
    const canvas = await startCanvas({ port, project });
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      page.base = canvas.base;
      assert.deepEqual(await framesOf(page, "kinds"), [
        ["orders-phone", "Pocket 12: Orders"],
        ["orders-folded", "Fold One Folded: Orders"],
        ["orders", "Fold One Unfolded: Orders"],
        ["orders-empty-phone", "Pocket 12: Orders empty"],
        ["orders-empty-folded", "Fold One Folded: Orders empty"],
        ["orders-empty", "Fold One Unfolded: Orders empty"],
      ]);
      assert.deepEqual(await framesOf(page, "one-phone"), [
        ["one-orders", "Orders"],
        ["one-orders-empty", "Orders empty"],
      ]);
    } finally {
      await browser.close().catch(() => undefined);
      await canvas.close().catch(() => undefined);
      project.remove();
    }
  });
});
