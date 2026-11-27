/**
 * The canvas in narrow windows, on the real page and the canvas's own server over the current-schema sample:
 *   - from 700 wide up (tablets in portrait, small laptop windows) the canvas switcher, the top of the canvas and the zoom bar
 *     stay inside the window and never overlap, measured at 1180, 1024, 834, 768, 744, 720 and 700 wide, in the dark and the
 *     light theme, with the sample's short canvas name and with a long one;
 *   - narrower than 700 the canvas is not shown: one centered card says "This screen is too small" over "Design Canvas works on
 *     tablets and laptops", with nothing else to press; widening the window brings the canvas back at once, on the view, the
 *     device and the zoom it had. The same card stands in for the list of all canvases.
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/narrow-windows.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { browserSkip, withPort } from "./browser-port.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const HARNESS = path.join(SKILL, "tool", "design-ref");
const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
const { passRound } = await import(pathToFileURL(path.join(SKILL, "tool", "passed-state.mjs")).href);

const WIDTHS = [1180, 1024, 834, 768, 744, 720, 700];
/** The sample's own short name, and a long one that takes the switcher its widest. */
const NAMES = ["Sample app", "Trip Planner on Desktop"];
const TITLE = "This screen is too small";
const LINE = "Design Canvas works on tablets and laptops";

/** The boxes of the three top bars, and whether any two overlap or one leaves the window. */
const READ_BARS = () => {
  const boxes = ["[data-canvas-switcher] > div", "[data-canvas-toolbar]", "[data-canvas-zoombar]"].map((selector) => {
    const box = document.querySelector(selector)?.getBoundingClientRect();
    return box ? { selector, left: box.left, right: box.right } : null;
  });
  const [left, top, right] = boxes;
  return {
    boxes,
    overlap: Boolean(left && top && top.left < left.right) || Boolean(right && top && top.right > right.left),
    outside: boxes.some((one) => one && (one.left < 0 || one.right > window.innerWidth)),
  };
};

/** What the page shows: the card's words and buttons, and whether the canvas can be seen. */
const READ_PAGE = () => {
  const card = document.querySelector("[data-canvas-too-small]");
  const canvas = document.querySelector("[data-canvas-toolbar], main");
  return {
    card: card ? [...card.querySelectorAll("p")].map((one) => one.textContent.trim()) : null,
    buttons: card ? card.querySelectorAll("button, a").length : 0,
    canvasShown: Boolean(canvas && canvas.checkVisibility({ visibilityProperty: true })),
  };
};

test("narrow windows: nothing overlaps from 700 wide up, and a message stands in below it", { skip: browserSkip, timeout: 600_000 }, async (t) => {
  const { sampleProject, startCanvas } = await import(pathToFileURL(path.join(HARNESS, "current.mjs")).href);
  const { settle } = await import(pathToFileURL(path.join(HARNESS, "render.mjs")).href);
  const project = sampleProject();
  const seen = { widths: {} };
  const flows = path.join(project.canvasDir, "project", "flows.ts");
  const declared = readFileSync(flows, "utf8");
  await withPort(async (port) => {
    const browser = await chromium.launch();
    try {
      for (const name of NAMES) {
        writeFileSync(flows, declared.replace('title: "Sample app",', `title: ${JSON.stringify(name)},`));
        /* A renamed canvas reaches the page once a round of it passes, as the round tools record it (passed-state.mjs). */
        assert.deepEqual(await passRound({ canvasDir: project.canvasDir, slugs: ["sample"], covers: false }), []);
        const named = await startCanvas({ port, project });
        try {
          for (const theme of ["dark", "light"]) {
            const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
            await page.addInitScript((choice) => window.localStorage.setItem("design-canvas:theme", choice), theme);
            await page.goto(`${named.base}/design-canvas/sample`);
            await page.waitForSelector("[data-canvas-handoff]");
            await settle(page);
            assert.equal((await page.locator("[data-canvas-switcher] button").first().textContent()).trim(), name);
            for (const width of WIDTHS) {
              await page.setViewportSize({ width, height: 900 });
              await page.waitForTimeout(500);
              seen.widths[`${name}, ${theme}, ${width}`] = await page.evaluate(READ_BARS);
            }
            await page.close();
          }
        } finally {
          await named.close();
        }
      }
      writeFileSync(flows, declared);
      assert.deepEqual(await passRound({ canvasDir: project.canvasDir, slugs: ["sample"], covers: false }), []);
    } finally {
      await browser.close();
    }
  });
  await withPort(async (port) => {
    const canvas = await startCanvas({ port, project });
    const browser = await chromium.launch();
    try {

      /* Below 700 the card, then wider again the canvas as it was. */
      const page = await browser.newPage({ viewport: { width: 1024, height: 800 } });
      await page.goto(`${canvas.base}/design-canvas/sample`);
      await page.waitForSelector("[data-canvas-handoff]");
      await settle(page);
      await page.locator('[data-canvas-device="phone"]').click();
      await settle(page);
      const before = await page.evaluate(() => ({ device: document.querySelector("[data-canvas-device][aria-pressed='true']")?.getAttribute("data-canvas-device"), camera: window.__devCanvas.read() }));
      await page.setViewportSize({ width: 690, height: 800 });
      await page.waitForTimeout(300);
      seen.narrow = await page.evaluate(READ_PAGE);
      await page.setViewportSize({ width: 1024, height: 800 });
      await page.waitForTimeout(300);
      seen.wide = await page.evaluate(READ_PAGE);
      seen.kept = { before, after: await page.evaluate(() => ({ device: document.querySelector("[data-canvas-device][aria-pressed='true']")?.getAttribute("data-canvas-device"), camera: window.__devCanvas.read() })) };
      await page.close();

      /* The list of all canvases. */
      const list = await browser.newPage({ viewport: { width: 690, height: 800 } });
      await list.goto(`${canvas.base}/design-canvas`);
      await list.waitForSelector("[data-canvas-too-small]");
      seen.list = await list.evaluate(READ_PAGE);
      await list.setViewportSize({ width: 1024, height: 800 });
      await list.waitForTimeout(300);
      seen.listWide = await list.evaluate(READ_PAGE);
      await list.close();
    } finally {
      await browser.close();
      await canvas.close();
      project.remove();
    }
  });

  await t.test("from 700 wide up the switcher, the top and the zoom bar stay in the window and never overlap, dark and light, short and long names", () => {
    assert.equal(Object.keys(seen.widths).length, NAMES.length * 2 * WIDTHS.length);
    const wrong = Object.entries(seen.widths).filter(([, one]) => one.overlap || one.outside);
    assert.deepEqual(wrong.map(([name, one]) => `${name}: ${JSON.stringify(one.boxes)}`), []);
  });

  await t.test("narrower than 700 one card says the screen is too small, with nothing to press, and the canvas is hidden", () => {
    assert.deepEqual(seen.narrow.card, [TITLE, LINE]);
    assert.equal(seen.narrow.buttons, 0);
    assert.equal(seen.narrow.canvasShown, false);
  });

  await t.test("widening the window brings the canvas back at once, on the device and the camera it had", () => {
    assert.equal(seen.wide.card, null);
    assert.equal(seen.wide.canvasShown, true);
    assert.equal(seen.kept.after.device, seen.kept.before.device);
    assert.deepEqual(seen.kept.after.camera, seen.kept.before.camera);
  });

  await t.test("the list of all canvases shows the same card below 700, and the list again when wider", () => {
    assert.deepEqual(seen.list.card, [TITLE, LINE]);
    assert.equal(seen.list.canvasShown, false);
    assert.equal(seen.listWide.card, null);
    assert.equal(seen.listWide.canvasShown, true);
  });
});
