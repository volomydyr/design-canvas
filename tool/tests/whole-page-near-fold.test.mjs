/**
 * A frame that asks for the whole page is photographed whole as soon as the page is longer than its screen and has content
 * below it, however little: a phone page whose last card ends 83 px below an 844 px screen (inside the 10% length slack) was
 * photographed as one screen with that card cut off. The page may scroll the window or an inner element that fills the screen;
 * both are measured the same way. A page that is long only because of empty space below its content stays one screen.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { NO_SKILL_DEPS } from "./skill-tools.mjs";

const VIEW = { w: 390, h: 844 };

/**
 * A phone page shaped like a tab screen: a tall first card, a last line of words whose bottom sits `last` px from the page's top,
 * room below it for the bottom bar, and the bar pinned to the screen's bottom. `inner` scrolls it inside a full-screen element
 * instead of the window.
 */
const tabPage = ({ last, room = 136, inner = false }) => `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  html, body { margin: 0; font: 16px/20px sans-serif; background: #eef2f1; }
  ${inner ? "html, body { height: 100%; overflow: hidden; } .scroller { height: 100%; overflow-y: auto; }" : ""}
  .content { padding-bottom: ${room}px; }
  .hero { height: ${last - 20}px; background: #fff; }
  .hero h1 { margin: 0; padding: 16px; font-size: 28px; line-height: 34px; }
  .ready { margin: 0; height: 20px; }
  .bar { position: fixed; left: 16px; right: 16px; bottom: 12px; height: 56px; display: flex; gap: 8px; background: #fff; border-radius: 28px; }
  .bar span { flex: 1; text-align: center; line-height: 56px; }
</style></head><body>
<div class="scroller"><div class="content"><div class="hero"><h1>Trends</h1></div><p class="ready">Ready 1 Nov</p></div></div>
<nav class="bar"><span>Budget</span><span>History</span><span>Trends</span></nav>
</body></html>`;

async function shootTab(html) {
  const { chromium } = await import("playwright");
  const { shootFrame } = await import("../shoot.mjs");
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: VIEW.w, height: VIEW.h }, isMobile: true, hasTouch: true });
    const tab = await context.newPage();
    await tab.setContent(html);
    const notes = [];
    const shot = await shootFrame(tab, context, { id: "trends", fullPage: true, steps: [], expect: ["Trends"] }, { shotViewport: VIEW, mobile: true, notes });
    return { shot, notes };
  } finally {
    await browser.close();
  }
}

const skip = NO_SKILL_DEPS ? "playwright is not installed" : false;

test("a page that scrolls the window, with its last words 83 px below the screen, is photographed whole", { skip, timeout: 120_000 }, async () => {
  const { shot, notes } = await shootTab(tabPage({ last: 927 }));
  assert.equal(shot.wholePage, true, notes.join("\n"));
  assert.equal(shot.h, 927 + 136, "the picture runs down to the page's end");
  assert.ok(!notes.some((one) => /revealed no content below one screen/.test(one)), notes.join("\n"));
});

test("a page that scrolls inside a full-screen element, with its last words 83 px below the screen, is photographed whole", { skip, timeout: 120_000 }, async () => {
  const { shot, notes } = await shootTab(tabPage({ last: 927, inner: true }));
  assert.equal(shot.wholePage, true, notes.join("\n"));
  assert.equal(shot.grown, true, "the window is grown to open the inner scroller");
  assert.equal(shot.h, 927 + 136, "the picture holds all the inner scroller hides");
  assert.ok(!notes.some((one) => /revealed no content below one screen/.test(one)), notes.join("\n"));
});

test("a page long only because of empty room under its content stays one screen, and says why", { skip, timeout: 120_000 }, async () => {
  const { shot, notes } = await shootTab(tabPage({ last: 800, room: 263 }));
  assert.equal(shot.wholePage, false);
  assert.equal(shot.h, VIEW.h);
  assert.ok(notes.some((one) => /trends: a long-page measure revealed no content below one screen/.test(one)), notes.join("\n"));
});

test("a last line a few pixels past the screen's bottom is no content below it", { skip, timeout: 120_000 }, async () => {
  const { shot } = await shootTab(tabPage({ last: VIEW.h + 4, room: 219 }));
  assert.equal(shot.wholePage, false);
  assert.equal(shot.h, VIEW.h);
});
