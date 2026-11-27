/**
 * design-canvas core: which picture a frame draws, the full capture or its quarter-scale copy, and whether a floating
 * panel hangs below or above what it belongs to (`hangsBelow`).
 *
 * Pure, so it can be tested without a browser, and so the canvas re-renders on a handful of zoom steps
 * rather than on every animation frame of a zoom.
 */

/**
 * The zoom rounded up to a power of two. The canvas keeps this, not the zoom itself, so a zoom gesture
 * re-renders the frames only when it crosses one of these steps.
 */
export function zoomStep(zoom: number): number {
  return 2 ** Math.ceil(Math.log2(Math.max(zoom, 1e-3)));
}

/**
 * True when the small copy has at least as many pixels across as the frame takes up on screen at this zoom
 * step, so drawing it is never an upscale and the frame looks the same as with the full picture. `small.w` is
 * recorded in CSS pixels, like the frame; `scale` is the shot's device pixels per CSS pixel (`CanvasShot.scale`),
 * so a 2x copy holds twice the pixels its recorded width says.
 */
export function drawsSmall(
  small: { w: number } | undefined,
  frameW: number,
  step: number,
  pixelRatio: number,
  scale = 1,
): boolean {
  if (!small || small.w <= 0) return false;
  return frameW * step * pixelRatio <= small.w * scale;
}

/**
 * Where a floating panel goes, below or above what it hangs from: below when it fits above `bottom` (the window's edge, or
 * the top of chrome that sits over the canvas), else above. Shared by the tooltip (`canvas-tooltip.tsx`) and the comment box on a frame
 * (`canvas-frame.tsx`), so both keep their controls on screen the same way. Screen pixels.
 */
export function hangsBelow({
  anchorBottom,
  height,
  gap,
  bottom,
}: {
  anchorBottom: number;
  height: number;
  gap: number;
  bottom: number;
}): boolean {
  return anchorBottom + gap + height <= bottom;
}

/**
 * Where a comment box goes, kept whole between the top bars and the bottom limit: below its region when it fits there, else
 * above it when it fits there, else moved (`nudge`, screen pixels, down when positive) until it lies inside `[top, bottom]`, on
 * the side where it then covers less of its region (the smaller move when they cover the same). A box taller than that band
 * keeps its top edge, where the words are typed, in view. `regionTop` and `regionBottom` are the region's edges, `anchorBottom`
 * the edge a box below hangs from; screen pixels.
 */
export function placeBox({
  regionTop,
  regionBottom,
  anchorBottom,
  height,
  gap,
  top,
  bottom,
}: {
  regionTop: number;
  regionBottom: number;
  anchorBottom: number;
  height: number;
  gap: number;
  top: number;
  bottom: number;
}): { above: boolean; nudge: number } {
  const into = (boxTop: number) => {
    let at = boxTop;
    if (at + height > bottom) at = bottom - height;
    if (at < top) at = top;
    return at;
  };
  const belowTop = anchorBottom + gap;
  const aboveTop = regionTop - gap - height;
  const below = into(belowTop) - belowTop;
  const above = into(aboveTop) - aboveTop;
  if (below === 0) return { above: false, nudge: 0 };
  if (above === 0) return { above: true, nudge: 0 };
  const covers = (boxTop: number) => Math.max(0, Math.min(boxTop + height, regionBottom) - Math.max(boxTop, regionTop));
  const [coverBelow, coverAbove] = [covers(belowTop + below), covers(aboveTop + above)];
  const goAbove = coverAbove !== coverBelow ? coverAbove < coverBelow : Math.abs(above) < Math.abs(below);
  return goAbove ? { above: true, nudge: above } : { above: false, nudge: below };
}
