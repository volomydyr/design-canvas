/**
 * Review mode in a short window (core/canvas-focus.tsx), in a real browser, on the lab canvas (lab-canvas.mjs) served by the
 * canvas's own server: with a comment whose box fills the column, the look strip under the box (Hide Highlight) never lies under
 * the review row, at a 760px window and at the shortest window the canvas is tested at (400px), in the dark and the light theme,
 * wherever the column is scrolled; scrolled to its end Hide Highlight is the part a press at its middle reaches. The column's
 * upper edge stops 12px under the top bar, the box's shadow and first line whole under it at rest, and the box never shows over
 * the bar. Each edge fades out while more lies past it, and only then: at rest the lower one, in the middle both, at the end the
 * upper one. At a tall window nothing fades.
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/review-short-window.test.mjs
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

/** The window heights checked: a common laptop browser window, and the shortest the canvas's browser tests use. */
const HEIGHTS = [760, 400];
/** The space the column keeps above the review row. */
const GAP = 12;

/** The page at rest: no finite animation running for a dozen frames. */
const rest = (page) =>
  page.evaluate(async () => {
    const frame = () => new Promise((done) => requestAnimationFrame(() => done()));
    const deadline = performance.now() + 8000;
    for (let still = 0; still < 12 && performance.now() < deadline; ) {
      await frame();
      const moving = document.getAnimations().some((one) => (one.playState === "running" || one.playState === "pending") && one.effect?.getTiming?.().iterations !== Infinity);
      still = moving ? 0 : still + 1;
    }
  });

async function withLab(fn) {
  const out = mkdtempSync(path.join(tmpdir(), "canvas-review-short-"));
  const before = process.env.CANVAS_ANSWERS_FILE;
  try {
    const built = await buildLabCanvas({ out, queues: true });
    const id = built.listed.find((one) => one.canvas === "sample" && one.screenId === "home" && one.state === "review")?.id;
    assert.ok(id, "the lab has a worked comment on the home screen");
    process.env.CANVAS_ANSWERS_FILE = path.join(out, "machine", "answers.json");
    /* A worked comment whose words and answer run long, so its box fills the column of a 760px window. */
    const { commentPaths, readCommentFile, writeCommentFile } = await import(pathToFileURL(path.join(SKILL, "core", "comment-file.mjs")).href);
    const paths = commentPaths(path.join(out, "design-canvas"), "sample");
    const file = await readCommentFile(paths);
    const line = "A longer remark that wraps over a few lines so the box grows the way a real review round does.";
    const words = Array.from({ length: 7 }, () => line).join(" ");
    const comments = file.comments.map((one) => (one.id === id ? { ...one, note: words, answer: { ...(one.answer ?? {}), text: words } } : one));
    await writeCommentFile(paths, { ...file, comments }, "the lab's comments", { removes: { reviewer: true } });
    await withPort(async (port) => {
      const { canvasApp, listen } = await import(pathToFileURL(path.join(SKILL, "tool", "server", "app.mjs")).href);
      const app = await canvasApp({ projectRoot: out, recapture: () => null });
      const close = await listen(app.handle, port);
      const browser = await chromium.launch();
      try {
        await fn({ browser, base: `http://127.0.0.1:${port}`, id });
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

async function openOn(browser, base, id, height, theme) {
  const context = await browser.newContext({ viewport: { width: 1440, height }, deviceScaleFactor: 1 });
  await context.addInitScript((value) => {
    try {
      localStorage.setItem("design-canvas:theme", value);
    } catch {}
  }, theme);
  const page = await context.newPage();
  await page.goto(`${base}/design-canvas/sample?review-mode=${id}`);
  await page.waitForSelector(`[data-canvas-review-mode-view="${id}"][data-open="true"]`, { timeout: 15_000 });
  await page.waitForSelector("[data-canvas-review-strip] [data-canvas-highlight-toggle]", { timeout: 15_000 });
  await rest(page);
  return { context, page };
}

/** The bar, the column's clip, the strip's part inside that clip, and what a press at Hide Highlight's middle reaches. */
const measure = (page) =>
  page.evaluate(() => {
    const rect = (el) => {
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
    };
    const bar = rect(document.querySelector("[data-canvas-review]"));
    const side = document.querySelector("[data-canvas-review-side]");
    const clip = rect(side);
    const strip = rect(document.querySelector("[data-canvas-review-strip]"));
    const toggle = document.querySelector("[data-canvas-review-strip] [data-canvas-highlight-toggle]");
    const hide = rect(toggle);
    const seen = (r) => ({ ...r, top: Math.max(r.top, clip.top), bottom: Math.min(r.bottom, clip.bottom) });
    const x = (hide.left + hide.right) / 2;
    const y = (hide.top + hide.bottom) / 2;
    const atMiddle = document.elementFromPoint(x, y);
    const mask = getComputedStyle(side).maskImage || getComputedStyle(side).webkitMaskImage || "none";
    const box = rect(document.querySelector("[data-canvas-review-body] [data-canvas-pin-open]") ?? document.querySelector("[data-canvas-review-body]"));
    return {
      fades: mask !== "none",
      fadeAbove: side.hasAttribute("data-canvas-review-side-more-above") && /^linear-gradient\(rgba\(0, 0, 0, 0\)/.test(mask),
      fadeBelow: side.hasAttribute("data-canvas-review-side-more") && /rgba\(0, 0, 0, 0\)\)$/.test(mask),
      topBar: rect(document.querySelector("[data-canvas-toolbar]")),
      box,
      boxSeen: seen(box),
      bar,
      clip,
      stripSeen: seen(strip),
      hideSeen: seen(hide),
      scroll: { top: side.scrollTop, most: side.scrollHeight - side.clientHeight },
      pressReaches: atMiddle ? (toggle.contains(atMiddle) ? "toggle" : atMiddle.closest("[data-canvas-review-row]") ? "row" : "other") : "nothing",
    };
  });
const meets = (a, b) => a.bottom > a.top && a.top < b.bottom && a.bottom > b.top && a.left < b.right && a.right > b.left;
const scrollTo = async (page, share) => {
  await page.evaluate((part) => {
    const side = document.querySelector("[data-canvas-review-side]");
    side.scrollTop = Math.round((side.scrollHeight - side.clientHeight) * part);
  }, share);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
};

/** Scrolls the column so the strip's lower half lies past the column's edge and its upper half shows just above it. */
const stripAtEdge = async (page) => {
  await page.evaluate(() => {
    const side = document.querySelector("[data-canvas-review-side]");
    const strip = document.querySelector("[data-canvas-review-strip]").getBoundingClientRect();
    const edge = side.getBoundingClientRect().bottom;
    side.scrollTop = Math.max(0, Math.min(side.scrollHeight - side.clientHeight, side.scrollTop + (strip.top + strip.height / 2 - edge)));
  });
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
};

test("a short window: Hide Highlight never lies under the review row, the column stops under the top bar, each edge fades while more lies past it, at 760px and at 400px, in dark and light", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async ({ browser, base, id }) => {
    for (const theme of ["dark", "light"])
      for (const height of HEIGHTS) {
        const { context, page } = await openOn(browser, base, id, height, theme);
        try {
          const at = `${theme}, ${height}px`;
          const first = await measure(page);
          assert.ok(first.scroll.most > 0, `${at}: the box fills the column, so it scrolls (${JSON.stringify(first.scroll)})`);
          /* At rest: only the lower edge fades; the upper edge sits 12px under the top bar, the box's shadow (26px up) whole under it. */
          assert.deepEqual([first.fadeAbove, first.fadeBelow], [false, true], `${at}: at rest only the lower edge fades`);
          assert.ok(Math.abs(first.clip.top - (first.topBar.bottom + GAP)) <= 0.5, `${at}: the column starts ${GAP}px under the top bar (column ${first.clip.top}, bar ${first.topBar.bottom})`);
          assert.ok(first.box.top - first.clip.top >= 26, `${at}: at rest the box's shadow is whole above it (${first.box.top - first.clip.top}px of room)`);
          /* Spread over the scroll, and the stop where the strip just comes into view at the column's edge: where it comes closest. */
          for (const stop of [0, 0.25, 0.5, 0.75, 1, "edge"]) {
            if (stop === "edge") await stripAtEdge(page);
            else await scrollTo(page, stop);
            const now = await measure(page);
            const where = stop === "edge" ? "with the strip at the column's edge" : `scrolled ${stop * 100}%`;
            assert.ok(!meets(now.stripSeen, now.bar), `${at}, ${where}: the strip's shown part clears the bar (strip ${JSON.stringify(now.stripSeen)}, bar ${JSON.stringify(now.bar)})`);
            assert.ok(!meets(now.hideSeen, now.bar), `${at}, ${where}: Hide Highlight clears the bar`);
            assert.ok(!meets(now.boxSeen, now.topBar), `${at}, ${where}: the box's shown part clears the top bar`);
          }
          /* In the middle, more lies past both edges: both fade. */
          await scrollTo(page, 0.5);
          const middle = await measure(page);
          assert.deepEqual([middle.fadeAbove, middle.fadeBelow], [true, true], `${at}: in the middle both edges fade`);
          await scrollTo(page, 1);
          /* The column's edge, where everything it holds is cut, stops above the bar. */
          assert.ok(first.clip.bottom <= first.bar.top - GAP + 0.5, `${at}: the column ends ${GAP}px above the bar (column ${first.clip.bottom}, bar ${first.bar.top})`);
          /* At the column's end Hide Highlight is whole and is what a press at its middle reaches. */
          const end = await measure(page);
          assert.deepEqual([end.fadeAbove, end.fadeBelow], [true, false], `${at}: scrolled to the end only the upper edge fades`);
          assert.equal(end.pressReaches, "toggle", `${at}: a press at Hide Highlight's middle reaches it`);
          /* Back at the top, nothing fades above. */
          await scrollTo(page, 0);
          const back = await measure(page);
          assert.deepEqual([back.fadeAbove, back.fadeBelow], [false, true], `${at}: scrolled back to the top, the upper edge no longer fades`);
        } finally {
          await context.close();
        }
      }
  });
});

test("a tall window: the column holds the box and strip whole, Hide Highlight clear of the bar", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async ({ browser, base, id }) => {
    const { context, page } = await openOn(browser, base, id, 1400, "dark");
    try {
      const shown = await measure(page);
      assert.equal(shown.scroll.most, 0, "the whole box and strip fit");
      assert.equal(shown.fades, false, "nothing below, so no fade");
      assert.equal(shown.pressReaches, "toggle");
      assert.ok(!meets(shown.stripSeen, shown.bar));
    } finally {
      await context.close();
    }
  });
});
