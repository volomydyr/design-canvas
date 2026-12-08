/**
 * Review mode for the comments (core/canvas-focus.tsx), in a real browser, on the lab canvas (lab-canvas.mjs) served by the
 * canvas's own server, with the mode switched on by the address (`?review-mode`):
 *   - entering: the review row's switch (Canvas, Review Mode) is the one way in and out from the row: Review Mode opens the mode on
 *     the item the row stands on, Canvas leaves it as Escape does, and the canvas under it does not move; the arrows on the canvas
 *     only move the canvas;
 *   - the layout: a veil over the live canvas (the canvas still drawn under it), the picture card on the left and on the right
 *     the canvas's own comment box at its own width and look, the two centered as a pair; the top bar and the review row kept, the
 *     top bar showing the item's own tab and device, Find hidden, and only the item's own comment drawn on the picture; no panel,
 *     no name above the picture, no Open, switches or zoom in the mode; a long page at reading width, scrolled inside its card to
 *     the outline;
 *   - a worked comment with its rounds: its words, Round 1 and the agent's Answer, the eye, Dismiss and Approve & Next in the box,
 *     no plain Approve; Dismiss opens the field in the box; Approve & Next moves to the next one, and back on it, it is grey with
 *     Undo Approve, which puts it back;
 *   - a comment holding the agent's question: Question, the options, the field, Edit and Send in the box; after Send it stays in
 *     the walk;
 *   - writing a new comment on the picture: Comment, a drag, the canvas's new-comment box placed against its outline on the
 *     picture as on the canvas, inside the window and not in the column; the item's box stays as it is (no read-only copy, no
 *     Copy) and takes no press until Save; then the new comment stays drawn until another item is shown;
 *   - a changed screen and a new screen: a comment's box at its width and place, its X, the screen's name and one action,
 *     Mark Seen & Next, in Approve & Next's look; Hold to See Before under the card's left corner at the box's control size;
 *     Mark Seen & Next goes on to the next item still waiting; back on it, Undo Mark Seen in the same place; Next from the last
 *     comment goes into the changed screens in the mode;
 *   - the Design System canvas: a changed part, a new part and a comment on a part's card, in the same mode, with the card alone;
 *     its parts list under the veil, out of reach;
 *   - the veil: the canvas's stage grey below the original's 0.9, the box darker than it, card and box lifted by a shadow; in the
 *     light theme the light stage, not near white, the canvas still painted under it, the card with a hairline and a soft shadow;
 *   - moving and leaving: the Left and Right keys and the arrows step, the top bar's device follows; a press on the veil, Escape,
 *     the box's X and the switch's Canvas close it; the canvas under the mode never moves, so leaving finds it exactly as it
 *     was when the mode opened (tab, device, camera and zoom, to the pixel), from any tab, device and camera; a pressed tab opens
 *     that tab.
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/review-mode.test.mjs
 */
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { browserSkip, withPort } from "./browser-port.mjs";
import { buildLabCanvas } from "./lab-canvas.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");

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

async function withLab(fn, prepare = null) {
  const out = mkdtempSync(path.join(tmpdir(), "canvas-review-mode-"));
  const before = process.env.CANVAS_ANSWERS_FILE;
  try {
    const built = await buildLabCanvas({ out, queues: true });
    /* A note's id by its screen and state: the lab numbers its notes in order, so ids shift with what it holds. */
    const idOf = (screenId, state) => built.listed.find((one) => one.canvas === "sample" && one.screenId === screenId && one.state === state)?.id;
    const ids = {
      worked: idOf("home", "review"),
      asked: idOf("sign-in-error", "question"),
      askedNext: built.listed.filter((one) => one.canvas === "sample" && one.state === "question")[1]?.id,
      phone: idOf("item-list-phone", "review"),
      long: idOf("item-history", "review"),
    };
    process.env.CANVAS_ANSWERS_FILE = path.join(out, "machine", "answers.json");
    /* A worked note with an earlier round, and the agent's question with options to pick from. */
    const { commentPaths, readCommentFile, writeCommentFile } = await import(pathToFileURL(path.join(SKILL, "core", "comment-file.mjs")).href);
    const paths = commentPaths(path.join(out, "design-canvas"), "sample");
    const file = await readCommentFile(paths);
    const at = (m) => new Date(Date.UTC(2026, 10, 1, 9, m)).toISOString();
    const extra = {
      [ids.worked]: { history: [{ note: `Earlier words of ${ids.worked}`, at: at(1), answer: "First try" }] },
      [ids.asked]: { question: { text: `Which one do you mean in ${ids.asked}?`, options: ["The first one", "The second one"], at: at(3) } },
    };
    /* The long page's comments, lowest first: the lowest and the highest wait for review, as the long page's own one does. */
    const onLong = file.comments.filter((one) => one.screenId === "item-history").sort((a, b) => b.region.yPct - a.region.yPct);
    const worked = file.comments.find((one) => one.id === ids.long);
    ids.lowest = onLong[0]?.id;
    ids.highest = onLong[onLong.length - 1]?.id;
    for (const one of [onLong[0], onLong[onLong.length - 1]]) {
      if (one && one.id !== ids.long) extra[one.id] = { ...(extra[one.id] ?? {}), consumedAt: worked.consumedAt, answer: { ...worked.answer, text: `Done for ${one.id}` }, state: worked.state ?? null, approvedAt: undefined, removedAt: undefined, question: undefined };
    }
    /* The row walks a tab's comments in the file's order, so the lowest is put right after the highest: one step goes from one to
       the other on the same page. */
    let written = file.comments.map((one) => (extra[one.id] ? { ...one, ...extra[one.id] } : one));
    if (ids.lowest && ids.highest && ids.lowest !== ids.highest) {
      const low = written.find((one) => one.id === ids.lowest);
      written = written.filter((one) => one.id !== ids.lowest);
      written.splice(written.findIndex((one) => one.id === ids.highest) + 1, 0, low);
    }
    /* The lab sets its records as the reviewer would on the canvas (the keep-comments guard lets only the reviewer take sent notes out). */
    await writeCommentFile(paths, { ...file, comments: written }, "the lab's comments", { removes: { reviewer: true } });
    /* The changed screen kept its earlier picture, as a capture keeps it (`shots/<slug>/previous/`): the item list's picture. */
    {
      const shots = path.join(out, "design-canvas", "shots", "sample");
      const manifest = JSON.parse(readFileSync(path.join(shots, "manifest.json"), "utf8"));
      const now = manifest.shots.find((one) => one.screenId === "item-list-empty");
      const was = manifest.shots.find((one) => one.screenId === "item-list");
      mkdirSync(path.join(shots, "previous"), { recursive: true });
      copyFileSync(path.join(out, was.file), path.join(shots, "previous", "item-list-empty.webp"));
      /* The worked comment's screen changed too: a comment on a changed screen offers Hold to See Before. */
      const home = manifest.shots.find((one) => one.screenId === "home");
      copyFileSync(path.join(out, was.file), path.join(shots, "previous", "home.webp"));
      writeFileSync(
        path.join(shots, "previous", "index.json"),
        JSON.stringify({
          frames: {
            "item-list-empty": { hash: `${was.hash}-before`, current: now.hash, w: was.w, h: was.h },
            home: { hash: `${was.hash}-home-before`, current: home.hash, w: was.w, h: was.h },
          },
        }),
      );
    }
    /* A changed part and a new part on the Design System canvas, seen before, so a first visit keeps them waiting. A part with notes
       of its own is reviewed through them, never as changed (`waitingOn`), so the changed one carries none. */
    const ds = commentPaths(path.join(out, "design-canvas"), "design-system");
    const dsFile = await readCommentFile(ds);
    await writeCommentFile(ds, {
      ...dsFile,
      comments: dsFile.comments.filter((one) => one.screenId !== "system:icon-button"),
      waiting: { "system:icon-button": "changed", "system:button": "new" },
      viewedAt: "2026-11-01T07:00:00.000Z",
    }, "the lab's comments", { removes: { reviewer: true } });
    if (prepare) await prepare({ paths, readCommentFile, writeCommentFile, listed: built.listed, ids });
    await withPort(async (port) => {
      const { canvasApp, listen } = await import(pathToFileURL(path.join(SKILL, "tool", "server", "app.mjs")).href);
      const app = await canvasApp({ projectRoot: out, recapture: () => null });
      const close = await listen(app.handle, port);
      const browser = await chromium.launch();
      try {
        await fn({ browser, base: `http://127.0.0.1:${port}`, ids });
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

async function openCanvas(browser, base, search = "?review-mode", options = {}, slug = "sample") {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, ...options });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${base}/design-canvas/${slug}${search}`);
  await page.waitForSelector("[data-canvas-toolbar]");
  await rest(page);
  return { context, page, errors };
}
/** Opened on one comment by the address. */
async function openOn(browser, base, id, options, slug) {
  const opened = await openCanvas(browser, base, `?review-mode=${id}`, options, slug);
  await opened.page.waitForSelector(`[data-canvas-review-mode-view="${id}"][data-open="true"]`, { timeout: 15_000 }).catch(async (error) => {
    const row = await opened.page.locator("[data-canvas-review-row]").first().textContent().catch(() => null);
    const shown = await opened.page.locator("[data-canvas-review-mode-view]").first().getAttribute("data-canvas-review-mode-view").catch(() => null);
    throw new Error(`review mode did not open on ${id} (row: ${row}; mode on: ${shown}; page errors: ${opened.errors.join(" | ") || "none"}): ${error.message}`);
  });
  await rest(opened.page);
  return opened;
}
/** The row's mode switch: presses the part not in effect, entering review mode from the canvas or leaving it. */
const toggle = async (page) => {
  const open = (await page.locator("[data-canvas-review-mode-switch]").first().getAttribute("data-canvas-review-mode-switch")) === "review";
  await page.locator(`[data-canvas-review-row] [data-canvas-review-mode-part="${open ? "canvas" : "review"}"]`).first().click();
};
const arrow = (page, name) => page.locator(`[data-canvas-review-row] button[aria-label="${name}"]`).first();
/** The column on the right that holds the canvas's boxes. */
const panel = (page) => page.locator("[data-canvas-review-side]");
const inPanel = (page, name) => panel(page).getByRole("button", { name, exact: true }).first();
/** What the page shows of review mode. */
const read = (page) =>
  page.evaluate(() => {
    const view = document.querySelector("[data-canvas-review-mode-view]");
    const open = view?.getAttribute("data-open") === "true";
    const box = (el) => {
      const r = el?.getBoundingClientRect();
      return r ? { x: r.x, y: r.y, w: r.width, h: r.height } : null;
    };
    const picture = document.querySelector("[data-canvas-review-picture]");
    const side = document.querySelector("[data-canvas-review-side]");
    /* The item's box: the open comment's, or a screen's; the canvas's surface inside it carries the look. */
    const itemBox = side?.querySelector("[data-canvas-review-body] [data-canvas-pin-open], [data-canvas-review-screen]") ?? null;
    const surface = itemBox?.querySelector("[data-canvas-note-surface]") ?? null;
    const worlds = [...document.querySelectorAll("[data-canvas-world]")];
    const main = worlds.find((one) => !one.closest("[data-canvas-review-mode-view]")) ?? null;
    return {
      open,
      item: open ? view.getAttribute("data-canvas-review-mode-view") : null,
      row: document.querySelector("[data-canvas-review-row] [data-canvas-review-counter]")?.textContent?.replace(/\s+/g, " ").trim() ?? null,
      switched: document.querySelector("[data-canvas-review-row] [data-canvas-review-mode-switch]")?.getAttribute("data-canvas-review-mode-switch") ?? null,
      bar: (() => {
        const el = document.querySelector("[data-canvas-review]");
        return el ? getComputedStyle(el).backgroundColor : null;
      })(),
      tint: document.querySelector("[data-canvas-review]")?.getAttribute("data-canvas-review-tint") ?? null,
      veil: view
        ? (() => {
            const ground = view.querySelector("[data-canvas-review-veil]");
            return { ...box(view), bg: ground ? getComputedStyle(ground).backgroundColor : null, opacity: ground ? Number(getComputedStyle(ground).opacity) : null };
          })()
        : null,
      cardShadow: (() => {
        const el = picture?.querySelector("[data-canvas-review-card]");
        return el ? getComputedStyle(el).boxShadow : null;
      })(),
      card: box(picture?.querySelector("[data-canvas-review-card]")),
      cardLong: picture?.querySelector("[data-canvas-review-card]")?.getAttribute("data-canvas-review-card") ?? null,
      cardScrolls: (() => {
        const el = picture?.querySelector("[data-canvas-review-card]");
        return el ? { top: el.scrollTop, scrolls: el.scrollHeight > el.clientHeight + 1 } : null;
      })(),
      box: box(itemBox),
      /* The canvas's own box: its radius, fill, shadow and width (its padding sits inside, around its band and its words). */
      look: surface ? { radius: getComputedStyle(surface).borderTopLeftRadius, fill: getComputedStyle(surface).backgroundColor, width: Math.round(surface.getBoundingClientRect().width), shadow: getComputedStyle(surface).boxShadow !== "none" } : null,
      boxBg: surface ? getComputedStyle(surface).backgroundColor : null,
      pins: picture ? [...picture.querySelectorAll("[data-canvas-pin]")].map((one) => ({ id: one.getAttribute("data-canvas-pin"), tone: one.getAttribute("data-canvas-pin-tone") })) : [],
      outline: box(picture?.querySelector("[data-canvas-outline-current]")),
      number: picture?.querySelector("[data-canvas-pin-current] [data-canvas-pin-disc]")?.textContent ?? null,
      kind: view?.getAttribute("data-canvas-review-mode-kind") ?? null,
      body: side?.textContent ?? "",
      tab: [...document.querySelectorAll("[data-canvas-toolbar] [data-canvas-bar] button[aria-pressed='true']")].map((one) => one.textContent?.trim()).find((one) => one) ?? null,
      device: document.querySelector("[data-canvas-device][aria-pressed='true']")?.getAttribute("data-canvas-device") ?? null,
      find: Boolean(document.querySelector("[data-canvas-zoombar] [data-canvas-new='search']")),
      mainCamera: main?.style.transform ?? null,
      canvasUnder: Boolean(main && getComputedStyle(main).visibility === "visible" && main.querySelector("[data-canvas-screen], [data-canvas-system-card]")),
      /* What the mode must not hold: a panel, a name above the picture, Open, the frame's switches, a zoom control. */
      gone: {
        panel: document.querySelectorAll("[data-canvas-review-panel], [data-canvas-review-title], [data-canvas-review-scroll]").length,
        title: picture ? picture.querySelectorAll("figcaption:not([data-canvas-foot])").length : 0,
        open: picture ? [...picture.querySelectorAll("[data-canvas-open], [data-canvas-today], [data-canvas-twin], [data-canvas-twins]")].filter((one) => one.getClientRects().length > 0).length : 0,
        zoom: view ? view.querySelectorAll("[aria-label='Zoom in'], [aria-label='Zoom out'], [title='Fit everything']").length : 0,
      },
    };
  });
/** A tab of the top bar, other than the one shown, that holds something of the review in the mode (not off), by its words. */
const usableTab = (page) =>
  page.evaluate(
    () =>
      [...document.querySelectorAll("[data-canvas-toolbar] [data-canvas-bar] button:not([data-canvas-device]):not([data-canvas-origins-toggle])")]
        .filter((one) => one.getAttribute("aria-pressed") !== "true" && one.getAttribute("aria-disabled") !== "true")
        .map((one) => one.textContent?.trim())
        .find((one) => one) ?? null,
  );
/** The canvas's camera, to the pixel. */
const camera = (page) =>
  page.evaluate(() => {
    const at = window.__devCanvas.read();
    return { x: Math.round(at.x), y: Math.round(at.y), z: Number(at.z.toFixed(4)) };
  });

test("entering: the switch's Review Mode opens the mode on the item, Canvas leaves it as Escape does; the arrows on the canvas only move the canvas", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async ({ browser, base, ids }) => {
    const { context, page, errors } = await openCanvas(browser, base);
    const before = await read(page);
    assert.equal(before.open, false);
    assert.equal(before.switched, "canvas", "Canvas is the part in effect");
    assert.match(before.row ?? "", /^1 of \d+$/);
    assert.equal(await page.locator("[data-canvas-review-row] [data-canvas-review-mode-part='canvas']").getAttribute("aria-pressed"), "true");
    await toggle(page);
    await rest(page);
    const after = await read(page);
    assert.equal(after.open, true, "Review Mode opens the mode");
    assert.equal(after.switched, "review", "and is then the part in effect");
    assert.equal(after.mainCamera, before.mainCamera, "the canvas under the mode stays where it was");
    assert.equal(after.number, "1", "the item is the row's first");
    await toggle(page);
    await rest(page);
    const left = await read(page);
    assert.equal(left.open, false, "Canvas leaves it");
    assert.equal(left.mainCamera, before.mainCamera, "where Escape leaves it: the canvas as the mode found it");
    /* On the canvas the arrows move the canvas, never into the mode; Review Mode then opens on the item the row moved to. */
    await arrow(page, "Next").click();
    await rest(page);
    const next = await read(page);
    assert.equal(next.open, false, "an arrow does not open the mode");
    assert.match(next.row ?? "", /^2 of \d+$/);
    await toggle(page);
    await rest(page);
    assert.equal((await read(page)).number, "2", "Review Mode opens on the item the row stands on");
    assert.deepEqual(errors, []);
    await context.close();
    /* The switch is part of the bar on every address: a plain one opens the mode from it too. */
    const plain = await openCanvas(browser, base, "");
    assert.equal(await plain.page.locator("[data-canvas-review-mode-switch]").count(), 1);
    await toggle(plain.page);
    await rest(plain.page);
    assert.equal((await read(plain.page)).open, true, "Review Mode opens the mode without anything in the address");
    assert.deepEqual(plain.errors, []);
    await plain.context.close();
  });
});

test("the layout: the veil over the live canvas, the card left and the canvas's own box right as a pair, nothing else", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async ({ browser, base, ids }) => {
    /* A worked note on the phone list; the canvas opens on desktop. */
    const { context, page, errors } = await openOn(browser, base, ids.phone);
    const shown = await read(page);
    assert.deepEqual([shown.veil.x, shown.veil.y, shown.veil.w, shown.veil.h], [0, 0, 1440, 900], "the veil covers the canvas");
    assert.equal(shown.veil.bg, "rgb(29, 36, 37)", "the veil is the canvas's stage grey");
    assert.ok(shown.veil.opacity < 0.9 && shown.veil.opacity > 0.5, `below the original's 0.9, so the canvas shows through (${shown.veil.opacity})`);
    const avg = (color) => (color.match(/\d+/g) ?? []).slice(0, 3).map(Number).reduce((a, b) => a + b, 0) / 3;
    assert.ok(avg(shown.boxBg) < avg(shown.veil.bg), `the box (${shown.boxBg}) is darker than the veil (${shown.veil.bg})`);
    assert.equal(shown.canvasUnder, true, "the live canvas is still drawn under the veil");
    const blur = await page.evaluate(() => {
      const el = getComputedStyle(document.querySelector("[data-canvas-review-blur]"));
      return el.backdropFilter || el.webkitBackdropFilter;
    });
    assert.match(blur ?? "", /blur\(/, `the canvas behind the veil is blurred (${blur})`);
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector("[data-canvas-review-card]")).borderTopLeftRadius), "0px", "the picture is square: no corner crops the design");
    assert.ok(shown.cardShadow && shown.cardShadow !== "none", `the card is lifted by a shadow (${shown.cardShadow})`);
    assert.equal(shown.box.w, 468, "the box is the canvas box's own width");
    /* The box's column scrolls, and a scroller cuts what is painted past its edge: its room covers the shadow's reach (18px
       down and a 44px blur), and the box itself keeps its place beside the card. */
    const room = await page.evaluate(() => {
      const el = document.querySelector("[data-canvas-review-side]");
      const side = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return { sides: [side.paddingRight, side.paddingLeft].map((one) => parseFloat(one)), top: r.top, bottom: r.bottom };
    });
    assert.ok(room.sides.every((one) => one >= 62), `the column's room covers the box's shadow on the sides (${room.sides})`);
    /* Above the box at rest, the room covers how far the shadow reaches up: its 44px blur less its 18px drop. */
    const over = shown.box.y - room.top;
    assert.ok(over >= 26, `the column's upper edge sits at least 26px above the box at rest, the shadow whole (${over})`);
    /* Below the box, the strip and the column's smaller room under it carry the shadow's reach together. */
    const under = room.bottom - (shown.box.y + shown.box.h);
    assert.ok(under >= 62, `the column's lower edge sits at least 62px below the box (${under})`);
    assert.ok(shown.look.shadow, "the box draws its shadow");
    assert.deepEqual(shown.look, { radius: "18px", fill: "rgb(12, 16, 16)", width: 468, shadow: true }, "with the canvas box's own look");
    assert.equal(await panel(page).getByRole("button", { name: "Close" }).count(), 1, "and its X");
    assert.ok(Math.abs(shown.card.x + shown.card.w + 40 - shown.box.x) <= 1, `the card sits left of the box, 40px between them (${shown.box.x - shown.card.x - shown.card.w})`);
    assert.ok(Math.abs(shown.card.x - (1440 - shown.box.x - shown.box.w)) <= 2, "the two are centered as a pair");
    assert.ok(shown.box.h < 420, `the box is sized to its content (${shown.box.h})`);
    assert.deepEqual(shown.gone, { panel: 0, title: 0, open: 0, zoom: 0 }, "no panel, name above the picture, Open, switches or zoom");
    assert.equal(await page.locator("[data-canvas-toolbar]").isVisible(), true);
    assert.equal(await page.locator("[data-canvas-review-row]").isVisible(), true);
    assert.equal(shown.device, "phone", "the top bar shows the item's device");
    assert.equal(shown.find, false, "Find is hidden");
    assert.deepEqual(shown.pins.map((one) => one.id), [ids.phone], "only the item's own comment is drawn");
    assert.equal(shown.pins[0].tone, "green", "in its tone");
    assert.equal(shown.cardLong, "whole", "a phone screen is shown whole");
    /* A long page: at reading width in a card as tall as the room, scrolled inside to its outline. */
    const long = await openOn(browser, base, ids.long);
    const page2 = long.page;
    const l = await read(page2);
    assert.equal(l.cardLong, "long");
    assert.ok(l.cardScrolls.scrolls && l.cardScrolls.top > 0, `the card scrolls, opened on the outline (${JSON.stringify(l.cardScrolls)})`);
    assert.ok(l.outline && l.outline.y >= l.card.y && l.outline.y + l.outline.h <= l.card.y + l.card.h, `the long page's outline is in view (${JSON.stringify(l.outline)})`);
    assert.ok(l.card.w > 700, `the long page is drawn at reading width (${l.card.w}px)`);
    assert.deepEqual([...errors, ...long.errors], []);
    await long.context.close();
    await context.close();
  });
});

test("a worked comment with its rounds: words, Round 1, Answer, the box's actions; Dismiss, Approve & Next, back to it grey, Undo", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async ({ browser, base, ids }) => {
    const { context, page, errors } = await openOn(browser, base, ids.worked);
    const shown = await read(page);
    assert.match(shown.number ?? "", /^\d+$/, "the pin carries its number");
    /* The canvas's own box: rounds as tabs, the newest shown, each piece labeled You or Your agent. */
    assert.ok(shown.body.includes(`Note ${ids.worked} on home`) && shown.body.includes("Round 1") && shown.body.includes("Claude") && shown.body.includes(`Done for ${ids.worked}`), shown.body);
    assert.equal(await panel(page).locator("[data-canvas-round-tab='1'][aria-selected='false']").count(), 1, "the earlier round is a tab, not the one shown");
    const foot = await inPanel(page, "Approve & Next").boundingBox();
    assert.ok(Math.abs(foot.y + foot.height - (shown.box.y + shown.box.h - 14)) <= 2, "the actions sit at the box's foot, as on the canvas");
    assert.equal(await page.locator("[data-canvas-review-body] [data-canvas-highlight-toggle]").count(), 0, "no eye in the box's row");
    const toggle = page.locator("[data-canvas-review-strip] [data-canvas-highlight-toggle]");
    assert.equal(await toggle.textContent(), "Hide Highlight", "the strip under the box holds it, with its words");
    await toggle.click();
    assert.equal(await page.locator("[data-canvas-review-picture] [data-canvas-outline-current]").count(), 0, "hiding it hides the outline");
    assert.equal(await toggle.textContent(), "Show Highlight");
    await toggle.click();
    /* Tab order: the look buttons come after the box's buttons. */
    const order = await page.evaluate(() => {
      const all = [...document.querySelectorAll("[data-canvas-review-side] button")];
      const box = [...document.querySelectorAll("[data-canvas-review-body] button")];
      const looks = [...document.querySelectorAll("[data-canvas-review-strip] button")];
      return looks.length > 0 && all.indexOf(looks[0]) > all.indexOf(box[box.length - 1]);
    });
    assert.equal(order, true, "the look buttons follow the box's in Tab order");
    await panel(page).locator("[data-canvas-round-tab='1']").click();
    await rest(page);
    assert.ok((await read(page)).body.includes(`Earlier words of ${ids.worked}`), "an earlier round opens in the box");
    /* Back to the newest round, where the actions are. */
    await panel(page).locator("[data-canvas-round-tab='2']").click();
    await rest(page);
    const barIs = (color) => page.waitForFunction((want) => { const el = document.querySelector("[data-canvas-review]"); return el && getComputedStyle(el).backgroundColor === want; }, color, { timeout: 5000 }).catch(() => undefined);
    assert.equal(await inPanel(page, "Approve").count(), 0, "no plain Approve in the mode");
    assert.equal(await inPanel(page, "Dismiss").count(), 1);
    await inPanel(page, "Dismiss").click();
    await rest(page);
    assert.equal(await panel(page).getByPlaceholder("What is still wrong?").count(), 1, "Dismiss opens the field in the box");
    await inPanel(page, "Cancel").click();
    await rest(page);
    const number = Number((await read(page)).number);
    await inPanel(page, "Approve & Next").click();
    await page.waitForLoadState("networkidle").catch(() => undefined);
    await rest(page);
    let now = await read(page);
    assert.equal(now.open, true);
    assert.notEqual(now.item, ids.worked, "Approve & Next moves on");
    assert.ok(Number(now.number) > number);
    /* Back on it: approved, grey, with Undo Approve, which puts it back. Approve & Next skips what does not wait, so Previous may
       pass one item on the way back. */
    for (let i = 0; i < 4 && (await read(page)).item !== ids.worked; i += 1) {
      await arrow(page, "Previous").click();
      await rest(page);
    }
    /* The pointer off the bar: a kind under it would lend the bar that kind's color for as long as it stays there. */
    await page.mouse.move(720, 120);
    await barIs("rgb(92, 95, 95)");
    await rest(page);
    now = await read(page);
    assert.equal(now.item, ids.worked);
    assert.equal(now.bar, "rgb(92, 95, 95)", `the row is grey on it (tinted by a kind: ${now.tint ?? "none"})`);
    assert.equal(await inPanel(page, "Undo Approve").count(), 1);
    await inPanel(page, "Undo Approve").click();
    await page.waitForLoadState("networkidle").catch(() => undefined);
    await barIs("rgb(43, 117, 85)");
    await rest(page);
    assert.equal((await read(page)).bar, "rgb(43, 117, 85)");
    assert.equal(await inPanel(page, "Approve & Next").count(), 1);
    assert.deepEqual(errors, []);
    await context.close();
  });
});

test("a comment holding the agent's question: Question, options, field, Edit and Send; after Send it stays in the walk", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async ({ browser, base, ids }) => {
    const { context, page, errors } = await openOn(browser, base, ids.asked);
    const shown = await read(page);
    /* The agent's question in its own labeled piece of the canvas's box. */
    assert.ok(shown.body.includes("Claude") && shown.body.includes(`Which one do you mean in ${ids.asked}?`), shown.body);
    assert.equal(await panel(page).locator("[data-canvas-option]").count(), 2);
    assert.equal(await panel(page).locator("[data-canvas-reply-field]").count(), 1);
    assert.equal(await inPanel(page, "Edit").count(), 1);
    await panel(page).locator("[data-canvas-option='1']").click();
    await inPanel(page, "Send").click();
    await page.waitForSelector("[data-canvas-review-side] [data-canvas-reply-status]");
    await rest(page);
    const after = await read(page);
    assert.equal(after.open, true);
    assert.equal(after.item, ids.asked, "it stays in the walk, the mode on it");
    assert.deepEqual(errors, []);
    await context.close();
  });
});

test("writing a new comment in the mode: its box at its outline on the picture, the item's box unchanged and out of reach, the new comment drawn until the next item", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async ({ browser, base, ids }) => {
    const { context, page, errors } = await openOn(browser, base, ids.worked);
    await page.keyboard.press("c");
    const area = await page.locator("[data-canvas-review-picture] [data-canvas-screen]").boundingBox();
    await page.mouse.move(area.x + area.width * 0.55, area.y + area.height * 0.3);
    await page.mouse.down();
    await page.mouse.move(area.x + area.width * 0.75, area.y + area.height * 0.4, { steps: 8 });
    await page.mouse.up();
    await rest(page);
    const field = page.locator("[data-canvas-review-draft] textarea");
    assert.equal(await field.getAttribute("placeholder"), "What should change?");
    const drafted = await page.locator("[data-canvas-review-draft] [data-canvas-draft-box]").boundingBox();
    assert.ok(Math.abs(drafted.width - 468) < 0.5, `the new-comment box at the box's width (${drafted.width})`);
    assert.equal(await panel(page).locator("[data-canvas-draft-box]").count(), 0, "not in the column");
    const right = area.x + area.width * 0.75;
    assert.ok(Math.abs(drafted.x + drafted.width - right) <= 2, `hung from the outline's right edge, as on the canvas (${drafted.x + drafted.width} vs ${right})`);
    assert.ok(drafted.y > area.y + area.height * 0.3 && drafted.y >= 0 && drafted.y + drafted.height <= 900, `by its outline, inside the window (${JSON.stringify(drafted)})`);
    assert.ok(((await read(page)).body).includes(`Note ${ids.worked} on home`), "the item's box stays as it is");
    assert.equal(await panel(page).locator("[data-canvas-peek-words], [data-canvas-peek-copy]").count(), 0, "no read-only copy and no Copy");
    assert.ok(await panel(page).getByRole("button", { name: "Approve & Next", exact: true }).count() === 1, "its own actions");
    const stepped = () =>
      page.evaluate(() => {
        const side = document.querySelector("[data-canvas-review-side]");
        return { inert: side.inert, opacity: Number(getComputedStyle(side).opacity) };
      });
    let back = await stepped();
    assert.ok(back.inert && back.opacity < 1 && back.opacity > 0.3, `stepped back while the new comment is written (${JSON.stringify(back)})`);
    await field.fill("A new comment written in review mode");
    await field.press("Meta+Enter");
    await page.waitForFunction(() => !document.querySelector("[data-canvas-review-draft] textarea"));
    await page.waitForFunction(() => document.querySelectorAll("[data-canvas-review-picture] [data-canvas-pin]").length === 2);
    await rest(page);
    let now = await read(page);
    assert.equal(now.item, ids.worked, "the box is back on the item");
    assert.ok(now.body.includes("Approve & Next"));
    assert.deepEqual(await stepped(), { inert: false, opacity: 1 }, "full strength and usable again after Save");
    assert.deepEqual(now.pins.map((one) => one.tone).sort(), ["green", "red"], "the new comment is drawn red beside the item");
    await page.keyboard.press("Escape");
    await rest(page);
    /* Its pin opens its box again at its highlight, as on the canvas: its words, Edit and Delete; the item's box steps back. */
    const mine = now.pins.find((one) => one.tone === "red").id;
    await page.locator(`[data-canvas-review-picture] [data-canvas-pin="${mine}"]`).click();
    await rest(page);
    const again = page.locator(`[data-canvas-review-draft] [data-canvas-pin-open="${mine}"]`);
    assert.equal(await again.count(), 1, "the saved comment's box opens on the picture");
    assert.ok((await again.textContent()).includes("A new comment written in review mode"));
    assert.equal(await again.getByRole("button", { name: "Edit", exact: true }).count(), 1);
    assert.equal(await again.getByRole("button", { name: "Delete", exact: true }).count(), 1);
    assert.equal(await panel(page).locator(`[data-canvas-pin-open="${ids.worked}"]`).count(), 1, "the item's box stays in the column");
    back = await stepped();
    assert.ok(back.inert && back.opacity < 1, `stepped back while it is open (${JSON.stringify(back)})`);
    await page.keyboard.press("Escape");
    await rest(page);
    assert.equal(await again.count(), 0, "Escape closes that box first");
    assert.equal((await read(page)).open, true, "and leaves the mode open");
    assert.deepEqual(await stepped(), { inert: false, opacity: 1 }, "full strength again");
    await page.keyboard.press("ArrowRight");
    await rest(page);
    now = await read(page);
    assert.notEqual(now.item, ids.worked);
    assert.ok(now.pins.length <= 1, "it is no longer drawn on the next item");
    assert.deepEqual(errors, []);
    await context.close();
  });
});

test("moving and leaving: keys and arrows step, the device follows; the veil, Escape, the X, the control and a tab close it where they say", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async ({ browser, base, ids }) => {
    const { context, page, errors } = await openOn(browser, base, ids.phone);
    const first = await read(page);
    assert.equal(first.device, "phone", "the top bar's device is the item's (the canvas opened on desktop)");
    await page.keyboard.press("ArrowRight");
    await rest(page);
    const second = await read(page);
    assert.ok(second.kind !== "comment" || Number(second.number) > Number(first.number), "Right steps forward");
    for (let i = 0; i < 4 && (await read(page)).item !== ids.phone; i += 1) {
      await page.keyboard.press("ArrowLeft");
      await rest(page);
    }
    const back = await read(page);
    assert.equal(back.item, ids.phone, "Left steps back");
    assert.equal(back.device, "phone", "the top bar's device follows the item");
    await arrow(page, "Next").click();
    await rest(page);
    assert.equal((await read(page)).item, second.item, "the row's arrow steps, as Right does");
    await arrow(page, "Previous").click();
    await rest(page);
    /* A press on the veil closes it, as the original view does: the canvas is as it opened, on desktop, not on the item. */
    const opened = await camera(page);
    await page.mouse.click(12, 450);
    await rest(page);
    let now = await read(page);
    assert.equal(now.open, false, "a press on the veil closes it");
    assert.equal(now.device, "desktop", "the canvas keeps its own device");
    assert.deepEqual(await camera(page), opened, "and its camera");
    await toggle(page);
    await rest(page);
    await page.keyboard.press("Escape");
    await rest(page);
    now = await read(page);
    assert.equal(now.open, false, "Escape closes it");
    assert.deepEqual(await camera(page), opened);
    await toggle(page);
    await rest(page);
    await panel(page).getByRole("button", { name: "Close" }).click();
    await rest(page);
    assert.equal((await read(page)).open, false, "the X closes it");
    await toggle(page);
    await rest(page);
    /* A tab holding something of the review keeps the mode on and shows its item. */
    const other = await usableTab(page);
    assert.ok(other, "another tab holds something of the review");
    await page.locator("[data-canvas-toolbar] [data-canvas-bar] button", { hasText: other }).first().click();
    await rest(page);
    now = await read(page);
    assert.equal(now.open, true, "a tab keeps the mode on");
    assert.equal(now.tab, other, "and shows that tab's item");
    assert.deepEqual(errors, []);
    await context.close();
  });
});

test("leaving returns exactly to where the mode was turned on: User Flows on Phone at its own camera, by the veil, Escape and the X", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async ({ browser, base }) => {
    const { context, page, errors } = await openCanvas(browser, base);
    await page.locator("[data-canvas-toolbar] button", { hasText: /^User Flows/ }).first().click();
    await rest(page);
    await page.locator("[data-canvas-device='phone']").first().click();
    await rest(page);
    await page.evaluate(() => window.__devCanvas.zoomBy(1.6));
    /* The zoom glides (no Web Animation, so `rest` does not see it): the camera is read once it has landed. */
    await page.waitForFunction(() => !document.querySelector("[data-canvas-moving]"));
    await rest(page);
    const start = { ...(await camera(page)), tab: (await read(page)).tab, device: (await read(page)).device };
    assert.deepEqual([start.tab, start.device], ["User Flows", "phone"]);
    const where = async () => ({ ...(await camera(page)), tab: (await read(page)).tab, device: (await read(page)).device });
    const ways = {
      veil: () => page.mouse.click(12, 450),
      escape: () => page.keyboard.press("Escape"),
      x: () => panel(page).getByRole("button", { name: "Close" }).first().click(),
    };
    for (const [name, close] of Object.entries(ways)) {
      await toggle(page);
      await rest(page);
      /* Through items on other tabs and devices, and back to the first, a comment with its X. */
      const tabs = new Set();
      for (let i = 0; i < 3; i += 1) {
        await page.keyboard.press("ArrowRight");
        await rest(page);
        const shown = await read(page);
        tabs.add(`${shown.tab}/${shown.device}`);
      }
      for (let i = 0; i < 3; i += 1) {
        await page.keyboard.press("ArrowLeft");
        await rest(page);
      }
      assert.ok([...tabs].some((one) => one !== "User Flows/phone"), `the walk went to another tab or device (${[...tabs]})`);
      await close();
      await rest(page);
      assert.equal((await read(page)).open, false, `${name} closes it`);
      assert.deepEqual(await where(), start, `${name}: the canvas is exactly as the mode found it`);
    }
    /* A tab pressed in the mode keeps it on; leaving afterwards still finds the canvas as the mode found it. */
    await toggle(page);
    await rest(page);
    const other = await usableTab(page);
    if (other) {
      await page.locator("[data-canvas-toolbar] [data-canvas-bar] button", { hasText: other }).first().click();
      await rest(page);
      assert.equal((await read(page)).open, true, "a pressed tab keeps the mode on");
    }
    await page.keyboard.press("Escape");
    await rest(page);
    assert.equal((await read(page)).open, false);
    assert.deepEqual(await where(), start, "the canvas is exactly as the mode found it");
    assert.deepEqual(errors, []);
    await context.close();
  });
});

test("reduced motion: the mode appears and leaves at once", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async ({ browser, base, ids }) => {
    const { context, page } = await openCanvas(browser, base, "?review-mode", { reducedMotion: "reduce" });
    await toggle(page);
    await page.waitForSelector("[data-canvas-review-mode-view][data-open='true']");
    const duration = await page.evaluate(() => getComputedStyle(document.querySelector("[data-canvas-review-mode-view]")).transitionProperty);
    assert.equal(duration, "none");
    /* The top bar's groups and the switcher and zoom bar change at once too. */
    const moves = await page.evaluate(() =>
      ["[data-canvas-bar]", "[data-canvas-actions-group]", "[data-canvas-zoombar]", "[data-canvas-switcher-place]"].map((one) => {
        const el = document.querySelector(one);
        return el ? getComputedStyle(el).transitionProperty : "none";
      }),
    );
    assert.deepEqual(moves, ["none", "none", "none", "none"]);
    await context.close();
  });
});

/** The one control a changed or new screen has in the mode, wherever the view puts it. */
const seenControl = (page) => page.locator("[data-canvas-review-mode-view] [data-canvas-mark-seen], [data-canvas-review-mode-view] [data-canvas-undo-seen]").first();
/** What the mode shows around the picture, as words and controls: the review row and the top bar are not the mode's. */
const around = (page) =>
  page.evaluate(() => {
    const view = document.querySelector("[data-canvas-review-mode-view]");
    const strip = view.querySelector("[data-canvas-review-strip]");
    return {
      /* The box's words; the strip under it holds the look control, read on its own. */
      words: [...view.querySelectorAll("[data-canvas-review-body], [data-canvas-review-screen]")].map((one) => one.textContent).join("").trim(),
      buttons: [...view.querySelectorAll("[data-canvas-review-body] button, [data-canvas-review-screen] button")].filter((one) => one.textContent).map((one) => one.textContent),
      /* The look buttons shown, each with whether it is off. */
      strip: strip ? [...strip.querySelectorAll("button:not([data-canvas-show-on-canvas])")].filter((one) => one.getClientRects().length > 0 && getComputedStyle(one).visibility === "visible").map((one) => [one.textContent, one.getAttribute("aria-disabled") === "true"]) : null,
      around: document.querySelectorAll("[data-canvas-review-foot]").length + [...view.querySelectorAll("[data-canvas-review-picture] button")].filter((one) => !one.closest("[data-canvas-world]")).length,
      close: view.querySelectorAll("[aria-label='Close']").length,
      box: view.querySelector("[data-canvas-review-screen]")?.getBoundingClientRect().width ?? null,
    };
  });

test("a changed screen and a new screen: a comment's box with why it is here and Mark Seen & Next; Hold to See Before in the strip; goes on; back on it, Undo", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async ({ browser, base, ids }) => {
    /* Its sibling, a worked comment's box, for its width, place and pill. */
    const sibling = await openOn(browser, base, ids.worked);
    const comment = await read(sibling.page);
    const pill = await inPanel(sibling.page, "Approve & Next").evaluate((el) => {
      const cs = getComputedStyle(el);
      return { h: el.getBoundingClientRect().height, bg: cs.backgroundColor, color: cs.color, size: cs.fontSize, radius: cs.borderTopLeftRadius };
    });
    await sibling.context.close();
    const { context, page, errors } = await openOn(browser, base, "item-list-empty");
    let now = await read(page);
    assert.equal(now.kind, "changed");
    const shown = await around(page);
    assert.deepEqual(
      { buttons: shown.buttons, close: shown.close, box: shown.box, words: shown.words, strip: shown.strip, around: shown.around },
      {
        buttons: ["Mark Seen & Next"],
        close: 1,
        box: 468,
        words: "Changed ScreenSince your last reviewMark Seen & Next",
        strip: [["Hide Highlight", true], ["Hold to See Before", false]],
        around: 0,
      },
      "the card's title, one quiet line and one action in the box, both look buttons under it, nothing above or below the picture",
    );
    const why = await page.locator("[data-canvas-review-why]").evaluate((el) => ({ size: getComputedStyle(el).fontSize, color: getComputedStyle(el).color }));
    assert.deepEqual(why, { size: "12px", color: "rgb(160, 164, 164)" }, "one quiet line");
    assert.equal(now.box.x, comment.box.x, "the box where a comment's box is");
    const seenPill = await seenControl(page).evaluate((el) => {
      const cs = getComputedStyle(el);
      return { h: el.getBoundingClientRect().height, bg: cs.backgroundColor, color: cs.color, size: cs.fontSize, radius: cs.borderTopLeftRadius };
    });
    assert.deepEqual(seenPill, pill, "Mark Seen & Next in Approve & Next's look and size");
    assert.equal(seenPill.h, 36);
    assert.equal(await page.locator("[data-canvas-review-picture] [data-canvas-new='changed-screens']").count(), 1, "the frame is the changed screen's");
    const hold = page.locator("[data-canvas-review-strip] [data-canvas-hold]");
    assert.equal(await hold.count(), 1, "Hold to See Before in the strip");
    const at = await hold.boundingBox();
    const strip = await page.locator("[data-canvas-review-strip]").boundingBox();
    assert.ok(strip.y > now.box.y + now.box.h && strip.y - (now.box.y + now.box.h) <= 16, `the look buttons right under the box (${JSON.stringify(strip)})`);
    assert.ok(Math.abs(strip.x - now.box.x) <= 1, "left aligned with the box");
    assert.equal(Math.round(at.height), 36, "at the box's control size");
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
    await page.mouse.down();
    await page.waitForFunction(() => document.querySelector("[data-canvas-review-picture] [data-canvas-screen]")?.getAttribute("data-canvas-showing") === "before", null, { timeout: 5000 });
    assert.ok(await page.evaluate(() => [...document.querySelectorAll("[data-canvas-review-picture] img")].some((one) => one.src.includes("previous="))), "holding shows the earlier picture");
    await page.mouse.up();
    await rest(page);
    const seenAt = await seenControl(page).boundingBox();
    const boxBefore = (await read(page)).box;
    await seenControl(page).click();
    await rest(page);
    now = await read(page);
    assert.equal(now.open, true);
    assert.notEqual(now.item, "item-list-empty", "Mark Seen & Next goes on to the next item still waiting");
    await arrow(page, "Previous").click();
    await rest(page);
    now = await read(page);
    assert.equal(now.item, "item-list-empty", "back on it");
    assert.equal(now.bar, "rgb(92, 95, 95)", "grey");
    assert.equal(await seenControl(page).textContent(), "Undo Mark Seen");
    const undoAt = await seenControl(page).boundingBox();
    assert.ok(Math.abs(undoAt.x + undoAt.width - (seenAt.x + seenAt.width)) <= 2 && Math.abs(undoAt.y - seenAt.y) <= 2, "Undo Mark Seen where Mark Seen & Next was");
    assert.ok(Math.abs(now.box.y - boxBefore.y) <= 1 && Math.abs(now.box.h - boxBefore.h) <= 1, `the seen box keeps its size and place (${JSON.stringify(boxBefore)} / ${JSON.stringify(now.box)})`);
    assert.equal(await page.locator("[data-canvas-review-strip] [data-canvas-hold]").count(), 1, "Hold to See Before stays in the strip once seen");
    await seenControl(page).click();
    await rest(page);
    now = await read(page);
    assert.notEqual(now.bar, "rgb(92, 95, 95)", "Undo puts it back");
    assert.equal(await seenControl(page).textContent(), "Mark Seen & Next");
    await page.mouse.click(12, 450);
    await rest(page);
    assert.equal((await read(page)).open, false, "a press on the veil still closes it");
    await context.close();
    /* A new screen: Mark Seen & Next goes on to the next one still waiting. */
    const second = await openOn(browser, base, "welcome");
    now = await read(second.page);
    assert.equal(now.kind, "new");
    const fresh = await around(second.page);
    assert.deepEqual(
      [fresh.buttons, fresh.words, fresh.strip],
      [["Mark Seen & Next"], "New ScreenSince your last reviewMark Seen & Next", [["Hide Highlight", true], ["Hold to See Before", true]]],
      "a new screen: both look buttons, both off",
    );
    await seenControl(second.page).click();
    await rest(second.page);
    now = await read(second.page);
    assert.equal(now.open, true);
    assert.notEqual(now.item, "welcome");
    await second.page.keyboard.press("Escape");
    await rest(second.page);
    assert.equal((await read(second.page)).open, false, "Escape still closes it");
    /* Next from the last comment goes into the changed screens, in the mode: Previous from the first changed one is the last comment. */
    const last = await openOn(browser, base, "item-list-empty");
    await arrow(last.page, "Previous").click();
    await rest(last.page);
    assert.equal((await read(last.page)).kind, "comment");
    await arrow(last.page, "Next").click();
    await rest(last.page);
    const into = await read(last.page);
    assert.equal(into.open, true, "the mode stays open");
    assert.notEqual(into.kind, "comment", "Next from the last comment moved on to a screen");
    assert.deepEqual([...errors, ...second.errors, ...last.errors], []);
    await second.context.close();
    await last.context.close();
  });
});

test("the Design System canvas: a changed part, a new part and a comment on a card, each alone in the mode", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async ({ browser, base, ids }) => {
    const { context, page, errors } = await openOn(browser, base, "system:icon-button", undefined, "design-system");
    let now = await read(page);
    assert.equal(now.kind, "changed");
    assert.deepEqual((await around(page)).buttons, ["Mark Seen & Next"], "a changed part: the box with Mark Seen & Next");
    assert.equal((await around(page)).around, 0, "nothing above or below the card");
    assert.equal((await around(page)).words, "Changed PartSince your last reviewMark Seen & Next", "a part's card names a part");
    assert.equal(await page.locator("[data-canvas-review-picture] [data-canvas-system-card]").count(), 1, "the card alone");
    /* The parts list is part of the canvas: under the veil, so a press at its middle lands on the veil, not on the list. It starts
       hidden, so it is shown first, behind the veil. */
    await page.evaluate(() => document.querySelector("[data-canvas-outline-show]")?.click());
    await page.waitForFunction(() => (document.querySelector("[data-canvas-outline]")?.getBoundingClientRect().width ?? 0) > 0);
    const list = await page.evaluate(() => {
      const nav = document.querySelector("[data-canvas-outline]");
      const r = nav?.getBoundingClientRect();
      if (!r || r.width === 0) return null;
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + Math.min(r.height / 2, 60));
      return { underVeil: Boolean(hit?.closest("[data-canvas-review-mode-view]")), onList: Boolean(hit?.closest("[data-canvas-outline]")) };
    });
    assert.deepEqual(list, { underVeil: true, onList: false }, "the parts list sits under the veil, not hit-testable");
    assert.ok(Math.abs(now.card.x - (1440 - now.box.x - now.box.w)) <= 2, "the card and its box are centered as a pair in the window");
    await context.close();
    const part = await openOn(browser, base, "system:button", undefined, "design-system");
    now = await read(part.page);
    assert.equal(now.kind, "new");
    assert.deepEqual((await around(part.page)).buttons, ["Mark Seen & Next"], "a new part: the box with Mark Seen & Next");
    await part.context.close();
    const note = await openCanvas(browser, base, "?review-mode", {}, "design-system");
    await toggle(note.page);
    await rest(note.page);
    now = await read(note.page);
    assert.equal(now.open, true);
    assert.equal(now.kind, "comment", "the row starts on a comment on a card");
    assert.equal(now.pins.length, 1);
    assert.deepEqual([...errors, ...part.errors, ...note.errors], []);
    await note.context.close();
  });
});

test("the light theme: the veil is the light stage over the canvas, the canvas still painted, the card edged as a bar", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async ({ browser, base, ids }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    await context.addInitScript(() => {
      try {
        localStorage.setItem("design-canvas:theme", "light");
      } catch {}
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${base}/design-canvas/sample?review-mode=${ids.worked}`);
    await page.waitForSelector(`[data-canvas-review-mode-view="${ids.worked}"][data-open="true"]`, { timeout: 15_000 });
    await rest(page);
    assert.equal(await page.evaluate(() => document.querySelector("[data-canvas-theme]")?.getAttribute("data-canvas-theme")), "light");
    const shown = await read(page);
    const [r, g, b] = (shown.veil.bg.match(/[\d.]+/g) ?? []).map(Number);
    assert.ok((r + g + b) / 3 < 245, `the light veil is not near white (${shown.veil.bg})`);
    assert.ok(shown.veil.opacity < 1, `the canvas shows through it (${shown.veil.opacity})`);
    assert.equal(shown.canvasUnder, true, "the canvas under the veil is still painted");
    const card = shown.cardShadow;
    /* The light box shadow was softened to a 20px blur (`--canvas-box-shadow` in core/canvas-light.ts); the card carries it. */
    assert.ok(card.includes("0px 0px 0px 1px") && card.includes("0px 8px 20px"), `the card carries a hairline and a soft shadow (${card})`);
    assert.equal(shown.look.shadow, true, "the box keeps the canvas box's shadow");
    assert.deepEqual(errors, []);
    await context.close();
  });
});

test("a long page scrolls by itself to the item's area: the lowest comment opens in view, the next one on the page glides there", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async ({ browser, base, ids }) => {
    assert.ok(ids.lowest && ids.highest && ids.lowest !== ids.highest, `the long page holds two comments to review (${ids.lowest}, ${ids.highest})`);
    /* The outline's place inside the card's visible part. */
    const inCard = (page) =>
      page.evaluate(() => {
        const card = document.querySelector("[data-canvas-review-card]").getBoundingClientRect();
        const outline = document.querySelector("[data-canvas-review-picture] [data-canvas-outline-current]")?.getBoundingClientRect();
        return outline ? outline.top >= card.top - 1 && outline.bottom <= card.bottom + 1 : false;
      });
    const screenOf = (page) => page.evaluate(() => document.querySelector("[data-canvas-review-picture] [data-canvas-screen]")?.getAttribute("data-canvas-screen"));
    const top = (page) => page.evaluate(() => document.querySelector("[data-canvas-review-card]").scrollTop);
    const { context, page, errors } = await openOn(browser, base, ids.lowest);
    assert.equal(await inCard(page), true, "the lowest comment's outline is in view in the card");
    assert.ok((await top(page)) > 0, "the card scrolled by itself");
    await context.close();
    /* From the highest one, one step reaches the lowest on the same page, and the card glides to it. */
    const high = await openOn(browser, base, ids.highest);
    assert.equal(await inCard(high.page), true);
    const was = await top(high.page);
    await high.page.keyboard.press("ArrowRight");
    await rest(high.page);
    const now = await read(high.page);
    assert.equal(now.item, ids.lowest, `one step reaches the lowest comment (on ${now.item}, ${await screenOf(high.page)})`);
    assert.equal(await screenOf(high.page), "item-history");
    assert.equal(await inCard(high.page), true, "its outline is in view");
    assert.ok((await top(high.page)) > was, "the card moved down to it");
    assert.deepEqual([...errors, ...high.errors], []);
    await high.context.close();
  });
});


/** Where the top bar's two groups and the canvas switcher and zoom bar are, and whether those two can be reached. */
const topBar = (page) =>
  page.evaluate(() => {
    const rect = (el) => {
      const r = el?.getBoundingClientRect();
      return r ? { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top) } : null;
    };
    const away = (selector) => {
      const el = document.querySelector(selector);
      if (!el) return null;
      const holder = el.closest("[inert]");
      return { opacity: Number(getComputedStyle(el.closest("[data-canvas-switcher-place]") ?? el).opacity), inert: Boolean(holder), hidden: (el.closest("[aria-hidden='true']") ?? null) !== null };
    };
    return {
      bar: rect(document.querySelector("[data-canvas-bar]")),
      actions: rect(document.querySelector("[data-canvas-actions]")),
      switcher: away("[data-canvas-switcher]"),
      zoom: away("[data-canvas-zoombar]"),
    };
  });

test("the canvas switcher and the zoom bar are gone in the mode and out of reach of Tab and keys; back after leaving", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async ({ browser, base, ids }) => {
    const { context, page, errors } = await openCanvas(browser, base);
    const before = await topBar(page);
    assert.deepEqual([before.switcher?.inert, before.zoom?.inert, before.zoom?.opacity], [false, false, 1], "both reachable on the canvas");
    await toggle(page);
    await rest(page);
    const inMode = await topBar(page);
    assert.deepEqual(
      { switcher: inMode.switcher, zoom: inMode.zoom },
      { switcher: { opacity: 0, inert: true, hidden: true }, zoom: { opacity: 0, inert: true, hidden: true } },
      "both faded out, inert and hidden from assistive technology",
    );
    /* Tab through the whole page: the focus never lands in either. */
    const landed = new Set();
    for (let i = 0; i < 40; i += 1) {
      await page.keyboard.press("Tab");
      landed.add(await page.evaluate(() => (document.activeElement?.closest("[data-canvas-switcher]") ? "switcher" : document.activeElement?.closest("[data-canvas-zoombar]") ? "zoom" : "other")));
    }
    assert.deepEqual([...landed].filter((one) => one !== "other"), [], "Tab never reaches the canvas switcher or the zoom");
    await page.evaluate(() => document.activeElement?.blur());
    /* The zoom keys do nothing under the mode. */
    const camera0 = await camera(page);
    for (const key of ["+", "-", "0"]) await page.keyboard.press(key);
    await rest(page);
    assert.deepEqual(await camera(page), camera0, "the zoom keys leave the canvas where it was");
    assert.equal((await read(page)).open, true);
    await page.keyboard.press("Escape");
    await rest(page);
    const after = await topBar(page);
    assert.deepEqual([after.switcher?.inert, after.switcher?.opacity, after.zoom?.inert, after.zoom?.opacity], [false, 1, false, 1], "both back after leaving");
    assert.deepEqual(errors, []);
    await context.close();
  });
});

test("the top bar's two groups slide to the corners in the mode and back to the middle after leaving", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async ({ browser, base }) => {
    const { context, page, errors } = await openCanvas(browser, base);
    const before = await topBar(page);
    await toggle(page);
    await rest(page);
    const inMode = await topBar(page);
    assert.ok(Math.abs(inMode.bar.left - 20) <= 1, `the tabs group at the switcher's corner (${inMode.bar.left})`);
    assert.ok(Math.abs(inMode.actions.right - (1440 - 24)) <= 1, `Comment and Send at the zoom bar's corner (${inMode.actions.right})`);
    /* Visible and usable there: the point at Comment's middle is Comment, and pressing it turns comment mode on. */
    const hit = await page.evaluate(() => {
      const r = document.querySelector("[data-canvas-comment]").getBoundingClientRect();
      return Boolean(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest("[data-canvas-comment]"));
    });
    assert.equal(hit, true, "Comment is on screen and takes the press");
    await page.locator("[data-canvas-comment]").click();
    assert.equal(await page.locator("[data-canvas-comment]").getAttribute("aria-pressed"), "true", "Comment works from the corner");
    await page.locator("[data-canvas-comment]").click();
    assert.equal(inMode.bar.top, before.bar.top, "on the same line");
    const moved = await page.evaluate(() => ["[data-canvas-bar]", "[data-canvas-actions-group]"].map((one) => getComputedStyle(document.querySelector(one)).transitionProperty));
    assert.deepEqual(moved, ["transform", "transform"], "moved by a transform alone");
    await page.keyboard.press("Escape");
    await rest(page);
    const after = await topBar(page);
    assert.deepEqual([after.bar, after.actions], [before.bar, before.actions], "centered again after leaving");
    /* A narrower window: the groups still stand apart in their corners, folding only as the bar's rules say. */
    await page.setViewportSize({ width: 900, height: 900 });
    await rest(page);
    await toggle(page);
    await rest(page);
    const narrow = await topBar(page);
    assert.ok(narrow.bar.right + 8 <= narrow.actions.left, `the two groups do not meet at 900px (${JSON.stringify(narrow)})`);
    assert.ok(Math.abs(narrow.bar.left - 20) <= 1 && Math.abs(narrow.actions.right - (900 - 24)) <= 1, "in their corners");
    assert.deepEqual(errors, []);
    await context.close();
  });
});

/** The look buttons under the item's box: each place's shown button, its words, whether it is off, and its size. */
const looks = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("[data-canvas-review-look-place]:not([data-canvas-review-look-place='canvas'])")].map((place) => {
      const button = [...place.querySelectorAll("button")].find((one) => one.getClientRects().length > 0 && getComputedStyle(one).visibility === "visible");
      const r = place.getBoundingClientRect();
      /* The item's own box: the comment's, or the changed or new screen's card. */
      const box = document.querySelector("[data-canvas-review-side] [data-canvas-review-body] [data-canvas-pin-open], [data-canvas-review-side] [data-canvas-review-screen]")?.getBoundingClientRect();
      return {
        which: place.getAttribute("data-canvas-review-look-place"),
        words: button?.textContent ?? null,
        off: button?.getAttribute("aria-disabled") === "true",
        focusable: Boolean(button && !button.disabled && button.tabIndex >= 0),
        label: button ? getComputedStyle(button).fontSize : null,
        icon: button?.querySelector("svg")?.getBoundingClientRect().width ?? null,
        x: Math.round(r.x),
        fromBox: box ? Math.round(r.x - box.x) : null,
        w: Math.round(r.width),
      };
    }),
  );
/** The tooltip shown now, if any. */
/**
 * The hint of the control under the pointer: its description (`aria-describedby`) when it has one; a control whose name already
 * says its hint (Show on Canvas) has none, and its hint is then the open panel the canvas's tooltip draws for it. Never another
 * control's line, such as Send's own (`data-canvas-cut-hint`), which may be on screen at the same time.
 */
const tooltip = (page) =>
  page.evaluate(() => {
    const hovered = [...document.querySelectorAll(":hover")].pop() ?? null;
    const described = hovered?.closest("[aria-describedby]");
    const words = (described?.getAttribute("aria-describedby") ?? "")
      .split(" ")
      .map((id) => document.getElementById(id)?.textContent?.trim())
      .filter(Boolean)
      .join(" ");
    if (words) return words;
    return [...document.querySelectorAll("[role='tooltip']:not([data-canvas-cut-hint])")].filter((one) => one.getAttribute("data-open") !== "false").map((one) => one.textContent).find((one) => one) ?? null;
  });

test("both look buttons on every item: on where they apply, off with their line where they do not, the row never moving", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async ({ browser, base, ids }) => {
    /* A comment whose screen changed: both apply. */
    const a = await openOn(browser, base, ids.worked);
    const both = await looks(a.page);
    assert.deepEqual(both.map((one) => [one.which, one.words, one.off]), [["highlight", "Hide Highlight", false], ["hold", "Hold to See Before", false]]);
    const hold = a.page.locator("[data-canvas-review-strip] [data-canvas-hold]");
    const at = await hold.boundingBox();
    await a.page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
    await a.page.mouse.down();
    await a.page.waitForFunction(() => document.querySelector("[data-canvas-review-picture] [data-canvas-screen]")?.getAttribute("data-canvas-showing") === "before", null, { timeout: 5000 });
    await a.page.mouse.up();
    await rest(a.page);
    const gap = await a.page.evaluate(() => {
      const [one, two] = [...document.querySelectorAll("[data-canvas-review-look-place]")].map((el) => el.getBoundingClientRect());
      return Math.round(two.left - one.right);
    });
    assert.equal(gap, 8, "8px apart");
    await a.context.close();
    /* A comment on a screen with no earlier picture: Hold to See Before is off. */
    const b = await openOn(browser, base, ids.phone);
    const comment = await looks(b.page);
    assert.deepEqual(comment.map((one) => [one.which, one.off, one.focusable]), [["highlight", false, true], ["hold", true, true]]);
    const off = b.page.locator("[data-canvas-look-off='hold']");
    await off.hover();
    await rest(b.page);
    assert.equal(await tooltip(b.page), "Nothing to compare yet", "its tooltip says why");
    const look = await off.evaluate((el) => ({ color: getComputedStyle(el).color, opacity: getComputedStyle(el).opacity, bg: getComputedStyle(el).backgroundColor }));
    assert.equal(look.opacity, "1", "muted by a solid color, never by opacity");
    assert.equal(look.bg, "rgba(0, 0, 0, 0)", "no hover fill");
    /* The driver refuses to press an element marked aria-disabled: forced, to prove the press does nothing. */
    await off.click({ force: true });
    await rest(b.page);
    assert.equal(await b.page.evaluate(() => document.querySelector("[data-canvas-review-picture] [data-canvas-screen]")?.getAttribute("data-canvas-showing")), null, "a press does nothing");
    await b.context.close();
    /* A changed screen: the highlight is off, Hold to See Before on. */
    const c = await openOn(browser, base, "item-list-empty");
    const changed = await looks(c.page);
    assert.deepEqual(changed.map((one) => [one.which, one.off]), [["highlight", true], ["hold", false]]);
    await c.page.locator("[data-canvas-look-off='highlight']").hover();
    await rest(c.page);
    assert.equal(await tooltip(c.page), "Nothing to hide here");
    await c.context.close();
    /* A new screen: both off. */
    const d = await openOn(browser, base, "welcome");
    const fresh = await looks(d.page);
    assert.deepEqual(fresh.map((one) => [one.which, one.off]), [["highlight", true], ["hold", true]]);
    /* The row is the same on every kind: the same places at the same widths, from the box's left edge. */
    for (const one of [comment, changed, fresh]) assert.deepEqual(one.map((place) => place.w), both.map((place) => place.w), "the same widths on every item");
    /* The pair is placed by each picture's size, so the row is compared with its own box: it starts at the box's left edge. */
    /* The round first place (36 px) and the row's 8 px gap come before the highlight's place. */
    assert.deepEqual([both, comment, changed, fresh].map((one) => one[0].fromBox), [44, 44, 44, 44], "the highlight's place right after the round first place on every item");
    assert.deepEqual([...a.errors, ...b.errors, ...c.errors, ...d.errors], []);
    await d.context.close();
  });
});

test("the box's buttons and the look buttons: 13px labels at weight 500, 16px icons", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async ({ browser, base, ids }) => {
    const { context, page, errors } = await openOn(browser, base, ids.worked);
    const sizes = await page.evaluate(() =>
      [...document.querySelectorAll("[data-canvas-review-body] button, [data-canvas-review-strip] button")]
        .filter((one) => one.getClientRects().length > 0 && getComputedStyle(one).visibility === "visible" && !one.hasAttribute("data-canvas-round-toggle"))
        .map((one) => ({
          name: one.textContent?.trim() || one.getAttribute("aria-label"),
          label: one.textContent?.trim() ? `${getComputedStyle(one).fontSize} ${getComputedStyle(one).fontWeight}` : null,
          icons: [...one.querySelectorAll("svg")].map((svg) => Math.round(svg.getBoundingClientRect().width)),
        })),
    );
    for (const one of sizes) {
      if (one.label) assert.equal(one.label, "13px 500", `${one.name}: 13px at 500`);
      for (const icon of one.icons) assert.equal(icon, 16, `${one.name}: a 16px icon`);
    }
    assert.ok(sizes.some((one) => one.name === "Close" && one.icons[0] === 16), "the X at 16px");
    assert.ok(sizes.some((one) => one.name === "Hide Highlight"), "the look buttons counted");
    assert.deepEqual(errors, []);
    await context.close();
  });
});

test("a changed and a new screen's card: the kind's round badge with its icon, the title and one quiet line", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async ({ browser, base }) => {
    for (const [id, kind, title] of [["item-list-empty", "changed", "Changed Screen"], ["welcome", "new", "New Screen"]]) {
      const { context, page, errors } = await openOn(browser, base, id);
      const card = await page.evaluate(() => {
        const badge = document.querySelector("[data-canvas-review-screen] [data-canvas-review-badge]");
        const r = badge.getBoundingClientRect();
        const head = document.querySelector("[data-canvas-review-card-title]");
        const line = document.querySelector("[data-canvas-review-why]");
        return {
          kind: badge.getAttribute("data-canvas-review-badge"),
          size: [Math.round(r.width), Math.round(r.height)],
          radius: getComputedStyle(badge).borderTopLeftRadius,
          bg: getComputedStyle(badge).backgroundColor,
          icon: Math.round(badge.querySelector("svg").getBoundingClientRect().width),
          bar: getComputedStyle(document.querySelector("[data-canvas-review]")).backgroundColor,
          title: [head.textContent, getComputedStyle(head).fontSize, getComputedStyle(head).fontWeight],
          line: [line.textContent, getComputedStyle(line).fontSize],
        };
      });
      assert.deepEqual(
        { ...card, bar: undefined, radius: undefined },
        { kind, size: [36, 36], bg: card.bar, icon: 16, bar: undefined, radius: undefined, title: [title, "14px", "600"], line: ["Since your last review", "12px"] },
        `${kind}: the badge in the row's color, the title and the line`,
      );
      assert.notEqual(card.radius, "0px", "round");
      assert.deepEqual(errors, []);
      await context.close();
    }
  });
});

/** The lab with only the worked comment to review, one changed and one new screen, and `send` notes waiting to be sent. */
const finishLab = (send) => async ({ paths, readCommentFile, writeCommentFile, listed, ids }) => {
  const file = await readCommentFile(paths);
  /* Chosen by the records as written, not by the lab's first states: the lab turns some of its waiting notes into worked ones. */
  const toSend = new Set(file.comments.filter((one) => one.id !== ids.worked && !one.consumedAt && !one.question && !one.walkKeptAt && !one.history).slice(0, send).map((one) => one.id));
  await writeCommentFile(paths, {
    ...file,
    comments: file.comments.filter((one) => one.id === ids.worked || toSend.has(one.id)),
    waiting: { "item-list-empty": "changed", welcome: "new" },
  }, "the lab's comments", { removes: { reviewer: true } });
};
/** What the closing step shows. */
const finishing = (page) =>
  page.evaluate(() => {
    const box = document.querySelector("[data-canvas-review-finish]");
    if (!box) return null;
    const r = box.getBoundingClientRect();
    return {
      variant: box.getAttribute("data-canvas-review-finish"),
      title: box.querySelector("[data-canvas-review-card-title]")?.textContent,
      line: box.querySelector("[data-canvas-review-why]")?.textContent,
      badge: box.querySelector("[data-canvas-review-badge]")?.getAttribute("data-canvas-review-badge"),
      buttons: [...box.querySelectorAll("button")].filter((one) => one.getClientRects().length > 0 && one.textContent?.trim()).map((one) => one.textContent.trim()),
      send: Boolean(box.querySelector("[data-canvas-handoff]")),
      closeLook: (() => {
        const el = box.querySelector("[data-canvas-review-close]");
        return el ? getComputedStyle(el).backgroundColor : null;
      })(),
      picture: document.querySelectorAll("[data-canvas-review-picture], [data-canvas-review-strip], [data-canvas-show-on-canvas]").length,
      center: Math.round(r.x + r.width / 2),
    };
  });
/** Walks the lab's three waiting items forward with each one's own action. */
async function walkToTheEnd(page) {
  await inPanel(page, "Approve & Next").click();
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await rest(page);
  assert.equal((await read(page)).kind, "changed", "Approve & Next goes on to the changed screen");
  await seenControl(page).click();
  await rest(page);
  assert.equal((await read(page)).kind, "new", "then the new one");
  await seenControl(page).click();
  await page.waitForSelector("[data-canvas-review-finish]");
  await rest(page);
}

test("the closing step with something to send: after the last waiting item, one box with the count, Close Review and the top bar's Send; Previous and Undo take it away", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async ({ browser, base, ids }) => {
    const { context, page, errors } = await openOn(browser, base, ids.worked);
    await walkToTheEnd(page);
    const count = await page.evaluate(() => document.querySelector("[data-canvas-toolbar] [data-canvas-handoff-send]")?.textContent?.match(/\d+/)?.[0]);
    assert.ok(Number(count) > 1, `comments wait to be sent (${count})`);
    const shown = await finishing(page);
    assert.deepEqual(
      { ...shown, center: undefined },
      /* No agent waits on this lab, so the top bar's Send offers Copy Prompt with the count, as it does on the canvas. */
      { variant: "send", title: "Everything Is Reviewed", line: `${count} comments are ready for Claude`, badge: "done", buttons: ["Close Review", `Copy Prompt${count}`], send: true, closeLook: "rgba(0, 0, 0, 0)", picture: 0, center: undefined },
    );
    assert.ok(Math.abs(shown.center - 720) <= 2, `centered where the pair sits (${shown.center})`);
    assert.equal((await read(page)).open, true);
    /* Previous: back on the last item; Undo makes it wait again, and the closing step is gone until nothing waits. */
    await arrow(page, "Previous").click();
    await rest(page);
    assert.equal(await finishing(page), null);
    assert.equal((await read(page)).item, "welcome");
    await seenControl(page).click();
    await rest(page);
    assert.equal(await seenControl(page).textContent(), "Mark Seen & Next", "Undo Mark Seen: waiting again");
    /* Next from the last item while something still waits goes round to the first, as on the canvas; Previous comes back. */
    await arrow(page, "Next").click();
    await rest(page);
    assert.equal(await finishing(page), null, "no closing step while something waits");
    assert.equal((await read(page)).item, ids.worked, "Next from the last item goes round to the first");
    await arrow(page, "Previous").click();
    await rest(page);
    assert.equal((await read(page)).item, "welcome");
    await seenControl(page).click();
    await page.waitForSelector("[data-canvas-review-finish]");
    await rest(page);
    /* Escape leaves the mode as it always does. */
    await page.keyboard.press("Escape");
    await rest(page);
    assert.equal((await read(page)).open, false, "Escape leaves");
    assert.deepEqual(errors, []);
    await context.close();
  }, finishLab(3));
});

test("the closing step with nothing to send: the line says so and Close Review alone, as the primary, leaves", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async ({ browser, base, ids }) => {
    const { context, page, errors } = await openOn(browser, base, ids.worked);
    await walkToTheEnd(page);
    const shown = await finishing(page);
    assert.deepEqual(
      [shown.variant, shown.title, shown.line, shown.buttons, shown.send, shown.picture],
      ["none", "Everything Is Reviewed", "Nothing new to send to Claude", ["Close Review"], false, 0],
    );
    assert.equal(shown.closeLook, "rgb(255, 255, 255)", "the primary button");
    await page.locator("[data-canvas-review-close]").click();
    await rest(page);
    assert.equal((await read(page)).open, false, "Close Review leaves");
    assert.deepEqual(errors, []);
    await context.close();
  }, finishLab(0));
});

/** The look row as drawn: its visible buttons in order, the space between them and whether they share one line. */
const lookRow = (page) =>
  page.evaluate(() => {
    const row = document.querySelector("[data-canvas-review-strip]");
    if (!row) return null;
    const shown = [...row.querySelectorAll("button")].filter((one) => one.getClientRects().length > 0 && getComputedStyle(one).visibility === "visible");
    const rects = shown.map((one) => one.getBoundingClientRect());
    /* Every button rendered in each place, whatever hides it: exactly one per place, none hidden on itself or an ancestor. */
    const hiddenBy = (el) => {
      for (let at = el; at && at !== row.parentElement; at = at.parentElement) {
        const cs = getComputedStyle(at);
        if (cs.visibility !== "visible" || cs.display === "none" || Number(cs.opacity) < 1) return true;
      }
      return false;
    };
    const perPlace = [...row.querySelectorAll("[data-canvas-review-look-place]")].map((place) => {
      const all = [...place.querySelectorAll("button")];
      return `${place.getAttribute("data-canvas-review-look-place")}:${all.length}:${all.filter(hiddenBy).length}`;
    });
    return {
      order: shown.map((one) => one.closest("[data-canvas-review-look-place]")?.getAttribute("data-canvas-review-look-place")),
      gaps: rects.slice(1).map((one, i) => Math.round((one.left - rects[i].right) * 10) / 10),
      line: rects.every((one) => Math.abs(one.top - rects[0].top) < 0.5),
      places: perPlace,
    };
  });

test("the row stays three, Show on Canvas then highlight then hold, 8px apart on one line, through every state of an item", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async ({ browser, base, ids }) => {
    const { context, page, errors } = await openOn(browser, base, ids.worked);
    const check = async (state) => assert.deepEqual(await lookRow(page), { order: ["canvas", "highlight", "hold"], gaps: [8, 8], line: true, places: ["canvas:1:0", "highlight:1:0", "hold:1:0"] }, state);
    await check("a comment on a changed screen");
    /* Held down. */
    const hold = await page.locator("[data-canvas-review-strip] [data-canvas-hold]").boundingBox();
    await page.mouse.move(hold.x + hold.width / 2, hold.y + hold.height / 2);
    await page.mouse.down();
    await page.waitForFunction(() => document.querySelector("[data-canvas-review-picture] [data-canvas-screen]")?.getAttribute("data-canvas-showing") === "before", null, { timeout: 5000 });
    await check("while Hold to See Before is held");
    await page.mouse.up();
    await rest(page);
    /* The highlight hidden, then the next item. */
    await page.locator("[data-canvas-review-strip] [data-canvas-highlight-toggle]").click();
    await check("with the highlight hidden");
    await page.keyboard.press("ArrowRight");
    await check("right after moving to the next item");
    await rest(page);
    await check("on the next item");
    await page.keyboard.press("ArrowLeft");
    await rest(page);
    /* Dismiss's field open, then cancelled. */
    if ((await read(page)).item === ids.worked) {
      await inPanel(page, "Dismiss").click();
      await rest(page);
      await check("with Dismiss's field open");
      await inPanel(page, "Cancel").click();
      await rest(page);
    }
    /* A new comment's box open on the picture: the column dimmed. */
    await page.keyboard.press("c");
    const area = await page.locator("[data-canvas-review-picture] [data-canvas-screen]").boundingBox();
    await page.mouse.move(area.x + area.width * 0.55, area.y + area.height * 0.3);
    await page.mouse.down();
    await page.mouse.move(area.x + area.width * 0.75, area.y + area.height * 0.4, { steps: 8 });
    await page.mouse.up();
    await rest(page);
    await check("with a new comment's box open");
    await page.locator("[data-canvas-review-draft]").getByRole("button", { name: "Cancel", exact: true }).first().click();
    await rest(page);
    if ((await page.locator("[data-canvas-comment]").getAttribute("aria-pressed")) === "true") await page.locator("[data-canvas-comment]").click();
    await rest(page);
    assert.equal((await read(page)).open, true, "still in the mode");
    /* Approved, then back on it decided, then Undo. */
    if ((await read(page)).item === ids.worked) {
      await inPanel(page, "Approve & Next").click();
      await page.waitForLoadState("networkidle").catch(() => undefined);
      await check("right after Approve & Next");
      await rest(page);
      for (let i = 0; i < 4 && (await read(page)).item !== ids.worked; i += 1) {
        await arrow(page, "Previous").click();
        await rest(page);
      }
      await check("on the approved comment");
      await inPanel(page, "Undo Approve").click();
      await page.waitForLoadState("networkidle").catch(() => undefined);
      await rest(page);
      await check("after Undo Approve");
    }
    /* Through every item to the screens: each one, Mark Seen, and Undo Mark Seen. */
    for (let i = 0; i < 60 && (await read(page)).kind === "comment"; i += 1) {
      await page.keyboard.press("ArrowRight");
      await check("immediately after a move");
      await rest(page);
      await check(`on item ${(await read(page)).item}`);
    }
    assert.notEqual((await read(page)).kind, "comment", "reached the screens");
    await seenControl(page).click();
    await check("right after Mark Seen & Next");
    await rest(page);
    await arrow(page, "Previous").click();
    await rest(page);
    await check("on a screen marked seen");
    await seenControl(page).click();
    await rest(page);
    await check("after Undo Mark Seen");
    assert.deepEqual(errors, []);
    await context.close();
  });
});

test("the off look buttons: the working ring, no fill, a solid grey label, in dark and in light", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async ({ browser, base }) => {
    const looksOf = async (page) =>
      page.evaluate(() => {
        const of = (el) => {
          const cs = getComputedStyle(el);
          /* The ring's own layer: Tailwind writes its offset layer first (white, zero wide), then the ring at its width. */
          return { color: cs.color, ring: cs.boxShadow.match(/(rgba?\([^)]*\)) 0px 0px 0px 1px/)?.[1] ?? null, bg: cs.backgroundColor, opacity: cs.opacity, cursor: cs.cursor, icon: getComputedStyle(el.querySelector("svg")).color };
        };
        return { off: of(document.querySelector("[data-canvas-look-off='highlight']")), on: of(document.querySelector("[data-canvas-review-strip] [data-canvas-hold]")) };
      });
    const dark = await openOn(browser, base, "item-list-empty");
    const d = await looksOf(dark.page);
    assert.deepEqual({ ...d.off, ring: d.off.ring }, { color: "rgb(138, 140, 140)", ring: d.on.ring, bg: "rgba(0, 0, 0, 0)", opacity: "1", cursor: "default", icon: "rgb(138, 140, 140)" }, "dark: the working ring, the solid grey");
    assert.equal(d.on.ring, "rgb(104, 110, 110)");
    await dark.page.locator("[data-canvas-look-off='highlight']").hover();
    await rest(dark.page);
    assert.equal((await looksOf(dark.page)).off.bg, "rgba(0, 0, 0, 0)", "no hover fill");
    await dark.context.close();
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    await context.addInitScript(() => {
      try {
        localStorage.setItem("design-canvas:theme", "light");
      } catch {}
    });
    const page = await context.newPage();
    await page.goto(`${base}/design-canvas/sample?review-mode=item-list-empty`);
    await page.waitForSelector(`[data-canvas-review-mode-view="item-list-empty"][data-open="true"]`, { timeout: 15_000 });
    await rest(page);
    const l = await looksOf(page);
    const avg = (c) => (c.match(/\d+/g) ?? []).slice(0, 3).map(Number).reduce((a, b) => a + b, 0) / 3;
    assert.equal(l.off.ring, l.on.ring, "light: the working ring");
    assert.equal(l.off.color, l.off.icon, "label and icon in one color");
    assert.ok(avg(l.off.color) < 120, `light: a grey dark enough to read on the light veil (${l.off.color})`);
    assert.equal(l.off.opacity, "1");
    assert.deepEqual([...dark.errors], []);
    await context.close();
  });
});

/** The lab with nothing of the review on the Exploration tab nor on the tablet: their notes are taken out. */
/**
 * A worked comment written on User Flows (`writtenOn`): a comment lives on its own tab only, so User Flows holds one of the review
 * as Grouped Screens holds the others. The lab's other comments predate the tab's record and live on Grouped Screens.
 */
const flowsComment = (file, listed) => {
  /* The item list's worked comment, a screen of the items flow, so it is drawn on User Flows. */
  const id = listed.find((one) => one.canvas === "sample" && one.screenId === "item-list" && one.state === "review")?.id;
  const comment = file.comments.find((one) => one.id === id);
  return comment?.flowId ? { id, comments: file.comments.map((one) => (one.id === id ? { ...one, writtenOn: { view: "flows", group: comment.flowId } } : one)) } : { id: null, comments: file.comments };
};
const onFlowsLab = async ({ paths, readCommentFile, writeCommentFile, listed }) => {
  const file = await readCommentFile(paths);
  await writeCommentFile(paths, { ...file, comments: flowsComment(file, listed).comments }, "the lab's comments", { removes: { reviewer: true } });
};
const offLab = async ({ paths, readCommentFile, writeCommentFile, listed }) => {
  const file = await readCommentFile(paths);
  const away = new Set(["item-list-tablet", "list-cards", "list-compact"]);
  const placed = flowsComment(file, listed).comments;
  await writeCommentFile(paths, { ...file, comments: placed.filter((one) => !away.has(one.screenId)) }, "the lab's comments", { removes: { reviewer: true } });
};

test("the tabs and sizes in the mode: one with nothing of the review is off with its line and keeps the mode; a usable tab shows its item", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async ({ browser, base, ids }) => {
    const { context, page, errors } = await openOn(browser, base, ids.worked);
    const off = await page.evaluate(() =>
      [...document.querySelectorAll("[data-canvas-toolbar] [data-canvas-review-off]")].map((one) => ({
        id: one.getAttribute("data-canvas-review-off"),
        off: one.getAttribute("aria-disabled"),
        focusable: !one.disabled && one.tabIndex >= 0,
        color: getComputedStyle(one).color,
      })),
    );
    assert.deepEqual(off.map((one) => one.id).sort(), ["explore", "tablet"], "the Exploration tab and the tablet hold nothing of the review");
    for (const one of off) assert.deepEqual([one.off, one.focusable, one.color], ["true", true, "rgb(138, 140, 140)"], `${one.id} is off`);
    /* Shown in place: the bar keeps every tab and size. */
    const counts = await page.evaluate(() => ({
      devices: document.querySelectorAll("[data-canvas-toolbar] [data-canvas-device]").length,
    }));
    assert.equal(counts.devices, 3, "every size stays in the bar");
    const first = page.locator(`[data-canvas-toolbar] [data-canvas-review-off='${off[0].id}']`);
    await first.hover();
    await rest(page);
    assert.equal(await tooltip(page), "Nothing to review here");
    const before = await read(page);
    await first.click({ force: true });
    await rest(page);
    const after = await read(page);
    assert.deepEqual([after.open, after.item, after.tab, after.device], [true, before.item, before.tab, before.device], "a press does nothing and keeps the mode");
    /* A usable tab: the mode stays and shows that tab's item. */
    const other = await usableTab(page);
    if (other) {
      await page.locator("[data-canvas-toolbar] [data-canvas-bar] button", { hasText: other }).first().click();
      await rest(page);
      const now = await read(page);
      assert.equal(now.open, true, "the mode stays");
      assert.equal(now.tab, other, "on the pressed tab's item");
    }
    /* A usable size: the mode stays and shows an item on it. */
    const size = await page.evaluate(
      () =>
        [...document.querySelectorAll("[data-canvas-toolbar] [data-canvas-device]")].find((one) => one.getAttribute("aria-pressed") !== "true" && one.getAttribute("aria-disabled") !== "true")?.getAttribute("data-canvas-device") ?? null,
    );
    if (size) {
      await page.locator(`[data-canvas-toolbar] [data-canvas-device='${size}']`).first().click();
      await rest(page);
      const now = await read(page);
      assert.deepEqual([now.open, now.device], [true, size], "a usable size keeps the mode and shows its item");
    }
    await page.keyboard.press("Escape");
    await rest(page);
    assert.equal(await page.locator("[data-canvas-toolbar] [data-canvas-review-off]").count(), 0, "outside the mode nothing is off");
    assert.deepEqual(errors, []);
    await context.close();
  }, offLab);
});

/** The row's first place: Show on Canvas, by its name, its words and its place. */
const showOnCanvas = (page) => page.locator("[data-canvas-review-strip] [data-canvas-show-on-canvas]").first();
const showFirst = (page) =>
  page.evaluate(() => {
    const row = document.querySelector("[data-canvas-review-strip]");
    const first = row?.querySelector("[data-canvas-review-look-place]");
    const button = first?.querySelector("button");
    return button ? { first: button.hasAttribute("data-canvas-show-on-canvas"), name: button.getAttribute("aria-label"), words: button.textContent, icon: Math.round(button.querySelector("svg").getBoundingClientRect().width), h: Math.round(button.getBoundingClientRect().height) } : null;
  });

test("Show on Canvas: first in the row on every kind of item, named and hinted; a press leaves with the item's screen in view on its tab and size", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async ({ browser, base, ids }) => {
    for (const [id, slug] of [[ids.worked, "sample"], [ids.asked, "sample"], ["item-list-empty", "sample"], ["welcome", "sample"], ["system:icon-button", "design-system"]]) {
      const { context, page, errors } = await openOn(browser, base, id, undefined, slug);
      assert.deepEqual(await showFirst(page), { first: true, name: "Show on Canvas", words: "", icon: 16, h: 36 }, `${id}: first, icon only, at the looks' height`);
      await showOnCanvas(page).hover();
      await rest(page);
      assert.equal(await tooltip(page), "Show on Canvas", `${id}: its tooltip`);
      assert.deepEqual(errors, []);
      await context.close();
    }
    /* A press on a phone item, the canvas opened on desktop: the mode leaves and the canvas shows that screen on the phone. */
    const { context, page, errors } = await openOn(browser, base, ids.phone);
    await showOnCanvas(page).click();
    await page.waitForFunction(() => !document.querySelector("[data-canvas-moving]"), null, { timeout: 8000 }).catch(() => undefined);
    await rest(page);
    const now = await read(page);
    assert.equal(now.open, false, "it leaves the mode");
    assert.equal(now.device, "phone", "on the item's size");
    const inView = await page.evaluate(() => {
      const frame = [...document.querySelectorAll("[data-canvas-screen='item-list-phone']")].find((one) => !one.closest("[data-canvas-review-mode-view]"));
      const r = frame?.getBoundingClientRect();
      return r ? r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight : false;
    });
    assert.equal(inView, true, "the item's screen is in view on the canvas");
    /* At the row's zoom for a screen: reading size, with the screen's top in view. */
    const landed = await page.evaluate(() => {
      const frame = [...document.querySelectorAll("[data-canvas-screen='item-list-phone']")].find((one) => !one.closest("[data-canvas-review-mode-view]"))?.getBoundingClientRect();
      return { z: Number(window.__devCanvas.read().z.toFixed(3)), top: frame ? frame.top >= 0 && frame.top < innerHeight : false };
    });
    assert.deepEqual(landed, { z: 1, top: true }, "the screen at reading size, its top in view");
    assert.equal(await page.locator("[data-canvas-pin-open]").count(), 0, "no box opens");
    /* Coming back: the mode opens on the same item. */
    await toggle(page);
    await rest(page);
    assert.equal((await read(page)).item, ids.phone, "reopened on the same item");
    assert.deepEqual(errors, []);
    await context.close();
  });
});

test("coming back: after Escape, the X, the veil and a tab press the mode reopens on the same item; after the row moves, on the moved-to item", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async ({ browser, base, ids }) => {
    const { context, page, errors } = await openOn(browser, base, ids.worked);
    const ways = {
      escape: () => page.keyboard.press("Escape"),
      x: () => panel(page).getByRole("button", { name: "Close" }).first().click(),
      veil: () => page.mouse.click(12, 450),
    };
    for (const [name, leave] of Object.entries(ways)) {
      await leave();
      await rest(page);
      assert.equal((await read(page)).open, false, `${name} leaves`);
      await toggle(page);
      await rest(page);
      assert.equal((await read(page)).item, ids.worked, `after ${name}: back on the same item`);
    }
    /* A tab pressed on the canvas does not move the row. */
    await page.keyboard.press("Escape");
    await rest(page);
    await page.locator("[data-canvas-toolbar] [data-canvas-bar] button", { hasText: /^User Flows/ }).first().click();
    await rest(page);
    await toggle(page);
    await rest(page);
    assert.equal((await read(page)).item, ids.worked, "after a tab press on the canvas: the same item");
    /* The row moved on the canvas: the mode opens on the item it moved to. */
    await page.keyboard.press("Escape");
    await rest(page);
    await arrow(page, "Next").click();
    await rest(page);
    assert.equal((await read(page)).open, false, "the arrow moves the canvas, not into the mode");
    await toggle(page);
    await rest(page);
    const moved = await read(page);
    assert.equal(moved.open, true);
    assert.notEqual(moved.item, ids.worked, "on the item the row moved to");
    await page.keyboard.press("Escape");
    await rest(page);
    await toggle(page);
    await rest(page);
    assert.equal((await read(page)).item, moved.item, "and back on it after leaving again");
    assert.deepEqual(errors, []);
    await context.close();
  });
});

test("a tab pressed in the mode shows that tab's first waiting item, also when the item under review is drawn there", { skip: browserSkip, timeout: 600_000 }, async () => {
  let flowsId = null;
  await withLab(async ({ browser, base, ids }) => {
    /* `home` is drawn on Grouped Screens and on User Flows (a flow screen). */
    const { context, page, errors } = await openOn(browser, base, ids.worked);
    const start = await read(page);
    const other = start.tab === "User Flows" ? "Grouped Screens" : "User Flows";
    await page.locator("[data-canvas-toolbar] [data-canvas-bar] button", { hasText: new RegExp(`^${other}`) }).first().click();
    await rest(page);
    const now = await read(page);
    assert.deepEqual([now.open, now.tab], [true, other], "the mode stays, on the pressed tab");
    assert.equal(now.kind, "comment", "on a comment still waiting there");
    /* Each comment lives on its own tab: User Flows shows the one written there, Grouped Screens one of its own. */
    assert.ok(flowsId, "the lab placed a comment on User Flows");
    if (other === "User Flows") assert.equal(now.item, flowsId, "User Flows' own comment");
    else assert.notEqual(now.item, flowsId, "a comment of Grouped Screens, not the one living on User Flows");
    assert.ok(!now.body.includes("Undo Approve"), "a waiting item, not a decided one");
    /* Pressing it again changes nothing: its first waiting item is the one shown. */
    await page.locator("[data-canvas-toolbar] [data-canvas-bar] button", { hasText: new RegExp(`^${other}`) }).first().click();
    await rest(page);
    const again = await read(page);
    assert.deepEqual([again.item, again.tab], [now.item, other], "the same item again: nothing else changes");
    assert.deepEqual(errors, []);
    await context.close();
  }, async (lab) => {
    flowsId = flowsComment(await lab.readCommentFile(lab.paths), lab.listed).id;
    await onFlowsLab(lab);
  });
});

/*
 * The review row as one bar in one fixed arrangement: the switch, the three kinds with what is left of each, Previous and Next
 * around one counter over the whole review, and the mass action for the item's kind. Nothing in it moves while the item, the kind,
 * a count or the mode changes.
 */

/** The bar as drawn: where its arrows and its edges are, what it says, and its color. */
const rowBar = (page) =>
  page.evaluate(() => {
    const bar = document.querySelector("[data-canvas-review-row] [data-canvas-review]");
    if (!bar) return null;
    const at = (el) => {
      const r = el?.getBoundingClientRect();
      return r ? Math.round(r.x * 10) / 10 : null;
    };
    const prev = bar.querySelector("button[aria-label='Previous']");
    const next = bar.querySelector("button[aria-label='Next']");
    const mass = bar.querySelector("[data-canvas-review-mass]");
    const r = bar.getBoundingClientRect();
    return {
      kind: bar.getAttribute("data-canvas-review"),
      done: bar.hasAttribute("data-canvas-review-done"),
      color: getComputedStyle(bar).backgroundColor,
      transition: getComputedStyle(bar).transitionProperty,
      left: Math.round(r.left * 10) / 10,
      width: Math.round(r.width * 10) / 10,
      prev: at(prev),
      next: at(next),
      counter: bar.querySelector("[data-canvas-review-counter]")?.textContent ?? null,
      counts: Object.fromEntries([...bar.querySelectorAll("[data-canvas-review-kind]")].map((one) => [one.getAttribute("data-canvas-review-kind"), Number(one.querySelector("[data-canvas-review-kind-count]")?.textContent)])),
      marked: [...bar.querySelectorAll("[data-canvas-review-kind-on]")].map((one) => one.getAttribute("data-canvas-review-kind")),
      mass: { words: mass?.querySelector("button")?.textContent ?? null, x: at(mass), width: Math.round((mass?.getBoundingClientRect().width ?? 0) * 10) / 10 },
      switched: bar.querySelector("[data-canvas-review-mode-switch]")?.getAttribute("data-canvas-review-mode-switch") ?? null,
      titles: [prev?.getAttribute("title") ?? null, next?.getAttribute("title") ?? null],
    };
  });
/** The parts of the bar that must hold still, to the tenth of a pixel. */
const still = (one) => ({ left: one.left, width: one.width, prev: one.prev, next: one.next, mass: [one.mass.x, one.mass.width] });
test("a mixed queue: a comment whose options wait has no mass action, the next item has one; the left edge and the arrows hold still, and a second press on Next never lands on Mark All Seen", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(
    async ({ browser, base }) => {
      const { context, page, errors } = await openCanvas(browser, base);
      const first = await rowBar(page);
      assert.deepEqual([first.kind, first.counter, first.mass.words, first.mass.width], ["comments", "1 of 3", null, 0], "the comment waits on a choice: no mass action");
      const next = page.locator("[data-canvas-review-row] button[aria-label='Next']");
      const box = await next.boundingBox();
      const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      await page.mouse.click(point.x, point.y);
      await rest(page);
      const second = await rowBar(page);
      assert.deepEqual([second.kind, second.counter, second.mass.words], ["changed", "2 of 3", "Mark All Seen"], "the changed screen: Mark All Seen");
      assert.deepEqual([second.left, second.prev, second.next], [first.left, first.prev, first.next], "the left edge and the arrows held still");
      assert.ok(second.width > first.width + 60, `only the right end grew (${first.width} to ${second.width})`);
      /* What sits under the pointer now is still Next. */
      const under = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("button")?.getAttribute("aria-label") ?? null, point);
      assert.equal(under, "Next", "Next is still under the pointer");
      await page.mouse.click(point.x, point.y);
      await rest(page);
      const third = await rowBar(page);
      assert.deepEqual([third.kind, third.counter, third.counts.changed, third.counts.new], ["new", "3 of 3", 1, 1], "the second press stepped on; nothing was marked seen");
      assert.equal(await page.locator("[data-canvas-undo]").count(), 0, "no Mark All Seen undo bar");
      assert.deepEqual(errors, []);
      await context.close();
    },
    async ({ paths, readCommentFile, writeCommentFile, ids }) => {
      const file = await readCommentFile(paths);
      /* One comment, its options waiting, then a changed screen and a new one. */
      const comments = file.comments
        .filter((one) => one.id === ids.worked)
        .map((one) => ({ ...one, answer: { ...one.answer, text: "Which wording?", options: ["One", "Two"], reply: undefined } }));
      await writeCommentFile(paths, { ...file, comments, waiting: { "item-list-empty": "changed", welcome: "new" } }, "the lab's comments", { removes: { reviewer: true } });
    },
  );
});

const kindButton = (page, kind) => page.locator(`[data-canvas-review-row] [data-canvas-review-kind="${kind}"]`).first();
/** Hovers a control of the row and reads the canvas's hint that opens for it, or null when none does. */
const hintOn = async (page, locator) => {
  await locator.hover();
  await page.waitForTimeout(500);
  /* Only a hint that opens over the bar: another one elsewhere on the page (the top bar's) is not this control's. */
  const said = await page.evaluate(() => {
    const bar = document.querySelector("[data-canvas-review-row]").getBoundingClientRect();
    const near = [...document.querySelectorAll('[role="tooltip"][data-open="true"]')].find((one) => {
      const r = one.getBoundingClientRect();
      return r.bottom <= bar.top + 1 && r.bottom >= bar.top - 80;
    });
    return near?.textContent ?? null;
  });
  await page.mouse.move(720, 300);
  await page.waitForTimeout(300);
  return said;
};

test("the bar holds still: the arrows at one x across the kinds and in and out of the mode, shorter on the closing step; one counter over the review", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async ({ browser, base, ids }) => {
    const { context, page, errors } = await openCanvas(browser, base);
    const start = await rowBar(page);
    /* The lab holds one comment, one changed screen and one new screen. */
    assert.deepEqual(
      { kind: start.kind, counter: start.counter, counts: start.counts, marked: start.marked, mass: start.mass.words, switched: start.switched },
      { kind: "comments", counter: "1 of 3", counts: { comments: 1, changed: 1, new: 1 }, marked: ["comments"], mass: "Approve All", switched: "canvas" },
    );
    assert.equal(start.color, "rgb(43, 117, 85)", "the comments' green");
    assert.match(start.transition, /background-color/, "the bar's color changes with the canvas's motion");
    assert.deepEqual(start.titles, [null, null], "no native hint on the arrows");
    /* A kind's press goes to it; the bar takes its color, the counter its place in the whole review; nothing moves. */
    for (const [kind, counter, mass, color] of [
      ["changed", "2 of 3", "Mark All Seen", "rgb(184, 92, 0)"],
      ["new", "3 of 3", "Mark All Seen", "rgb(39, 99, 145)"],
      ["comments", "1 of 3", "Approve All", "rgb(43, 117, 85)"],
    ]) {
      await kindButton(page, kind).click();
      await rest(page);
      const now = await rowBar(page);
      assert.deepEqual([now.kind, now.counter, now.mass.words, now.color, now.marked], [kind, counter, mass, color, [kind]], `pressing ${kind}`);
      assert.deepEqual(still(now), still(start), `pressing ${kind}: nothing in the bar moved`);
    }
    /* Into the mode by the switch: same place, same arrows. */
    await toggle(page);
    await rest(page);
    let now = await rowBar(page);
    assert.equal((await read(page)).open, true);
    assert.equal(now.switched, "review");
    assert.deepEqual(still(now), still(start), "entering the mode moved nothing in the bar");
    /* A decision counts the kind down, the counter's total holds; Undo counts it back up. */
    await inPanel(page, "Approve & Next").click();
    await page.waitForLoadState("networkidle").catch(() => undefined);
    await rest(page);
    now = await rowBar(page);
    assert.deepEqual([now.kind, now.counter, now.counts], ["changed", "2 of 3", { comments: 0, changed: 1, new: 1 }], "approved: comments read 0, the total holds");
    assert.deepEqual(still(now), still(start));
    await arrow(page, "Previous").click();
    await rest(page);
    await inPanel(page, "Undo Approve").click();
    await page.waitForLoadState("networkidle").catch(() => undefined);
    await rest(page);
    now = await rowBar(page);
    assert.deepEqual([now.counter, now.counts.comments], ["1 of 3", 1], "Undo counts the comment back up");
    /* Through to the closing step. */
    await walkToTheEnd(page);
    now = await rowBar(page);
    assert.deepEqual(
      { done: now.done, kind: now.kind, color: now.color, counter: now.counter, counts: now.counts, marked: now.marked, mass: now.mass.words },
      { done: true, kind: "comments", color: "rgb(43, 117, 85)", counter: "Done", counts: { comments: 0, changed: 0, new: 0 }, marked: [], mass: null },
      "the closing step: Done between the arrows, every kind at 0, nothing marked, no mass action, the comments' color",
    );
    /* With nothing for the mass action to do, its place and the divider before it are absent: the bar is shorter, never blank. */
    assert.equal(now.mass.width, 0, "the closing step: no mass action's place");
    assert.ok(now.width < start.width - 60, `the closing step: the bar is shorter (${now.width} against ${start.width})`);
    assert.deepEqual([now.left, now.prev, now.next], [start.left, start.prev, start.next], "the closing step: only the right end moved");
    await arrow(page, "Next").click();
    await rest(page);
    assert.equal((await rowBar(page)).counter, "Done", "Next does nothing on the closing step");
    await arrow(page, "Previous").click();
    await rest(page);
    now = await rowBar(page);
    assert.deepEqual([now.counter, now.kind, (await read(page)).item], ["3 of 3", "new", "welcome"], "Previous steps back to the last item");
    /* Undo Mark Seen there, so something still waits when the mode is left: with nothing left, leaving ends the review. */
    await seenControl(page).click();
    await rest(page);
    assert.equal((await rowBar(page)).counts.new, 1);
    /* Out by the switch's Canvas, as Escape leaves: no comment waits any more, so the comment review ends as it does on leaving,
       the approved comment going with Approve All's undo bar in the row's place; the bar comes back, unmoved, once it has gone. */
    await toggle(page);
    await rest(page);
    assert.equal((await read(page)).open, false);
    await page.waitForSelector("[data-canvas-undo='approved']");
    await page.waitForSelector("[data-canvas-review-row]", { timeout: 10_000 });
    await rest(page);
    now = await rowBar(page);
    assert.equal(now.switched, "canvas");
    assert.deepEqual(still(now), still(start), "leaving the mode moved nothing in the bar");
    assert.deepEqual(errors, []);
    await context.close();
  }, finishLab(0));
});

test("the bar's hints: each kind names itself in the canvas's hint, the arrows have none; its keyboard order, its width, inside the narrowest window; reduced motion", { skip: browserSkip, timeout: 600_000 }, async (t) => {
  await withLab(async ({ browser, base }) => {
    const { context, page, errors } = await openCanvas(browser, base);
    for (const [kind, name] of [
      ["comments", "Comments"],
      ["changed", "Changed screens"],
      ["new", "New screens"],
    ]) {
      assert.equal(await hintOn(page, kindButton(page, kind)), name, `${kind}'s hint`);
      assert.match((await kindButton(page, kind).getAttribute("aria-label")) ?? "", new RegExp(`^${name} \\(\\d+\\)$`), `${kind}'s accessible name`);
    }
    for (const name of ["Previous", "Next"]) assert.equal(await hintOn(page, arrow(page, name)), null, `no hint on ${name}`);
    /* Keyboard order, left to right. */
    const order = await page.evaluate(() => [...document.querySelectorAll("[data-canvas-review-row] button")].map((one) => one.getAttribute("aria-label") ?? one.textContent.trim()));
    assert.deepEqual(order.slice(0, 6), ["Canvas", "Review Mode", order[2], order[3], order[4], "Previous"]);
    assert.deepEqual(order.slice(7), ["Next", "Approve All"]);
    const wide = await rowBar(page);
    t.diagnostic(`the bar at 1440: ${wide.width}px wide`);
    /* The narrowest window the canvas draws in: the bar stays inside it. */
    await page.setViewportSize({ width: 700, height: 900 });
    await rest(page);
    const narrow = await page.evaluate(() => {
      const r = document.querySelector("[data-canvas-review-row] [data-canvas-review]").getBoundingClientRect();
      return { left: r.left, right: r.right, width: r.width };
    });
    t.diagnostic(`the bar at 700: ${narrow.width}px wide, ${Math.round(narrow.left)}px from the left edge`);
    assert.ok(narrow.left >= 0 && narrow.right <= 700, `the bar stays inside a 700px window (${JSON.stringify(narrow)})`);
    assert.deepEqual(errors, []);
    await context.close();
    /* Reduced motion: the bar changes color at once. */
    const calm = await openCanvas(browser, base, "?review-mode", { reducedMotion: "reduce" });
    assert.equal((await rowBar(calm.page)).transition, "none");
    await calm.context.close();
  });
});

test("each kind's number counts down on a decision and back up on Undo on the canvas; a kind's press lands on its first waiting item", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async ({ browser, base }) => {
    const { context, page, errors } = await openCanvas(browser, base);
    const inBox = (name) => page.locator("[data-canvas-pin-open]").getByRole("button", { name, exact: true }).first();
    /* On the canvas: walk to a note that offers a plain Approve. */
    await page.locator("[data-canvas-review-row] [data-canvas-review-counter]").click();
    await rest(page);
    for (let guard = 0; guard < 40 && !(await inBox("Approve").count()); guard += 1) {
      await arrow(page, "Next").click();
      await rest(page);
    }
    const before = await rowBar(page);
    await inBox("Approve").click();
    await page.waitForLoadState("networkidle").catch(() => undefined);
    await rest(page);
    let now = await rowBar(page);
    assert.equal(now.counts.comments, before.counts.comments - 1, "the comments count down on the canvas");
    assert.equal(now.counter, before.counter, "the row stays on the approved note");
    assert.deepEqual(still(now), still(before));
    await arrow(page, "Next").click();
    await rest(page);
    await arrow(page, "Previous").click();
    await rest(page);
    await inBox("Undo Approve").click();
    await page.waitForLoadState("networkidle").catch(() => undefined);
    await rest(page);
    assert.equal((await rowBar(page)).counts.comments, before.counts.comments, "and back up on Undo");
    /* In the mode: a new screen marked seen counts its kind down, and the kind's press then lands on the next one still waiting. */
    await toggle(page);
    await rest(page);
    await kindButton(page, "new").click();
    await rest(page);
    const first = await read(page);
    assert.equal(first.kind, "new");
    const newBefore = (await rowBar(page)).counts.new;
    await seenControl(page).click();
    await rest(page);
    assert.equal((await rowBar(page)).counts.new, newBefore - 1, "marked seen: the new screens count down in the mode");
    await kindButton(page, "comments").click();
    await rest(page);
    await kindButton(page, "new").click();
    await rest(page);
    const again = await read(page);
    assert.equal(again.kind, "new");
    assert.notEqual(again.item, first.item, "the kind's press skips the one already seen, to its first waiting item");
    /* Back on the one seen: Undo Mark Seen counts it back up. */
    for (let i = 0; i < 3 && (await read(page)).item !== first.item; i += 1) {
      await arrow(page, "Previous").click();
      await rest(page);
    }
    assert.equal((await read(page)).item, first.item);
    await seenControl(page).click();
    await rest(page);
    assert.equal((await rowBar(page)).counts.new, newBefore, "Undo Mark Seen counts it back up");
    assert.deepEqual(errors, []);
    await context.close();
  });
});

test("in review mode the arrows and the keys never skip: every place from 1 to N in turn, a decided item included; Approve & Next skips it", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async ({ browser, base, ids }) => {
    const { context, page, errors } = await openOn(browser, base, ids.worked);
    const counter = async () => (await rowBar(page)).counter;
    const total = Number(/of (\d+)$/.exec(await counter())[1]);
    /* Back to the first item, then Next through the whole list: each place once, in order. */
    for (let i = 0; i < total && !(await counter()).startsWith("1 of"); i += 1) {
      await arrow(page, "Previous").click();
      await rest(page);
    }
    /* Approve the first worked comment met, then walk: it is still visited, at its place. */
    const seen = [];
    let decided = null;
    for (let step = 0; step < total; step += 1) {
      const at = await counter();
      seen.push(at);
      if (decided === null && (await inPanel(page, "Approve & Next").count())) {
        decided = { at, item: (await read(page)).item };
        await inPanel(page, "Approve & Next").click();
        await page.waitForLoadState("networkidle").catch(() => undefined);
        await rest(page);
        assert.equal(Number(/of (\d+)$/.exec(await counter())[1]), total, "a decision leaves the list's length as it was");
        await arrow(page, "Previous").click();
        await rest(page);
        assert.equal((await read(page)).item, decided.item, "Previous goes back to the decided item");
      }
      if (step < total - 1) {
        await (step % 2 ? arrow(page, "Next").click() : page.keyboard.press("ArrowRight"));
        await rest(page);
      }
    }
    assert.deepEqual(seen, Array.from({ length: total }, (_, i) => `${i + 1} of ${total}`), "Next and Right walk 1, 2 ... N with no skip");
    assert.ok(decided, "a worked comment was decided on the way");
    /* Back on the decided one, Previous from the next item and Approve & Next on the item before it skip it. */
    const k = Number(decided.at.split(" ")[0]);
    if (k > 1) {
      for (let i = 0; i < total && (await counter()) !== `${k - 1} of ${total}`; i += 1) {
        await arrow(page, "Previous").click();
        await rest(page);
      }
      if (await inPanel(page, "Approve & Next").count()) {
        await inPanel(page, "Approve & Next").click();
        await page.waitForLoadState("networkidle").catch(() => undefined);
        await rest(page);
        assert.notEqual((await read(page)).item, decided.item, "Approve & Next skips the item decided earlier");
      }
    }
    assert.equal(Number(/of (\d+)$/.exec(await counter())[1]), total);
    assert.deepEqual(errors, []);
    await context.close();
  });
});

test("Mark All Seen offers Undo as Approve All does: the bar in the row's place, Undo puts the screens back", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async ({ browser, base }) => {
    const { context, page, errors } = await openCanvas(browser, base);
    await kindButton(page, "new").click();
    await rest(page);
    const before = await rowBar(page);
    await page.locator("[data-canvas-review-mass] button", { hasText: "Mark All Seen" }).click();
    await page.waitForSelector("[data-canvas-undo='seen']");
    assert.match((await page.locator("[data-canvas-undo]").textContent()) ?? "", /^Marked Seen \d+Undo$/);
    /* As after Approve All: the row fades out (the canvas's motion) while the undo bar fades in, then is gone. */
    await page.waitForSelector("[data-canvas-review-row]", { state: "detached", timeout: 2000 });
    assert.equal(await page.locator("[data-canvas-review-row]").count(), 0, "the undo bar stands in the row's place");
    await page.locator("[data-canvas-undo] button", { hasText: "Undo" }).click();
    await page.waitForSelector("[data-canvas-review-row]");
    await rest(page);
    assert.equal((await rowBar(page)).counts.new, before.counts.new, "Undo puts the new screens back, unmarked");
    const file = await page.evaluate(async () => (await (await fetch("/api/design-canvas/comments?canvas=sample")).json()).waiting ?? {});
    assert.ok(Object.values(file).includes("new"), "nothing was marked seen on disk");
    assert.deepEqual(errors, []);
    await context.close();
  });
});

/**
 * Every captured picture on the page, and what clips it or hugs it: the picture itself, each ancestor up to the canvas's world that
 * cuts its content (overflow other than visible), and the Design System's sheets whose status edge hugs a part's picture. Each
 * with its computed corner radii.
 */
const pictureCorners = (page) =>
  page.evaluate(() => {
    const radii = (el) => {
      const cs = getComputedStyle(el);
      return [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius];
    };
    const name = (el) => `${el.tagName.toLowerCase()}${[...el.attributes].filter((one) => one.name.startsWith("data-canvas")).map((one) => `[${one.name}]`).join("")}`;
    const out = [];
    const pictures = [...document.querySelectorAll("img")].filter((img) => /shots|system|cleanup|previous=/.test(img.src) && img.getClientRects().length > 0);
    for (const img of pictures) {
      out.push({ what: name(img), radii: radii(img) });
      for (let at = img.parentElement; at && !at.hasAttribute("data-canvas-world") && at !== document.body; at = at.parentElement) {
        const cs = getComputedStyle(at);
        if (cs.overflow !== "visible" || cs.overflowX !== "visible") out.push({ what: name(at), radii: radii(at) });
      }
    }
    for (const sheet of document.querySelectorAll("[data-canvas-system-sheet]")) out.push({ what: name(sheet), radii: radii(sheet) });
    return { count: pictures.length, rounded: out.filter((one) => one.radii.some((r) => r !== "0px")) };
  });

test("captured pictures are square everywhere: the Design System's part cards and their edges, the Cleanup cards, frames, review mode on a part", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async ({ browser, base }) => {
    const places = [
      ["Grouped Screens", "", "sample", null],
      ["Design System", "", "design-system", null],
      ["Cleanup", "", "design-system", "Cleanup"],
      ["review mode on a part", "?review-mode=system:icon-button", "design-system", null],
    ];
    for (const [label, search, slug, tab] of places) {
      const { context, page, errors } = await openCanvas(browser, base, search, {}, slug);
      if (tab) {
        await page.locator("[data-canvas-toolbar] button", { hasText: new RegExp(`^${tab}`) }).first().click();
        await rest(page);
      }
      if (search) await page.waitForSelector("[data-canvas-review-mode-view][data-open='true']").catch(() => undefined);
      await rest(page);
      const seen = await pictureCorners(page);
      assert.ok(seen.count > 0, `${label}: pictures are drawn`);
      assert.deepEqual(seen.rounded, [], `${label}: no captured picture, nothing that clips it and no edge that hugs it is rounded`);
      assert.deepEqual(errors, []);
      await context.close();
    }
  });
});
