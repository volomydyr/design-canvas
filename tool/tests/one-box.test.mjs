/**
 * Never more than one comment box, and a new comment being written wins: in a real browser, on the lab canvas (lab-canvas.mjs)
 * served by the canvas's own server.
 *   - with a new note's box open, empty or with words, a drag on the same frame, on another frame and on the stage starts no second
 *     outline and opens no second box; a pin pressed opens its comment read-only beside it (never as a second open box) and the
 *     review row's label opens nothing; the words and the focus stay;
 *   - Save, then drawing again, works as before;
 *   - a saved note's box, then another pin: the new box replaces it; words being written in a box (another round after Dismiss)
 *     win over a pin pressed meanwhile, which opens read-only beside them.
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/one-box.test.mjs
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { browserSkip, withPort } from "./browser-port.mjs";
import { buildLabCanvas } from "./lab-canvas.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
const { settle } = await import(pathToFileURL(path.join(SKILL, "tool", "design-ref", "render.mjs")).href);

async function withLab(fn) {
  const out = mkdtempSync(path.join(tmpdir(), "canvas-one-box-"));
  const before = process.env.CANVAS_ANSWERS_FILE;
  try {
    const built = await buildLabCanvas({ out });
    process.env.CANVAS_ANSWERS_FILE = path.join(out, "machine", "answers.json");
    await withPort(async (port) => {
      const { canvasApp, listen } = await import(pathToFileURL(path.join(SKILL, "tool", "server", "app.mjs")).href);
      const app = await canvasApp({ projectRoot: out, recapture: () => null });
      const close = await listen(app.handle, port);
      const browser = await chromium.launch();
      try {
        await fn({ browser, base: `http://127.0.0.1:${port}`, notes: built.listed });
      } finally {
        await browser.close();
        app.stop?.();
        await close();
      }
    });
  } finally {
    if (before === undefined) delete process.env.CANVAS_ANSWERS_FILE;
    else process.env.CANVAS_ANSWERS_FILE = before;
    rmSync(out, { recursive: true, force: true });
  }
}

/** Every box on the page: a new note's, and an open note's (a leaving one is fading out, not open). */
const boxes = (page) => page.evaluate(() => document.querySelectorAll("[data-canvas-draft-box], [data-canvas-pin-open]").length);
const drag = async (page, from, to) => {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(400);
};
/* A point in a frame where the lab puts no note (core of the lab's places: tool/tests/lab-canvas.mjs), so a press there starts an outline. */
const at = (frame, x, y) => ({ x: frame.box.x + frame.box.width * x, y: frame.box.y + frame.box.height * y });
/**
 * A point in `box` (screen pixels) whose element is not inside the open comment box: inside `within` when given (a frame),
 * else on the bare stage (no frame and no canvas chrome under it).
 */
const clearPoint = (page, box, within) =>
  page.evaluate(
    ({ box, within }) => {
      for (const fy of [0.5, 0.3, 0.7, 0.15, 0.85])
        for (const fx of [0.5, 0.3, 0.15, 0.7, 0.85]) {
          const x = box.x + box.width * fx;
          const y = box.y + box.height * fy;
          const under = document.elementFromPoint(x, y);
          if (!under || under.closest("[data-canvas-draft-box]")) continue;
          if (within ? under.closest(within) : !under.closest("[data-canvas-screen], [data-canvas-chrome], [data-canvas-toolbar]")) return { x, y };
        }
      return null;
    },
    { box, within },
  );
const centerOf = async (page, selector) => {
  const box = await page.locator(selector).first().boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, box };
};

test("a new note being written wins: no second outline or box from a drag, a pin or the review row, its words and focus kept", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async ({ browser, base, notes }) => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    await page.goto(`${base}/design-canvas/sample`);
    await page.waitForSelector("[data-canvas-toolbar]");
    await settle(page);
    await page.locator("[data-canvas-toolbar] button", { hasText: "Comment" }).click();
    /* Two frames in view at the opening fit, so a press reaches each. */
    const home = await centerOf(page, '[data-canvas-screen="home"]');
    const other = await centerOf(page, '[data-canvas-screen="welcome"]');
    for (const frame of [home, other]) assert.ok(frame.box.y + frame.box.height < 900 && frame.box.y > 0, "the frame is in view");
    for (const words of ["", "The heading is too close to the list"]) {
      await drag(page, at(home, 0.82, 0.2), at(home, 0.95, 0.35));
      assert.equal(await page.locator("[data-canvas-draft-box]").count(), 1, "a new note's box opens");
      const field = page.locator("[data-canvas-draft-box] textarea");
      if (words) await field.fill(words);
      await field.focus();
      /* Each press lands where the open box does not cover it, found right before the press: the box beside the draft can sit
         over the next frame or the stage, and moves when the view keeps it whole. */
      for (const [where, pointOf] of [
        ["the same frame", async () => ({ x: home.x, y: home.y })],
        ["another frame", () => clearPoint(page, other.box, '[data-canvas-screen="welcome"]')],
        ["the stage", () => clearPoint(page, { x: 0, y: 0, width: 1440, height: 900 }, null)],
      ]) {
        const from = await pointOf();
        assert.ok(from, `a press point on ${where} outside the open box`);
        const to = { x: from.x + 40, y: from.y + 40 };
        await drag(page, from, to);
        assert.equal(await boxes(page), 1, `a drag on ${where} opens no second box`);
        assert.equal(await page.locator("[data-canvas-draft-box]").count(), 1, `the draft stays after a drag on ${where}`);
        assert.equal(await field.inputValue(), words, `its words stay after a drag on ${where}`);
        assert.equal(await page.evaluate(() => document.activeElement?.closest("[data-canvas-draft-box]") !== null), true, `its field keeps the focus after a drag on ${where}`);
      }
      const pin = notes.find((one) => one.canvas === "sample" && one.screenId === "home" && !["removed", "approved"].includes(one.state));
      await page.evaluate((id) => document.querySelector(`[data-canvas-pin="${id}"]`)?.click(), pin.id);
      await page.waitForTimeout(900);
      assert.equal(await boxes(page), 1, "a pin pressed opens no second box over the draft");
      /* The pressed comment opens read-only beside the draft, if its pin was pressable at all. */
      const peeked = await page.evaluate(() => document.querySelector("[data-canvas-peek]")?.getAttribute("data-canvas-peek") ?? null);
      assert.ok(peeked === null || peeked === pin.id, `the pin opened ${peeked} read-only`);
      if (peeked) await page.keyboard.press("Escape");
      const label = page.locator("[data-canvas-review-row] [data-canvas-stepper] button[title='Go to this one']").first();
      if (await label.count()) {
        await label.click();
        await page.waitForTimeout(900);
        assert.equal(await boxes(page), 1, "the review row opens nothing over the draft");
      }
      assert.equal(await field.inputValue(), words);
      if (!words) {
        await page.locator("[data-canvas-draft-box]").getByRole("button", { name: "Cancel" }).click();
        await page.waitForTimeout(400);
        assert.equal(await boxes(page), 0, "Cancel closes it");
      }
    }
    /* Save, then draw again as usual. */
    await page.locator("[data-canvas-draft-box]").getByRole("button", { name: /^(Save|Send)/ }).first().click();
    await page.waitForTimeout(1200);
    assert.equal(await page.locator("[data-canvas-draft-box]").count(), 0, "saved");
    await drag(page, at(other, 0.82, 0.2), at(other, 0.95, 0.35));
    assert.equal(await page.locator("[data-canvas-draft-box]").count(), 1, "a new outline after saving opens its box");
    assert.equal(await boxes(page), 1);
    await page.close();
  });
});

test("one box at a time: another pin replaces an open box; words being written in a box win over a pin", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async ({ browser, base, notes }) => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    await page.goto(`${base}/design-canvas/sample`);
    await page.waitForSelector("[data-canvas-toolbar]");
    await settle(page);
    const drawn = notes.filter((one) => one.canvas === "sample" && one.screenId === "home" && !["removed", "approved"].includes(one.state));
    const press = async (id) => {
      await page.evaluate((one) => document.querySelector(`[data-canvas-pin="${one}"]`)?.click(), id);
      await page.waitForTimeout(1100);
    };
    await press(drawn[0].id);
    assert.equal(await boxes(page), 1);
    await press(drawn[1].id);
    assert.equal(await boxes(page), 1, "the new box replaces the open one");
    /* Another round being written after Dismiss: a pin pressed meanwhile opens nothing. */
    const label = page.locator("[data-canvas-review-row] [data-canvas-stepper] button[title='Go to this one']").first();
    await label.click();
    await page.waitForTimeout(1100);
    for (let guard = 0; guard < 40 && !(await page.locator("[data-canvas-pin-open]").getByRole("button", { name: /^Dismiss$/ }).count()); guard += 1) {
      await page.locator('[data-canvas-review-row] button[aria-label="Next"]').click();
      await page.waitForTimeout(1100);
    }
    await page.locator("[data-canvas-pin-open]").getByRole("button", { name: /^Dismiss$/ }).click();
    const field = page.locator("[data-canvas-pin-open] textarea");
    await field.fill("Still too tight");
    await page.waitForTimeout(200);
    const open = await page.evaluate(() => document.querySelector("[data-canvas-pin-open]")?.getAttribute("data-canvas-pin-open"));
    const elsewhere = notes.find((one) => one.canvas === "sample" && one.id !== open && !["removed", "approved"].includes(one.state));
    await press(elsewhere.id);
    assert.equal(await boxes(page), 1);
    assert.equal(await page.evaluate(() => document.querySelector("[data-canvas-pin-open]")?.getAttribute("data-canvas-pin-open")), open, "the box with words being written stays open");
    assert.equal(await field.inputValue(), "Still too tight");
    const shownHere = await page.evaluate((id) => Boolean(document.querySelector(`[data-canvas-pin="${id}"]`)), elsewhere.id);
    const readOnly = await page.evaluate(() => document.querySelector("[data-canvas-peek]")?.getAttribute("data-canvas-peek") ?? null);
    assert.equal(readOnly, shownHere ? elsewhere.id : null, "the pin pressed opens read-only beside them");
    await page.close();
  });
});
