#!/usr/bin/env node
/**
 * design-canvas — each canvas's cover: the picture the canvases' home page shows on its card.
 *
 * The canvas page draws one canvas in small at a fixed zoom (`/design-canvas/?cover=<slug>`, `CanvasMini` in canvas-page.tsx);
 * this tool photographs it once per theme and writes `design-canvas/shots/<slug>/cover-dark.png` and `cover-light.png`. The home
 * page then shows those files and draws nothing itself. Taken when a round has passed, for the canvases whose screens changed,
 * so a cover always matches its canvas.
 *
 *   node tool/canvas-cover.mjs --project <root> [--canvas a,b] [--canvas-url <address>]
 */
import { mkdirSync, renameSync } from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

import { canvasAddress } from "./canvas-address.mjs";

export const COVER_THEMES = ["dark", "light"];
/** The cover's size in CSS pixels, the card's 16:10 at twice a card's width on a large screen. */
export const COVER_SIZE = { w: 640, h: 400 };
const THEME_KEY = "design-canvas:theme";
const WAIT_MS = 20_000;
const LANES = 4;
/** Sent with every request of the cover browser, so the canvas never takes it for a person's visit (`machineVisit` in core/comments-route.ts). */
export const MACHINE_HEADER = "x-design-canvas-machine";

/**
 * Photographs `slugs` from the canvas server at `base` and writes their covers under `canvasDir/shots/<slug>/`. Returns
 * `{ taken: [slug], failed: [{ slug, why }] }`; a failed cover leaves the previous one in place.
 */
export async function takeCovers({ base, canvasDir, slugs }) {
  const taken = [];
  const failed = [];
  if (slugs.length === 0) return { taken, failed };
  const browser = await chromium.launch();
  try {
    for (const theme of COVER_THEMES) {
      const context = await browser.newContext({ viewport: { width: COVER_SIZE.w, height: COVER_SIZE.h }, deviceScaleFactor: 1, extraHTTPHeaders: { [MACHINE_HEADER]: "cover" } });
      await context.addInitScript(([key, value]) => window.localStorage.setItem(key, value), [THEME_KEY, theme]);
      const queue = [...slugs];
      const lane = async () => {
        const page = await context.newPage();
        for (let slug = queue.shift(); slug; slug = queue.shift()) {
          try {
            await page.goto(`${base}/design-canvas/?cover=${encodeURIComponent(slug)}&agent=1`);
            const picture = page.locator('[data-canvas-cover][data-mini-ready="true"]');
            await picture.waitFor({ timeout: WAIT_MS });
            const dir = path.join(canvasDir, "shots", slug);
            mkdirSync(dir, { recursive: true });
            const file = path.join(dir, `cover-${theme}.png`);
            const draft = `${file}.part`;
            await picture.screenshot({ path: draft, type: "png" });
            renameSync(draft, file);
            if (theme === COVER_THEMES[COVER_THEMES.length - 1] && !failed.some((one) => one.slug === slug)) taken.push(slug);
          } catch (error) {
            if (!failed.some((one) => one.slug === slug)) failed.push({ slug, why: String(error?.message ?? error).split("\n")[0] });
          }
        }
        await page.close();
      };
      await Promise.all(Array.from({ length: Math.min(LANES, slugs.length) }, lane));
      await context.close();
    }
  } finally {
    await browser.close();
  }
  return { taken, failed };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isMain) {
  const arg = (name) => {
    const at = process.argv.indexOf(name);
    return at === -1 ? null : (process.argv[at + 1] ?? null);
  };
  const root = path.resolve(arg("--project") ?? process.cwd());
  const address = canvasAddress({ root });
  if (address.error) {
    console.error(`canvas-cover: ${address.error}`);
    process.exit(1);
  }
  let slugs = (arg("--canvas") ?? "").split(",").map((one) => one.trim()).filter(Boolean);
  if (slugs.length === 0) {
    const answer = await fetch(`${address.base}/api/design-canvas/shots?home=1`).then((response) => response.json());
    slugs = Object.keys(answer.canvases ?? {});
  }
  const started = Date.now();
  const result = await takeCovers({ base: address.base, canvasDir: path.join(root, "design-canvas"), slugs });
  console.log(`covers: ${result.taken.length} taken in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  for (const one of result.failed) console.log(`cover not taken: ${one.slug} (${one.why})`);
  process.exit(result.failed.length ? 2 : 0);
}
