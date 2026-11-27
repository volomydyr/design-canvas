/**
 * Pictures of pages drawn in Safari's engine (a Tauri app's pages, page-engine.mjs), written as the capture writes every picture:
 * WebP at the capture's quality. WebKit takes PNG screenshots only and has no DevTools shutter, so its PNG is encoded to WebP by a
 * small Chromium page started once per run (the way the device capture encodes a simulator's pictures), one picture at a time.
 *
 *   isWebKitPage(page)                              the page is drawn by Safari's engine
 *   webkitShot(page, { clip, fullPage, at, quality }) the page (or `clip` of it) as WebP, at `at` times the page's own scale
 *   pngToWebp(png, { at, quality })                 a PNG as WebP
 *   closeEncoder()                                  ends the encoding browser (closeBrowser calls it for a WebKit browser)
 */
let encoder = null;
let queue = Promise.resolve();

export function isWebKitPage(page) {
  try {
    return page?.context()?.browser()?.browserType()?.name() === "webkit";
  } catch {
    return false;
  }
}

/** The encoding page, started on first use. */
async function encoderPage() {
  if (!encoder)
    encoder = (async () => {
      const { chromium } = await import("playwright");
      const { launchTracked } = await import("./browser-lifecycle.mjs");
      const browser = await launchTracked(chromium, {}, { who: "picture encoder" });
      return { browser, page: await browser.newPage() };
    })();
  return (await encoder).page;
}

/** A PNG's size from its header. */
const pngSize = (png) => ({ w: png.readUInt32BE(16), h: png.readUInt32BE(20) });

/** A PNG as WebP, scaled by `at`; pictures are encoded one at a time, since the lanes share the one page. */
export function pngToWebp(png, { at = 1, quality = 92 } = {}) {
  const run = queue.then(async () => {
    const page = await encoderPage();
    const { w, h } = pngSize(png);
    await page.setViewportSize({ width: w, height: Math.min(h, 4000) });
    await page.setContent(`<style>html,body{margin:0}img{display:block}</style><img src="data:image/png;base64,${png.toString("base64")}">`);
    await page.waitForFunction(() => document.images[0]?.complete);
    const cdp = await page.context().newCDPSession(page);
    try {
      const { data } = await cdp.send("Page.captureScreenshot", { format: "webp", quality, captureBeyondViewport: true, clip: { x: 0, y: 0, width: w, height: h, scale: at } });
      return Buffer.from(data, "base64");
    } finally {
      await cdp.detach().catch(() => undefined);
    }
  });
  queue = run.catch(() => undefined);
  return run;
}

/** The page, or `clip` of it (page coordinates when `fullPage`), as WebP at `at` times the page's own device scale. */
export async function webkitShot(page, { clip, fullPage = false, at = 1, quality = 92 } = {}) {
  const png = await page.screenshot({ type: "png", scale: "device", fullPage, ...(clip ? { clip } : {}) });
  return pngToWebp(png, { at, quality });
}

export async function closeEncoder() {
  if (!encoder) return;
  const was = encoder;
  encoder = null;
  try {
    const { browser } = await was;
    const { closeBrowser } = await import("./browser-lifecycle.mjs");
    await closeBrowser(browser);
  } catch {
    /* Never started, or already gone. */
  }
}
