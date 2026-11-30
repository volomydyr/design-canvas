/**
 * A long phone page photographed whole keeps its touch screen through the shutter: `(pointer: coarse)` still matches after the
 * picture, and an app that shows a notice on a mouse screen (a phones-only page) is photographed as the app. Chromium's
 * beyond-viewport shutter drops touch emulation for the rest of a page's life, so a frame taken by touch grows its window instead
 * (`shootFrame` in shoot.mjs).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { NO_SKILL_DEPS } from "./skill-tools.mjs";

const page = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{margin:0;font:16px/1.4 sans-serif} .page{height:2600px;background:linear-gradient(#fff,#dde)} #notice{display:none;font-size:40px}
html.mouse #notice{display:block} html.mouse .page{display:none}</style></head>
<body><p id="notice">Made for phones</p><div class="page"><h1>History</h1><p>Every entry of the month</p></div>
<script>var q = matchMedia('(hover: hover) and (pointer: fine)'); function show() { document.documentElement.classList.toggle('mouse', q.matches); }
show(); q.addEventListener('change', show);</script></body></html>`;

test("a long phone page shot whole keeps (pointer: coarse) and shows the app, never its mouse-screen notice", { skip: NO_SKILL_DEPS ? "playwright is not installed" : false, timeout: 120_000 }, async () => {
  const { chromium } = await import("playwright");
  const { shootFrame } = await import("../shoot.mjs");
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true });
    const tab = await context.newPage();
    await tab.setContent(page);
    assert.equal(await tab.evaluate(() => matchMedia("(pointer: coarse)").matches), true, "the page opens on a touch screen");
    const shot = await shootFrame(tab, context, { id: "history", fullPage: true, steps: [], expect: ["History"] }, { shotViewport: { w: 402, h: 874 }, mobile: true, notes: [] });
    assert.ok(shot, "a picture was taken");
    const after = await tab.evaluate(() => ({ coarse: matchMedia("(pointer: coarse)").matches, notice: document.documentElement.classList.contains("mouse"), touch: navigator.maxTouchPoints }));
    assert.equal(after.coarse, true, "the shutter left the touch screen in place");
    assert.equal(after.notice, false, "the page under the shutter is the app, not its mouse-screen notice");
    assert.ok(after.touch > 0, "touch points are still reported");
  } finally {
    await browser.close();
  }
});
