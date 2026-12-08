/**
 * A phone page a few pixels wider than its screen, photographed whole by touch: the phone browser widens its window to the page,
 * so the window reads taller than the viewport the picture was planned at by the same factor as it reads wider. That is not a
 * dropped viewport: the frame is photographed in the same run (`shootFrame` in shoot.mjs) and the overflow said in one note.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { NO_SKILL_DEPS } from "./skill-tools.mjs";

const page = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{margin:0;font:16px/1.4 sans-serif} .page{height:1600px;background:#eef} .wide{width:413px;height:40px;background:#ccd}</style></head>
<body><div class="page"><h1>Trends</h1><div class="wide">A row a little wider than the screen</div></div></body></html>`;

test("a whole phone page wider than its screen is photographed, never failed, and its overflow is said", { skip: NO_SKILL_DEPS ? "playwright is not installed" : false, timeout: 120_000 }, async () => {
  const { chromium } = await import("playwright");
  const { shootFrame } = await import("../shoot.mjs");
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true });
    const tab = await context.newPage();
    await tab.setContent(page);
    const notes = [];
    const shot = await shootFrame(tab, context, { id: "trends", fullPage: true, steps: [], expect: ["Trends"] }, { shotViewport: { w: 402, h: 874 }, mobile: true, notes });
    assert.ok(shot?.image, "a picture was taken");
    assert.equal(shot.error ?? null, null);
    assert.ok(notes.some((one) => /the page is 11px wider than its 402px screen/.test(one)), notes.join("\n"));
  } finally {
    await browser.close();
  }
});
