/**
 * A page that draws itself on every animation frame (a 360 turntable: a canvas redrawn and a progress bar's transform set from
 * `requestAnimationFrame`, timed by `performance.now()`) is photographed still (`shootFrame` in shoot.mjs): when the capture's
 * shots come out different, the page's animation-frame callbacks are held for a second run of shots and let go after, so the
 * loop shows one still frame and runs on afterwards. The page's clock is never stopped. It proves, in headless Chromium with the
 * capture's own init scripts:
 *
 *   - a canvas and transform loop: stable, and the loop draws again once the shots are done
 *   - a timer that rewrites text every half second: still caught as moving
 *   - a finite animation-frame animation: photographed at its end, never held halfway
 *
 *   node --test tool/tests/r38-xmotion-frames.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { NO_SKILL_DEPS } from "./skill-tools.mjs";

const HEAD = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Spin</title>
<style>body{margin:0;font:16px/1.4 sans-serif} main{padding:16px} .track{width:300px;height:6px;background:#ddd} .bar{height:6px;width:300px;background:#246;transform-origin:left}</style></head><body><main>`;

const PAGES = {
  turntable: `${HEAD}<h1>Ring 360</h1><canvas id="c" width="240" height="160"></canvas><div class="track"><div class="bar" id="bar"></div></div>
<script>
  const canvas = document.getElementById("c");
  const ctx = canvas.getContext("2d");
  const bar = document.getElementById("bar");
  let last = null;
  let pos = 0;
  window.__draws = 0;
  function tick() {
    const now = performance.now();
    const dt = last == null ? 0 : Math.min(0.05, (now - last) / 1000);
    last = now;
    pos += dt / 4;
    const phase = ((pos % 1) + 1) % 1;
    ctx.fillStyle = "hsl(" + Math.round(phase * 360) + ",70%,50%)";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    bar.style.transform = "scaleX(" + phase + ")";
    window.__draws += 1;
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
</script></main></body></html>`,
  timer: `${HEAD}<h1>Countdown</h1><p id="t">0</p>
<script>
  let n = 0;
  setInterval(() => { n += 1; document.getElementById("t").textContent = String(n); }, 500);
</script></main></body></html>`,
  finite: `${HEAD}<h1>Growing</h1><div class="track"><div class="bar" id="bar" style="transform:scaleX(0)"></div></div>
<script>
  const bar = document.getElementById("bar");
  let start = null;
  window.__ended = false;
  function grow(t) {
    if (start === null) start = performance.now();
    const k = Math.min(1, (performance.now() - start) / 1500);
    bar.style.transform = "scaleX(" + k + ")";
    if (k < 1) requestAnimationFrame(grow);
    else window.__ended = true;
  }
  setTimeout(() => requestAnimationFrame(grow), 300);
</script></main></body></html>`,
};

const VIEW = { w: 480, h: 400 };

async function shotOf(browser, name, { twice = false, settled = true } = {}) {
  const { FREEZE_TIME, HOLD_SLOW_TIMERS, SLOW_TIMER_MS, settle, shootFrame } = await import("../shoot.mjs");
  const context = await browser.newContext({ viewport: { width: VIEW.w, height: VIEW.h } });
  /* The capture's own init scripts, in its order (capture.mjs). */
  await context.addInitScript(FREEZE_TIME);
  await context.addInitScript(HOLD_SLOW_TIMERS, { minMs: SLOW_TIMER_MS, fromSettle: true });
  await context.route("http://fixture.test/**", (route) => route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: PAGES[name] }));
  const page = await context.newPage();
  await page.goto(`http://fixture.test/${name}`);
  /* `settled: false` starts the shots while the page still moves, as a capture does when its settle ran out. */
  if (settled) await settle(page);
  const screen = { id: name, steps: [], expect: [] };
  const first = await shootFrame(page, context, screen, { shotViewport: VIEW, notes: [] });
  const second = twice ? await shootFrame(page, context, screen, { shotViewport: VIEW, notes: [] }) : null;
  return { page, context, first, second };
}

test("a turntable drawn on every animation frame is photographed still, and draws on after the shots", { skip: NO_SKILL_DEPS || false, timeout: 120_000 }, async () => {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    const { page, first } = await shotOf(browser, "turntable");
    assert.equal(first.stable, true, `stable=${first.stable}(${first.tries})`);
    /* Let go after the shots: the loop runs on. */
    const before = await page.evaluate(() => window.__draws);
    await page.waitForTimeout(300);
    const after = await page.evaluate(() => window.__draws);
    assert.ok(after > before + 3, `the loop draws again after the shots: ${before} then ${after}`);
    /* The page's clock was never stopped. */
    const t0 = await page.evaluate(() => performance.now());
    await page.waitForTimeout(200);
    const t1 = await page.evaluate(() => performance.now());
    assert.ok(t1 - t0 >= 150, `performance.now() runs: ${t0} then ${t1}`);
  } finally {
    await browser.close();
  }
});

test("text a timer rewrites every half second is still caught as moving", { skip: NO_SKILL_DEPS || false, timeout: 120_000 }, async () => {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    const { first } = await shotOf(browser, "timer");
    assert.equal(first.stable, false, `stable=${first.stable}(${first.tries})`);
  } finally {
    await browser.close();
  }
});

test("an animation-frame animation that ends is photographed at its end, never held halfway", { skip: NO_SKILL_DEPS || false, timeout: 120_000 }, async () => {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    const { page, first, second } = await shotOf(browser, "finite", { twice: true, settled: false });
    assert.equal(first.stable, true, `stable=${first.stable}(${first.tries})`);
    assert.equal(await page.evaluate(() => window.__ended), true, "the animation ended");
    /* It was still moving when the shots began, so a hold from the first shot would have kept it halfway. */
    assert.ok(first.tries > 2, `moving as the shots began: ${first.tries} shots`);
    /* The same picture as one taken long after the end: the first shows the end too. */
    assert.ok(first.image.equals(second.image), "the first picture shows the animation's end");
  } finally {
    await browser.close();
  }
});
