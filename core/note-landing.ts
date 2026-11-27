/**
 * Where opening a note lands the view, and where its box then goes. Pure: the free rectangle (the window less the bars over the
 * canvas), the note's frame and region, and the box's height in; the camera and the box's side out.
 *
 * The frame, its picture and its caption, is fitted whole and centered in the free rectangle, at a zoom that also keeps room for
 * the box where it will open, so the box opens whole. When that zoom would be too small to read (`READ_SHARE`), the frame is shown
 * at reading size instead, centered across, and moved so the outlined area and the box are both in view.
 *
 * World pixels for the frame and the region, screen pixels (relative to the canvas's own area) for everything else.
 */

export type Rect = { x: number; y: number; w: number; h: number };
export type RegionPct = { xPct: number; yPct: number; wPct: number; hPct: number };

/** The box's width on screen: the note box is a control, so it keeps its size on screen via `--canvas-inv-zoom` (canvas-surface.tsx). */
export const NOTE_BOX_W = 468;
/** Between the outlined area and the box hanging from it, in world pixels (the box's margin, which scales with the frame). */
export const BOX_GAP = 12;
/** Kept clear inside the free rectangle, around the frame and the box. */
export const LANDING_MARGIN = 24;
/** How far below the outlined area's top a box hangs at most, in world pixels: a tall area keeps its box near its top. */
export const BOX_DROP_MAX = 420;
/** The fit never magnifies a frame past the declaration's own scale. */
export const WHOLE_ZOOM_MAX = 1;
/** Reading size is the fit to the free width, never above the page's real size (the zoom readout's 100 percent). */
export const READ_ZOOM_MAX = 1.25;
/**
 * The one rule for a long screen: the whole landing is too small to read when its zoom is below this share of reading size (the
 * frame's fit to the free width, at most `READ_ZOOM_MAX`).
 */
export const READ_SHARE = 0.4;
/** An outlined area whose lower edge is at or past this share of its screen's height is at the very bottom: its box opens above it. */
export const BOTTOM_EDGE = 0.95;

/** Whether a note's box opens above its outlined area rather than under it: only when the area is at the very bottom of its screen. */
export function opensAbove(region: RegionPct): boolean {
  return region.yPct + region.hPct >= BOTTOM_EDGE * 100;
}

/** How far below the region's top the box hangs, as a share of the picture's height in percent (`BOX_DROP_MAX`). */
export function dropPct(region: RegionPct, pictureH: number): number {
  return Math.min(region.hPct, pictureH > 0 ? (BOX_DROP_MAX / pictureH) * 100 : 100);
}

/** Reading size for a frame in a free rectangle. */
export function readingZoom(free: Rect, frame: Rect): number {
  return Math.min((free.w - LANDING_MARGIN * 2) / Math.max(1, frame.w), READ_ZOOM_MAX);
}

/**
 * The camera that lands on a note. `frame` is the frame's picture and caption, `picture` its picture alone (what the region's
 * percentages are of), `boxH` the box's height on screen. `long` says the frame is shown at reading size rather than whole;
 * `above` which side of the area the box opens on; `fits` whether the box lies whole in the free rectangle at this camera (it
 * does not only when the box and its area together are taller than the free rectangle).
 */
export function noteLanding({
  free,
  frame,
  picture,
  region,
  boxH,
}: {
  free: Rect;
  frame: Rect;
  picture: Rect;
  region: RegionPct;
  boxH: number;
}): { x: number; y: number; z: number; long: boolean; above: boolean; fits: boolean } {
  const m = LANDING_MARGIN;
  const aw = free.w - m * 2;
  const ah = free.h - m * 2;
  const top = picture.y + (region.yPct / 100) * picture.h;
  const bottom = top + (region.hPct / 100) * picture.h;
  const anchor = top + (dropPct(region, picture.h) / 100) * picture.h;
  const preferAbove = opensAbove(region);
  const cx = free.x + free.w / 2;
  const cy = free.y + free.h / 2;
  const fcx = frame.x + frame.w / 2;
  const fcy = frame.y + frame.h / 2;

  /* Whole: the frame centered, at the largest zoom that fits it and keeps its box inside the free rectangle. Each limit is
     `a * z <= b`, the box's far edge measured from the frame's center. */
  let lo = 0;
  let hi = Math.min(aw / Math.max(1, frame.w), ah / Math.max(1, frame.h), WHOLE_ZOOM_MAX);
  const limit = (a: number, b: number) => {
    if (a > 0) hi = Math.min(hi, b / a);
    else if (a < 0) lo = Math.max(lo, b / a);
    else if (b < 0) hi = -1;
  };
  if (preferAbove) limit(fcy - top + BOX_GAP, ah / 2 - boxH);
  else limit(anchor + BOX_GAP - fcy, ah / 2 - boxH);
  const read = readingZoom(free, frame);
  if (hi > 0 && hi >= lo && hi >= READ_SHARE * read) {
    const z = hi;
    return { x: cx - fcx * z, y: cy - fcy * z, z, long: false, above: preferAbove, fits: true };
  }

  /* Long: reading size, centered across, moved so the area and its box are in view. */
  const z = read;
  const x = cx - fcx * z;
  const t0 = free.y + m;
  const t1 = free.y + free.h - m;
  /* The spans that must show, in world pixels times the zoom: the whole area with its box, else the area's top with its box. */
  const spans = (above: boolean): Array<[number, number]> => {
    const boxTop = above ? (top - BOX_GAP) * z - boxH : (anchor + BOX_GAP) * z;
    const boxBottom = boxTop + boxH;
    return [
      [Math.min(top * z, boxTop), Math.max(bottom * z, boxBottom)],
      [Math.min(top * z, boxTop), Math.max(top * z, boxBottom)],
    ];
  };
  for (const above of preferAbove ? [true, false] : [false, true]) {
    for (const [uTop, uBottom] of spans(above)) {
      if (uBottom - uTop > t1 - t0) continue;
      /* Centered on the span, then as close to covering the free rectangle with the page as the span allows. */
      let y = (t0 + t1) / 2 - (uTop + uBottom) / 2;
      const coverHigh = t0 - frame.y * z;
      const coverLow = t1 - (frame.y + frame.h) * z;
      if (coverLow <= coverHigh) y = Math.min(Math.max(y, coverLow), coverHigh);
      y = Math.min(Math.max(y, t0 - uTop), t1 - uBottom);
      return { x, y, z, long: true, above, fits: true };
    }
  }
  /* The area and its box are taller than the free rectangle: the area's top at the top, and the box is moved as a last resort. */
  return { x, y: t0 - top * z, z, long: true, above: preferAbove, fits: false };
}

/**
 * Where an open box goes on the screen as it is now. Its side first (under its area, above only at the very bottom); when it does
 * not fit there, the view moves (`panY`, screen pixels, down when positive) as far as keeps the area's top in view; then the other
 * side the same way. `belowTop` and `aboveBottom` are where the box's edge stands on each side, unmoved. `last` says neither can show both: the box is then moved over its area as a last resort (`placeBox`). Across,
 * the box is moved into the free rectangle (`shiftX`, from `boxLeft`, where it hangs unmoved), which never covers its area.
 * Screen pixels, the window's own.
 */
export function placeOpenBox({
  free,
  regionTop,
  belowTop,
  aboveBottom,
  boxLeft,
  boxH,
  boxW = NOTE_BOX_W,
  above: preferAbove,
  margin = LANDING_MARGIN,
}: {
  free: { top: number; bottom: number; left: number; right: number };
  regionTop: number;
  belowTop: number;
  aboveBottom: number;
  boxLeft: number;
  boxH: number;
  boxW?: number;
  above: boolean;
  margin?: number;
}): { above: boolean; panY: number; shiftX: number; last: boolean } {
  const t0 = free.top + margin;
  const t1 = free.bottom - margin;
  const left = Math.max(free.left + margin, Math.min(boxLeft, free.right - margin - boxW));
  const shiftX = left - boxLeft;
  for (const above of preferAbove ? [true, false] : [false, true]) {
    const boxTop = above ? aboveBottom - boxH : belowTop;
    const boxBottom = boxTop + boxH;
    if (boxTop >= t0 && boxBottom <= t1) return { above, panY: 0, shiftX, last: false };
    if (boxH > t1 - t0) continue;
    const panY = boxBottom > t1 ? t1 - boxBottom : t0 - boxTop;
    /* The area's top stays in view. */
    if (regionTop + panY >= t0 && regionTop + panY <= t1) return { above, panY, shiftX, last: false };
  }
  return { above: preferAbove, panY: 0, shiftX, last: true };
}

/** Kept between a read-only box and the draft beside it, and from the free rectangle's edges, screen pixels. */
export const BESIDE_GAP = 12;

/**
 * Where a read-only box goes beside a draft (a second comment opened while one is written), screen pixels, without moving the view.
 * Tried in turn, each kept inside the free rectangle: under its outlined area and above it (`below`, `above`, the box's place by the
 * usual rule), then right of the draft, left of it, under it and over it. The first that covers no part of the draft wins. With
 * none, the same places kept inside the window instead (the box may then lie under a bar, never over the draft); with none still,
 * the one that covers least of the draft, said by `covers`.
 */
export function placeBeside({
  free,
  view,
  draft,
  box,
  below,
  above,
}: {
  free: { top: number; bottom: number; left: number; right: number };
  view: { w: number; h: number };
  draft: Rect | null;
  box: { w: number; h: number };
  below: { x: number; y: number };
  above: { x: number; y: number };
}): { x: number; y: number; covers: boolean } {
  const g = BESIDE_GAP;
  const wanted = [below, above];
  if (draft)
    wanted.push(
      { x: draft.x + draft.w + g, y: below.y },
      { x: draft.x - g - box.w, y: below.y },
      { x: below.x, y: draft.y + draft.h + g },
      { x: below.x, y: draft.y - g - box.h },
    );
  const keep = (lo: number, hi: number, at: number) => (hi < lo ? lo : Math.min(Math.max(at, lo), hi));
  const within = (area: { top: number; bottom: number; left: number; right: number }) => (at: { x: number; y: number }) => ({
    x: keep(area.left + g, area.right - g - box.w, at.x),
    y: keep(area.top + g, area.bottom - g - box.h, at.y),
  });
  const covered = (at: { x: number; y: number }) =>
    draft ? Math.max(0, Math.min(at.x + box.w, draft.x + draft.w) - Math.max(at.x, draft.x)) * Math.max(0, Math.min(at.y + box.h, draft.y + draft.h) - Math.max(at.y, draft.y)) : 0;
  for (const area of [free, { top: 0, bottom: view.h, left: 0, right: view.w }]) {
    const found = wanted.map(within(area)).find((at) => covered(at) === 0);
    if (found) return { ...found, covers: false };
  }
  const least = wanted.map(within({ top: 0, bottom: view.h, left: 0, right: view.w })).sort((a, b) => covered(a) - covered(b))[0];
  return { ...least, covers: true };
}
