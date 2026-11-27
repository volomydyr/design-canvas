/**
 * Opening a note lands the view on its screen and shows its box whole (core/note-landing.ts), in a real browser, on the lab canvas
 * (lab-canvas.mjs) served by the canvas's own server:
 *   - a note at the top, the middle, low and at the very bottom of a desktop screen, on a phone and a tablet frame: the screen,
 *     its picture and the room kept for its name, is centered in the free rectangle (the window less the top bars and the review
 *     row) within a pixel on both axes, and the open box lies whole inside the free rectangle;
 *   - the same with no review row, and in a narrow window;
 *   - a note on a long page: shown at reading size, the outlined area and the box in the free rectangle;
 *   - a second press on another note of a screen in view, then on the first again, lands where the first press did.
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/open-pin-landing.test.mjs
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

/** Room kept above a frame for its name on Grouped Screens (canvas-view.tsx `CAPTION_ROOM`, `PHONE_CAPTION_ROOM`). */
const CAPTION = { desktop: 90, tablet: 90, phone: 160 };
const READ_ZOOM_MAX = 1.25;
const MARGIN = 24;

/** Serves a lab canvas and opens one browser on it. */
async function withLab({ reviewing = true } = {}, fn) {
  const out = mkdtempSync(path.join(tmpdir(), "canvas-open-pin-"));
  const before = process.env.CANVAS_ANSWERS_FILE;
  try {
    const built = await buildLabCanvas({ out, reviewing });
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

/**
 * What the page is doing when its top or its row does not show: whether it answers at all (a page caught in a loop does not), the
 * window, the too-small screen, the top bar's fold and box, and the errors and console errors seen so far.
 */
async function pageState(page, errors) {
  const read = page
    .evaluate(() => {
      const top = document.querySelector("[data-canvas-toolbar]");
      const box = top?.getBoundingClientRect();
      const style = top ? getComputedStyle(top) : null;
      return {
        width: window.innerWidth,
        tooSmall: Boolean(document.querySelector("[data-canvas-too-small]")),
        toolbars: document.querySelectorAll("[data-canvas-toolbar]").length,
        fold: top?.getAttribute("data-canvas-fold") ?? null,
        box: box ? [Math.round(box.left), Math.round(box.top), Math.round(box.width), Math.round(box.height)] : null,
        hidden: style ? `${style.visibility} ${style.opacity} ${style.display}` : null,
        row: Boolean(document.querySelector("[data-canvas-review-row]")),
        text: document.body.innerText.slice(0, 160),
      };
    })
    .catch((error) => ({ error: error.message.split("\n")[0] }));
  const state = await Promise.race([read, new Promise((done) => setTimeout(() => done({ answers: false }), 5000))]);
  return JSON.stringify({ ...state, errors });
}

/** A fresh page on the sample canvas's Grouped Screens, on `device`. */
async function open(browser, base, { width = 1440, height = 900, device = "desktop" } = {}) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => message.type() === "error" && errors.push(`console: ${message.text().slice(0, 200)}`));
  await page.goto(`${base}/design-canvas/sample`);
  await page.waitForSelector("[data-canvas-toolbar]").catch(async (error) => {
    throw new Error(`${error.message.split("\n")[0]} (window ${width} wide; the page: ${await pageState(page, errors)})`);
  });
  await settle(page);
  if (device !== "desktop") {
    /* A failure names the window and any error the page threw, so a page that stopped drawing is told apart from a slow one. */
    await page
      .locator(`[data-canvas-device="${device}"]`)
      .click({ timeout: 15_000 })
      .catch((error) => {
        throw new Error(`${error.message} (window ${width} wide; page errors: ${JSON.stringify(errors)})`);
      });
    await settle(page);
  }
  return page;
}

/** Presses a note's pin and waits for its box to open and the view to rest. */
async function press(page, id) {
  await page.evaluate((one) => document.querySelector(`[data-canvas-pin="${one}"]`)?.click(), id);
  await page.waitForSelector(`[data-canvas-pin-open="${id}"]`, { timeout: 10_000 });
  await settle(page);
}

/** What is on screen after a landing: the free rectangle, the frame with its name's room, the region, the box, the camera. */
const measure = (page, id, device) =>
  page.evaluate(
    ({ id, caption }) => {
      const r = (el) => {
        const b = el.getBoundingClientRect();
        return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, w: b.width, h: b.height };
      };
      const box = document.querySelector(`[data-canvas-pin-open="${id}"]`);
      const picture = r(box.offsetParent);
      const camera = window.__devCanvas.read();
      const bars = [...document.querySelectorAll("[data-canvas-toolbar], [data-canvas-zoombar]")].map(r).filter((one) => one.h > 0);
      const row = document.querySelector("[data-canvas-review-row]");
      const rowBox = row ? r(row) : null;
      const free = {
        left: 0,
        top: Math.max(0, ...bars.map((one) => one.bottom)),
        right: window.innerWidth,
        bottom: rowBox && rowBox.h > 0 ? rowBox.top : window.innerHeight,
      };
      /* The outline sits in the clip drawn just before its pin (`data-canvas-outline-clip`). */
      const outline = document.querySelector(`[data-canvas-pin="${id}"]`)?.previousElementSibling?.querySelector("[data-canvas-outline-tone]") ?? null;
      return {
        free,
        frame: { ...picture, top: picture.top - caption * camera.z },
        picture,
        box: r(box),
        region: outline ? r(outline) : null,
        camera,
      };
    },
    { id, caption: CAPTION[device] },
  );

const near = (a, b, tolerance, what) => assert.ok(Math.abs(a - b) <= tolerance, `${what}: ${a.toFixed(2)} is not within ${tolerance} of ${b.toFixed(2)}`);
const within = (inner, outer, what) => {
  const slack = 0.5;
  assert.ok(
    inner.left >= outer.left - slack && inner.top >= outer.top - slack && inner.right <= outer.right + slack && inner.bottom <= outer.bottom + slack,
    `${what}: ${JSON.stringify(inner)} is not inside ${JSON.stringify(outer)}`,
  );
};
/** Reading size for the frame in the free rectangle (core/note-landing.ts `readingZoom`). */
const readingZoom = (at) => Math.min((at.free.right - at.free.left - MARGIN * 2) / (at.picture.w / at.camera.z), READ_ZOOM_MAX);
/**
 * Landed as the rule says: the screen whole and centered in the free rectangle with the box whole in it; or, when that would be
 * too small to read (`READ_SHARE`), at reading size, centered across, with the outlined area's top and the box in view.
 */
const landed = (at, what) => {
  near((at.frame.left + at.frame.right) / 2, (at.free.left + at.free.right) / 2, 1, `${what}: the frame across`);
  within(at.box, at.free, `${what}: the box`);
  if (Math.abs(at.camera.z - readingZoom(at)) < 0.001 && (at.frame.top < at.free.top || at.frame.bottom > at.free.bottom || Math.abs((at.frame.top + at.frame.bottom) / 2 - (at.free.top + at.free.bottom) / 2) > 1)) {
    if (at.region) within({ ...at.region, bottom: Math.min(at.region.bottom, at.region.top + 1) }, at.free, `${what}: the area's top, at reading size`);
    return "reading";
  }
  near((at.frame.top + at.frame.bottom) / 2, (at.free.top + at.free.bottom) / 2, 1, `${what}: the frame down`);
  within(at.frame, at.free, `${what}: the frame`);
  return "whole";
};
const landedWhole = (at, what) => assert.equal(landed(at, what), "whole", `${what}: shown whole`);

/** The lab's notes to press: one per place on a frame, drawn as a pin on Grouped Screens. */
/* An approved note is not drawn until it is opened from the row, so it has no pin to press. */
const pressable = (one) => one.canvas === "sample" && !["removed", "approved"].includes(one.state);
const pick = (notes, screenId, place) => notes.find((one) => pressable(one) && one.screenId === screenId && one.place === place);

test("a pressed note lands its screen centered in the free rectangle with its box whole, desktop, phone and tablet, normal and narrow", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab({}, async ({ browser, base, notes }) => {
    const cases = [];
    for (const place of ["top", "middle", "low", "bottom"]) {
      const desktop = notes.find((one) => pressable(one) && one.place === place && !["item-list-phone", "home-phone", "item-list-tablet", "item-history", "list-cards", "list-compact"].includes(one.screenId));
      if (desktop) cases.push({ note: desktop, device: "desktop" });
    }
    for (const screenId of ["item-list-phone", "home-phone"]) for (const one of notes.filter((n) => n.screenId === screenId && pressable(n))) cases.push({ note: one, device: "phone" });
    for (const one of notes.filter((n) => n.screenId === "item-list-tablet" && pressable(n))) cases.push({ note: one, device: "tablet" });
    assert.ok(cases.some((one) => one.note.place === "bottom"), "the lab has a note at the very bottom of a screen");
    const seen = [];
    for (const width of [1440, 760]) {
      for (const { note, device } of cases) {
        const page = await open(browser, base, { width, device });
        await press(page, note.id);
        const how = landed(await measure(page, note.id, device), `${note.id} (${note.screenId}, ${note.place}, ${device}, ${width} wide)`);
        seen.push(`${note.id} ${note.place} ${device} ${width}: ${how}`);
        await page.close();
      }
    }
    /* A note at the top or the middle of a desktop screen always shows the screen whole. */
    for (const line of seen) if (/ (top|middle) desktop /.test(line)) assert.match(line, /whole$/, line);
  });
});

test("the same with no review row, where the free rectangle reaches the window's bottom", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab({ reviewing: false }, async ({ browser, base, notes }) => {
    const page = await open(browser, base);
    assert.equal(await page.locator("[data-canvas-review-row]").count(), 0, "no note waits for review, so no review row shows");
    for (const place of ["top", "middle", "low", "bottom"]) {
      const note = notes.find((one) => pressable(one) && one.place === place && ["home", "item-list", "sign-in", "welcome", "item-edit", "sign-in-error", "item-list-empty"].includes(one.screenId));
      if (!note) continue;
      await press(page, note.id);
      const at = await measure(page, note.id, "desktop");
      near(at.free.bottom, 900, 0.5, "the free rectangle's bottom");
      landed(at, `${note.id} (${note.place})`);
    }
    await page.close();
  });
});

test("a note on a long page is shown at reading size with its area and box in view", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab({}, async ({ browser, base, notes }) => {
    const long = notes.filter((one) => one.screenId === "item-history" && pressable(one));
    assert.ok(long.length > 0, "the lab has notes on its long page");
    for (const width of [1440, 760]) {
      for (const note of long) {
        const page = await open(browser, base, { width });
        await press(page, note.id);
        const at = await measure(page, note.id, "desktop");
        const worldWidth = at.picture.w / at.camera.z;
        const reading = Math.min((at.free.right - at.free.left - MARGIN * 2) / worldWidth, READ_ZOOM_MAX);
        near(at.camera.z, reading, 0.001, `${note.id}: the zoom is reading size`);
        near((at.frame.left + at.frame.right) / 2, (at.free.left + at.free.right) / 2, 1, `${note.id}: centered across`);
        within(at.box, at.free, `${note.id}: the box`);
        if (at.region) within({ ...at.region, bottom: Math.min(at.region.bottom, at.region.top + 1) }, at.free, `${note.id}: the area's top`);
        await page.close();
      }
    }
  });
});

test("every press on a pin lands at the same place, also on a screen already in view", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab({}, async ({ browser, base, notes }) => {
    const first = pick(notes, "item-list", "top") ?? pick(notes, "home", "top");
    const second = notes.find((one) => pressable(one) && one.screenId === first.screenId && one.id !== first.id);
    assert.ok(first && second, "two notes on one screen");
    const page = await open(browser, base);
    await press(page, first.id);
    const once = (await measure(page, first.id, "desktop")).camera;
    await press(page, second.id);
    landed(await measure(page, second.id, "desktop"), `${second.id}, pressed with its screen in view`);
    await press(page, first.id);
    const again = (await measure(page, first.id, "desktop")).camera;
    near(again.x, once.x, 1, "across");
    near(again.y, once.y, 1, "down");
    near(again.z, once.z, 0.0005, "the zoom");
    /* Pressing the open pin closes it and leaves the view where it is. */
    await page.evaluate((one) => document.querySelector(`[data-canvas-pin="${one}"]`)?.click(), first.id);
    await settle(page);
    assert.equal(await page.locator("[data-canvas-pin-open]").count(), 0);
    const after = await page.evaluate(() => window.__devCanvas.read());
    near(after.y, again.y, 0.5, "the view stays");
    await page.close();
  });
});
