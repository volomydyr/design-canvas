/**
 * The theme switch in a real browser, on the lab canvas (lab-canvas.mjs) served by the canvas's own server, in Chromium and
 * WebKit: a page loaded in Light carries the pre-paint light mark on <html> (tool/server/open-look.mjs `THEME_SCRIPT`); every
 * later choice of Dark, Light or Match My Computer has to reach <html> too, or the light rules keep matching through it and the
 * canvas stays light under a root that says dark. Checked on a canvas and on the list of all canvases, by the root's
 * `data-canvas-theme`, the mark on <html> and the ground actually drawn.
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
const playwright = createRequire(path.join(SKILL, "package.json"))("playwright");

async function withLab(fn) {
  const out = mkdtempSync(path.join(tmpdir(), "canvas-theme-switch-"));
  const before = process.env.CANVAS_ANSWERS_FILE;
  try {
    await buildLabCanvas({ out, reviewing: false });
    process.env.CANVAS_ANSWERS_FILE = path.join(out, "machine", "answers.json");
    await withPort(async (port) => {
      const { canvasApp, listen } = await import(pathToFileURL(path.join(SKILL, "tool", "server", "app.mjs")).href);
      const app = await canvasApp({ projectRoot: out, recapture: () => null });
      const close = await listen(app.handle, port);
      try {
        await fn(`http://127.0.0.1:${port}`);
      } finally {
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

/** The root's theme, the mark on <html>, and whether the ground drawn at the window's bottom edge is light. */
const drawn = (page) =>
  page.evaluate(() => {
    let el = document.elementFromPoint(innerWidth / 2, innerHeight - 4);
    let bg = "rgba(0, 0, 0, 0)";
    while (el && (bg = getComputedStyle(el).backgroundColor) === "rgba(0, 0, 0, 0)") el = el.parentElement;
    const avg = (bg.match(/\d+/g) ?? []).slice(0, 3).map(Number).reduce((a, b) => a + b, 0) / 3;
    return { root: document.querySelector("body [data-canvas-theme]")?.getAttribute("data-canvas-theme"), html: document.documentElement.getAttribute("data-canvas-theme"), light: avg > 128 };
  });

test("every theme choice applies at once after a page loaded in light, on a canvas and on the list, in Chromium and WebKit", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async (base) => {
    for (const name of ["chromium", "webkit"]) {
      const browser = await playwright[name].launch();
      try {
        for (const scheme of ["dark", "light"]) {
          const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: scheme });
          const page = await context.newPage();
          for (const [where, home] of [["/design-canvas/sample", false], ["/design-canvas", true]]) {
            const ready = home ? "[data-canvas-settings-button] > button" : "[data-canvas-toolbar]";
            const choose = async (choice) => {
              if (home) await page.locator("[data-canvas-settings-button] > button").click();
              else {
                await page.locator("[data-canvas-switcher] > div button").first().click();
                await page.locator("[data-canvas-settings-open]").click();
              }
              await page.locator(`[data-canvas-theme-choice='${choice}']`).click();
              await page.keyboard.press("Escape");
              await page.keyboard.press("Escape");
            };
            const expect = async (want, step) => {
              const at = `${name}, ${scheme} computer, ${where}, ${step}`;
              await page.waitForFunction((theme) => document.querySelector("body [data-canvas-theme]")?.getAttribute("data-canvas-theme") === theme, want);
              assert.deepEqual(await drawn(page), { root: want, html: want === "light" ? "light" : null, light: want === "light" }, at);
            };
            await page.goto(base + where);
            await page.waitForSelector(ready);
            await choose("light");
            await page.reload();
            await page.waitForSelector(ready);
            await expect("light", "loaded in light");
            for (let round = 1; round <= 2; round++) {
              await choose("dark");
              await expect("dark", `Dark #${round}`);
              await choose("system");
              await expect(scheme, `Match My Computer #${round}`);
              await choose("light");
              await expect("light", `Light #${round}`);
            }
            await choose("dark");
            await page.reload();
            await page.waitForSelector(ready);
            await expect("dark", "Dark kept after a reload");
          }
          await context.close();
        }
      } finally {
        await browser.close();
      }
    }
  });
});
