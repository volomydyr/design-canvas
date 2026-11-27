"use client";

/**
 * design-canvas core: the infinite canvas itself.
 *
 * Everything on the canvas is positioned in world coordinates inside one element, and pan and zoom move that
 * element, so an edge can never drift from the frame it points at. Input sets `target`, and a frame loop eases
 * the on-screen `current` towards it; a drag tracks the pointer exactly and only its throw is eased.
 *
 * Text is sized in world pixels and scales with the frames. Two values do not scale, because they are not part of
 * the drawing: the edge stroke (`--canvas-edge-width`) and the comment box (`--canvas-inv-zoom`).
 */

import {
  forwardRef,
  type ReactNode,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";

import { EASE, LATE_STYLE } from "./canvas-motion";
import type { Box } from "./graph-layout";

/** Zoom bounds. 1 is the declaration's own frame scale, so 1.25 is a page at its real size. The floor is low enough for a grouped
    view of several sections side by side to fit a wide screen; a board too big for it lowers the floor to its own fit
    (`zoomFloor`). */
const MIN_ZOOM = 0.04;
/* Past 1.25 a captured page is upscaled, and the softness seen would not be in the design. */
const MAX_ZOOM = 1.25;
/**
 * How long a move the canvas makes on its own takes (a zoom step, a fit, a tab switch, a jump to a comment): a fixed time that
 * ends exactly on the target, so the canvas never creeps on and repaints every picture after it looks done.
 */
export const GLIDE_MS = 240;
/** A tab or device switch's fade, each way: the content out, then in at its new place (`veiled`). */
export const VEIL_MS = 150;
/** One display frame, and a first frame long enough to mean the move's first step was not on screen in time (a new view drawn). */
const FRAME_MS = 1000 / 60;
const LONG_FIRST_FRAME_MS = 50;
/** After the last wheel or pinch event, when the canvas counts as resting: the sharp pictures and the zoom readout follow. */
const REST_MS = 120;
/** How long a release's velocity keeps carrying the canvas. */
const THROW_MS = 170;
/** One notch of the zoom buttons and the keyboard. */
const ZOOM_STEP = 1.25;
/** Breathing room left around a box when the canvas is asked to frame it. */
const FIT_PADDING = 120;

export type Transform = { x: number; y: number; z: number };

/** The zoom that fits `box` in the window with the fit's margin, never magnified: the zoom `frame` lands on. */
export function fitZoom(box: Box, view: { w: number; h: number }): number {
  return Math.min(
    (view.w - FIT_PADDING * 2) / Math.max(1, box.w),
    (view.h - FIT_PADDING * 2) / Math.max(1, box.h),
    1,
  );
}

/**
 * The band of the window that the bars over the canvas leave free: `top` is the lowest edge of a bar along the top, `bottom` how
 * far up a bar along the bottom reaches. A bar is chrome no taller than a third of the window and wholly in its top or bottom third;
 * a side panel or an open menu is neither. Window pixels.
 */
export function freeBand(bars: { top: number; bottom: number; height: number; width: number }[], h: number) {
  let top = 0;
  let bottom = 0;
  for (const bar of bars) {
    if (bar.width <= 0 || bar.height <= 0 || bar.height > h / 3) continue;
    if (bar.bottom <= h / 3) top = Math.max(top, bar.bottom);
    else if (bar.top >= (h * 2) / 3) bottom = Math.max(bottom, h - bar.top);
  }
  return { top, bottom };
}

/** The bars over the canvas as they are on screen now: chrome outside the world (frames carry chrome of their own). */
function barsOnScreen(host: HTMLElement | null) {
  const rect = host?.getBoundingClientRect();
  const offset = rect?.top ?? 0;
  return [...document.querySelectorAll<HTMLElement>("[data-canvas-chrome]")]
    .filter((el) => !el.closest("[data-canvas-world]"))
    .map((el) => {
      const r = el.getBoundingClientRect();
      /* Where the bar rests, not where its rise has got to: a fit read while a bar is still moving in lands the same. */
      const rising = inFlight(el);
      return { top: r.top - offset - rising, bottom: r.bottom - offset - rising, height: r.height, width: r.width };
    });
}

/**
 * The part of the canvas's own area that the bars over it leave free, where a note is landed (`noteLanding`): below the view's
 * toolbar and the zoom bar, whichever reaches lower, above the review row while it shows, and right of `left` (the Design System's
 * side list). Each bar is read where it rests, not where its motion has got to. Pixels relative to the canvas's area.
 */
export function freeRect(host: HTMLElement | null, left = 0): { x: number; y: number; w: number; h: number } {
  const area = host?.getBoundingClientRect();
  /* An area with no size yet (not laid out) is read as the window. */
  const w = area && area.width > 0 ? area.width : window.innerWidth;
  const h = area && area.height > 0 ? area.height : window.innerHeight;
  const at = (el: Element) => {
    const r = el.getBoundingClientRect();
    const rising = el instanceof HTMLElement ? inFlight(el) : 0;
    return { top: r.top - (area?.top ?? 0) - rising, bottom: r.bottom - (area?.top ?? 0) - rising, height: r.height };
  };
  /* A bar is no taller than a third of the area, as `freeBand` reads them. */
  const bar = (one: { height: number }) => one.height > 0 && one.height <= h / 3;
  const tops = [...document.querySelectorAll("[data-canvas-toolbar], [data-canvas-zoombar]")].map(at).filter(bar);
  const top = Math.max(0, ...tops.map((one) => one.bottom));
  /* The review row, or the undo bar that stands in its place for a moment after Approve All. */
  const rows = [...document.querySelectorAll("[data-canvas-review-row], [data-canvas-undo]")].map(at).filter(bar);
  const bottom = Math.min(h, ...rows.map((one) => one.top));
  const x = Math.max(0, left);
  return { x, y: top, w: Math.max(1, w - x), h: Math.max(1, bottom - top) };
}

/**
 * How far a bar is still moved off its resting place, vertically, by the canvas's open and close motion (its own or a parent's: a
 * panel rising into place). That motion is drawn by `data-open` (`PANEL_MOTION`, `BAR_MOTION`) and an open bar rests at no vertical
 * move, so on such an element the whole vertical move is the distance left, whether the rise has begun, is under way or is done.
 */
function inFlight(el: HTMLElement): number {
  let dy = 0;
  for (let node: HTMLElement | null = el; node && node !== document.body; node = node.parentElement) {
    if (!node.hasAttribute("data-open")) continue;
    const transform = getComputedStyle(node).transform;
    if (transform && transform !== "none") dy += new DOMMatrixReadOnly(transform).m42;
  }
  return dy;
}

/**
 * The smallest zoom for a board: `MIN_ZOOM`, or the zoom that fits the whole board when that is lower, so a tall or wide board
 * can always be seen whole. A window smaller than the fit's margins keeps `MIN_ZOOM`.
 */
export function zoomFloor(world: Box, view: { w: number; h: number }): number {
  const fit = fitZoom(world, view);
  return fit > 0 ? Math.min(MIN_ZOOM, fit) : MIN_ZOOM;
}

/**
 * The two values that do not scale with the canvas. The comment box is a control, so it counter-scales by exactly
 * 1/zoom. Edge strokes hold about two screen pixels, capped low because the arrowheads are sized from the stroke.
 */
function writeZoomVars(node: HTMLElement, z: number) {
  node.style.setProperty("--canvas-inv-zoom", String(1 / z));
  node.style.setProperty("--canvas-edge-width", `${Math.min(8, Math.max(2, 2.2 / z))}px`);
}

export type CanvasSurfaceHandle = {
  /** Frame a world box, choosing the zoom that fits it; `now` places it there without a glide. */
  frame: (box: Box, now?: boolean) => void;
  /**
   * Put a world box on screen at a given zoom: centred, or with its top near the top of the viewport.
   * `top` is for landing on one screen, where the name above the frame shows where you have arrived.
   */
  centre: (box: Box, zoom: number, align?: "centre" | "top") => void;
  zoomBy: (factor: number) => void;
  /** What is on screen right now. Read, never written. */
  read: () => Transform;
  /**
   * Calls `done` once the camera stops at its target (the glide's last frame, or a gesture taking the move over); at once when
   * it is not moving. Returns a cancel.
   */
  whenLanded: (done: () => void) => () => void;
  /**
   * A tab or device switch's fade: `true` fades the content out to the stage, `false` back in. Written to the page directly, so
   * the next paint starts it whatever React has still to render.
   */
  veil: (on: boolean) => void;
  /** A glide under way ends at once where it was headed; nothing happens when the camera is still. */
  land: () => void;
  /** Glide to a camera worked out elsewhere (a note's landing, `noteLanding`). */
  moveTo: (to: Transform) => void;
  /** Move the view by screen pixels from where it is headed, so an open box stays whole as it grows. */
  panBy: (dx: number, dy: number) => void;
  /** The canvas's own area, where `freeRect` is read. */
  host: () => HTMLElement | null;
  /** The world point at the middle of the window and the zoom: a place that survives a window of another size. */
  place: () => { cx: number; cy: number; z: number };
};

/** World space left above a box landed on with `align: "top"`, so the caption drawn above it stays in view. */
const TOP_LEAD = 150;

/** The stage, and the color of a section panel on it (white at 7 percent over the stage), each as a background. */
export const STAGE = "bg-[hsl(192_12%_13%)]";
export const STAGE_LIFTED = "canvas-explore bg-[rgb(46_50_50)]";
export const SECTION_PANEL = "bg-[rgb(46_50_50)]";

export const CanvasSurface = forwardRef<
  CanvasSurfaceHandle,
  {
    /** The world's own bounds, so the surface can frame everything. */
    world: Box;
    /** The box the canvas opens on: the whole world, or a linked section's panel. */
    opening: Box;
    /**
     * Reported when the zoom changes enough to matter, for the readout, and once more when it comes to rest
     * (`settled`), which is when the frames may change picture size. Never per frame.
     */
    onZoom?: (zoom: number, settled: boolean) => void;
    /** True while a tile is taking comment clicks: dragging then would fight the pin. */
    locked?: boolean;
    /**
     * Called once the opening framing has been applied, which the frames' entrance waits on (see `entranceDelay`
     * in `canvas-view.tsx`). Before that the transform is unplaced and the world must not be seen.
     */
    onPlaced?: () => void;
    /** A place to open on instead of framing `opening` (a world point at the window's middle and a zoom): a kept place. */
    start?: { cx: number; cy: number; z: number } | null;
    /** The stage's color: today's, or the section panels' color where a tab swaps the two (`STAGE_LIFTED`). */
    stage?: string;
    children: ReactNode;
  }
>(function CanvasSurface(
  { world, opening, onZoom, locked = false, onPlaced, start = null, stage = STAGE, children },
  ref,
) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const worldRef = useRef<HTMLDivElement | null>(null);
  const veilRef = useRef<HTMLDivElement | null>(null);
  const target = useRef<Transform>({ x: 0, y: 0, z: 0.5 });
  const current = useRef<Transform>({ x: 0, y: 0, z: 0.5 });
  const raf = useRef(0);
  const reported = useRef(0.5);
  const settledAt = useRef(0);
  const [grabbing, setGrabbing] = useState(false);
  /** False until the opening framing has been applied. */
  const [placed, setPlaced] = useState(false);
  /** Drops the loader from the tree once its exit has finished, so nothing is left animating. */
  const [gone, setGone] = useState(false);
  useEffect(() => {
    if (!placed) return;
    const timer = window.setTimeout(() => setGone(true), 460);
    return () => window.clearTimeout(timer);
  }, [placed]);

  /** The current board's smallest zoom (`zoomFloor`), kept current as the board and the window change. */
  const floor = useRef(MIN_ZOOM);
  const clampZoom = (zoom: number) =>
    Math.min(MAX_ZOOM, Math.max(floor.current, zoom));

  /**
   * The loop writes to the DOM, never to React state, so panning does not re-render a frame. The zoom variables
   * are written only when the zoom changes, and while it moves only on the `data-canvas-zoom-vars` readers: an
   * inherited variable on the world restyles everything inside it. The world gets them once the zoom settles.
   */
  const varsAt = useRef(0);
  const worldVarsAt = useRef(0);
  /** The settled report waiting for the frame after a landing (`paint`). */
  const settleFrame = useRef(0);
  const paint = useCallback((settled = true) => {
    const node = worldRef.current;
    if (!node) return;
    const { x, y, z } = current.current;
    /* While it moves, the GPU scales what is already drawn instead of drawing every picture again at each step of the zoom; at rest
       the hint comes off and the pictures are drawn sharp once at the new size. Only while moving: kept on, the whole canvas is one
       layer past the maximum texture size, which is the slow path. At rest the transform is 2D as well: WebKit keeps an element
       with a 3D transform on its own layer, drawn at the scale it was first drawn at, and only scales that drawing after a large
       zoom change, which shows as a blurred canvas until a reload. */
    node.style.transform = settled
      ? `translate(${x}px, ${y}px) scale(${z})`
      : `translate3d(${x}px, ${y}px, 0) scale(${z})`;
    node.style.willChange = settled ? "" : "transform";
    /* Any change, not a threshold: these writes are cheap, and a skipped one shows as the comment box resizing. */
    if (z !== varsAt.current) {
      varsAt.current = z;
      node
        .querySelectorAll<HTMLElement>("[data-canvas-zoom-vars]")
        .forEach((reader) => writeZoomVars(reader, z));
    }
    if (settled && Math.abs(z - worldVarsAt.current) > 0.001) {
      worldVarsAt.current = z;
      writeZoomVars(node, z);
    }
    const moved = Math.abs(z - reported.current) / z > 0.02;
    const rested = settled && Math.abs(z - settledAt.current) > 0.001;
    if (moved || rested) {
      reported.current = z;
      onZoom?.(z, false);
    }
    /* The settled report, on which every frame may change its picture size, comes one frame after the landing: the frame that
       shows the move's last step is not also the frame that renders every picture again. */
    if (rested) {
      settledAt.current = z;
      window.cancelAnimationFrame(settleFrame.current);
      settleFrame.current = window.requestAnimationFrame(() => {
        settleFrame.current = 0;
        onZoom?.(z, true);
      });
    }
  }, [onZoom]);

  /** A move that starts before the settled report of the last one was sent takes it over: its own landing reports. */
  const unsettle = useCallback(() => {
    if (settleFrame.current === 0) return;
    window.cancelAnimationFrame(settleFrame.current);
    settleFrame.current = 0;
    settledAt.current = 0;
  }, []);

  /** Who waits for the camera to stop (`whenLanded`). */
  const landedWaiters = useRef<Array<() => void>>([]);
  const landed = useCallback(() => {
    hostRef.current?.removeAttribute("data-canvas-moving");
    const waiting = landedWaiters.current;
    landedWaiters.current = [];
    for (const done of waiting) done();
  }, []);

  /**
   * Where the running glide started from, and when its clock started: at its first frame, not when it was asked for, and a first
   * frame that took long to reach the screen (a new view drawn with it) counts as one frame, so drawing time is never taken out
   * of the move. `frames` counts the glide's frames so far.
   */
  const glide = useRef<{ from: Transform; start: number; frames: number }>({ from: { x: 0, y: 0, z: 1 }, start: 0, frames: 0 });
  const tick = useCallback((now: number) => {
    const to = target.current;
    const g = glide.current;
    g.frames += 1;
    if (g.frames === 1) g.start = now;
    else if (g.frames === 2 && now - g.start > LONG_FIRST_FRAME_MS) g.start = now - FRAME_MS;
    const { from, start } = g;
    const t = Math.min(1, Math.max(0, (now - start) / GLIDE_MS));
    if (t >= 1) {
      current.current = { ...to };
      paint();
      raf.current = 0;
      landed();
      return;
    }
    /* Ease-out cubic: quick to leave, soft to land, and done on time. */
    const p = 1 - (1 - t) ** 3;
    current.current = {
      x: from.x + (to.x - from.x) * p,
      y: from.y + (to.y - from.y) * p,
      z: from.z + (to.z - from.z) * p,
    };
    paint(false);
    raf.current = window.requestAnimationFrame(tick);
  }, [paint, landed]);

  /** Glide from wherever the canvas is now to the target. A new target mid-glide starts a new glide from the current spot. */
  const run = useCallback(() => {
    unsettle();
    glide.current = { from: { ...current.current }, start: 0, frames: 0 };
    /* While a glide runs, the surface says so (`data-canvas-moving`), for the canvas's own checks to read. */
    hostRef.current?.setAttribute("data-canvas-moving", "");
    if (raf.current === 0) raf.current = window.requestAnimationFrame(tick);
  }, [tick, unsettle]);

  /**
   * A wheel or a pinch moves the canvas at once, as a drag does: easing a gesture makes the canvas trail the fingers. It counts as
   * resting once the events stop, and only then are the zoom variables and the sharp pictures brought up to date.
   */
  const rest = useRef(0);
  const jump = useCallback(() => {
    window.cancelAnimationFrame(raf.current);
    raf.current = 0;
    unsettle();
    current.current = { ...target.current };
    paint(false);
    /* A gesture took over any glide: the camera is where the person put it. */
    landed();
    window.clearTimeout(rest.current);
    rest.current = window.setTimeout(() => paint(), REST_MS);
  }, [paint, landed, unsettle]);

  /**
   * The handle is cleared, not just cancelled: `run()` schedules only when it is 0, and a stale number left by
   * an unmount (React mounts twice in development) would stop every eased movement from starting again.
   */
  useEffect(
    () => () => {
      window.cancelAnimationFrame(raf.current);
      raf.current = 0;
      window.cancelAnimationFrame(settleFrame.current);
      settleFrame.current = 0;
      landedWaiters.current = [];
      window.clearTimeout(rest.current);
    },
    [],
  );

  /* ---------------------------------------------------------------- framing */

  const viewport = () => {
    const rect = hostRef.current?.getBoundingClientRect();
    return { w: rect?.width ?? 1200, h: rect?.height ?? 800 };
  };

  /** Put the camera on its target at once: no glide, and whoever waits for a landing is told. */
  const placeNow = useCallback(() => {
    window.cancelAnimationFrame(raf.current);
    raf.current = 0;
    unsettle();
    current.current = { ...target.current };
    paint();
    landed();
  }, [paint, landed, unsettle]);

  const centre = useCallback(
    (box: Box, zoom: number, align: "centre" | "top" = "centre", now = false) => {
      const { w, h } = viewport();
      const z = clampZoom(zoom);
      target.current = {
        z,
        x: w / 2 - (box.x + box.w / 2) * z,
        /* `top` lands on the top of the picture and its name: the middle of a tall frame does not show where you are. */
        y:
          align === "top"
            ? TOP_LEAD * z - box.y * z
            : h / 2 - (box.y + box.h / 2) * z,
      };
      if (now) placeNow();
      else run();
    },
    [run, placeNow],
  );

  /**
   * Fit a box to the viewport, never magnifying it: the `1` in `Math.min` caps a fit at actual size, so a sparse
   * tab lands close in rather than blown up past its own size. It is centred in the band the bars leave free (`freeBand`), so
   * the gaps above and below it match.
   */
  const frame = useCallback(
    (box: Box, now = false) => {
      const view = viewport();
      const z = clampZoom(fitZoom(box, view));
      const band = freeBand(barsOnScreen(hostRef.current), view.h);
      centre({ ...box, y: box.y - (band.top - band.bottom) / (2 * z) }, z, "centre", now);
    },
    [centre],
  );

  const zoomAt = useCallback(
    (factor: number, px: number, py: number, gesture = false) => {
      const to = target.current;
      const z = clampZoom(to.z * factor);
      /* Keep the world point under the pointer where it is, so the zoom pulls towards the pointer. */
      const wx = (px - to.x) / to.z;
      const wy = (py - to.y) / to.z;
      target.current = { z, x: px - wx * z, y: py - wy * z };
      if (gesture) jump();
      else run();
    },
    [run, jump],
  );

  const zoomBy = useCallback(
    (factor: number) => {
      const { w, h } = viewport();
      zoomAt(factor, w / 2, h / 2);
    },
    [zoomAt],
  );

  useImperativeHandle(
    ref,
    () => ({
      frame,
      centre,
      zoomBy,
      read: () => ({ ...current.current }),
      whenLanded: (done: () => void) => {
        if (raf.current === 0) {
          done();
          return () => {};
        }
        landedWaiters.current.push(done);
        return () => {
          landedWaiters.current = landedWaiters.current.filter((one) => one !== done);
        };
      },
      land: () => {
        if (raf.current !== 0) jump();
      },
      moveTo: (to: Transform) => {
        target.current = { ...to, z: clampZoom(to.z) };
        run();
      },
      panBy: (dx: number, dy: number) => {
        target.current = { ...target.current, x: target.current.x + dx, y: target.current.y + dy };
        run();
      },
      host: () => hostRef.current,
      veil: (on: boolean) => {
        const node = veilRef.current;
        if (!node) return;
        node.style.opacity = on ? "1" : "0";
        if (on) node.setAttribute("data-canvas-veil", "");
        else node.removeAttribute("data-canvas-veil");
      },
      place: () => {
        const { w, h } = viewport();
        const { x, y, z } = current.current;
        return { cx: (w / 2 - x) / z, cy: (h / 2 - y) / z, z };
      },
    }),
    [frame, centre, zoomBy, run, jump],
  );

  /* Before the opening framing below, which needs the floor. Read once per board and per resize, never per gesture. */
  useEffect(() => {
    const update = () => {
      floor.current = zoomFloor(world, viewport());
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [world]);

  /**
   * The view the opening fit set and the band it was centred in, while the view is still that one. A bar that arrives or leaves
   * after the opening (a review row once the comments load) re-centres it so the gaps stay equal; once anything else has moved
   * the view (a pan, a zoom, another fit) or the person has pressed or typed anything (a menu opening is a bar too), it is null
   * and a bar never moves the view again.
   */
  const openingView = useRef<{ at: Transform; band: { top: number; bottom: number } } | null>(null);

  /* Frames the opening box once, placed rather than animated in. */
  const framedOnce = useRef(false);
  useEffect(() => {
    if (framedOnce.current || opening.w === 0) return;
    framedOnce.current = true;
    if (start) {
      const { w, h } = viewport();
      const z = clampZoom(start.z);
      target.current = { z, x: w / 2 - start.cx * z, y: h / 2 - start.cy * z };
    } else frame(opening);
    /* Placed, not moved: the fit just asked for a glide from the unplaced camera, which would draw the opening zooming in from the
       top left. */
    window.cancelAnimationFrame(raf.current);
    raf.current = 0;
    hostRef.current?.removeAttribute("data-canvas-moving");
    current.current = { ...target.current };
    /* A kept place is where the reviewer left it: the bars arriving never move it. */
    openingView.current = start ? null : { at: { ...target.current }, band: freeBand(barsOnScreen(hostRef.current), viewport().h) };
    paint();
    setPlaced(true);
    onPlaced?.();
  }, [opening, frame, paint, onPlaced, start]);

  /* Bars arrive and leave as elements mount or change class, style or `hidden`: read the band once per animation frame then. */
  useEffect(() => {
    if (!placed || !openingView.current) return;
    let pending = 0;
    const observer = new MutationObserver(() => {
      if (pending === 0) pending = window.requestAnimationFrame(follow);
    });
    const stop = () => {
      openingView.current = null;
      observer.disconnect();
      window.removeEventListener("pointerdown", stop, true);
      window.removeEventListener("keydown", stop, true);
    };
    function follow() {
      pending = 0;
      const was = openingView.current;
      const to = target.current;
      if (!was || to.x !== was.at.x || to.y !== was.at.y || to.z !== was.at.z) return stop();
      const band = freeBand(barsOnScreen(hostRef.current), viewport().h);
      /* `frame` centres at `y + (top - bottom) / 2`, so only the change in that difference moves the view. */
      const shift = (band.top - band.bottom - (was.band.top - was.band.bottom)) / 2;
      openingView.current = { at: was.at, band };
      if (Math.abs(shift) < 0.5) return;
      target.current = { ...to, y: to.y + shift };
      openingView.current = { at: { ...target.current }, band };
      run();
    }
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style", "hidden"] });
    window.addEventListener("pointerdown", stop, true);
    window.addEventListener("keydown", stop, true);
    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(pending);
      window.removeEventListener("pointerdown", stop, true);
      window.removeEventListener("keydown", stop, true);
    };
  }, [placed, run]);

  /* ------------------------------------------------------------------ wheel */

  useEffect(() => {
    const node = hostRef.current;
    if (!node) return;
    /* Non-passive, because the browser's own page scroll and pinch-zoom have to be taken over. */
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = node.getBoundingClientRect();
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;
      /* A trackpad pinch arrives with ctrlKey set; a mouse zooms with a modifier held. Everything else pans. */
      if (event.ctrlKey || event.metaKey) {
        /* Clamped per event: a mouse wheel notch sends a delta of 120, which uncapped jumps to the zoom limit. */
        const delta = Math.max(-40, Math.min(40, event.deltaY));
        zoomAt(Math.exp(-delta * 0.01), px, py, true);
        return;
      }
      const to = target.current;
      target.current = {
        ...to,
        x: to.x - event.deltaX,
        y: to.y - event.deltaY,
      };
      jump();
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => node.removeEventListener("wheel", onWheel);
  }, [zoomAt, jump]);

  /* ------------------------------------------------------------------- drag */

  const drag = useRef<{
    id: number;
    x: number;
    y: number;
    vx: number;
    vy: number;
    at: number;
  } | null>(null);

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (locked && event.button === 0) return;
    /* A press on `data-canvas-chrome` returns before `preventDefault()`, which would cost a button or link its
       activation, and starts no pan. */
    if ((event.target as HTMLElement).closest("[data-canvas-chrome]")) return;
    /* Alongside `select-none`: a press on text starts a selection unless the default is prevented. */
    event.preventDefault();
    if (event.button !== 0 && event.button !== 1) return;
    drag.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      vx: 0,
      vy: 0,
      at: performance.now(),
    };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    setGrabbing(true);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state || state.id !== event.pointerId) return;
    const dx = event.clientX - state.x;
    const dy = event.clientY - state.y;
    const now = performance.now();
    const dt = Math.max(1, now - state.at);
    state.vx = dx / dt;
    state.vy = dy / dt;
    state.x = event.clientX;
    state.y = event.clientY;
    state.at = now;
    /* A drag moves both transforms, so the canvas tracks the pointer exactly. Easing here would feel like lag. */
    target.current = {
      ...target.current,
      x: target.current.x + dx,
      y: target.current.y + dy,
    };
    current.current = {
      ...current.current,
      x: current.current.x + dx,
      y: current.current.y + dy,
    };
    paint();
  };

  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state || state.id !== event.pointerId) return;
    drag.current = null;
    setGrabbing(false);
    /* The throw: the eased loop carries the release's velocity on. */
    const idle = performance.now() - state.at > 90;
    if (!idle) {
      target.current = {
        ...target.current,
        x: target.current.x + state.vx * THROW_MS,
        y: target.current.y + state.vy * THROW_MS,
      };
      run();
    }
  };

  /* --------------------------------------------------------------- keyboard */

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const el = event.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
      if (event.key === "0") frame(world);
      else if (event.key === "+" || event.key === "=") zoomBy(ZOOM_STEP);
      else if (event.key === "-" || event.key === "_") zoomBy(1 / ZOOM_STEP);
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [frame, zoomBy, world]);

  return (
    <div
      ref={hostRef}
      /* The stage is dark gray, not near-black, so light and dark screenshots both read as sitting on it. A literal,
         not a host project token: the canvas looks the same in every project (see core/design-tokens.md). */
      /* `select-none`: nothing in the world is text to copy, and a pan must not start a text selection. The comment
         box adds `select-text` back for itself. */
      className={`absolute inset-0 touch-none select-none overflow-hidden ${stage}`}
      style={{ cursor: grabbing ? "grabbing" : "grab" }}
      /* `select-none` does not stop the native image drag, so the world refuses drag starts. */
      onDragStart={(event) => event.preventDefault()}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      data-canvas-surface=""
    >
      {/* No `will-change: transform`: this element spans the whole canvas, and one layer past the maximum texture
          size drops the surface onto a slow path. */}
      {/* The whole world stays hidden until placed. `visibility`, not `opacity`, so the frames' own staggered
          entrance is the only opacity animation in play. */}
      <div
        ref={worldRef}
        className="absolute left-0 top-0 origin-top-left"
        style={{ visibility: placed ? "visible" : "hidden" }}
        data-canvas-world=""
      >
        {children}
      </div>
      {/* A tab or device switch's fade: the stage drawn over the world, so the content fades out and back in without the world,
          a layer larger than the largest texture, ever taking an opacity. Instant with reduced motion. */}
      {/* Its opacity and `data-canvas-veil` are written by `veil`, never by a render, so no render can hold it back or bring it
          back late. */}
      <div
        ref={veilRef}
        aria-hidden
        className={`pointer-events-none absolute inset-0 transition-opacity motion-reduce:transition-none ${stage}`}
        style={{ opacity: 0, transitionDuration: `${VEIL_MS}ms`, transitionTimingFunction: EASE }}
      />
      {/* The loader, until the world is placed: three equal frame outlines fading in sequence on the frames' own
          60ms rhythm and curve, so the wait and the arrival read as one gesture. */}
      {/* It leaves by blurring and lifting. The blur is affordable here because this element is one viewport and
          leaves the tree after its exit; a blur on the world would not be. */}
      {gone ? null : (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 grid place-items-center"
          style={{
            opacity: placed ? 0 : 1,
            filter: placed ? "blur(14px)" : "blur(0px)",
            transform: placed ? "scale(1.06)" : "scale(1)",
            transition:
              "opacity 380ms cubic-bezier(0.16, 1, 0.3, 1), filter 380ms cubic-bezier(0.16, 1, 0.3, 1), transform 420ms cubic-bezier(0.16, 1, 0.3, 1)",
          }}
          data-canvas-loading={placed ? "leaving" : "waiting"}
        >
          {/* Only when placing takes time (`LATE_STYLE`): a canvas that opens quickly never shows it. */}
          <div className="flex items-center gap-4" style={LATE_STYLE}>
            {[0, 1, 2].map((at) => (
              <span
                key={at}
                className="h-[68px] w-[100px] rounded-[6px] ring-1 ring-[rgb(61_67_68)] motion-reduce:animate-none"
                style={{
                  animation: `canvas-arrive 1200ms cubic-bezier(0.16, 1, 0.3, 1) ${at * 60}ms infinite`,
                }}
              />
            ))}
          </div>
          <style>{`@keyframes canvas-arrive{0%,100%{opacity:.25}45%{opacity:1}}`}</style>
        </div>
      )}
    </div>
  );
});

/**
 * The zoom readout: the real range `MIN_ZOOM` to `MAX_ZOOM` mapped (not clamped) onto 10 to 100, because the raw
 * 6% and 125% mean nothing to a reader. Every step still moves the number. Below `MIN_ZOOM`, where only a board too big
 * to fit at it goes, the number falls in proportion from 10 and never below 1.
 */
export function shownZoom(zoom: number): number {
  if (zoom < MIN_ZOOM) return Math.max(1, Math.round((10 * zoom) / MIN_ZOOM));
  const at = Math.min(MAX_ZOOM, zoom);
  const through = (at - MIN_ZOOM) / (MAX_ZOOM - MIN_ZOOM);
  return Math.round(10 + through * 90);
}

export { ZOOM_STEP };
