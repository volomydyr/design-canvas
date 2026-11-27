"use client";

/**
 * design-canvas core: every transition the canvas runs, and the chrome's shared classes (bars, panels, rows), in
 * one file.
 *
 * Motion is cheap and centralised, because performance comes before polish:
 *   - Only `opacity` and `transform`, which are composited, so a fading panel never lays out the canvas behind it.
 *   - One duration and one curve, named here, so every element eases the same way.
 *   - `useOpenState` keeps an element mounted through its exit, because an unmounted panel cannot fade.
 *   - `prefers-reduced-motion` turns all of it off.
 */

import { useEffect, useRef, useState } from "react";

/** The one duration, in milliseconds. Long enough to read as motion, short enough never to be in the way. */
export const MOTION_MS = 180;

/** The one curve: fast out of the gate, settled at the end. */
export const EASE = "cubic-bezier(0.22, 0.61, 0.36, 1)";

/**
 * A panel that fades and lifts. Drive it with `data-open` — the attribute selector means the open and closed
 * appearances are two lines of CSS rather than two branches of JSX, so they cannot drift apart.
 */
export const PANEL_MOTION =
  "transition-[opacity,transform] motion-reduce:transition-none data-[open=false]:pointer-events-none data-[open=false]:opacity-0 data-[open=false]:translate-y-1 data-[open=true]:opacity-100 data-[open=true]:translate-y-0";

/** A bar that rises from the bottom edge: same fade, a little more travel, because it comes from off-screen. */
export const BAR_MOTION =
  "transition-[opacity,transform] motion-reduce:transition-none data-[open=false]:pointer-events-none data-[open=false]:opacity-0 data-[open=false]:translate-y-2 data-[open=true]:opacity-100 data-[open=true]:translate-y-0";

/**
 * `BAR_MOTION` plus `background-color`, for the review bar, whose tint changes between its two queues. Derived
 * from `BAR_MOTION` so the two cannot drift apart.
 */
export const BAR_MOTION_TINT = BAR_MOTION.replace(
  "transition-[opacity,transform]",
  "transition-[opacity,transform,background-color]",
);

/** The inline style both of the above need. Kept here so the duration and curve have exactly one home. */
export const MOTION_STYLE = {
  transitionDuration: `${MOTION_MS}ms`,
  transitionTimingFunction: EASE,
} as const;

/**
 * A loading state shows only when loading takes time: invisible for its first `LATE_MS`, then it fades in. A load that is
 * done by then never shows one. CSS, not a timer, so a canvas of hundreds of frames starts none. The keyframes are
 * `LATE_KEYFRAMES`, written once by the canvas.
 */
export const LATE_MS = 300;
export const LATE_STYLE = { opacity: 0, animation: `canvas-late ${MOTION_MS}ms ${EASE} ${LATE_MS}ms forwards` } as const;
/**
 * A placeholder's pulse: plain fills breathing in opacity, under a name of the canvas's own. Not Tailwind's `animate-pulse`,
 * which a host stylesheet can redefine (for example as a light shimmer, white on the dark canvas).
 */
export const PULSE_STYLE = { animation: "canvas-pulse 2s cubic-bezier(0.4, 0, 0.6, 1) infinite" } as const;
/** The same pulse, starting only once the wait has lasted `LATE_MS`: for a placeholder that is drawn at once. */
export const PULSE_LATER_STYLE = { animation: `canvas-pulse 2s cubic-bezier(0.4, 0, 0.6, 1) ${LATE_MS}ms infinite` } as const;
export const LATE_KEYFRAMES = "@keyframes canvas-late{to{opacity:1}}@keyframes canvas-pulse{50%{opacity:.5}}";

/** The chrome's near-black surface, its round bars (toolbar, zoom, switcher) and its panels, and the review bars' deeper shadow. */
export const BAR_SURFACE = "rounded-full bg-[hsl(180_15%_5.5%)] px-2 py-2 shadow-[0px_4px_16px_0px_rgba(0,0,0,0.04),0px_10px_32px_0px_rgba(0,0,0,0.04)]";
export const PANEL_SURFACE = "rounded-2xl bg-[hsl(180_15%_5.5%)] shadow-[0px_4px_16px_0px_rgba(0,0,0,0.04),0px_10px_32px_0px_rgba(0,0,0,0.04)]";
export const REVIEW_SHADOW = "shadow-[0px_4px_16px_0px_rgba(0,0,0,0.18),0px_10px_32px_0px_rgba(0,0,0,0.22)]";
/** Every delete button: the annotation red on a red wash, the only red this tool owns. */
export const DANGER =
  "text-[hsl(0_84.2%_67%)] transition-colors duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-[rgb(44_23_23)] hover:text-[hsl(0_84.2%_72%)]";

/**
 * The keyboard's focus ring, on every control: white at 40 percent, shown only when the keyboard moved the focus
 * (`:focus-visible`), never on a press. One screen pixel at any zoom: a control drawn on the canvas reads the zoom from
 * `--canvas-inv-zoom`, which the chrome outside the canvas does not have, so there it is one pixel. `FOCUS_RING_WIDTH` is its
 * geometry alone, for the one light surface (a boundary card), which draws it in its own dark ink.
 */
export const FOCUS_RING_WIDTH = "outline-none focus-visible:ring-[length:calc(1px*var(--canvas-inv-zoom,1))]";
export const FOCUS_RING = `${FOCUS_RING_WIDTH} focus-visible:ring-white/40`;
/** The same ring on a part of a control marked `group` (a comment pin's disc inside its larger press area). */
export const FOCUS_RING_ON_PART = "group-focus-visible:ring-[length:calc(1px*var(--canvas-inv-zoom,1))] group-focus-visible:ring-white/40";
/**
 * A control under a press: a slightly darker fill while the pointer is down, by darkening whatever the control draws, so the
 * one class serves a quiet control, a selected one and the white Send alike. A change of state, not a motion, so it shows
 * under reduced motion too.
 */
export const PRESSED = "active:brightness-[0.88]";

/** A row in a chrome panel's list (the canvas switcher): a title over a quiet subline. */
export const ROW = `flex items-center gap-2 rounded-xl px-3 py-2.5 text-[0.8125rem] transition-colors ${FOCUS_RING}`;
/** The one quiet type for a row's subline, counts and empty states. */
export const ROW_SUB = "block truncate text-[rgb(97_100_100)]";

/**
 * Returns `[present, open]`: render while `present`, put `open` on `data-open`. Closing flips `open` at once and
 * keeps `present` for one duration; opening mounts at `open=false` and flips it a frame later, because a browser
 * does not transition a property set in the paint the element appeared in.
 */
export function useOpenState(wanted: boolean): [boolean, boolean] {
  const [present, setPresent] = useState(wanted);
  const [open, setOpen] = useState(wanted);
  const frame = useRef<number | null>(null);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    if (timer.current !== null) window.clearTimeout(timer.current);

    if (wanted) {
      setPresent(true);
      /* Two frames, not one. One rAF still lands in the paint that mounts the element in some browsers, and
         the panel then appears at its final opacity with no transition at all. */
      frame.current = requestAnimationFrame(() => {
        frame.current = requestAnimationFrame(() => setOpen(true));
      });
    } else {
      setOpen(false);
      timer.current = window.setTimeout(() => setPresent(false), MOTION_MS);
    }

    return () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
  }, [wanted]);

  return [present, open];
}

/**
 * Closes a menu on a press outside it or on Escape. Opt-in, so the comment draft does not lose its text by accident.
 * `pointerdown` in the capture phase, because the surface's pan captures the pointer before it can bubble here. Escape is taken
 * on the document in the capture phase and goes no further: it closes the menu on top and nothing under it (comment mode, a
 * box), while a menu's own step back (taken earlier, on the window) still comes first.
 */
export function useDismissOnOutside(
  open: boolean,
  ref: { current: HTMLElement | null },
  close: () => void,
) {
  useEffect(() => {
    if (!open) return;
    /* A picture opened large from inside the menu sits above it: presses and Escape there belong to the picture, not the menu. */
    const overPicture = () => document.querySelector("[data-canvas-evidence-large]") !== null;
    const onDown = (event: PointerEvent) => {
      const node = ref.current;
      if (overPicture()) return;
      if (node && event.target instanceof Node && !node.contains(event.target))
        close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (overPicture()) return;
      event.stopPropagation();
      close();
    };
    window.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open, ref, close]);
}

/**
 * One toolbar control, shared so every control has the same height. No padding here: `cn` does not merge
 * Tailwind conflicts, so padding is always the caller's. `whitespace-nowrap` keeps the bar on one row.
 */
export const BAR_ITEM = `inline-flex h-8 shrink-0 items-center gap-2 whitespace-nowrap rounded-full text-[0.8125rem] font-medium transition-colors duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${FOCUS_RING} ${PRESSED}`;
export const BAR_PAD = "px-3.5";
export const BAR_SQUARE = "w-8 justify-center";

/**
 * Four states, four looks: a selected tab is a lifted segment, an unselected tab is quiet type, and an engaged
 * mode and the primary action are both the solid pill, so a tab never reads as an action.
 */
export const BAR_TAB_ON = "bg-[rgb(51_54_54)] text-white";
/**
 * Words, icons and fills on the chrome take solid colors, never white at lowered opacity: where a translucent icon's strokes
 * overlap they draw lighter. Each is what the white it replaced drew over the chrome surface: rgb(182 183 183) for white at
 * 70 percent, the hover fill rgb(31 35 35) for white at 8 percent, the selected fill rgb(51 54 54) for white at 16 percent.
 */
export const BAR_QUIET = "text-[rgb(182_183_183)] hover:bg-[rgb(31_35_35)] hover:text-white";
/** A view tab with nothing to show on the device in view: clearly dimmer than a quiet tab, still pressable, white on hover. */
export const BAR_EMPTY = "text-[rgb(121_124_124)] hover:bg-[rgb(31_35_35)] hover:text-white";
/**
 * `BAR_QUIET_ICON` is `BAR_QUIET` for a control that is only an icon; `ICON_QUIET` goes on an icon beside a `BAR_QUIET` label,
 * in a control marked `group`: white on the control's hover, fading as the control does, and a chevron keeps its own turn.
 */
export const BAR_QUIET_ICON = "text-[rgb(182_183_183)] hover:bg-[rgb(31_35_35)] hover:text-white";
export const ICON_QUIET = "text-[rgb(182_183_183)] group-hover:text-white transition-[color,transform]";
export const BAR_SOLID = "bg-white text-[hsl(180_15%_5.5%)]";
export const REVIEW_QUIET =
  "text-[rgb(223_234_230)] hover:bg-[rgb(77_139_112)] hover:text-white transition-colors";
/** The hairline between zones of a bar. */
export const DIVIDER = <span className="mx-1 h-5 w-px bg-[rgb(46_49_49)]" />;

/**
 * The top of the canvas: two groups, each one surface holding its controls directly, 44 high: 4 of padding around 36-high
 * controls. `TOP_ITEM` is `BAR_ITEM` at that height; `TOP_SQUARE` an icon-only one. Its one divider, between the views and the
 * devices, keeps 8 on either side.
 */
export const TOP_SURFACE = BAR_SURFACE.replace("px-2 py-2", "p-1");
/** The canvas switcher's and the zoom bar's surface: 44 high like the top, around the 32-high controls they hold. */
export const SIDE_SURFACE = BAR_SURFACE.replace("py-2", "py-1.5");
export const TOP_ITEM = BAR_ITEM.replace("h-8", "h-9");
export const TOP_SQUARE = "w-9 justify-center";
export const TOP_DIVIDER = <span aria-hidden className="mx-2 h-5 w-px shrink-0 bg-[rgb(46_49_49)]" data-canvas-divider="" />;
