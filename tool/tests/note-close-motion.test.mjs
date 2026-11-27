/**
 * A note's box closes with its exit motion whichever way it is closed: the X in its corner plays the same fade as Escape. On the
 * sample canvas, for a note waiting for the agent (red) and for an approved note while the review of the comments runs (grey, its
 * footer only Undo Approve, opened again from the review row after Approve), the box is pressed closed by its X and, in a fresh page, by Escape: partway through the motion the
 * box is still in the document at an opacity strictly between 0 and 1, and once the motion is over it is gone. A worked note's box
 * closed by Approve, which hides the approved note's pin and outline in the same moment, plays the same exit.
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/note-close-motion.test.mjs
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { browserSkip, withPort } from "./browser-port.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const HARNESS = path.join(SKILL, "tool", "design-ref");
const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");

const BOX = "[data-canvas-pin-open]";
const call = (page, fn, ...args) => page.evaluate(([fn, args]) => window.__devCanvas[fn](...args), [fn, args]);

/** Opens a note by its pin, on its frame up close. */
async function openPin(page, settle, screen, id) {
  await page.locator("[data-canvas-toolbar] button", { hasText: /^Grouped Screens$/ }).click();
  await settle();
  await call(page, "goTo", screen);
  await settle();
  await page.locator(`[data-canvas-pin="${id}"]`).first().click();
  await page.waitForSelector(`${BOX}[data-canvas-pin-open="${id}"]`);
  await settle();
}

const STATES = {
  "a note waiting for the agent": async (page, settle) => openPin(page, settle, "home", "c4"),
  "a worked note under review": async (page, settle) => openPin(page, settle, "sign-in", "c1"),
  "an approved note while the review runs": async (page, settle) => {
    /* Approve closes the box; the approved note is opened again by its pin, as the reviewer does. */
    await openPin(page, settle, "sign-in", "c1");
    await page.locator(`${BOX} button`, { hasText: /^Approve$/ }).click();
    await page.waitForSelector("[data-canvas-pin-leaving]", { state: "detached" });
    await settle();
    await page.locator("[data-canvas-review] button[title='Go to this one']").click();
    await page.locator(`${BOX} button`, { hasText: /^Undo Approve$/ }).waitFor();
    await settle();
  },
};
const WAYS = {
  "its X": async (page) => page.locator(`${BOX} button[aria-label='Close']`).first().click(),
  Escape: async (page) => page.keyboard.press("Escape"),
  /* Approve closes the box and hides the approved note's pin and outline in the same moment. */
  Approve: async (page) => page.locator(`${BOX} button`, { hasText: /^Approve$/ }).click(),
};
/** The ways each state is closed: Approve only where the box offers it. */
const WAYS_OF = { "a worked note under review": ["Approve"] };

/** Marks the open box, closes it, and samples the marked box every frame for 400 ms. */
async function closeAndSample(page, way) {
  await page.evaluate(() => {
    document.querySelector("[data-canvas-pin-open] [data-canvas-note-surface]").setAttribute("data-test-closing", "");
    window.__samples = [];
    const tick = (start) => () => {
      const el = document.querySelector("[data-test-closing]");
      window.__samples.push({ t: performance.now() - start, here: Boolean(el?.isConnected), opacity: el ? Number(getComputedStyle(el).opacity) : null });
      if (performance.now() - start < 400) requestAnimationFrame(tick(start));
    };
    const begin = () => requestAnimationFrame(tick(performance.now()));
    document.addEventListener("click", begin, { capture: true, once: true });
    document.addEventListener("keydown", begin, { capture: true, once: true });
  });
  await WAYS[way](page);
  await page.waitForTimeout(700);
  return page.evaluate(() => window.__samples);
}

test("a note's box fades out when its X closes it, as when Escape does", { skip: browserSkip, timeout: 300_000 }, async (t) => {
  const { sampleProject, startCanvas } = await import(pathToFileURL(path.join(HARNESS, "current.mjs")).href);
  const { settle } = await import(pathToFileURL(path.join(HARNESS, "render.mjs")).href);
  const project = sampleProject();
  const runs = [];
  await withPort(async (port) => {
    const canvas = await startCanvas({ port, project });
    const browser = await chromium.launch();
    try {
      for (const [state, open] of Object.entries(STATES))
        for (const way of WAYS_OF[state] ?? ["its X", "Escape"]) {
          project.resetComments();
          const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
          await page.goto(`${canvas.base}/design-canvas/sample`);
          await page.waitForSelector("[data-canvas-toolbar]");
          await settle(page);
          await open(page, () => settle(page));
          runs.push({ state, way, samples: await closeAndSample(page, way) });
          await page.close();
        }
    } finally {
      await browser.close();
      await canvas.close();
      project.remove();
    }
  });

  for (const { state, way, samples } of runs)
    await t.test(`${state}, closed by ${way}: fades, then is gone`, () => {
      assert.ok(samples.length > 3, `sampled the close: ${JSON.stringify(samples)}`);
      const partway = samples.filter((one) => one.here && one.opacity > 0 && one.opacity < 1);
      assert.ok(partway.length > 0, `partway through, the box is still there and fading: ${JSON.stringify(samples.map((one) => [Math.round(one.t), one.here, one.opacity]))}`);
      assert.equal(samples[samples.length - 1].here, false, "once the motion is over the box is gone");
    });
});
