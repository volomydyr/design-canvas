/**
 * A phone frame with no picture yet is drawn at the size its picture will have, not as a desktop-shaped box: on a phone canvas
 * that declares no phone size (tool/tests/fixtures/phone-sizes), the box of a frame still waiting for its picture equals, within a
 * pixel, the box the same frame has once its picture exists, for a regular phone frame and for a folded one.
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/phone-sizes-page.test.mjs
 */
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { browserSkip, withPort } from "./browser-port.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const FIXTURE = path.join(SKILL, "tool", "tests", "fixtures", "phone-sizes", "design-canvas");
const PICTURE = path.join(SKILL, "tool", "tests", "fixtures", "design-sample-current", "design-canvas", "shots", "sample", "item-list-phone.webp");
const { sampleProject, startCanvas } = await import(pathToFileURL(path.join(SKILL, "tool", "design-ref", "current.mjs")).href);
const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");

const SIZE = { list: [390, 844], "list-empty": [390, 844], "list-folded": [466, 678], "list-empty-folded": [466, 678] };
/** The pictures the canvas holds: these frames have one, the others are still waiting. */
function pictures(project, ids) {
  const dir = path.join(project.canvasDir, "shots", "sizes");
  mkdirSync(dir, { recursive: true });
  const shots = ids.map((id) => {
    copyFileSync(PICTURE, path.join(dir, `${id}.webp`));
    const [w, h] = SIZE[id];
    return { screenId: id, url: `http://localhost:4100/${id}`, file: `design-canvas/shots/sizes/${id}.webp`, w, h, bytes: 1, capturedAt: "2026-01-05T10:00:00.000Z", claims: [], stable: true, tries: 1, hash: `lab-${id}`, ...(id.endsWith("folded") ? { fold: "folded" } : {}) };
  });
  writeFileSync(path.join(dir, "manifest.json"), `${JSON.stringify({ contract: 1, capturedAt: "2026-01-05T10:00:00.000Z", viewport: { w: 1440, h: 900 }, shots }, null, 2)}\n`);
}
/** Each frame's box on the canvas, in the canvas's own units. */
async function boxes(page, base) {
  await page.goto(`${base}/design-canvas/sizes`);
  await page.waitForSelector("figure[data-canvas-screen]");
  await page.waitForTimeout(800);
  return page.evaluate(() =>
    Object.fromEntries([...document.querySelectorAll("figure[data-canvas-screen]")].map((one) => [one.getAttribute("data-canvas-screen"), [parseFloat(one.style.width), parseFloat(one.style.height)]])),
  );
}

test("a phone frame without its picture takes the box it will have once the picture lands", { skip: browserSkip, timeout: 300_000 }, async () => {
  await withPort(async (port) => {
    const project = sampleProject({ fixture: FIXTURE, extras: true });
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      const runs = [];
      for (const ids of [["list", "list-folded"], ["list", "list-empty", "list-folded", "list-empty-folded"]]) {
        pictures(project, ids);
        const canvas = await startCanvas({ port, project });
        try {
          runs.push(await boxes(page, canvas.base));
        } finally {
          await canvas.close();
        }
      }
      const [waiting, landed] = runs;
      for (const id of ["list-empty", "list-empty-folded"]) {
        assert.ok(Math.abs(waiting[id][0] - landed[id][0]) <= 1 && Math.abs(waiting[id][1] - landed[id][1]) <= 1, `${id}: ${waiting[id]} before its picture, ${landed[id]} after`);
        assert.ok(waiting[id][1] > waiting[id][0], `${id} is a portrait box before its picture: ${waiting[id]}`);
      }
    } finally {
      await browser.close().catch(() => undefined);
      project.remove();
    }
  });
});
