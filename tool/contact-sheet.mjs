/**
 * design-canvas — the contact sheet: the frames a round re-photographed, before beside after, on one page.
 *
 * The numbers of `visual-delta.mjs` say where to look; this sheet is the looking, built from the same report in the same
 * command as the capture.
 *
 * One row per frame that changed or is new: the picture it replaced, the picture it is now, and the box that holds every
 * changed pixel drawn in red on the new one. A frame taller than a window is cropped to the part that changed (the crop is
 * named in the row), because a very tall page shrunk to fit shows nothing. A flagged frame carries a red edge and the reason. Frames that came out identical are listed in one line and not drawn: there is nothing to see.
 *
 * It writes `contact-sheet.html` and `contact-sheet.png` beside the report, under `design-canvas/rounds/<slug>/`, which is
 * a scratch folder the installer gitignores: the durable record of a round is git and the comments history. A sheet taller than
 * `PAGE_MAX_PX` comes in pages (`contact-sheet-2.png`, ...), each a picture a viewer opens and Chromium paints to its end (one
 * page of 227 phone frames is about 200,000 px, and its full-page screenshot came out blank below about 103,000); which frames
 * each page draws is in `contact-sheet.json`, which `opened-pictures.mjs` reads.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { existsSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { withBrowser } from "./browser-lifecycle.mjs";

/** The width each picture is drawn at, and the tallest a row may be before the picture is cropped around its change. */
export const CELL_W = 560;
export const CAP_H = 760;
/** The tallest page: well inside what Chromium paints in one screenshot and what an image viewer opens. */
export const PAGE_MAX_PX = 30_000;
/** The rows a page holds, by their estimated height: room left for the title, the page line and the list of identical frames. */
const PAGE_ROWS_PX = 24_000;
/** A row's height besides its picture: its padding, heading, facts line, caption and margin, with room for a wrapped line. */
const ROW_EXTRA_PX = 150;

/** The file of page `index` (0 is the first): `contact-sheet.png`, then `contact-sheet-2.png`, ... (or `.html`). */
export const pageFile = (index, ext = "png") => (index === 0 ? `contact-sheet.${ext}` : `contact-sheet-${index + 1}.${ext}`);
/** Every file a sheet writes, of any number of pages, to clear before a new one. */
export const SHEET_FILE = /^contact-sheet(?:-\d+)?\.(?:png|html|json)$/;

/** The frames split into pages whose rows add up to at most `budget` px, by the height each row is drawn at (`cropWindow`). */
export function pagesOf(frames, budget = PAGE_ROWS_PX) {
  const pages = [];
  let page = [];
  let used = 0;
  for (const frame of frames) {
    const after = cropWindow({ w: frame.after?.w ?? CELL_W, h: frame.after?.h ?? CAP_H, bbox: frame.bbox, focusY: frame.focusY }).height;
    const before = frame.before ? cropWindow({ w: frame.before.w, h: frame.before.h, bbox: frame.bbox, focusY: frame.focusY }).height : 0;
    const height = Math.max(after, before) + ROW_EXTRA_PX;
    if (page.length > 0 && used + height > budget) {
      pages.push(page);
      page = [];
      used = 0;
    }
    page.push(frame);
    used += height;
  }
  if (page.length > 0 || pages.length === 0) pages.push(page);
  return pages;
}

const escapeHtml = (text) => String(text).replace(/[&<>"]/g, (one) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[one]);

/**
 * Which part of a picture a row shows. The picture is scaled to the cell's width; if that is taller than the cap, a window of
 * the cap's height is cut out, centered on the changed box when the box fits in it, else on `focusY` (the row by which half
 * the changed pixels are counted, so the window holds a change), and clamped to the picture. Pure, for the tests.
 */
export function cropWindow({ w, h, bbox, focusY, cellW = CELL_W, capH = CAP_H }) {
  const scale = cellW / w;
  const scaledH = h * scale;
  if (scaledH <= capH) return { scale, top: 0, height: Math.round(scaledH), cropped: false };
  const middle = !bbox ? 0 : bbox.h * scale > capH && Number.isFinite(focusY) ? focusY : bbox.y + bbox.h / 2;
  const centre = middle * scale;
  const top = Math.min(Math.max(0, centre - capH / 2), scaledH - capH);
  return { scale, top: Math.round(top), height: capH, cropped: true, fromPx: Math.round(top / scale), toPx: Math.round((top + capH) / scale) };
}

/** The page. `afterSrc` maps a frame to the path of its current picture, relative to where the page is written. */
export function sheetHtml({ title, canvas, frames, identical, afterSrc, pageLine = "" }) {
  const rows = frames
    .map((frame) => {
      const win = cropWindow({ w: frame.after?.w ?? CELL_W, h: frame.after?.h ?? CAP_H, bbox: frame.bbox, focusY: frame.focusY });
      const beforeWindow = frame.before ? cropWindow({ w: frame.before.w, h: frame.before.h, bbox: frame.bbox, focusY: frame.focusY }) : null;
      const box = frame.bbox
        ? `<div class="box" style="left:${Math.round(frame.bbox.x * win.scale)}px;top:${Math.round(frame.bbox.y * win.scale - win.top)}px;width:${Math.max(3, Math.round(frame.bbox.w * win.scale))}px;height:${Math.max(3, Math.round(frame.bbox.h * win.scale))}px"></div>`
        : "";
      const cell = (label, src, win, extra = "") =>
        `<figure><figcaption>${escapeHtml(label)}</figcaption><div class="pic" style="width:${CELL_W}px;height:${win.height}px"><img src="${escapeHtml(src)}" style="width:${CELL_W}px;margin-top:-${win.top}px" alt="${escapeHtml(label)}">${extra}</div></figure>`;
      const facts = [
        frame.status === "new" ? "New frame" : `${frame.changedPct < 0.01 ? "<0.01" : frame.changedPct.toFixed(2)}% changed`,
        frame.commentIds?.length ? `comments ${frame.commentIds.join(", ")}` : "no comment on this frame",
        win.cropped ? `showing ${win.fromPx} to ${win.toPx} px of ${frame.after.h}` : null,
        frame.before && (frame.before.w !== frame.after.w || frame.before.h !== frame.after.h) ? `size ${frame.before.w}x${frame.before.h} to ${frame.after.w}x${frame.after.h}` : null,
      ].filter(Boolean);
      return `<section class="${frame.flag ? "flagged" : ""}"><h2>${escapeHtml(frame.id)}</h2><p>${escapeHtml(facts.join(" · "))}${frame.flag ? ` <b>${escapeHtml(frame.flag)}</b>` : ""}</p><div class="pair">${
        beforeWindow ? cell("Before", frame.beforeSrc ?? `before/${frame.id}.webp`, beforeWindow) : ""
      }${cell("After", afterSrc(frame), win, box)}</div></section>`;
    })
    .join("\n");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
body{margin:0;padding:24px;background:#f3f3f1;color:#1a1a1a;font:14px/1.45 system-ui,sans-serif}
h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:0}p{margin:2px 0 10px;color:#555}b{color:#b3261e}
section{background:#fff;padding:14px 16px 18px;margin:0 0 16px;border-left:4px solid #d0d0cc}section.flagged{border-left-color:#b3261e}
.pair{display:flex;gap:16px;align-items:flex-start}figure{margin:0}figcaption{font-weight:600;margin:0 0 4px;color:#444}
.pic{position:relative;overflow:hidden;outline:1px solid #ccc;background:#fafafa}.pic img{display:block}
.box{position:absolute;border:2px solid #d92d20;background:rgba(217,45,32,.08);box-sizing:border-box}
.quiet{color:#666}</style></head><body><h1>${escapeHtml(title)}</h1><p>${escapeHtml(canvas)}</p>${pageLine ? `<p>${escapeHtml(pageLine)}</p>` : ""}${rows || '<p class="quiet">Nothing changed in this round.</p>'}${
    identical.length > 0 ? `<p class="quiet">Identical to the previous shot, not drawn: ${escapeHtml(identical.join(", "))}</p>` : ""
  }</body></html>`;
}

/**
 * Build the sheet from a delta report directory. `shotsDir` is where the current pictures live. Returns the paths written,
 * or null when there was nothing to draw. `chromium` is playwright's, passed in because this file imports nothing that needs
 * the project's node_modules.
 */
export async function buildContactSheet({ chromium, launchOptions, deltaDir, delta, shotsDir, canvas, title }) {
  const frames = (delta.frames ?? []).filter((frame) => frame.status === "changed" || frame.status === "new");
  const identical = (delta.frames ?? []).filter((frame) => frame.status === "identical").map((frame) => frame.id);
  if (frames.length === 0 && identical.length === 0) return null;
  /* A sheet from an earlier attempt of this round may have had more pages: none of them is left to be taken for this one. */
  for (const name of readdirSync(deltaDir)) if (SHEET_FILE.test(name)) rmSync(path.join(deltaDir, name), { force: true });
  const pages = pagesOf(frames);
  const pngFiles = pages.map((_, index) => path.join(deltaDir, pageFile(index)));
  const htmlFiles = pages.map((_, index) => path.join(deltaDir, pageFile(index, "html")));
  pages.forEach((rows, index) => {
    const html = sheetHtml({
      title: pages.length > 1 ? `${title} (page ${index + 1} of ${pages.length})` : title,
      canvas,
      frames: rows.map((frame) => ({ ...frame, beforeSrc: frame.beforeFile })),
      /* The identical frames are named once, on the last page. */
      identical: index === pages.length - 1 ? identical : [],
      afterSrc: (frame) => path.relative(deltaDir, path.join(shotsDir, `${frame.id}.webp`)).split(path.sep).join("/"),
      pageLine: pages.length > 1 ? `Pages: ${pages.map((_, at) => pageFile(at)).join(", ")}` : "",
    });
    writeFileSync(htmlFiles[index], html, "utf8");
  });
  writeFileSync(
    path.join(deltaDir, "contact-sheet.json"),
    `${JSON.stringify({ contract: "Which frames each page of this round's contact sheet draws. Written by contact-sheet.mjs. Scratch.", pages: pages.map((rows, index) => ({ file: pageFile(index), frames: rows.map((frame) => frame.id) })) }, null, 2)}\n`,
  );
  /* A two-minute ceiling for the first page and a minute for each next one, and closed in a finally whatever happens: this is the
     one browser a round opens that nobody looks at. */
  await withBrowser(
    chromium,
    launchOptions ?? {},
    async (browser) => {
      const page = await browser.newPage({ viewport: { width: CELL_W * 2 + 120, height: 900 } });
      for (const [index, htmlFile] of htmlFiles.entries()) {
        await page.goto(`file://${htmlFile}`);
        await page.waitForFunction(() => [...document.images].every((image) => image.complete), null, { timeout: 15_000 }).catch(() => undefined);
        await page.screenshot({ path: pngFiles[index], fullPage: true });
      }
    },
    { who: "contact-sheet", timeoutMs: 120_000 + 60_000 * (pages.length - 1) },
  );
  const missing = frames.filter((frame) => !existsSync(path.join(shotsDir, `${frame.id}.webp`))).map((frame) => frame.id);
  return { htmlFile: htmlFiles[0], pngFile: pngFiles[0], htmlFiles, pngFiles, drawn: frames.length, identical: identical.length, missing };
}

/* ------------------------------------------------------------------ one screen: today beside every option */

/** The width each frame of a screen's sheet is drawn at: every frame at one scale, today first. */
export const SCREEN_CELL_W = 300;
/** The tallest a frame is drawn on a screen's sheet before it is cut (its first part is what a person sees first). */
export const SCREEN_CAP_H = 1400;

/**
 * The page of one screen's sheet: today, then every option, side by side at one scale, each named. `cells` is
 * `[{ label, src, w, h }]` (`src` relative to where the page is written, `w` and `h` the picture's size), today's first.
 */
export function screenSheetHtml({ title, note = "", cells }) {
  const figures = cells
    .map((cell) => {
      const height = Math.round(Math.min(SCREEN_CAP_H, (cell.h ?? SCREEN_CAP_H) * (SCREEN_CELL_W / (cell.w || SCREEN_CELL_W))));
      return `<figure><figcaption>${escapeHtml(cell.label)}</figcaption><div class="pic" style="width:${SCREEN_CELL_W}px;height:${height}px">${
        cell.src ? `<img src="${escapeHtml(cell.src)}" style="width:${SCREEN_CELL_W}px" alt="${escapeHtml(cell.label)}">` : `<p class="quiet">No picture</p>`
      }</div></figure>`;
    })
    .join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
body{margin:0;padding:24px;background:#f3f3f1;color:#1a1a1a;font:14px/1.45 system-ui,sans-serif}
h1{font-size:20px;margin:0 0 4px}p{margin:2px 0 14px;color:#555}
.row{display:flex;gap:18px;align-items:flex-start}figure{margin:0}figcaption{font-weight:600;margin:0 0 6px;color:#333}
.pic{position:relative;overflow:hidden;outline:1px solid #ccc;background:#fafafa}.pic img{display:block}.quiet{color:#777;padding:12px}
</style></head><body><h1>${escapeHtml(title)}</h1>${note ? `<p>${escapeHtml(note)}</p>` : ""}<div class="row">${figures}</div></body></html>`;
}

/**
 * Write one screen's sheet: `file` (a .png path; the page beside it as .html), `cells` as `screenSheetHtml` takes them with `src`
 * absolute. Returns the png path.
 */
export async function buildScreenSheet({ chromium, launchOptions, file, title, note, cells }) {
  const dir = path.dirname(file);
  const htmlFile = file.replace(/\.png$/, ".html");
  const html = screenSheetHtml({ title, note, cells: cells.map((cell) => ({ ...cell, src: cell.src ? path.relative(dir, cell.src).split(path.sep).join("/") : null })) });
  writeFileSync(htmlFile, html, "utf8");
  await withBrowser(
    chromium,
    launchOptions ?? {},
    async (browser) => {
      const page = await browser.newPage({ viewport: { width: Math.max(800, cells.length * (SCREEN_CELL_W + 18) + 48), height: 900 } });
      /* The sheet is local pictures only: anything else it asked for would be leaving the machine, so nothing else is let out. */
      await page.route("**/*", (route) => (route.request().url().startsWith("file:") ? route.continue() : route.abort("blockedbyclient")));
      await page.routeWebSocket?.(() => true, (socket) => socket.close().catch(() => undefined));
      await page.goto(`file://${htmlFile}`);
      await page.waitForFunction(() => [...document.images].every((image) => image.complete), null, { timeout: 15_000 }).catch(() => undefined);
      await page.screenshot({ path: file, fullPage: true });
    },
    { who: "contact-sheet", timeoutMs: 120_000 },
  );
  return file;
}
