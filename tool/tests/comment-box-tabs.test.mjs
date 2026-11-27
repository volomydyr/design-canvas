/**
 * A comment's rounds as tabs in its box, in a real browser on the lab canvas (lab-canvas.mjs) served by the canvas's own server,
 * with the comments of fixtures/comment-thread/rounds.mjs:
 *   - tabs only for a comment with more than one round; the newest round's tab selected each time the box opens
 *   - an earlier round read only: its pieces in order, options not pressable, pictures as thumbnails, only the X and the eye
 *   - nothing in the box folds or expands, on any tab
 *   - every piece is labeled "You" or "Your agent" and nothing else; no rule or border inside the box
 *   - what scrolls inside the box shows a thumb in a solid grey that differs from the box's own fill
 *   - the box grows with the round it shows up to two thirds of the window and the room between the top bars and the review row;
 *     past that the round's middle scrolls, the tabs, the X and the actions row fixed
 *   - six rounds: the tab group scrolls sideways inside itself, one row, opened with the newest tab in view; a wheel over it
 *     scrolls it, not the canvas
 *   - a press on a tab selects it, a press beside the tabs drags the box; the arrow keys move between tabs and Tab goes on into
 *     the round
 *
 * Browser test: DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/comment-box-tabs.test.mjs
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { browserSkip, withPort } from "./browser-port.mjs";
import * as rounds from "./fixtures/comment-thread/rounds.mjs";
import { buildLabCanvas } from "./lab-canvas.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
/* Lab notes (every note waiting), each alone on its screen once the others there leave. */
const ASKING = "c5"; // item-list
const APPROVE = "c7"; // item-detail
const SINGLE = "c3"; // sign-in-error
const SIX = "c8"; // item-edit
const SIX_LONG = "c4"; // home

async function withRounds(fn) {
  const out = mkdtempSync(path.join(tmpdir(), "canvas-box-tabs-"));
  const before = process.env.CANVAS_ANSWERS_FILE;
  try {
    await buildLabCanvas({ out, reviewing: false });
    process.env.CANVAS_ANSWERS_FILE = path.join(out, "machine", "answers.json");
    const canvasDir = path.join(out, "design-canvas");
    const { commentPaths, readCommentFile, writeCommentFile } = await import(pathToFileURL(path.join(SKILL, "core", "comment-file.mjs")).href);
    const paths = commentPaths(canvasDir, "sample");
    const file = await readCommentFile(paths);
    const t = (minute) => new Date(Date.UTC(2026, 10, 20, 12, 0) + minute * 60_000).toISOString();
    const written = {
      [ASKING]: rounds.asking(t, rounds.attachScreenshots(canvasDir, "sample", ASKING)),
      [APPROVE]: rounds.approve(t),
      [SINGLE]: rounds.single(t),
      [SIX]: rounds.six(t),
      [SIX_LONG]: rounds.six(t, { long: true }),
    };
    const mine = new Set(Object.keys(written));
    const screens = new Set(file.comments.filter((one) => mine.has(one.id)).map((one) => one.screenId));
    const comments = file.comments.filter((one) => mine.has(one.id) || !screens.has(one.screenId)).map((one) => (written[one.id] ? { ...one, ...written[one.id] } : one));
    /* The lab's own set-up takes the other comments of these screens out, as the reviewer deleting them would. */
    await writeCommentFile(paths, { ...file, comments }, "the lab's comments for this test", { removes: { reviewer: true } });
    await withPort(async (port) => {
      const { canvasApp, listen } = await import(pathToFileURL(path.join(SKILL, "tool", "server", "app.mjs")).href);
      const app = await canvasApp({ projectRoot: out, recapture: () => null });
      const close = await listen(app.handle, port);
      const browser = await chromium.launch();
      try {
        await fn({ browser, base: `http://127.0.0.1:${port}` });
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

async function openPage(browser, base, viewport = { width: 1440, height: 900 }) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  await page.goto(`${base}/design-canvas/sample`);
  await page.waitForSelector(`[data-canvas-pin="${ASKING}"]`);
  await sleep(1200);
  return { page, context };
}
const openNote = async (page, id) => {
  await page.evaluate((one) => window.__devCanvas.openPin(one), id);
  await page.waitForSelector(`[data-canvas-pin-open="${id}"] [data-canvas-note-surface]`, { timeout: 15_000 });
  await sleep(1500);
};
const closeNote = async (page, id) => {
  await page.locator(`[data-canvas-pin-open="${id}"] button[aria-label="Close"]`).click();
  await page.waitForSelector(`[data-canvas-pin-open="${id}"]`, { state: "detached" });
  await sleep(400);
};
/** What the open box shows, in window pixels where it matters. */
const look = (page, id) =>
  page.evaluate((one) => {
    const box = document.querySelector(`[data-canvas-pin-open="${one}"]`);
    const surface = box?.querySelector("[data-canvas-note-surface]");
    const rect = (el) => {
      const r = el?.getBoundingClientRect();
      return r ? { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height } : null;
    };
    const visible = (el) => el && el.getClientRects().length > 0 && !el.closest("[hidden]");
    const list = box?.querySelector("[role='tablist']");
    const tabs = [...(box?.querySelectorAll("[role='tab']") ?? [])];
    const panel = [...(box?.querySelectorAll("[role='tabpanel']") ?? [])].find(visible) ?? null;
    const scroller = surface?.querySelector("[data-canvas-note-scroll]");
    const rows = [...document.querySelectorAll("[data-canvas-review-row], [data-canvas-undo]")].map(rect).filter((r) => r && r.height > 0);
    const bars = [...document.querySelectorAll("[data-canvas-toolbar], [data-canvas-zoombar]")].map(rect).filter((r) => r && r.height > 0);
    const row = [...(box?.querySelectorAll("[data-canvas-pinned-row]") ?? [])].find(visible);
    return {
      tabs: tabs.map((tab) => ({ text: tab.textContent, selected: tab.getAttribute("aria-selected") === "true", rect: rect(tab), focused: document.activeElement === tab })),
      list: list ? { rect: rect(list), scrollWidth: list.scrollWidth, clientWidth: list.clientWidth, scrollLeft: list.scrollLeft } : null,
      round: panel?.getAttribute("data-canvas-round") ?? null,
      buttons: [...(box?.querySelectorAll("button") ?? [])].filter(visible).map((b) => b.textContent.trim() || b.getAttribute("aria-label")),
      fields: [...(box?.querySelectorAll("textarea, input, [role='radio']") ?? [])].filter(visible).length,
      options: [...(panel?.querySelectorAll("[data-canvas-option]") ?? [])].length,
      pictures: [...(panel?.querySelectorAll("[data-canvas-pictures] img") ?? [])].length,
      folds: box?.querySelectorAll("[aria-expanded], [data-canvas-round-toggle]").length ?? -1,
      labels: [...(box?.querySelectorAll("[data-canvas-piece-label]") ?? [])].filter(visible).map((one) => one.textContent),
      /* Any drawn line: a border on any side, or a filled strip a pixel or two high, wider than a control. */
      lines: [...(box?.querySelectorAll("*") ?? [])].filter(visible).filter((el) => {
        const css = getComputedStyle(el);
        const bordered = ["Top", "Right", "Bottom", "Left"].some((side) => parseFloat(css[`border${side}Width`]) > 0 && css[`border${side}Style`] !== "none");
        const r = el.getBoundingClientRect();
        const strip = r.height > 0 && r.height <= 2 && r.width > 40 && css.backgroundColor !== "rgba(0, 0, 0, 0)";
        return bordered || strip;
      }).length,
      box: rect(surface),
      /* Set only by a drag of the box by hand (`useBoxDrag`). */
      dragged: surface?.style.translate ?? "",
      close: rect(box?.querySelector('button[aria-label="Close"]')),
      row: rect(row),
      scrolls: scroller ? scroller.scrollHeight > scroller.clientHeight + 1 : false,
      window: { width: innerWidth, height: innerHeight },
      rowTop: Math.min(innerHeight, ...rows.map((r) => r.top)),
      barsBottom: Math.max(0, ...bars.map((r) => r.bottom)),
      focusInPanel: Boolean(panel && panel.contains(document.activeElement)),
      world: document.querySelector('[data-canvas-screen="welcome"]')?.getBoundingClientRect().toJSON() ?? null,
    };
  }, id);
/* The box settles after it opens (the view moves to keep it whole): measured until two looks agree, so a press lands where it is. */
const steady = async (page, id) => {
  let was = await look(page, id);
  for (let n = 0; n < 20; n += 1) {
    await sleep(150);
    const now = await look(page, id);
    if (was.box && now.box && Math.abs(now.box.left - was.box.left) < 0.5 && Math.abs(now.box.top - was.box.top) < 0.5) return now;
    was = now;
  }
  return was;
};
/**
 * The scroll thumb's color and the bar's width for a scrolling part of the box, from the page's own style rules (a scrollbar part
 * has no element to ask), beside the fill of the box it sits on.
 */
const scrollThumb = (page, selector) =>
  page.evaluate((sel) => {
    const el = document.querySelector(sel);
    const surface = el?.closest("[data-canvas-note-surface]");
    const found = { color: null, width: 0, fill: surface ? getComputedStyle(surface).backgroundColor : null };
    for (const sheet of document.styleSheets) {
      let rules = [];
      try {
        rules = [...sheet.cssRules];
      } catch {
        continue;
      }
      for (const rule of rules) {
        const text = rule.selectorText ?? "";
        const part = text.match(/^(.*)::-webkit-scrollbar(-thumb)?$/);
        if (!part || !el) continue;
        let matches = false;
        try {
          matches = el.matches(part[1]);
        } catch {
          matches = false;
        }
        if (!matches) continue;
        if (part[2] && rule.style.backgroundColor) found.color = rule.style.backgroundColor;
        if (!part[2] && rule.style.width) found.width = parseFloat(rule.style.width) * (rule.style.width.endsWith("rem") ? 16 : 1);
      }
    }
    return found;
  }, selector);
const tab = (page, id, n) => page.locator(`[data-canvas-pin-open="${id}"] [data-canvas-round-tab="${n}"]`);

test("tabs only with more than one round, the newest selected on open, an earlier round read only, nothing folds", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withRounds(async ({ browser, base }) => {
    const { page, context } = await openPage(browser, base);
    await openNote(page, SINGLE);
    const single = await look(page, SINGLE);
    assert.equal(single.tabs.length, 0, "one round: no tabs");
    assert.equal(single.list, null);
    assert.equal(single.folds, 0, "one round: nothing folds");
    assert.deepEqual(single.labels, ["You", "Claude"], "one round: the same two labels");
    assert.equal(single.lines, 0, "one round: no rule or border");
    await closeNote(page, SINGLE);

    await openNote(page, ASKING);
    const now = await look(page, ASKING);
    assert.deepEqual(now.tabs.map((one) => one.text), ["Round 1", "Round 2", "Round 3"]);
    assert.deepEqual(now.tabs.map((one) => one.selected), [false, false, true], "the newest round is selected");
    assert.equal(now.round, "3");
    assert.ok(now.fields >= 4, "the question's options and field are there to answer");
    for (const word of ["Hide highlight", "Delete", "Edit", "Send"]) assert.ok(now.buttons.includes(word), `${word} on the newest round`);
    assert.equal(now.folds, 0, "nothing folds on the newest round");
    assert.deepEqual(now.labels, ["You", "Claude"], "the newest round: the reviewer's words, then the agent's question");
    assert.equal(now.lines, 0, "no rule or border in the box");
    assert.ok(now.tabs[0].rect.left < now.close.left && Math.abs(now.tabs[0].rect.top - now.close.top) < 12, "the tabs at the top left, beside the X");

    await tab(page, ASKING, 1).click();
    await sleep(500);
    const first = await look(page, ASKING);
    assert.equal(first.round, "1");
    assert.equal(first.fields, 0, "an earlier round has nothing to fill in or pick");
    assert.equal(first.options, 3, "its options are shown");
    assert.equal(first.pictures, 2, "its pictures as thumbnails");
    assert.deepEqual(
      first.buttons.filter((one) => !/^Round \d$/.test(one) && !/^Picture \d of \d$/.test(one)),
      ["Close", "Hide highlight"],
      "only the X and the eye act on an earlier round",
    );
    assert.equal(first.folds, 0, "nothing folds on an earlier round");
    assert.deepEqual(first.labels, ["You", "Claude", "You", "Claude"], "an earlier round: only the two labels");
    assert.equal(first.lines, 0, "no rule or border on an earlier round");
    await tab(page, ASKING, 2).click();
    await sleep(400);
    assert.equal((await look(page, ASKING)).folds, 0);

    await closeNote(page, ASKING);
    await openNote(page, ASKING);
    assert.deepEqual((await look(page, ASKING)).tabs.map((one) => one.selected), [false, false, true], "reopened on the newest round");

    /* The arrow keys move between tabs, and Tab goes on into the round shown. */
    await tab(page, ASKING, 3).focus();
    await page.keyboard.press("ArrowLeft");
    await sleep(300);
    const keyed = await look(page, ASKING);
    assert.equal(keyed.round, "2");
    assert.ok(keyed.tabs[1].selected && keyed.tabs[1].focused, "ArrowLeft selects and focuses Round 2");
    await page.keyboard.press("Tab");
    assert.ok((await look(page, ASKING)).focusInPanel, "Tab moves into the round");
    await closeNote(page, ASKING);

    await openNote(page, APPROVE);
    const approve = await look(page, APPROVE);
    for (const word of ["Dismiss", "Approve", "Approve & Next"]) assert.ok(approve.buttons.includes(word), `${word} on the newest round`);
    assert.equal(approve.folds, 0);
    await context.close();
  });
});

test("the box grows with its round up to two thirds of the window; past it the middle scrolls, the tabs, the X and the actions fixed", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withRounds(async ({ browser, base }) => {
    for (const viewport of [{ width: 1440, height: 900 }, { width: 1024, height: 640 }]) {
      const at = `${viewport.width}x${viewport.height}`;
      const { page, context } = await openPage(browser, base, viewport);
      await openNote(page, SIX_LONG);
      const tall = await look(page, SIX_LONG);
      assert.ok(tall.box.height <= Math.floor((viewport.height * 2) / 3) + 0.5, `${at}: two thirds of the window at most (${tall.box.height})`);
      assert.ok(tall.box.bottom <= tall.rowTop + 0.5 && tall.box.top >= tall.barsBottom - 0.5, `${at}: between the top bars and the review row`);
      assert.ok(tall.scrolls, `${at}: the round's middle scrolls`);
      const thumb = await scrollThumb(page, `[data-canvas-pin-open="${SIX_LONG}"] [data-canvas-note-scroll]`);
      assert.ok(thumb.color && thumb.color !== thumb.fill && !/rgba\(.*,\s*0(\.\d+)?\)$/.test(thumb.color), `${at}: the thumb is a solid grey apart from the box's fill (${JSON.stringify(thumb)})`);
      assert.ok(thumb.width > 0 && thumb.width <= 8, `${at}: a thin bar (${thumb.width})`);
      const scroller = page.locator(`[data-canvas-pin-open="${SIX_LONG}"] [data-canvas-note-scroll]`);
      await scroller.evaluate((node) => (node.scrollTop = node.scrollHeight));
      await sleep(300);
      const end = await look(page, SIX_LONG);
      assert.ok(Math.abs(end.close.top - tall.close.top) < 1, `${at}: the X stays`);
      assert.ok(Math.abs(end.list.rect.top - tall.list.rect.top) < 1, `${at}: the tabs stay`);
      assert.ok(Math.abs(end.row.bottom - tall.row.bottom) < 1 && end.row.bottom <= end.box.bottom + 0.5, `${at}: the actions row stays at the bottom`);
      /* A short round: the box shrinks to it, nothing scrolls. */
      await tab(page, SIX_LONG, 1).click();
      await sleep(500);
      const short = await look(page, SIX_LONG);
      assert.ok(short.box.height < tall.box.height - 40, `${at}: the box grows with the round it shows (${short.box.height} vs ${tall.box.height})`);
      assert.ok(!short.scrolls, `${at}: a short round does not scroll`);
      await context.close();
    }
  });
});

test("six rounds: the tabs scroll sideways inside their group, one row, the newest in view; a wheel scrolls them, not the canvas", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withRounds(async ({ browser, base }) => {
    const { page, context } = await openPage(browser, base);
    await openNote(page, SIX);
    const seen = await look(page, SIX);
    assert.equal(seen.tabs.length, 6);
    assert.ok(seen.tabs[5].selected, "Round 6 selected");
    assert.ok(seen.list.scrollWidth > seen.list.clientWidth, "the tabs overflow the group, which scrolls");
    assert.ok(seen.list.rect.right <= seen.close.left, "the group stops before the X");
    assert.ok(new Set(seen.tabs.map((one) => Math.round(one.rect.top))).size === 1, "one row");
    const newest = seen.tabs[5].rect;
    assert.ok(newest.left >= seen.list.rect.left - 0.5 && newest.right <= seen.list.rect.right + 0.5, "the newest tab is in view");
    await page.mouse.move(seen.list.rect.left + 30, seen.list.rect.top + seen.list.rect.height / 2);
    await page.mouse.wheel(0, -400);
    await sleep(400);
    const wheeled = await look(page, SIX);
    assert.ok(wheeled.list.scrollLeft < seen.list.scrollLeft, "the wheel scrolls the tabs");
    assert.deepEqual(wheeled.world, seen.world, "the canvas does not move");
    await tab(page, SIX, 1).click();
    await sleep(300);
    assert.equal((await look(page, SIX)).round, "1");
    await context.close();
  });
});

test("a press on a tab selects it, a press beside the tabs drags the box", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withRounds(async ({ browser, base }) => {
    const { page, context } = await openPage(browser, base);
    await openNote(page, ASKING);
    const start = await steady(page, ASKING);
    const drag = async (from, to) => {
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 8 });
      await page.mouse.up();
      await sleep(300);
    };
    /* The cursor: grab only over the strip that drags; the normal one over the box, a pointer over a tab, text over the field. */
    const cursors = await page.evaluate((id) => {
      const box = document.querySelector(`[data-canvas-pin-open="${id}"]`);
      const at = (sel) => {
        const el = box.querySelector(sel);
        return el ? getComputedStyle(el).cursor : null;
      };
      return { strip: at("[data-canvas-box-drag]"), body: at("[data-canvas-note-scroll]"), words: at("[data-canvas-piece] p"), tab: at("[role='tab']"), field: at("textarea") };
    }, ASKING);
    assert.deepEqual(cursors, { strip: "grab", body: "default", words: "default", tab: "pointer", field: "text" }, "grab only on the drag strip");
    /* On a tab: it selects, the box stays. */
    const one = start.tabs[0].rect;
    await drag({ x: one.left + one.width / 2, y: one.top + one.height / 2 }, { x: one.left + one.width / 2 + 2, y: one.top + one.height / 2 });
    const pressed = await steady(page, ASKING);
    assert.ok(pressed.box, "the box stays open");
    assert.equal(pressed.round, "1", "the tab is selected");
    assert.equal(pressed.dragged, "", "a press on a tab does not drag the box");
    /* Beside the tabs, in the band: the box follows. */
    const beside = { x: (pressed.list.rect.right + pressed.close.left) / 2, y: pressed.list.rect.top + pressed.list.rect.height / 2 };
    assert.ok(pressed.close.left - pressed.list.rect.right > 20, "there is room beside the tabs");
    await drag(beside, { x: beside.x - 240, y: beside.y + 30 });
    const moved = await look(page, ASKING);
    assert.ok(Math.abs(moved.box.left - (pressed.box.left - 240)) < 1.5, `the box follows the pointer (${moved.box.left} vs ${pressed.box.left - 240})`);
    assert.notEqual(moved.dragged, "", "moved by the drag");
    assert.deepEqual(moved.world, pressed.world, "the canvas does not move");
    await context.close();
  });
});

test("an outline reaching past its screen is cut at the screen's edges, its pin whole", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withRounds(async ({ browser, base }) => {
    const { page, context } = await openPage(browser, base);
    /* Widen one of the sign-in screen's areas past the frame's right and top edges, as a drag past them would leave it. */
    const seen = await page.evaluate(() => {
      const frame = document.querySelector('[data-canvas-screen="sign-in"]');
      const ring = frame?.querySelector("[data-canvas-outline-tone]");
      const clip = ring?.closest("[data-canvas-outline-clip]");
      if (!ring || !clip) return null;
      ring.style.left = "80%";
      ring.style.width = "40%";
      ring.style.top = "-10%";
      const c = clip.getBoundingClientRect();
      const pin = frame.querySelector("[data-canvas-pin]")?.getBoundingClientRect();
      return { overflow: getComputedStyle(clip).overflow, clip: c.toJSON(), picture: clip.parentElement?.parentElement?.getBoundingClientRect().toJSON(), pin: pin?.toJSON() };
    });
    assert.ok(seen, "an outline and its clip on the screen");
    assert.equal(seen.overflow, "hidden", "the outline is cut at the clip");
    for (const side of ["left", "top", "right", "bottom"]) assert.ok(Math.abs(seen.clip[side] - seen.picture[side]) < 1, `the cut is the picture's ${side} edge`);
    assert.ok(seen.pin && seen.pin.width > 0, "the pin is drawn");
    await context.close();
  });
});

test("while a box is open, the other comments of its screen keep their pins and lose their outlines; other screens untouched", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withRounds(async ({ browser, base }) => {
    const { page, context } = await openPage(browser, base);
    /* The lab's three waiting notes on the sign-in screen (c2, c16, c30), and the welcome screen's three beside it. Both screens
       are drawn on the tab the canvas opens on (the card list belongs to an exploration, drawn only on its own tab). */
    const marks = (screen) =>
      page.evaluate((one) => {
        const frame = document.querySelector(`[data-canvas-screen="${one}"]`);
        const outlines = [...(frame?.querySelectorAll("[data-canvas-outline-tone]") ?? [])];
        return {
          drawn: outlines.filter((el) => getComputedStyle(el).opacity === "1").length,
          faded: outlines.filter((el) => getComputedStyle(el).opacity === "0").map((el) => getComputedStyle(el).pointerEvents),
          current: outlines.filter((el) => el.hasAttribute("data-canvas-outline-current") && getComputedStyle(el).opacity === "1").length,
          pins: frame?.querySelectorAll("[data-canvas-pin]").length ?? 0,
        };
      }, screen);
    const before = { cards: await marks("sign-in"), compact: await marks("welcome") };
    assert.equal(before.cards.drawn, 3, "at rest, three outlines on the screen");
    assert.equal(before.compact.drawn, 3, "and three on the other");
    await openNote(page, "c16");
    await sleep(400);
    const open = { cards: await marks("sign-in"), compact: await marks("welcome") };
    assert.equal(open.cards.drawn, 1, "only the open comment's outline is drawn on its screen");
    assert.equal(open.cards.current, 1, "and it is the open one's");
    assert.equal(open.cards.pins, 3, "every pin stays");
    assert.deepEqual(open.cards.faded, ["none", "none"], "the others are faded out and take no pointer");
    assert.deepEqual(open.compact, before.compact, "another screen is untouched");
    await closeNote(page, "c16");
    await sleep(400);
    assert.equal((await marks("sign-in")).drawn, 3, "closed, every outline is back");
    await context.close();
  });
});
