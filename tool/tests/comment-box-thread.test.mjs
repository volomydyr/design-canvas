/**
 * A note's box with a long thread, in a real browser on the lab canvas (lab-canvas.mjs) served by the canvas's own server. The note
 * holds what a real record held: the agent's answer with three options and the reviewer's own words on it, then a newer question
 * of four paragraphs with three options, asked a minute after that answer (no earlier rounds, the answer's reply already taken by
 * the agent, the note not worked).
 *   - the box never leaves the window: capped to two thirds of the window and the room between the top bars and the review row,
 *     its words scroll inside, its X and its action row stay; at a small window too
 *   - one order, oldest first: the earlier answer above the newer question, both shown whole, nothing folded
 *   - one rule for what waits: the box asks, Send takes the answer and shows it as theirs below the question, and Approve All is not
 *     offered while the only note in the row waits on the reviewer
 *   - the box moved by hand: by its top strip only, never the canvas, never out of the window, forgotten when it closes
 *
 * Browser test: DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/comment-box-thread.test.mjs
 * With BOX_PROOF=<folder>, it keeps pictures at 2x and a recording.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { browserSkip, withPort } from "./browser-port.mjs";
import { THREAD } from "./fixtures/comment-thread/thread.mjs";
import { buildLabCanvas } from "./lab-canvas.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
const PROOF = process.env.BOX_PROOF ? path.resolve(process.env.BOX_PROOF) : null;
const ID = "c1";
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function withThread(fn) {
  const out = mkdtempSync(path.join(tmpdir(), "canvas-box-thread-"));
  const before = process.env.CANVAS_ANSWERS_FILE;
  try {
    await buildLabCanvas({ out, reviewing: false });
    process.env.CANVAS_ANSWERS_FILE = path.join(out, "machine", "answers.json");
    const canvasDir = path.join(out, "design-canvas");
    const { commentPaths, readCommentFile, writeCommentFile } = await import(pathToFileURL(path.join(SKILL, "core", "comment-file.mjs")).href);
    const paths = commentPaths(canvasDir, "sample");
    const file = await readCommentFile(paths);
    const t = (minute, second = 0) => new Date(Date.UTC(2026, 10, 20, 13, minute, second)).toISOString();
    const thread = {
      note: THREAD.note,
      createdAt: t(22, 45),
      consumedAt: null,
      stale: true,
      handedOffAt: t(42, 59),
      answer: { text: THREAD.answer.text, at: t(29, 41), options: THREAD.answer.options, reply: { option: null, text: THREAD.reply, at: t(42, 59) } },
      walkKeptAt: null,
      question: { text: THREAD.question.text, at: t(43, 58), options: THREAD.question.options },
      askedFor: t(42, 59),
    };
    await writeCommentFile(paths, { ...file, comments: file.comments.map((one) => (one.id === ID ? { ...one, ...thread } : one)) });
    /* The agent took the reviewer's answer to its answer before it asked. */
    mkdirSync(path.join(canvasDir, "rounds", "sample"), { recursive: true });
    writeFileSync(path.join(canvasDir, "rounds", "sample", `taken-reply-${ID}.json`), JSON.stringify({ id: ID, at: t(42, 59) }));
    await withPort(async (port) => {
      const { canvasApp, listen } = await import(pathToFileURL(path.join(SKILL, "tool", "server", "app.mjs")).href);
      const app = await canvasApp({ projectRoot: out, recapture: () => null });
      const close = await listen(app.handle, port);
      const browser = await chromium.launch();
      try {
        await fn({ browser, base: `http://127.0.0.1:${port}`, paths, readCommentFile });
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

async function openPage(browser, base, viewport, { video = null } = {}) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: PROOF ? 2 : 1, ...(video ? { recordVideo: { dir: video, size: viewport } } : {}) });
  const page = await context.newPage();
  await page.goto(`${base}/design-canvas/sample`);
  await page.waitForSelector(`[data-canvas-pin="${ID}"]`);
  await sleep(1200);
  return { page, context };
}
const openNote = async (page) => {
  await page.evaluate((id) => document.querySelector(`[data-canvas-pin="${id}"]`)?.click(), ID);
  await page.waitForSelector(`[data-canvas-pin-open="${ID}"] [data-canvas-note-surface]`, { timeout: 15_000 });
  await sleep(1500);
};
/** Where the open box is, and what stands around it, in window pixels. */
const layout = (page) =>
  page.evaluate((id) => {
    const surface = document.querySelector(`[data-canvas-pin-open="${id}"] [data-canvas-note-surface]`);
    const rect = (el) => {
      const box = el?.getBoundingClientRect();
      return box ? { top: box.top, bottom: box.bottom, left: box.left, right: box.right, height: box.height } : null;
    };
    const rows = [...document.querySelectorAll("[data-canvas-review-row], [data-canvas-undo]")].map(rect).filter((one) => one && one.height > 0);
    const bars = [...document.querySelectorAll("[data-canvas-toolbar], [data-canvas-zoombar]")].map(rect).filter((one) => one && one.height > 0);
    const send = [...(surface?.querySelectorAll("button") ?? [])].find((one) => one.textContent.trim() === "Send");
    const close = surface?.querySelector('button[aria-label="Close"]');
    return {
      box: rect(surface),
      window: { width: innerWidth, height: innerHeight },
      rowTop: Math.min(innerHeight, ...rows.map((one) => one.top)),
      barsBottom: Math.max(0, ...bars.map((one) => one.bottom)),
      scrolls: (() => {
        const scroller = surface?.querySelector("[data-canvas-note-scroll]");
        return scroller ? scroller.scrollHeight > scroller.clientHeight + 1 : false;
      })(),
      send: rect(send),
      close: rect(close),
      exchanges: [...(surface?.querySelectorAll("[data-canvas-exchange]") ?? [])].map((one) => ({
        kind: one.getAttribute("data-canvas-exchange"),
        shows: one.textContent.length,
      })),
      folds: surface?.querySelectorAll("[aria-expanded], [data-canvas-round-toggle]").length ?? -1,
      approveAll: [...document.querySelectorAll("[data-canvas-review-row] button")].some((one) => /Approve All/.test(one.textContent)),
      world: document.querySelector('[data-canvas-screen="welcome"]')?.getBoundingClientRect().toJSON() ?? null,
    };
  }, ID);
const shot = async (page, name) => {
  if (!PROOF) return;
  mkdirSync(PROOF, { recursive: true });
  await page.screenshot({ path: path.join(PROOF, `${name}.png`) });
};

test("a long thread's box stays on screen, oldest first, every exchange shown whole", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withThread(async ({ browser, base }) => {
    for (const viewport of [{ width: 1440, height: 900 }, { width: 1024, height: 640 }]) {
      const { page, context } = await openPage(browser, base, viewport);
      await openNote(page);
      const seen = await layout(page);
      const at = `${viewport.width}x${viewport.height}`;
      assert.ok(seen.box, at);
      assert.ok(seen.box.bottom <= seen.rowTop + 0.5, `${at}: the box ends above the review row and the window (${seen.box.bottom} > ${seen.rowTop})`);
      assert.ok(seen.box.top >= seen.barsBottom - 0.5, `${at}: the box starts under the top bars (${seen.box.top} < ${seen.barsBottom})`);
      assert.ok(seen.box.height <= Math.floor((viewport.height * 2) / 3) + 0.5, `${at}: two thirds of the window at most (${seen.box.height})`);
      assert.ok(seen.scrolls, `${at}: its words scroll inside`);
      assert.ok(seen.send && seen.send.bottom <= seen.box.bottom + 0.5 && seen.send.top >= seen.box.top, `${at}: Send shows in the box with the words at their top`);
      assert.ok(seen.close && seen.close.top >= seen.box.top, `${at}: the X shows`);
      assert.deepEqual(seen.exchanges.map((one) => one.kind), ["answer", "question"], `${at}: the earlier answer above the newer question`);
      assert.equal(seen.folds, 0, `${at}: nothing folds`);
      assert.ok(seen.exchanges[0].shows > THREAD.answer.text.length && seen.exchanges[1].shows > THREAD.question.text.length - 10, `${at}: both shown whole`);
      if (viewport.width === 1024) await shot(page, "box-small-window");
      else await shot(page, "his-case-after");
      /* A wheel over the box scrolls its words, not the canvas. */
      await page.mouse.move(seen.box.left + 200, seen.box.top + 200);
      await page.mouse.wheel(0, 300);
      await sleep(400);
      const wheeled = await layout(page);
      assert.deepEqual(wheeled.world, seen.world, `${at}: the canvas does not move under a wheel over the box`);
      assert.ok(await page.evaluate((id) => document.querySelector(`[data-canvas-pin-open="${id}"] [data-canvas-note-scroll]`).scrollTop > 0, ID), `${at}: the box scrolls`);
      /* Mid-scroll, no scrolled words show at the box's top edge, beside the X, or at its bottom edge under the pinned row. */
      const edges = await page.evaluate((id) => {
        const surface = document.querySelector(`[data-canvas-pin-open="${id}"] [data-canvas-note-surface]`);
        const box = surface.getBoundingClientRect();
        const words = (x, y) => Boolean(document.elementFromPoint(x, y)?.closest("p, [data-canvas-option]"));
        const xs = [box.left + 30, box.left + box.width / 2, box.right - 60];
        return { top: xs.some((x) => words(x, box.top + 2) || words(x, box.top + 30)), bottom: xs.some((x) => words(x, box.bottom - 1) || words(x, box.bottom - 6)) };
      }, ID);
      assert.deepEqual(edges, { top: false, bottom: false }, `${at}: scrolled words stay under the top band and the pinned row`);
      /* Scrolled to the end, the X and Send are still where they were. */
      await page.evaluate((id) => {
        const surface = document.querySelector(`[data-canvas-pin-open="${id}"] [data-canvas-note-scroll]`);
        surface.scrollTop = surface.scrollHeight;
      }, ID);
      await sleep(300);
      const end = await layout(page);
      assert.ok(Math.abs(end.close.top - seen.close.top) < 1 && Math.abs(end.send.top - seen.send.top) < 1, `${at}: X and Send stay put while the words scroll`);
      await context.close();
    }
  });
});

test("one rule for what waits: the box asks, Send takes the answer and shows it as theirs, Approve All is not offered for it", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withThread(async ({ browser, base, paths, readCommentFile }) => {
    const { page, context } = await openPage(browser, base, { width: 1440, height: 900 });
    await openNote(page);
    const before = await layout(page);
    assert.equal(await page.locator(`[data-canvas-pin-open="${ID}"] [data-canvas-choices-mode="form"]`).count(), 1, "the box asks");
    await page.locator(`[data-canvas-pin-open="${ID}"] [data-canvas-choices] textarea`).fill("The date beside the title, yes.");
    await page.locator(`[data-canvas-pin-open="${ID}"] button`, { hasText: /^Send$/ }).click();
    await sleep(1500);
    const text = await page.locator(`[data-canvas-pin-open="${ID}"]`).innerText();
    assert.doesNotMatch(text, /Not sent/, `the answer is taken: ${text.slice(-300)}`);
    const record = (await readCommentFile(paths)).comments.find((one) => one.id === ID);
    assert.equal(record.question.reply?.text, "The date beside the title, yes.", "written as the answer to the question");
    assert.equal(record.answer.reply.text, THREAD.reply, "the earlier answer keeps its own reply");
    const read = await page.evaluate((id) => [...document.querySelectorAll(`[data-canvas-pin-open="${id}"] [data-canvas-exchange], [data-canvas-pin-open="${id}"] [data-canvas-reply-words]`)].map((one) => ({ kind: one.getAttribute("data-canvas-exchange") ?? "reply", text: one.textContent })), ID);
    /* Nothing folds, so the earlier answer shows with the reviewer's own words on it, and the new answer sits below the question. */
    assert.deepEqual(read.map((one) => one.kind), ["answer", "reply", "question", "reply"], "each reply under what it answers");
    assert.ok(read[1].text.includes(THREAD.reply.slice(0, 40)), "the earlier answer keeps its own reply");
    assert.ok(read[3].text.includes("The date beside the title, yes."), "the answer shows as theirs, below the question");
    await shot(page, "his-answer-sent");
    assert.ok(!before.approveAll, "Approve All was not offered while the only note in the row waited for the reviewer's answer");
    await context.close();
  });
});

test("the box moves by its top strip: never the canvas, never out of the window, forgotten when it closes; fields, buttons and the X keep their presses", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withThread(async ({ browser, base }) => {
    const { page, context } = await openPage(browser, base, { width: 1440, height: 900 }, { video: PROOF ? path.join(PROOF, "video") : null });
    await openNote(page);
    const start = await layout(page);
    const strip = await page.locator(`[data-canvas-pin-open="${ID}"] [data-canvas-box-drag]`).boundingBox();
    const from = { x: strip.x + strip.width / 2, y: strip.y + strip.height / 2 };
    const drag = async (to, origin = from) => {
      await page.mouse.move(origin.x, origin.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 8 });
      await page.mouse.up();
      await sleep(300);
    };
    await drag({ x: from.x - 300, y: from.y + 40 });
    const moved = await layout(page);
    assert.ok(Math.abs(moved.box.left - (start.box.left - 300)) < 1.5, `the box follows the pointer (${moved.box.left} vs ${start.box.left - 300})`);
    assert.deepEqual(moved.world, start.world, "the canvas does not move");
    await shot(page, "box-moved");
    const stripNow = await page.locator(`[data-canvas-pin-open="${ID}"] [data-canvas-box-drag]`).boundingBox();
    await drag({ x: -500, y: 5000 }, { x: stripNow.x + stripNow.width / 2, y: stripNow.y + stripNow.height / 2 });
    const edge = await layout(page);
    assert.ok(Math.abs(edge.box.left) < 1 && edge.box.bottom <= edge.window.height + 0.5 && edge.box.top >= edge.barsBottom - 0.5, `it stops at the window's edge: ${JSON.stringify(edge.box)}`);
    /* A press on its words field or on a button moves nothing. */
    const fieldAt = page.locator(`[data-canvas-pin-open="${ID}"] [data-canvas-choices] textarea`);
    await fieldAt.scrollIntoViewIfNeeded();
    await sleep(300);
    const scrolled = await layout(page);
    const field = await fieldAt.boundingBox();
    await drag({ x: field.x + 160, y: field.y + 30 }, { x: field.x + 20, y: field.y + 10 });
    const still = await layout(page);
    assert.deepEqual(still.box, scrolled.box, "a drag from the field moves nothing");
    /* The X still closes, and reopened the box lands by its highlight as before. */
    await page.locator(`[data-canvas-pin-open="${ID}"] button[aria-label="Close"]`).click();
    await sleep(900);
    assert.equal(await page.locator(`[data-canvas-pin-open="${ID}"]`).count(), 0, "the X closes");
    await openNote(page);
    const again = await layout(page);
    assert.ok(Math.abs(again.box.left - start.box.left) < 1.5 && Math.abs(again.box.top - start.box.top) < 1.5, `reopened by its highlight: ${JSON.stringify([again.box, start.box])}`);
    await context.close();
  });
});
