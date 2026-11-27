/**
 * The real canvas page draws every icon and every word in a solid color, under nothing dimmed, and centers every icon in its
 * button: the browser half of solid-colors.test.mjs. The sample canvas (tool/tests/fixtures/design-sample-current/) is served by
 * the canvas's own server over tool/app/dist/ and visited in the states of tool/tests/solid-colors-states.mjs (the top bar, the
 * review row, an open comment, the Hand Off menu, a frame's footer under the pointer, the switcher, find, the Send button working,
 * queued and sent, the finished popup, the Settings menu's two levels, a new comment's thumbnails, the Design System side list,
 * Cleanup, the Open progress page), in the dark theme and in the light one. In each, once motion has settled:
 *   every `svg` and every element holding text has a color, and every shape in an icon a fill and stroke, of alpha 1, and no
 *   element above it has an opacity below 1 (one fully hidden, opacity 0, is not drawn and not read);
 *   every icon alone in a button or a square of at most 64px sits within half a pixel of its center.
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs), like the design test.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { browserSkip, withPort } from "./browser-port.mjs";
import { inspect, visits } from "./solid-colors-states.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

test("the canvas page draws icons and words solid, never dimmed, and centers its icons", { skip: browserSkip, timeout: 600_000 }, async () => {
  const ref = (file) => import(pathToFileURL(path.join(SKILL, "tool", "design-ref", file)).href);
  const { sampleProject, startCanvas } = await ref("current.mjs");
  const { launchReferenceBrowser, settle } = await ref("render.mjs");
  const { chromium } = createRequire(path.join(SKILL, "tool", "design-ref", "package.json"))("playwright");
  await withPort(async (port) => {
    const project = sampleProject();
    const server = await startCanvas({ port, project });
    const browser = await launchReferenceBrowser(chromium);
    const failures = [];
    try {
      for (const theme of ["dark", "light"])
      for (const state of await visits(SKILL)) {
        project.resetComments();
        const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, reducedMotion: "no-preference" });
        /* The theme as the Settings menu keeps it, before the page's first script runs. */
        await context.addInitScript((choice) => {
          try {
            localStorage.setItem("design-canvas:theme", choice);
          } catch {}
        }, theme);
        const page = await context.newPage();
        try {
          if (state.page) {
            /* A page of its own with a spinner that never stops: read once its entrance is over. */
            await state.page(page, theme);
            await page.waitForTimeout(700);
          } else {
            const run = { project };
            if (state.before) await state.before(page, run);
            await page.goto(`${server.base}/design-canvas/sample`);
            await page.waitForSelector("[data-canvas-toolbar]");
            /* The working dot breathes for as long as the agent works: those states are read once their own motion has run. */
            if (!state.quick) await settle(page);
            else await page.waitForTimeout(1500);
            await state.act(page, () => settle(page), run);
            if (!state.quick) await settle(page);
            await page.waitForTimeout(state.quick ? 400 : 700);
          }
          const found = await page.evaluate(inspect);
          const at = `${theme} ${state.name}`;
          if (theme === "light" && !state.page && (await page.locator('[data-canvas-theme="light"]').count()) === 0) failures.push(`${at}: the canvas did not turn light`);
          for (const one of found.colors) failures.push(`${at}: translucent ${one}`);
          for (const one of found.opacity) failures.push(`${at}: dimmed ${one}`);
          for (const one of found.center) failures.push(`${at}: ${one}`);
          for (const one of found.layer ?? []) failures.push(`${at}: ${one}`);
          for (const one of found.ground ?? []) failures.push(`${at}: ${one}`);
          for (const one of found.busy ?? []) failures.push(`${at}: ${one}`);
          for (const one of found.chip ?? []) failures.push(`${at}: ${one}`);
          for (const one of found.empty ?? []) failures.push(`${at}: ${one}`);
        } catch (error) {
          failures.push(`${theme} ${state.name}: not reached (${error.message.split("\n")[0]})`);
        } finally {
          await context.close();
        }
      }
    } finally {
      await browser.close();
      await server.close();
      project.remove();
    }
    assert.deepEqual(failures, []);
  });
});
