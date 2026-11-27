/**
 * Settings in the canvas switcher's menu, in a real browser on the lab canvas (lab-canvas.mjs) served by the canvas's own server:
 *   - Settings is the menu's last item; it opens the settings in place, the way back returns to the canvases with Settings focused,
 *     and Escape goes back first, then closes;
 *   - the keyboard opens the menu, moves with the arrows, opens Settings with Right and comes back with Left;
 *   - Theme: Dark chosen, the light choices say they are coming, the canvas root says dark;
 *   - the sound switch: off, then on with its preview played (two notes on a Web Audio context), kept after a reload;
 *   - Share Feedback opens the community in a new tab;
 *   - on a narrow window the menu stays inside it; the Design System canvas has the same Settings.
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs).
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

/** Counts the notes the page schedules on any Web Audio context. */
const COUNT_NOTES = `(() => {
  window.__notes = [];
  const make = AudioContext.prototype.createOscillator;
  AudioContext.prototype.createOscillator = function () {
    const osc = make.call(this);
    const set = osc.frequency.setValueAtTime.bind(osc.frequency);
    osc.frequency.setValueAtTime = (hz, at) => (window.__notes.push(hz), set(hz, at));
    return osc;
  };
})();`;

async function withLab(fn) {
  const out = mkdtempSync(path.join(tmpdir(), "canvas-settings-menu-"));
  const before = process.env.CANVAS_ANSWERS_FILE;
  try {
    const built = await buildLabCanvas({ out, reviewing: false });
    process.env.CANVAS_ANSWERS_FILE = path.join(out, "machine", "answers.json");
    await withPort(async (port) => {
      const { canvasApp, listen } = await import(pathToFileURL(path.join(SKILL, "tool", "server", "app.mjs")).href);
      const app = await canvasApp({ projectRoot: out, recapture: () => null });
      const close = await listen(app.handle, port);
      const browser = await chromium.launch();
      try {
        await fn({ browser, base: `http://127.0.0.1:${port}`, built });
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


test("Settings in the canvas switcher's menu: the level, the keyboard, the theme, the sound, the feedback link, a reload, a narrow window", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async ({ browser, base, built }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addInitScript(COUNT_NOTES);
    const page = await context.newPage();
    await page.goto(`${base}/design-canvas/sample`);
    await page.waitForSelector("[data-canvas-toolbar]");
    await settle(page);
    assert.equal(await page.locator("[data-canvas-theme]").first().getAttribute("data-canvas-theme"), "dark", "the canvas root says dark");

    /* Settings last; its level in place; back; Escape back first, then closed. */
    await page.locator("[data-canvas-switcher] > div button").first().click();
    await page.waitForSelector("[data-canvas-menu-level='canvases']");
    const last = await page.locator("[data-canvas-menu-item]").last();
    assert.equal(await last.textContent(), "Settings");
    await last.click();
    await page.waitForSelector("[data-canvas-menu-level='settings']");
    assert.equal(await page.locator("[data-canvas-settings-back]").evaluate((el) => el === document.activeElement), true);
    await page.locator("[data-canvas-settings-back]").click();
    await page.waitForSelector("[data-canvas-menu-level='canvases']");
    assert.equal(await page.locator("[data-canvas-settings-open]").evaluate((el) => el === document.activeElement), true, "back lands on Settings");
    await page.locator("[data-canvas-settings-open]").click();
    await page.waitForSelector("[data-canvas-menu-level='settings']");
    await page.keyboard.press("Escape");
    await page.waitForSelector("[data-canvas-menu-level='canvases']");
    await page.keyboard.press("Escape");
    await page.waitForSelector("[data-canvas-menu-level]", { state: "detached" });

    /* The keyboard. */
    await page.locator("[data-canvas-switcher] > div button").first().focus();
    await page.keyboard.press("ArrowDown");
    await page.waitForSelector("[data-canvas-menu-level='canvases']");
    await page.waitForFunction(() => document.activeElement?.hasAttribute("data-canvas-menu-item"));
    await page.keyboard.press("End");
    assert.equal(await page.locator("[data-canvas-settings-open]").evaluate((el) => el === document.activeElement), true);
    await page.keyboard.press("ArrowRight");
    await page.waitForSelector("[data-canvas-menu-level='settings']");
    await page.keyboard.press("ArrowDown");
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-canvas-theme-choice")), "dark");
    await page.keyboard.press("ArrowLeft");
    await page.waitForSelector("[data-canvas-menu-level='canvases']");
    await page.keyboard.press("ArrowRight");
    await page.waitForSelector("[data-canvas-menu-level='settings']");

    /* Theme. */
    assert.equal(await page.locator("[data-canvas-theme-choice='dark']").getAttribute("aria-checked"), "true");
    /* The light theme is registered (canvas-light.ts): Light draws light at once, and Dark goes back. */
    for (const name of ["light", "system"]) assert.doesNotMatch(await page.locator(`[data-canvas-theme-choice='${name}']`).textContent(), /Coming with light mode/);
    await page.locator("[data-canvas-theme-choice='light']").click();
    assert.equal(await page.locator("[data-canvas-theme-choice='light']").getAttribute("aria-checked"), "true");
    assert.equal(await page.locator("[data-canvas-theme]").first().getAttribute("data-canvas-theme"), "light");
    await page.locator("[data-canvas-theme-choice='dark']").click();
    assert.equal(await page.locator("[data-canvas-theme]").first().getAttribute("data-canvas-theme"), "dark");

    /* Sound: on plays the preview, two notes. */
    const toggle = page.locator("[data-canvas-sound-switch]");
    assert.equal(await toggle.getAttribute("aria-checked"), "false");
    await toggle.click();
    assert.equal(await toggle.getAttribute("aria-checked"), "true");
    await page.waitForFunction(() => window.__notes.length === 2);
    assert.deepEqual(await page.evaluate(() => window.__notes), [659.25, 987.77]);

    /* Share Feedback in a new tab. */
    const link = page.locator("[data-canvas-feedback]");
    assert.deepEqual([await link.getAttribute("href"), await link.getAttribute("target"), await link.getAttribute("rel")], ["https://t.me/+RzzmoFVG5awzYjIy", "_blank", "noreferrer"]);

    /* A reload keeps the choices. */
    await page.reload();
    await page.waitForSelector("[data-canvas-toolbar]");
    await page.locator("[data-canvas-switcher] > div button").first().click();
    await page.locator("[data-canvas-settings-open]").click();
    await page.waitForSelector("[data-canvas-menu-level='settings']");
    assert.equal(await page.locator("[data-canvas-sound-switch]").getAttribute("aria-checked"), "true", "the sound stays on after a reload");
    assert.equal(await page.locator("[data-canvas-theme-choice='dark']").getAttribute("aria-checked"), "true");

    /* The narrowest window the canvas draws in (`NARROWEST` in tool/canvas-page.tsx): the menu stays inside it. */
    await page.setViewportSize({ width: 700, height: 700 });
    await page.waitForTimeout(400);
    const box = await page.locator("[data-canvas-menu-level]").boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 700, `the menu fits a narrow window: ${JSON.stringify(box)}`);
    await page.setViewportSize({ width: 1440, height: 900 });

    /* The Design System canvas has the same Settings. */
    if (built.hasSystem) {
      await page.goto(`${base}/design-canvas/design-system`);
      await page.waitForSelector("[data-canvas-toolbar]");
      await page.locator("[data-canvas-switcher] > div button").first().click();
      await page.waitForSelector("[data-canvas-settings-open]");
      assert.equal(await page.locator("[data-canvas-menu-item]").last().textContent(), "Settings");
    }
    /* The list of all canvases: the same settings behind a gear at the header's end. */
    await page.goto(`${base}/design-canvas`);
    await page.waitForSelector("[data-canvas-settings-button] button");
    assert.equal(await page.locator("main[data-canvas-theme]").getAttribute("data-canvas-theme"), "dark");
    await page.locator("[data-canvas-settings-button] button").focus();
    await page.keyboard.press("Enter");
    await page.waitForSelector("[data-canvas-settings-button] [data-canvas-settings]");
    await page.waitForFunction(() => document.activeElement?.getAttribute("data-canvas-theme-choice") === "dark");
    assert.equal(await page.locator("[data-canvas-settings-button] [data-canvas-sound-switch]").getAttribute("aria-checked"), "true", "the same stored choices");
    assert.equal(await page.locator("[data-canvas-settings-button] [data-canvas-settings-back]").count(), 0, "no way back: it is the only level");
    await page.keyboard.press("ArrowDown");
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-canvas-theme-choice")), "light");
    await page.keyboard.press("Escape");
    await page.waitForSelector("[data-canvas-settings-button] [data-canvas-settings]", { state: "detached" });
    await context.close();
  });
});
