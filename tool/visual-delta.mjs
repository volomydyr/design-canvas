/**
 * design-canvas — the visual change report: after a capture, what each frame looks like now against what it looked like a
 * moment ago, in numbers, with the frames that moved somewhere nobody asked for flagged.
 *
 * The capture is the one moment both pictures exist side by side, so it reports, per re-photographed frame, the percent of
 * pixels that changed against the previous shot, and flags any frame that changed outside the region somebody commented on
 * (or, where nobody commented, at all).
 *
 * How it reads: both pictures are decoded and compared inside the capture's own browser (Chromium decodes WebP; Node has no
 * decoder and this tool has no image dependency), so only the numbers cross back. A pixel counts as changed when its four
 * channels differ by more than a small tolerance in total, which ignores encoder noise and nothing a person would see. A
 * comment's rectangle is widened a little (a fix near a pin moves its neighbors) before anything is called "outside".
 *
 * Every picture is read at its CSS size: a picture taken at 2x (`scale` on its shot, settings `pictureScale`) is brought down to
 * the size its shot records before it is compared, so boxes, cells, tolerances and percentages mean on a 2x canvas what they mean
 * on a 1x one, and a 1x picture against a 2x one of the same page is no change.
 *
 * A flag is not a failure: it is an unexpected change brought to the agent's attention. The run
 * still exits by its own rules; the report is evidence, printed under the capture's own lines, and saved beside the
 * previous pictures so the contact sheet (`round.mjs`) can put before and after side by side.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { SHEET_FILE } from "./contact-sheet.mjs";
import { changedAreas, confirmedAreas, reproducedShares } from "./new-frames.mjs";

/** Percent of a frame that may change outside the commented region (or anywhere, where nothing is commented) before it is flagged. */
export const FLAG_PCT = 0.5;
/** Summed per-channel difference above which a pixel counts as changed. Well above encoder noise, well below a visible edit. */
export const PIXEL_TOLERANCE = 32;
/** How far a comment's rectangle is widened before a change beside it is called unrelated: a share of the frame, plus pixels. */
export const REGION_MARGIN = { share: 0.02, px: 12 };

/**
 * Rendering noise, as measured on real reruns and set against real design tweaks (summed RGBA levels; runs and patches of pixels
 * that differ by at least `floor`). Reruns: a card's bottom 3 rows at 2 levels a channel (6 summed, below the floor), a chart at
 * most 21 with runs of 3 and patches of 11, a lossy screen picture runs of 5, patches of 17 and one lone pixel at 36. Tweaks: a
 * divider 7 levels lighter is a run of the part's width, a border 16 lighter a run of its side, text 8 levels lighter patches of
 * 168 and more, a label moved 1 pixel and corners from 8 to 10 runs of 7 and patches of 32 and more.
 */
export const NOISE = { floor: 7, run: 7, patch: 24 };

/**
 * Whether two pictures (`{ w, h, data }`, RGBA) differ only by rendering noise nobody can see (`NOISE`): the same size, no two
 * neighboring pixels past `tolerance`, and the pixels that differ by `floor` or more scattered, in no row or column run of `run`
 * pixels and no patch of `patch`. Any real edit, even a 1 pixel divider a few levels lighter, is a long run or a patch, so it is
 * a change. Self-contained like `compareRgba`: the report's browser runs it too, so `tolerance` (`PIXEL_TOLERANCE`) and `limits`
 * (`NOISE`) are passed in.
 */
export function onlyNoise(a, b, tolerance, limits) {
  if (!a || !b || a.w !== b.w || a.h !== b.h) return false;
  const { w, h } = a;
  const { floor, run, patch } = limits;
  const past = new Uint8Array(w * h);
  const low = new Uint8Array(w * h);
  let any = false;
  for (let at = 0, i = 0; at < w * h; at += 1, i += 4) {
    const diff =
      Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]) + Math.abs(a.data[i + 3] - b.data[i + 3]);
    if (diff >= floor) low[at] = any = 1;
    if (diff > tolerance) past[at] = 1;
  }
  if (!any) return true;
  /* Two neighbors past the tolerance: a mark, never a lone pixel of a lossy picture. */
  for (let y = 0; y < h; y += 1)
    for (let x = 0; x < w; x += 1) {
      if (!past[y * w + x]) continue;
      for (let dy = -1; dy <= 1; dy += 1)
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          const ny = y + dy;
          if ((dx || dy) && nx >= 0 && ny >= 0 && nx < w && ny < h && past[ny * w + nx]) return false;
        }
    }
  /* A run along a row or a column: a line, an edge, a stroke. */
  for (let y = 0; y < h; y += 1)
    for (let x = 0, length = 0; x < w; x += 1) {
      length = low[y * w + x] ? length + 1 : 0;
      if (length >= run) return false;
    }
  for (let x = 0; x < w; x += 1)
    for (let y = 0, length = 0; y < h; y += 1) {
      length = low[y * w + x] ? length + 1 : 0;
      if (length >= run) return false;
    }
  /* A patch of touching pixels: a shape that changed, not specks. */
  const seen = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  for (let start = 0; start < w * h; start += 1) {
    if (!low[start] || seen[start]) continue;
    let size = 0;
    let top = 0;
    stack[top++] = start;
    seen[start] = 1;
    while (top > 0) {
      const at = stack[--top];
      size += 1;
      if (size >= patch) return false;
      const x = at % w;
      const y = (at - x) / w;
      for (let dy = -1; dy <= 1; dy += 1)
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const next = ny * w + nx;
          if (low[next] && !seen[next]) {
            seen[next] = 1;
            stack[top++] = next;
          }
        }
    }
  }
  return true;
}

/**
 * Compare two pictures, given as RGBA bytes of the same size (the caller pads the smaller one with transparent pixels, so
 * rows one has and the other lacks count as changed).
 *
 * Self-contained on purpose: it is shipped into the capture's browser as source text (`compareRgba.toString()`), so it may
 * reference nothing outside its own body. The tests run the same function in Node.
 *
 * `regions` are pixel rectangles `{ x, y, w, h }`, already widened. Returns the counts, the box that holds every changed
 * pixel, and `focusY`: the row by which half of them are counted, from the top. It always holds a changed pixel, so a crop
 * centered on it shows a change even when the box spans the page (a change at the top and another at the bottom).
 */
export function compareRgba(a, b, w, h, regions, tolerance) {
  const mask = new Uint8Array(w * h);
  for (const r of regions) {
    const x0 = Math.max(0, Math.floor(r.x));
    const y0 = Math.max(0, Math.floor(r.y));
    const x1 = Math.min(w, Math.ceil(r.x + r.w));
    const y1 = Math.min(h, Math.ceil(r.y + r.h));
    for (let y = y0; y < y1; y += 1) mask.fill(1, y * w + x0, y * w + x1);
  }
  let changed = 0;
  let outside = 0;
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  const perRow = new Uint32Array(h);
  for (let at = 0, i = 0; at < w * h; at += 1, i += 4) {
    const diff =
      Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) + Math.abs(a[i + 3] - b[i + 3]);
    if (diff <= tolerance) continue;
    changed += 1;
    if (mask[at] === 0) outside += 1;
    const x = at % w;
    const y = (at - x) / w;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    perRow[y] += 1;
  }
  let focusY = null;
  for (let y = 0, counted = 0; changed > 0 && y < h; y += 1) {
    counted += perRow[y];
    if (counted * 2 >= changed) {
      focusY = y;
      break;
    }
  }
  return {
    changed,
    outside,
    total: w * h,
    bbox: changed > 0 ? { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 } : null,
    focusY,
  };
}

/**
 * What a number of changed pixels means for a frame: its status, and whether it is worth the agent's attention.
 * Identical means no pixel past `PIXEL_TOLERANCE`: a real edit as small as a corner radius changes a few pixels, and
 * the changed-screens queue uses this same verdict, so the two never disagree.
 */
export function judge({ changedPct, outsidePct, hasComments, sizeChanged, flagPct = FLAG_PCT }) {
  if (changedPct === 0 && !sizeChanged) return { status: "identical", flag: null };
  if (hasComments) return { status: "changed", flag: outsidePct > flagPct ? "changed outside the commented region" : null };
  return { status: "changed", flag: changedPct > flagPct || sizeChanged ? "changed and nothing is commented here" : null };
}

/**
 * A comment's rectangle as pixels of the picture it is about, widened by the margin.
 *
 * Self-contained like `compareRgba` (the margin is an argument, not a constant), because the browser runs it too.
 */
export function regionRect(region, w, h, margin) {
  const mx = margin.share * w + margin.px;
  const my = margin.share * h + margin.px;
  return {
    x: (Number(region.xPct) / 100) * w - mx,
    y: (Number(region.yPct) / 100) * h - my,
    w: (Number(region.wPct) / 100) * w + 2 * mx,
    h: (Number(region.hPct) / 100) * h + 2 * my,
  };
}

/**
 * Where two pictures differ, as cells: the `cell`-pixel squares holding a pixel past the tolerance, as `[column, row]` pairs. A box
 * around every changed pixel would join two things moving apart (a carousel and a spinner across the page) into one box that
 * covers the page between them; cells keep them apart.
 *
 * Self-contained like `compareRgba`, because the browser runs it.
 */
export function changedCells(a, b, w, h, tolerance, cell) {
  const columns = Math.ceil(w / cell);
  const hit = new Uint8Array(columns * Math.ceil(h / cell));
  for (let at = 0, i = 0; at < w * h; at += 1, i += 4) {
    const diff = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) + Math.abs(a[i + 3] - b[i + 3]);
    if (diff <= tolerance) continue;
    const x = at % w;
    hit[Math.floor((at - x) / w / cell) * columns + Math.floor(x / cell)] = 1;
  }
  const out = [];
  for (let at = 0; at < hit.length; at += 1) if (hit[at]) out.push([at % columns, Math.floor(at / columns)]);
  return out;
}

/** The size of a motion cell, and how many empty cells may sit inside one moving thing before it counts as two. */
export const MOTION_CELL = { px: 16, gap: 2 };

/**
 * The cells, joined into boxes: cells within `gap` cells of each other are one moving thing. Boxes are in picture pixels, clipped to
 * the picture.
 */
export function cellBoxes(cells, { cell, gap, w, h }) {
  const key = (c, r) => `${c},${r}`;
  const at = new Map(cells.map(([c, r], index) => [key(c, r), index]));
  const root = cells.map((_, index) => index);
  const find = (index) => (root[index] === index ? index : (root[index] = find(root[index])));
  cells.forEach(([c, r], index) => {
    for (let dc = -gap - 1; dc <= gap + 1; dc += 1)
      for (let dr = -gap - 1; dr <= gap + 1; dr += 1) {
        const other = at.get(key(c + dc, r + dr));
        if (other !== undefined) root[find(other)] = find(index);
      }
  });
  const boxes = new Map();
  cells.forEach(([c, r], index) => {
    const one = boxes.get(find(index)) ?? { x0: c, y0: r, x1: c, y1: r };
    boxes.set(find(index), { x0: Math.min(one.x0, c), y0: Math.min(one.y0, r), x1: Math.max(one.x1, c), y1: Math.max(one.y1, r) });
  });
  return [...boxes.values()].map((one) => {
    const x = one.x0 * cell;
    const y = one.y0 * cell;
    return { x, y, w: Math.min(w, (one.x1 + 1) * cell) - x, h: Math.min(h, (one.y1 + 1) * cell) - y };
  });
}

/**
 * The smallest element holding each box, in one document: for every `box` (in this document's viewport pixels), the rectangle of the
 * smallest element whose own box contains it, or null when none does or the one that does would cover more than `maxShare` of the
 * page (a box that only the page itself holds is no thing of its own). A carousel's shots see only part of its motion, so where they
 * differ is a slice of what moves; the element drawing it is the whole of it.
 *
 * Self-contained: it runs in the page.
 */
export const ENCLOSING = ({ boxes, maxArea }) =>
  boxes.map((box) => {
    let best = null;
    for (const el of document.querySelectorAll("body *")) {
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      if (r.left > box.x + 0.5 || r.top > box.y + 0.5 || r.right < box.x + box.w - 0.5 || r.bottom < box.y + box.h - 0.5) continue;
      const area = r.width * r.height;
      if (area > maxArea) continue;
      if (!best || area < best.area) best = { x: r.left, y: r.top, w: r.width, h: r.height, area };
    }
    return best;
  });

/** The most of a frame an element may cover and still be taken as one thing that moves on its own. */
export const MOTION_MAX_SHARE = 0.25;

/** Our own functions, handed to the capture's browser as a script. No data is ever spliced into it. */
const PAGE_SCRIPT = `${compareRgba.toString()}\n${onlyNoise.toString()}\n${regionRect.toString()}\n${changedCells.toString()}\n${changedAreas.toString()}\n${reproducedShares.toString()}\nwindow.__canvasDelta = { compareRgba, onlyNoise, regionRect, changedCells, changedAreas, reproducedShares };`;

/**
 * Where an animated frame moves on its own, from its shots (`takes`, oldest first): the boxes of the cells where any two consecutive
 * shots differ, in CSS pixels (`scale` is the shots' device pixels per CSS pixel). Decoded in a page of `context`, like the report's
 * pictures.
 */
export async function motionBoxes(context, takes, scale = 1) {
  if (!takes || takes.length < 2) return [];
  const page = await context.newPage();
  try {
    await page.goto("about:blank");
    await page.addScriptTag({ content: PAGE_SCRIPT });
    const { cells, w, h } = await page.evaluate(
      async ({ shots, tolerance, cell, scale }) => {
        const bitmaps = await Promise.all(shots.map(async (b64) => createImageBitmap(await (await fetch(`data:image/webp;base64,${b64}`)).blob())));
        const css = (bitmap) => ({ w: Math.round(bitmap.width / scale), h: Math.round(bitmap.height / scale) });
        const w = Math.max(...bitmaps.map((one) => css(one).w));
        const h = Math.max(...bitmaps.map((one) => css(one).h));
        const pixels = (bitmap) => {
          const canvas = new OffscreenCanvas(w, h);
          const context = canvas.getContext("2d", { willReadFrequently: true });
          context.drawImage(bitmap, 0, 0, css(bitmap).w, css(bitmap).h);
          return context.getImageData(0, 0, w, h).data;
        };
        const all = new Map();
        let previous = pixels(bitmaps[0]);
        for (let at = 1; at < bitmaps.length; at += 1) {
          const next = pixels(bitmaps[at]);
          for (const [c, r] of window.__canvasDelta.changedCells(previous, next, w, h, tolerance, cell)) all.set(`${c},${r}`, [c, r]);
          previous = next;
        }
        return { cells: [...all.values()], w, h };
      },
      { shots: takes.map((one) => one.toString("base64")), tolerance: PIXEL_TOLERANCE, cell: MOTION_CELL.px, scale },
    );
    return cellBoxes(cells, { cell: MOTION_CELL.px, gap: MOTION_CELL.gap, w, h });
  } finally {
    await page.close().catch(() => undefined);
  }
}

/**
 * Each motion box grown to the element that draws it (`ENCLOSING`, in every document of `page`), so the whole carousel is left out
 * of what changed and not only the slice of its motion the shots saw. `origin` is where the picture starts on the page (a crop's
 * corner), in page pixels. A box no element holds stays as it is.
 */
export async function motionOnPage(page, boxes, { origin = { x: 0, y: 0 }, picture }) {
  if (boxes.length === 0) return [];
  const scroll = await page.evaluate(() => ({ x: window.scrollX, y: window.scrollY })).catch(() => ({ x: 0, y: 0 }));
  /* Picture pixels to the main viewport's: the picture starts at `origin` on the page, the viewport at the scroll. */
  const shift = { x: origin.x - scroll.x, y: origin.y - scroll.y };
  const maxArea = MOTION_MAX_SHARE * picture.w * picture.h;
  const best = boxes.map(() => null);
  for (const frame of page.frames()) {
    let offset = { x: 0, y: 0 };
    if (frame !== page.mainFrame()) {
      const holder = await frame.frameElement().catch(() => null);
      const at = holder ? await holder.boundingBox().catch(() => null) : null;
      if (!at) continue;
      offset = { x: at.x, y: at.y };
    }
    const local = boxes.map((box) => ({ x: box.x + shift.x - offset.x, y: box.y + shift.y - offset.y, w: box.w, h: box.h }));
    const found = await frame.evaluate(ENCLOSING, { boxes: local, maxArea }).catch(() => []);
    found.forEach((rect, index) => {
      if (!rect) return;
      if (!best[index] || rect.area < best[index].area)
        best[index] = { x: rect.x + offset.x - shift.x, y: rect.y + offset.y - shift.y, w: rect.w, h: rect.h, area: rect.area };
    });
  }
  return boxes.map((box, index) => {
    const rect = best[index];
    if (!rect) return box;
    const x = Math.min(box.x, rect.x);
    const y = Math.min(box.y, rect.y);
    return { x, y, w: Math.max(box.x + box.w, rect.x + rect.w) - x, h: Math.max(box.y + box.h, rect.y + rect.h) - y };
  });
}

/**
 * The decode-and-compare, run inside the browser against the functions `PAGE_SCRIPT` put there. `beforeScale` and `afterScale` are
 * each picture's device pixels per CSS pixel: both are drawn at their CSS size, and the counts, the box and the sizes returned are
 * CSS pixels.
 */
async function measure(page, args) {
  return page.evaluate(async ({ before, after, beforeScale = 1, afterScale = 1, regions, rects: extra = [], tolerance, limits, margin, areas = false }) => {
    const load = async (b64) => createImageBitmap(await (await fetch(`data:image/webp;base64,${b64}`)).blob());
    const css = (bitmap, scale) => ({ w: Math.round(bitmap.width / scale), h: Math.round(bitmap.height / scale) });
    const pixels = (bitmap, size, w, h) => {
      const canvas = new OffscreenCanvas(w, h);
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(bitmap, 0, 0, size.w, size.h);
      return context.getImageData(0, 0, w, h).data;
    };
    const bitmapA = await load(before);
    const bitmapB = await load(after);
    const a = css(bitmapA, beforeScale);
    const b = css(bitmapB, afterScale);
    const w = Math.max(a.w, b.w);
    const h = Math.max(a.h, b.h);
    const { compareRgba: compare, onlyNoise: noiseOnly, regionRect: rect, changedAreas: areasOf } = window.__canvasDelta;
    /* Mapped onto the new picture's size: that is what the pin is drawn against from now on. */
    const rects = [...regions.map((region) => rect(region, b.w, b.h, margin)), ...extra];
    const pa = pixels(bitmapA, a, w, h);
    const pb = pixels(bitmapB, b, w, h);
    /* Only rendering noise (`onlyNoise`) is no change; a real edit too faint for the tolerance (a divider a few levels lighter) is
       measured again at the noise floor, so its pixels, box and areas count. */
    const noise = a.w === b.w && a.h === b.h && noiseOnly({ w, h, data: pa }, { w, h, data: pb }, tolerance, limits);
    let used = tolerance;
    let result = compare(pa, pb, w, h, rects, used);
    if (!noise && result.changed === 0) {
      used = limits.floor - 1;
      result = compare(pa, pb, w, h, rects, used);
    }
    /* Where the picture changed, keyed so the same change keys alike on every frame (`changedAreas`); what moves is left out. */
    return { ...result, noise, tolerance: used, ...(areas ? { areas: areasOf(pa, pb, w, h, used, extra) } : {}), before: { w: a.w, h: a.h }, after: { w: b.w, h: b.h } };
  }, args);
}

/**
 * The share of each box's change (`old` against `first`) that a second shot (`again`) draws again (`reproducedShares`), the three
 * pictures decoded and drawn at their CSS size like `measure` does. `boxes` are CSS pixels of the padded size.
 */
async function measureAgain(page, args) {
  return page.evaluate(async ({ old, first, again, scales, boxes, tolerance }) => {
    const load = async (b64) => createImageBitmap(await (await fetch(`data:image/webp;base64,${b64}`)).blob());
    const bitmaps = await Promise.all([old, first, again].map(load));
    const sizes = bitmaps.map((bitmap, at) => ({ w: Math.round(bitmap.width / scales[at]), h: Math.round(bitmap.height / scales[at]) }));
    const w = Math.max(...sizes.map((one) => one.w));
    const h = Math.max(...sizes.map((one) => one.h));
    const pixels = bitmaps.map((bitmap, at) => {
      const canvas = new OffscreenCanvas(w, h);
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(bitmap, 0, 0, sizes[at].w, sizes[at].h);
      return context.getImageData(0, 0, w, h).data;
    });
    return window.__canvasDelta.reproducedShares(pixels[0], pixels[1], pixels[2], w, h, tolerance, boxes);
  }, args);
}

/**
 * Frames that look the same, among the pictures of one canvas: two frames whose pictures match at the change report's own
 * tolerance show one state twice, whatever their ids, labels and claims say. Returns the groups of ids that look alike, each
 * holding more than one frame. `pictures` is `[{ id, bytes, scale? }]`, `scale` the picture's device pixels per CSS pixel (1 when
 * absent): each is compared at its CSS size, so a 2x picture and a 1x one of the same page look alike.
 *
 * Same bytes are grouped without decoding. The rest are decoded once in the browser and compared small first: a scaled copy is
 * an average of its pixels, so it never differs more than the full pictures do, and a pair that differs small differs in full.
 * Only the pairs that match small are compared in full, so a canvas of a hundred frames costs a few seconds.
 */
export async function sameLookGroups({ context, pictures, tolerance = PIXEL_TOLERANCE }) {
  const byHash = new Map();
  for (const one of pictures) {
    const hash = pictureHash(one.bytes);
    byHash.set(hash, [...(byHash.get(hash) ?? []), one.id]);
  }
  const groups = [...byHash.values()];
  if (groups.length > 1) {
    const page = await context.newPage();
    try {
      await page.goto("about:blank");
      await page.addScriptTag({ content: PAGE_SCRIPT });
      const firstOf = new Map(pictures.map((one) => [one.id, one]));
      const alike = await page.evaluate(
        async ({ pictures: shown, scales, tolerance: limit }) => {
          const { compareRgba: compare } = window.__canvasDelta;
          const decoded = await Promise.all(shown.map(async (b64) => createImageBitmap(await (await fetch(`data:image/webp;base64,${b64}`)).blob())));
          /* Each picture with its CSS size, which is what it is compared at. */
          const bitmaps = decoded.map((bitmap, at) => ({ bitmap, width: Math.round(bitmap.width / scales[at]), height: Math.round(bitmap.height / scales[at]) }));
          const pixels = (bitmap, w, h) => {
            const canvas = new OffscreenCanvas(w, h);
            const context = canvas.getContext("2d", { willReadFrequently: true });
            context.imageSmoothingQuality = "high";
            context.drawImage(bitmap.bitmap, 0, 0, w, h);
            return context.getImageData(0, 0, w, h).data;
          };
          const SCALE = 8;
          const small = bitmaps.map((bitmap) => pixels(bitmap, Math.max(1, Math.round(bitmap.width / SCALE)), Math.max(1, Math.round(bitmap.height / SCALE))));
          const full = new Map();
          const fullOf = (at) => {
            if (!full.has(at)) full.set(at, pixels(bitmaps[at], bitmaps[at].width, bitmaps[at].height));
            return full.get(at);
          };
          const pairs = [];
          for (let a = 0; a < bitmaps.length; a += 1)
            for (let b = a + 1; b < bitmaps.length; b += 1) {
              const [one, two] = [bitmaps[a], bitmaps[b]];
              if (one.width !== two.width || one.height !== two.height) continue;
              const w = Math.max(1, Math.round(one.width / SCALE));
              const h = Math.max(1, Math.round(one.height / SCALE));
              /* Rounding in the scaled copy adds a little to each channel, so the small pass allows it. */
              if (compare(small[a], small[b], w, h, [], limit + 8).changed > 0) continue;
              if (compare(fullOf(a), fullOf(b), one.width, one.height, [], limit).changed === 0) pairs.push([a, b]);
            }
          return pairs;
        },
        { pictures: groups.map((ids) => firstOf.get(ids[0]).bytes.toString("base64")), scales: groups.map((ids) => firstOf.get(ids[0]).scale ?? 1), tolerance },
      );
      /* Joined, so three frames that match each other make one group, not three pairs. */
      const root = groups.map((_, at) => at);
      const find = (at) => (root[at] === at ? at : (root[at] = find(root[at])));
      for (const [a, b] of alike) root[find(b)] = find(a);
      const joined = new Map();
      groups.forEach((ids, at) => joined.set(find(at), [...(joined.get(find(at)) ?? []), ...ids]));
      return [...joined.values()].filter((ids) => ids.length > 1);
    } finally {
      await page.close().catch(() => undefined);
    }
  }
  return groups.filter((ids) => ids.length > 1);
}

/**
 * Two options with one layout are one pattern. An option's layout is where it puts anything at all: its picture (cropped to the
 * option's own box, `shot.option`, so the page around an option never counts) on a 48 by 32 grid, a cell marked when part of it
 * differs from the picture's background. Two options are the same pattern when their marked cells overlap at least this much
 * (shared cells over all cells marked): the same centered card with its contents rearranged overlaps above 0.9, while a split page,
 * a side panel and a docked panel stay under 0.8.
 */
export const SAME_LAYOUT = 0.88;
const LAYOUT_GRID = { w: 48, h: 32, sub: 4 };

/** Shared cells over all cells marked, between two layouts. */
export function layoutOverlap(a, b) {
  const one = new Set(a);
  let shared = 0;
  for (const cell of b) if (one.has(cell)) shared += 1;
  const all = one.size + b.length - shared;
  return all === 0 ? 0 : shared / all;
}

/**
 * Every pair of `pictures` (`[{ id, bytes, box, scale? }]`, `box` the option's own rectangle in CSS pixels or null, `scale` the
 * picture's device pixels per CSS pixel) with its layout overlap, decoded in the browser `context` the caller already has.
 */
export async function layoutOverlaps({ context, pictures }) {
  if (pictures.length < 2) return [];
  const page = await context.newPage();
  try {
    await page.goto("about:blank");
    const masks = await page.evaluate(
      async ({ shown, grid }) =>
        Promise.all(
          shown.map(async ({ b64, box: given, scale }) => {
            const bitmap = await createImageBitmap(await (await fetch(`data:image/webp;base64,${b64}`)).blob());
            /* The box in the picture's own pixels; the size floor stays in CSS pixels. */
            const box = given ? { x: given.x * scale, y: given.y * scale, w: given.w * scale, h: given.h * scale } : null;
            const x = box ? Math.max(0, Math.min(bitmap.width - 1, box.x)) : 0;
            const y = box ? Math.max(0, Math.min(bitmap.height - 1, box.y)) : 0;
            const w = box ? Math.min(bitmap.width - x, box.w) : bitmap.width;
            const h = box ? Math.min(bitmap.height - y, box.h) : bitmap.height;
            if (w < 8 * scale || h < 8 * scale) return null;
            const cw = grid.w * grid.sub;
            const ch = grid.h * grid.sub;
            const canvas = new OffscreenCanvas(cw, ch);
            const context = canvas.getContext("2d", { willReadFrequently: true });
            context.imageSmoothingQuality = "high";
            context.drawImage(bitmap, x, y, w, h, 0, 0, cw, ch);
            const data = context.getImageData(0, 0, cw, ch).data;
            /* The background is the picture's commonest color. */
            const counts = new Map();
            let background = 0;
            let most = 0;
            for (let at = 0; at < data.length; at += 4) {
              const key = (data[at] << 16) | (data[at + 1] << 8) | data[at + 2];
              const n = (counts.get(key) ?? 0) + 1;
              counts.set(key, n);
              if (n > most) [most, background] = [n, key];
            }
            const [r, g, b] = [background >> 16, (background >> 8) & 255, background & 255];
            const cells = [];
            for (let gy = 0; gy < grid.h; gy += 1)
              for (let gx = 0; gx < grid.w; gx += 1) {
                let ink = 0;
                for (let dy = 0; dy < grid.sub; dy += 1)
                  for (let dx = 0; dx < grid.sub; dx += 1) {
                    const at = ((gy * grid.sub + dy) * cw + gx * grid.sub + dx) * 4;
                    if (Math.max(Math.abs(data[at] - r), Math.abs(data[at + 1] - g), Math.abs(data[at + 2] - b)) > 3) ink += 1;
                  }
                if (ink >= 4) cells.push(gy * grid.w + gx);
              }
            return cells;
          }),
        ),
      { shown: pictures.map((one) => ({ b64: one.bytes.toString("base64"), box: one.box ?? null, scale: one.scale ?? 1 })), grid: LAYOUT_GRID },
    );
    const pairs = [];
    for (let a = 0; a < pictures.length; a += 1)
      for (let b = a + 1; b < pictures.length; b += 1)
        if (masks[a] && masks[b]) pairs.push({ a: pictures[a].id, b: pictures[b].id, overlap: layoutOverlap(masks[a], masks[b]) });
    return pairs;
  } finally {
    await page.close().catch(() => undefined);
  }
}

/**
 * Options of one panel that are one design, as lines to fix. `panels` is `[{ id, states: [{ id, label }], frames: [{ option, state,
 * hash, box, scale? }] }]` (one panel per question, its states in the map's order, a frame per option and state photographed), `picture(frame)`
 * the frame's bytes or null. Two rules:
 *   - options that draw the same picture in most of the states they all draw hold a settled part and the real decision mixed
 *     together: those states belong once, in a one-option question or a group of their own;
 *   - two options whose layouts overlap (`layoutOverlaps`, each cropped to its own box) in the first state they all draw are one
 *     pattern with its parts moved; on a panel of other ways to do one option (`variationsOf` on the panel, from its map question),
 *     only two options with the very same picture there are.
 */
export async function optionLookAlikes({ context, panels, picture }) {
  const lines = [];
  for (const panel of panels) {
    const options = [...new Set(panel.frames.map((one) => one.option))];
    if (options.length < 2) continue;
    const labelOf = new Map(panel.states.map((one) => [one.id, one.label ?? one.id]));
    const hashes = new Map();
    for (const frame of panel.frames) {
      if (!frame.hash) continue;
      if (!hashes.has(frame.state)) hashes.set(frame.state, new Map());
      hashes.get(frame.state).set(frame.option, frame.hash);
    }
    const common = [...hashes].filter(([, byOption]) => byOption.size === options.length);
    const same = common.filter(([, byOption]) => new Set(byOption.values()).size === 1);
    if (same.length >= 2 && same.length * 2 >= common.length)
      lines.push(
        `${panel.id}: its ${options.length} options draw the same picture in ${same.length} of the ${common.length} states they all draw ` +
          `(${same.map(([state]) => labelOf.get(state) ?? state).join(", ")}). Those are settled: draw them once, in a one-option question or a group of their ` +
          `own, and keep in this panel only the states where the options differ`,
      );
    const state = panel.states.map((one) => one.id).find((id) => options.every((option) => panel.frames.some((one) => one.option === option && one.state === id)));
    if (!state) continue;
    /* Other ways to do one option (`variationsOf`): they keep that option's frame by nature, so
       only two options drawing the very same picture are one design. */
    if (panel.variationsOf) {
      const byOption = hashes.get(state) ?? new Map();
      const twins = [];
      for (let a = 0; a < options.length; a += 1)
        for (let b = a + 1; b < options.length; b += 1)
          if (byOption.get(options[a]) && byOption.get(options[a]) === byOption.get(options[b])) twins.push(`${options[a]} and ${options[b]}`);
      if (twins.length > 0)
        lines.push(`${panel.id}: options ${twins.join(", ")} draw the same picture in ${labelOf.get(state) ?? state}, so they are one design: redraw one of them`);
      continue;
    }
    const pictures = [];
    for (const option of options) {
      const frame = panel.frames.find((one) => one.option === option && one.state === state);
      const bytes = picture(frame);
      if (bytes) pictures.push({ id: option, bytes, box: frame.box ?? null, scale: frame.scale ?? 1 });
    }
    if (pictures.length < 2) continue;
    const alike = (await layoutOverlaps({ context, pictures })).filter((pair) => pair.overlap >= SAME_LAYOUT);
    if (alike.length > 0)
      lines.push(
        `${panel.id}: options ${alike.map((pair) => `${pair.a} and ${pair.b}`).join(", ")} have the same layout (the same regions in the same ` +
          `places, ${alike.map((pair) => `${Math.round(pair.overlap * 100)}%`).join(", ")} alike), so they are one pattern with its parts moved. ` +
          `Each option is a different pattern (where the content sits, what form it takes), not a setting of another: redraw them`,
      );
  }
  return lines;
}

/** Two decimals, and never "0.00%" for something that did change. */
const pct = (value) => (value > 0 && value < 0.01 ? "<0.01%" : `${value.toFixed(2)}%`);

/** The short hash a report records of a picture it was given, so a later attempt can tell its own "before" is this "after". */
export const pictureHash = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);

/**
 * The true originals of a retried round. A round that failed and is run again would compare each frame with the picture its own
 * first attempt wrote, so its "before" would already be the new design. With `keepOriginals`, the report in `outDir`
 * from the earlier attempt is the record: a frame whose current picture is exactly what that attempt wrote (`afterHash`) is
 * compared with that attempt's own "before" (its saved file, nothing for a frame that was new, the same picture for one that was
 * identical). A picture that changed in between (another capture) breaks the chain and is compared as it is.
 *
 * Returns `{ earlier, originalOf(id, before, scale) }`: `originalOf` gives the picture to compare against, its device pixels per CSS
 * pixel (`scale`, given for the current picture; the earlier attempt's own "before" carries its own, `beforeScale`), and whether
 * it came from the earlier attempt.
 */
export function originalsIn(outDir) {
  let earlier = new Map();
  try {
    earlier = new Map((JSON.parse(readFileSync(path.join(outDir, "delta.json"), "utf8")).frames ?? []).map((frame) => [frame.id, frame]));
  } catch {
    /* No earlier attempt in this folder. */
  }
  const originalOf = (id, before, scale = 1) => {
    const prior = earlier.get(id);
    if (!prior || !before || !prior.afterHash || prior.afterHash !== pictureHash(before)) return { before, scale, carried: false };
    if (prior.status === "new") return { before: null, scale, carried: true };
    const file = prior.beforeFile ? path.join(outDir, prior.beforeFile) : null;
    if (file && existsSync(file)) return { before: readFileSync(file), scale: prior.beforeScale ?? 1, carried: true };
    return { before, scale, carried: true };
  };
  return { earlier, originalOf };
}

/**
 * The report. `inputs` maps a screen id to `{ before, after, size, scale?, beforeScale? }` (WebP bytes; `before` is null for a frame
 * that was never captured; `size` is the picture's `{ w, h }` in CSS pixels; `scale` and `beforeScale` are each picture's device
 * pixels per CSS pixel, 1 when absent). `comments` are the canvas's comments, for the regions. Writes `delta.json` and the previous pictures of the
 * frames that changed into `outDir`, prints one line per frame and a summary, and returns the frames. `keepOriginals` (a round's
 * own folder) compares with the true originals of an earlier failed attempt and keeps that attempt's other frames on record.
 * `retake` and `confirm`, from the capture: each changed frame `confirm` accepts is photographed once more and its `areas` keep only
 * what the second shot shows again (see the reshoot below).
 */
export async function reportVisualChange({ context, inputs, comments, outDir, canvasSlug, flagPct = FLAG_PCT, log = console.log, keepOriginals = false, confirm = null, retake = null }) {
  if (inputs.size === 0) return [];
  const notes = (comments ?? []).filter((one) => !one.kind || one.kind === "note");
  const { earlier, originalOf } = keepOriginals ? originalsIn(outDir) : { earlier: new Map(), originalOf: (id, before, scale = 1) => ({ before, scale, carried: false }) };
  /* Only what this report writes is cleared, never the folder: `--delta-out` names a directory the caller owns. The originals of
     an earlier attempt stay. */
  for (const name of [...(keepOriginals ? [] : ["before"]), "delta.json"]) rmSync(path.join(outDir, name), { recursive: true, force: true });
  /* The contact sheet in every page it had. */
  for (const name of existsSync(outDir) ? readdirSync(outDir) : []) if (SHEET_FILE.test(name)) rmSync(path.join(outDir, name), { force: true });
  mkdirSync(path.join(outDir, "before"), { recursive: true });
  const frames = [];
  /* What each changed frame was compared with, for the second shot (`retake`) to be compared the same way. */
  const compared = new Map();
  const page = await context.newPage();
  try {
    await page.goto("about:blank");
    await page.addScriptTag({ content: PAGE_SCRIPT });
    for (const [id, input] of inputs) {
      const { after, size } = input;
      const afterScale = input.scale ?? 1;
      const { before, scale: beforeScale, carried } = originalOf(id, input.before, input.beforeScale ?? 1);
      const afterHash = pictureHash(after);
      const pushFrame = (frame) => frames.push({ ...frame, afterHash, ...(carried ? { sinceFirstAttempt: true } : {}) });
      const here = notes.filter((one) => one.screenId === id);
      const commentIds = here.map((one) => one.id);
      if (!before) {
        pushFrame({ id, status: "new", flag: null, changedPct: null, outsidePct: null, bbox: null, after: size ?? null, commentIds });
        continue;
      }
      /* The same bytes are the same picture: nothing to decode. Most frames of a recapture come out byte for byte as they were. */
      if (before.equals(after)) {
        pushFrame({ id, status: "identical", flag: null, changedPct: 0, outsidePct: 0, bbox: null, before: size ?? null, after: size ?? null, commentIds });
        continue;
      }
      let measured = null;
      /* What moves on its own is not a change: an `animated` frame's shots differ where it moves (a carousel, a video drawn
         into a canvas), so that box, from every pair of its shots, is left out of what changed. A change anywhere else counts. */
      let motion = [];
      let moved = null;
      try {
        const compare = (a, b, rects = [], regions = [], scales = { beforeScale: afterScale, afterScale }, areas = false) =>
          measure(page, { before: a.toString("base64"), after: b.toString("base64"), ...scales, regions, rects, tolerance: PIXEL_TOLERANCE, limits: NOISE, margin: REGION_MARGIN, areas });
        const widen = (box) => ({ x: box.x - REGION_MARGIN.px, y: box.y - REGION_MARGIN.px, w: box.w + 2 * REGION_MARGIN.px, h: box.h + 2 * REGION_MARGIN.px });
        /* The capture's own measure of what moves (`motionBoxes`, grown to the elements drawing it) when it has one; else the box
           where each pair of shots differs. */
        if (Array.isArray(input.motion)) motion = input.motion.map(widen);
        else
          for (let at = 1; at < (input.moving?.length ?? 0); at += 1) {
            const box = (await compare(input.moving[at - 1], input.moving[at])).bbox;
            if (box) motion.push(widen(box));
          }
        /* A video still streaming or playing (`unsettled`, measured by the capture) draws something else by itself: left out too. */
        for (const box of input.unsettled ?? []) motion.push(widen(box));
        const commented = here.map((one) => one.region).filter(Boolean);
        measured = await compare(before, after, motion, commented, { beforeScale, afterScale }, true);
        if (motion.length) moved = commented.length ? await compare(before, after, motion, [], { beforeScale, afterScale }) : measured;
      } catch (error) {
        pushFrame({ id, status: "unreadable", flag: null, changedPct: null, outsidePct: null, bbox: null, after: size ?? null, commentIds, why: String(error?.message ?? error).split("\n")[0] });
        continue;
      }
      const sizeChanged = measured.before.w !== measured.after.w || measured.before.h !== measured.after.h;
      /* With motion left out, only the pixels outside it are the frame's change. */
      const changedPct = ((moved ? moved.outside : measured.changed) / measured.total) * 100;
      const outsidePct = (measured.outside / measured.total) * 100;
      if (moved && moved.outside === 0 && !sizeChanged) {
        pushFrame({ id, status: "identical", motionOnly: true, motion, flag: null, changedPct: 0, outsidePct: 0, bbox: null, before: measured.before, after: measured.after, commentIds });
        continue;
      }
      /* A picture that differs only by rendering noise is the same picture, as a Design System cell is (`steadyCells`). */
      if (measured.noise && !moved && !sizeChanged) {
        pushFrame({ id, status: "identical", noiseOnly: true, flag: null, changedPct: 0, outsidePct: 0, bbox: null, before: measured.before, after: measured.after, commentIds });
        continue;
      }
      const verdict = judge({ changedPct, outsidePct, hasComments: commentIds.length > 0, sizeChanged, flagPct });
      const frame = {
        id,
        ...verdict,
        changedPct,
        outsidePct,
        bbox: measured.bbox,
        focusY: measured.focusY,
        ...(verdict.status === "changed" && Array.isArray(measured.areas) ? { areas: measured.areas } : {}),
        /* A change too faint for the tolerance, measured at the noise floor: its second shot is read the same way. */
        ...(measured.tolerance !== PIXEL_TOLERANCE ? { tolerance: measured.tolerance } : {}),
        before: measured.before,
        after: measured.after,
        commentIds,
      };
      if (verdict.status === "changed") {
        compared.set(id, { before, after, beforeScale, afterScale });
        writeFileSync(path.join(outDir, "before", `${id}.webp`), before);
        frame.beforeFile = `before/${id}.webp`;
        /* Recorded only when not 1, so a retried round reads the saved picture at its own scale. */
        if (beforeScale !== 1) frame.beforeScale = beforeScale;
      }
      pushFrame(frame);
    }
    /* Reshoot to confirm: a frame worth it (`confirm`) whose picture changed is photographed once more by the capture (`retake`,
       ids in, `{ image, scale? }` per id out). An area of the change whose pixels the second shot mostly does not draw again
       (`reproducedShares`, `confirmedAreas`) is the page rendering differently from one shot to the next, so it is not counted;
       it stays on the record as `unconfirmed`. A frame left with no area is no change (`nextWaiting`). */
    const ids = retake ? frames.filter((frame) => frame.status === "changed" && frame.areas?.length > 0 && (!confirm || confirm(frame.id))).map((frame) => frame.id) : [];
    if (ids.length > 0) {
      const started = Date.now();
      const again = await retake(ids).catch(() => new Map());
      const emptied = [];
      let dropped = 0;
      for (const frame of frames) {
        const take = again.get(frame.id);
        const was = compared.get(frame.id);
        if (!take?.image || !was) continue;
        const shares = await measureAgain(page, {
          old: was.before.toString("base64"),
          first: was.after.toString("base64"),
          again: take.image.toString("base64"),
          scales: [was.beforeScale, was.afterScale, take.scale ?? was.afterScale],
          boxes: frame.areas.map(({ x, y, w, h }) => ({ x, y, w, h })),
          tolerance: frame.tolerance ?? PIXEL_TOLERANCE,
        }).catch(() => null);
        if (!shares) continue;
        const { kept, dropped: gone } = confirmedAreas(frame.areas, shares);
        if (gone.length === 0) continue;
        /* Each dropped area with the share of its change the second shot drew again. */
        frame.unconfirmed = gone.map((area) => ({ ...area, drawnAgain: Math.round(shares[frame.areas.indexOf(area)] * 100) / 100 }));
        frame.areas = kept;
        dropped += gone.length;
        if (kept.length === 0) emptied.push(frame.id);
      }
      log(
        `\nreshot ${again.size} of ${ids.length} changed frame(s) to confirm their change, ${Math.round((Date.now() - started) / 100) / 10}s: ` +
          (dropped > 0
            ? `${dropped} area(s) the second shot did not show again are not counted${emptied.length > 0 ? `; no change left on ${emptied.join(", ")}` : ""}`
            : "every change showed again"),
      );
    }
  } finally {
    await page.close().catch(() => undefined);
  }
  /* An earlier attempt's frames this one did not retake stay on the round's record (and on its contact sheet). */
  const retaken = new Set(frames.map((frame) => frame.id));
  const kept = [...earlier.values()].filter((frame) => !retaken.has(frame.id));

  writeFileSync(
    path.join(outDir, "delta.json"),
    `${JSON.stringify({ canvas: canvasSlug, createdAt: new Date().toISOString(), flagPct, frames: [...frames, ...kept] }, null, 2)}\n`,
    "utf8",
  );

  const carriedOver = frames.filter((frame) => frame.sinceFirstAttempt).length;
  log(`\nvisual change against the previous shot (flagged above ${flagPct}%):${carriedOver > 0 ? ` ${carriedOver} frame(s) against the pictures this round started from, before its first attempt` : ""}`);
  for (const frame of frames) {
    const name = frame.id.padEnd(28);
    if (frame.status === "new") log(`  ${name} new frame, nothing to compare`);
    else if (frame.status === "unreadable") log(`  ${name} could not compare: ${frame.why}`);
    else if (frame.status === "identical") log(`  ${name} identical${frame.motionOnly ? ", but for what moves on its own (animated)" : ""}`);
    else {
      const size =
        frame.before.w !== frame.after.w || frame.before.h !== frame.after.h
          ? `  size ${frame.before.w}x${frame.before.h} -> ${frame.after.w}x${frame.after.h}`
          : "";
      const where = frame.commentIds.length > 0 ? `${pct(frame.outsidePct)} outside the commented region (${frame.commentIds.join(", ")})` : "no comment on this frame";
      log(`  ${name} ${pct(frame.changedPct).padStart(7)} changed, ${where}${size}${frame.flag ? `   FLAG: ${frame.flag}` : ""}`);
    }
  }
  const flagged = frames.filter((frame) => frame.flag);
  log(
    `${frames.length} frame(s) re-photographed: ${frames.filter((f) => f.status === "identical").length} identical, ` +
      `${frames.filter((f) => f.status === "changed").length} changed, ${frames.filter((f) => f.status === "new").length} new` +
      (flagged.length > 0 ? `; ${flagged.length} flagged for changing where nobody asked: ${flagged.map((f) => f.id).join(", ")}` : "; none changed where nobody asked") +
      (kept.length > 0 ? `; ${kept.length} more from this round's earlier attempt kept on its record` : ""),
  );
  return frames;
}

/* ------------------------------------------------------------------ what an option no longer shows of today's screen */

/**
 * The visible controls and labels of a page, read by the capture beside its text and kept on the shot (`controls`): buttons, links,
 * tabs, menu items, fields and their labels, headings and column headers, each by its visible words (or its accessible name when
 * it has none), and every short line of the page's text with no digit in it (a card's label, a section's caption; a number, a
 * date or a sentence is data or prose, not a label). Self-contained: it runs in the page.
 */
export const CONTROLS = () => {
  const shown = (el) => {
    const box = el.getBoundingClientRect();
    if (box.width < 2 || box.height < 2) return false;
    const style = getComputedStyle(el);
    return style.visibility !== "hidden" && style.display !== "none" && style.opacity !== "0";
  };
  const selector =
    'button,a[href],[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=switch],[role=radio],[role=combobox],' +
    "input:not([type=hidden]),select,textarea,label,h1,h2,h3,h4,h5,h6,th,[role=columnheader]";
  /* Rows of data (a table's body, a grid's rows, the items of a long list) are what the mock data shows, not what the screen
     offers: another option showing other rows has removed nothing. */
  const ROWS = "tbody, [role=row]:not([role=columnheader] *)";
  const inRows = (el) => {
    if (el.closest(ROWS) && !el.closest("thead, th, [role=columnheader]")) return true;
    const item = el.closest("li");
    return Boolean(item?.parentElement && item.parentElement.children.length > 3);
  };
  const dataLines = new Set();
  for (const box of document.querySelectorAll("tbody, li")) {
    if (box.tagName === "LI" && !(box.parentElement && box.parentElement.children.length > 3)) continue;
    for (const line of (box.innerText || "").split("\n")) dataLines.add(line.replace(/\s+/g, " ").trim());
  }
  const out = [];
  for (const el of document.querySelectorAll(selector)) {
    if (!shown(el) || inRows(el)) continue;
    let text = (el.innerText || "").replace(/\s+/g, " ").trim();
    if (!text) text = (el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.getAttribute("title") || "").replace(/\s+/g, " ").trim();
    if (text && text.length <= 80) out.push(text);
  }
  /* A line that holds a control's words is a row of controls run together (inline buttons), already listed one by one. */
  const named = [...new Set(out)];
  for (const line of (document.body?.innerText ?? "").split("\n")) {
    const text = line.replace(/\s+/g, " ").trim();
    if (text.length < 2 || text.length > 60 || !/\p{L}/u.test(text) || /\d/.test(text) || dataLines.has(text)) continue;
    if (!named.includes(text) && named.some((one) => text.includes(one))) continue;
    out.push(text);
  }
  return [...new Set(out)].slice(0, 400);
};

/**
 * Every short line a page prints, digits and data rows included, kept on the shot (`words`): what an option still shows is judged
 * by it, so a label it prints as plain text (a card's "Visitors (7d)" where today's screen had a column header) is not called
 * removed. Self-contained: it runs in the page.
 */
export const WORDS = () =>
  [...new Set((document.body?.innerText ?? "").split("\n").map((line) => line.replace(/\s+/g, " ").trim()).filter((line) => line.length > 0 && line.length <= 80))].slice(0, 2000);

const sameWords = (text) => text.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Per option, what today's screen shows that the option no longer does: every exploration frame that declares `redesigns` against
 * that screen, compared by the controls and labels each picture recorded. `ids` limits it to the frames a run photographed (an
 * option frame, or the today's frame it redesigns). `removed` is null when either picture has no list on record yet.
 */
export function removedControls({ explorations, shots, ids = null }) {
  const byId = new Map((shots ?? []).map((shot) => [shot.screenId, shot]));
  const out = [];
  for (const exploration of explorations ?? []) {
    for (const screen of exploration.screens ?? []) {
      if (typeof screen.redesigns !== "string") continue;
      if (ids && !ids.has(screen.id) && !ids.has(screen.redesigns)) continue;
      const mine = byId.get(screen.id)?.controls;
      const printed = byId.get(screen.id)?.words;
      const today = byId.get(screen.redesigns)?.controls;
      const option = screen.under ?? screen.id;
      if (!Array.isArray(mine) || !Array.isArray(today)) {
        out.push({ option, frame: screen.id, today: screen.redesigns, removed: null });
        continue;
      }
      const kept = new Set([...mine, ...(Array.isArray(printed) ? printed : [])].map(sameWords));
      out.push({ option, frame: screen.id, today: screen.redesigns, removed: today.filter((one) => !kept.has(sameWords(one))) });
    }
  }
  return out;
}

/** The list as printed, one line per option frame, or nothing when no option redesigns a screen. */
export function removedLines(list) {
  if (list.length === 0) return [];
  const lines = ["what each option no longer shows of the original screen (its controls and labels):"];
  for (const one of list) {
    const where = `  ${one.option}${one.frame === one.option ? "" : `, ${one.frame}`} against ${one.today}:`;
    if (one.removed === null) lines.push(`${where} not compared yet, a picture has no list of its controls (it is recorded at its next capture)`);
    else if (one.removed.length === 0) lines.push(`${where} nothing removed`);
    else lines.push(`${where} ${one.removed.map((text) => `"${text}"`).join(", ")}`);
  }
  return lines;
}
