/**
 * A notification (a toast, a live region) shown on top of an open dialog or viewer is part of what the frame shows: its words
 * and a selector on it count as claims, through the one reader the capture, the preflight's live pass and the check share
 * (`readClaims`, `SURFACE_TEXT` asked). The page behind the dialog still does not count, and a notification the dialog covers
 * is covered, as any words under another surface are.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { readClaims, readSurfaceText, SURFACE_TEXT } from "../steps.mjs";
import { NO_SKILL_DEPS, SKILL } from "./skill-tools.mjs";

const PAGE_BEHIND = `<main style="padding:24px"><h1>Models behind</h1><p>Catalog row</p><p role="alert">Inline field note</p></main>`;
/* A media viewer: a modal dialog portalled to the body over the whole window, with an opaque scrim of its own. */
const VIEWER = `<div role="dialog" aria-modal="true" style="position:fixed;inset:0;background:rgba(0,0,0,.9);color:#fff;z-index:50"><h2 style="margin:40px">Viewer Sofia</h2></div>`;
/* A Radix toast viewport as it renders: a region portalled to the body, an ordered list fixed in a corner, a toast item. */
const RADIX_TOAST = (z = 100) =>
  `<div role="region" aria-label="Notifications (F8)" tabindex="-1"><ol tabindex="-1" style="position:fixed;bottom:16px;right:16px;margin:0;padding:0;list-style:none;z-index:${z}"><li role="status" aria-live="off" aria-atomic="true" data-state="open" style="background:#fff;color:#000;padding:12px 16px" data-testid="toast">Sofia saved to My Models</li></ol></div>`;
/* Sonner: a live section holding a fixed list whose toasts are placed absolutely inside it. */
const SONNER = `<section aria-label="Notifications alt+T" tabindex="-1" aria-live="polite"><ol data-sonner-toaster style="position:fixed;bottom:24px;left:24px;width:320px;height:60px;margin:0;padding:0;list-style:none;z-index:999"><li data-sonner-toast style="position:absolute;bottom:0;left:0;right:0;background:#fff;color:#000;padding:12px">Link copied</li></ol></section>`;
/* react-hot-toast: a fixed container, an absolutely placed wrapper, a status bar inside it. */
const HOT_TOAST = `<div style="position:fixed;top:16px;left:16px;right:16px;bottom:16px;pointer-events:none;z-index:9999"><div style="position:absolute;top:0;left:0;right:0;display:flex;justify-content:center"><div style="background:#fff;color:#000;padding:8px 10px"><div role="status" aria-live="polite">Order archived</div></div></div></div>`;
/* A screen-reader announcement: a one-pixel live region nobody sees. */
const ANNOUNCER = `<span role="status" aria-live="assertive" style="position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0">Announced only</span>`;

const page = async (browser, body) => {
  const one = await browser.newPage({ viewport: { width: 1000, height: 700 } });
  await one.setContent(`<!doctype html><body style="margin:0;font:14px sans-serif">${PAGE_BEHIND}${body}</body>`);
  return one;
};

const launch = async () => createRequire(path.join(SKILL, "package.json"))("playwright").chromium.launch();

test("a toast over an open viewer counts as seen, its selector too, and the page behind the viewer still does not", { skip: NO_SKILL_DEPS, timeout: 30_000 }, async () => {
  const browser = await launch();
  try {
    const p = await page(browser, `${VIEWER}${RADIX_TOAST()}`);
    const read = await readClaims(p, { claims: ["Sofia saved to My Models", "Viewer Sofia"], selector: '[data-testid="toast"]' });
    assert.ok(read.seen.has("Sofia saved to My Models"), `the toast on top is seen: ${JSON.stringify([...read.seen])}`);
    assert.ok(read.seen.has("Viewer Sofia"));
    assert.equal(read.selector, true, "a selector on the toast is seen as its words are");
    assert.equal(read.met, true);
    const behind = await readClaims(p, { claims: ["Models behind", "Catalog row", "Inline field note"] });
    assert.equal(behind.seen.size, 0, "the page behind the viewer is not evidence, its inline alert included");
    assert.equal(behind.met, false);
    const text = await readSurfaceText(p);
    assert.match(text, /Sofia saved to My Models/);
    assert.ok(!/Models behind|Catalog row|Inline field note/.test(text), "the steps' surface text keeps the page behind out");
  } finally {
    await browser.close();
  }
});

test("a toast while the viewer hides the rest of the page with aria-hidden (a modal's way) still counts", { skip: NO_SKILL_DEPS, timeout: 30_000 }, async () => {
  const browser = await launch();
  try {
    const p = await page(browser, `${VIEWER}${RADIX_TOAST().replace('role="region"', 'role="region" aria-hidden="true"')}`);
    const read = await readClaims(p, { claims: ["Sofia saved to My Models"] });
    assert.equal(read.met, true, `seen: ${JSON.stringify([...read.seen])}`);
  } finally {
    await browser.close();
  }
});

test("other toast libraries over a dialog count: sonner and react-hot-toast", { skip: NO_SKILL_DEPS, timeout: 30_000 }, async () => {
  const browser = await launch();
  try {
    const p = await page(browser, `${VIEWER}${SONNER}${HOT_TOAST}`);
    const read = await readClaims(p, { claims: ["Link copied", "Order archived"] });
    assert.deepEqual([...read.seen].sort(), ["Link copied", "Order archived"]);
  } finally {
    await browser.close();
  }
});

test("a toast the viewer covers is covered, and a one-pixel announcement is never seen", { skip: NO_SKILL_DEPS, timeout: 30_000 }, async () => {
  const browser = await launch();
  try {
    const p = await page(browser, `${VIEWER}${RADIX_TOAST(10)}${ANNOUNCER}`);
    const read = await readClaims(p, { claims: ["Sofia saved to My Models", "Announced only"], selector: '[data-testid="toast"]' });
    assert.ok(!read.seen.has("Sofia saved to My Models"), "a toast under the viewer is not on top");
    assert.ok(read.covered.has("Sofia saved to My Models"), "it is named covered, with what covers it");
    assert.equal(read.selector, false);
    assert.ok(!read.seen.has("Announced only"), "a screen-reader-only live region is not what the frame shows");
    assert.equal(read.met, false);
  } finally {
    await browser.close();
  }
});

test("with no dialog open the reader is the body as before, a toast included", { skip: NO_SKILL_DEPS, timeout: 30_000 }, async () => {
  const browser = await launch();
  try {
    const p = await page(browser, RADIX_TOAST());
    const text = await p.evaluate(SURFACE_TEXT);
    assert.equal(text, await p.evaluate(() => document.body.innerText), "byte for byte the body's text");
    const read = await readClaims(p, { claims: ["Sofia saved to My Models", "Models behind"], selector: '[data-testid="toast"]' });
    assert.equal(read.met, true);
  } finally {
    await browser.close();
  }
});
