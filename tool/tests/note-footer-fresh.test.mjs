/**
 * The open note's footer: a button that appears after a press is a fresh button in its resting look. The footer's states (a note
 * under review, an approved one, one waiting for the agent, a draft) each hold their own buttons, so the pressed button's hover
 * look never carries over, fading, onto the button that takes its place.
 *
 * On the sample canvas: a worked note under review, approved and opened again from the review row (its footer only Undo Approve),
 * where Undo Approve brings back Dismiss, Approve and Approve & Next; and the review row, where Mark All Seen on the new screens
 * leaves the comments' Approve All in its place. In the frame right after the press, and again 100 ms later, the button that
 * appeared draws its resting background, ring and color, and it is not the node that was pressed.
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/note-footer-fresh.test.mjs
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

const PIN_BOX = "[data-canvas-pin-open]";
/* The removed screen's box: the note box around its line saying the screen was removed. */
const ROW = "[data-canvas-review]";
const button = (page, words, box = PIN_BOX) => page.locator(`${box} button`, { hasText: new RegExp(`^${words}$`) });

/**
 * Hovers and presses `pressed`, then reads `appears` in the next frame and 100 ms later, and once more after every transition
 * has ended, which is its resting look (the pointer stays where it was, off the new button).
 */
async function pressAndRead(page, pressed, appears, box = PIN_BOX) {
  const target = button(page, pressed, box);
  await target.hover();
  await page.waitForTimeout(400);
  await page.evaluate(
    ({ box, pressed, appears }) => {
      window.__reads = [];
      const find = (words) => [...document.querySelectorAll(`${box} button`)].find((one) => one.textContent.trim() === words);
      find(pressed).setAttribute("data-test-pressed", "");
      const read = (when) => {
        const el = find(appears);
        const style = el ? getComputedStyle(el) : null;
        window.__reads.push({ when, found: Boolean(el), pressedNode: el?.hasAttribute("data-test-pressed") ?? null, background: style?.backgroundColor, shadow: style?.boxShadow, color: style?.color });
      };
      document.addEventListener(
        "click",
        () =>
          requestAnimationFrame(() => {
            read("next frame");
            setTimeout(() => read("100 ms"), 100);
          }),
        { capture: true, once: true },
      );
    },
    { box, pressed, appears },
  );
  await page.mouse.down();
  await page.mouse.up();
  /* The pointer leaves at once, so the button that appeared is judged at rest, not under it. */
  await page.mouse.move(4, 500);
  await page.waitForTimeout(900);
  const reads = await page.evaluate(() => window.__reads);
  const rest = await button(page, appears, box).evaluate((el) => {
    const style = getComputedStyle(el);
    return { background: style.backgroundColor, shadow: style.boxShadow, color: style.color };
  });
  return { reads, rest };
}

test("a footer button that appears after a press is fresh, in its resting look", { skip: browserSkip, timeout: 300_000 }, async (t) => {
  const { sampleProject, startCanvas } = await import(pathToFileURL(path.join(HARNESS, "current.mjs")).href);
  const { settle } = await import(pathToFileURL(path.join(HARNESS, "render.mjs")).href);
  const project = sampleProject();
  const results = {};
  await withPort(async (port) => {
    const canvas = await startCanvas({ port, project });
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
      await page.goto(`${canvas.base}/design-canvas/sample`);
      await page.waitForSelector("[data-canvas-toolbar]");
      await settle(page);
      await page.locator("[data-canvas-toolbar] button", { hasText: /^Grouped Screens$/ }).click();
      await settle(page);
      await page.evaluate(() => window.__devCanvas.goTo("sign-in"));
      await settle(page);
      await page.locator('[data-canvas-pin="c1"]').first().click();
      await button(page, "Approve").click();
      await page.waitForSelector("[data-canvas-pin-leaving]", { state: "detached" });
      await settle(page);
      /* An approved note is drawn only while open: it is opened again from the review row, which stands on it. */
      await page.locator(`${ROW} button[title="Go to this one"]`).click();
      await button(page, "Undo Approve").waitFor();
      await settle(page);
      results.note = await pressAndRead(page, "Undo Approve", "Dismiss");

      /* The review row on the new screens: Mark All Seen leaves the comments, whose Approve All takes its place. */
      await page.evaluate(() => window.__devCanvas.openPin(null));
      await settle(page);
      await page.locator('[data-canvas-review-kind="new"]').click();
      await page.waitForSelector('[data-canvas-review="new"]');
      await settle(page);
      results.row = await pressAndRead(page, "Mark All Seen", "Approve All", ROW);
    } finally {
      await browser.close();
      await canvas.close();
      project.remove();
    }
  });

  for (const [name, where, pressed, appears] of [
    ["note", "an approved note's box", "Undo Approve", "Dismiss"],
    ["row", "the review row", "Mark All Seen", "Approve All"],
  ])
    await t.test(`${where}: ${appears} after ${pressed} is a fresh button, at rest from its first frame`, () => {
      const { reads, rest } = results[name];
      assert.equal(reads.length, 2, `both reads were taken: ${JSON.stringify(reads)}`);
      for (const one of reads) {
        assert.ok(one.found, `${appears} is there ${one.when}`);
        assert.equal(one.pressedNode, false, `${appears} is not the pressed ${pressed} reused`);
        assert.deepEqual({ background: one.background, shadow: one.shadow, color: one.color }, rest, `${appears} ${one.when} draws its resting look`);
      }
    });
});
