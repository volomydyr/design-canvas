"use client";

/**
 * design-canvas core: the one hover explanation the canvas has.
 *
 * Fixed pixel type and width, positioned in viewport space from the trigger's measured rect and clamped to the
 * window, so it reads the same in the toolbar, in a panel and over the world at any zoom.
 *
 * Portalled to `document.body`: `position: fixed` does not escape an ancestor with a `transform`, and the canvas
 * world is one, so rendered in place the panel would be positioned and scaled by the zoom.
 *
 * The whole `label`, with the mark inside it, is one hover region.
 */

import { cloneElement, isValidElement, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { FOCUS_RING, MOTION_STYLE, PANEL_MOTION, useOpenState } from "./canvas-motion";
import { IconInfo } from "./icons";
import { hangsBelow } from "./picture-size";

/**
 * The lowest a hint under `rect` may reach: the window's bottom, or the top of the review row or the undo bar where one sits under
 * the trigger, so a hint never hangs over them and opens above instead.
 */
function floorUnder(rect: DOMRect): number {
  return [...document.querySelectorAll("[data-canvas-review-row], [data-canvas-undo]")]
    .map((one) => one.getBoundingClientRect())
    .filter((one) => one.height > 0 && one.top >= rect.bottom)
    .reduce((lowest, one) => Math.min(lowest, one.top), window.innerHeight);
}

/** The panel's own dimensions, in real pixels. Never relative to anything. */
const WIDTH = 300;
/** The room for the words of the compact hint: its widest panel less its padding (`px-3`). */
export const CUT_HINT_TEXT_WIDTH = WIDTH - 24;
/** The classes the compact hint's words are drawn in, to measure them. */
export const CUT_HINT_TEXT = "text-[0.8125rem] font-medium";
/** How far the panel sits from the trigger, and how close it may come to the window edge. */
const GAP = 10;
const MARGIN = 12;
/** How long an interactive panel waits for the pointer to cross from its trigger to it. */
const CROSS_MS = 160;
/** How long a compact hint's new words take to fade in. */
const SWAP_MS = 100;

/**
 * The panel's surface: the hand-off panel's shape and shadow, one step lighter than the stage
 * (`hsl(192 12% 13%)`), because a tooltip floats over the frames while the darker toolbar sits under them.
 */
const PANEL =
  "pointer-events-none fixed z-[200] rounded-2xl bg-[hsl(192_12%_18%)] p-4 shadow-[0px_4px_16px_0px_rgba(0,0,0,0.24),0px_10px_32px_0px_rgba(0,0,0,0.28)]";

/**
 * The compact hint's panel, anchored to an element it does not wrap, so the element keeps its place and its markup in its row:
 * the whole of a name cut short, opened by the caller only while the pointer is on a text that its ellipsis cuts (`isCut`), so
 * a name that fits shows nothing; and where the review row's Next goes, while that is off the view.
 */
export const isCut = (el: HTMLElement | null) => Boolean(el && el.scrollWidth > el.clientWidth + 1);
export function CutTextHint({ anchor, text, open: wanted }: { anchor: HTMLElement | null; text: string; open: boolean }) {
  const panelRef = useRef<HTMLSpanElement | null>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const [present, open] = useOpenState(wanted && at !== null);
  useLayoutEffect(() => {
    /* Kept where it stood while it fades out. */
    if (!wanted) return;
    const panel = panelRef.current;
    if (!anchor || !panel) return;
    const rect = anchor.getBoundingClientRect();
    const size = panel.getBoundingClientRect();
    const left = Math.min(Math.max(MARGIN, rect.left + rect.width / 2 - size.width / 2), window.innerWidth - size.width - MARGIN);
    const top = hangsBelow({ anchorBottom: rect.bottom, height: size.height, gap: GAP, bottom: floorUnder(rect) - MARGIN })
      ? rect.bottom + GAP
      : Math.max(MARGIN, rect.top - GAP - size.height);
    setAt({ left, top });
    /* New words can come with a moved anchor (a row that grew or shrank around it): placed again. */
  }, [wanted, anchor, text]);
  if (!wanted && !present) return null;
  return createPortal(
    <span
      ref={panelRef}
      className={`${PANEL} ${PANEL_MOTION} px-3 py-2`}
      data-open={open}
      data-canvas-cut-hint=""
      style={{ ...MOTION_STYLE, left: at?.left ?? 0, top: at?.top ?? 0, visibility: at ? undefined : "hidden", width: "max-content", maxWidth: WIDTH }}
      role="tooltip"
    >
      <span className="block whitespace-pre-line text-center text-[0.8125rem] font-medium text-white">{text}</span>
    </span>,
    document.body,
  );
}

export function CanvasTooltip({
  label,
  title,
  children,
  mark = 15,
  markClassName = "text-[rgb(182_183_183)]",
  className = "",
  compact = false,
  part,
  interactive = false,
  quiet = false,
}: {
  /** Kept closed while true: a held control under it, whose hint would cover what the hold shows. */
  quiet?: boolean;
  /**
   * A panel holding links: it stays open while the pointer moves from the trigger onto it, and takes presses. Without it the
   * pointer passes through, and leaving the trigger closes it.
   */
  interactive?: boolean;
  /** The visible trigger. Hovering any of it opens the panel, the mark included. */
  label: ReactNode;
  /** The panel's heading. One short noun phrase. Omitted with `compact`, where the body is the whole of it. */
  title?: string;
  /** The panel's body. */
  children: ReactNode;
  /**
   * The mark's size in the pixels of whatever it sits in: 15 for chrome, larger beside a heading drawn in world
   * pixels. `0` for no mark, for a trigger that already looks hoverable, such as a `+4` badge.
   */
  mark?: number;
  /**
   * The mark's color, a solid one: the chrome's quiet icon grey (`BAR_QUIET_ICON`) when omitted, never the label's, which may be
   * white at lowered opacity, which draws lighter where the strokes cross.
   */
  markClassName?: string;
  className?: string;
  /** A short hint for an icon button: body text only, as wide as its words, centred on the trigger, no title. */
  compact?: boolean;
  /** The added part this trigger belongs to (`data-canvas-new`), for the design test. */
  part?: string;
}) {
  const hostRef = useRef<HTMLSpanElement | null>(null);
  const panelRef = useRef<HTMLSpanElement | null>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  /**
   * The pointer drives `hovered`; `useOpenState` keeps the panel `present` for one duration after it goes false,
   * and the position is kept, so the panel fades out where it stood.
   */
  /* Open while the pointer or the focus is on the trigger; losing one of them keeps it open while the other is there. */
  const [pointerIn, setPointerIn] = useState(false);
  const [focusIn, setFocusIn] = useState(false);
  /* An interactive panel: the pointer on it keeps it open, and the step across the gap to it is given a moment. */
  const [panelIn, setPanelIn] = useState(false);
  const leaving = useRef<number | null>(null);
  const stopLeaving = () => {
    if (leaving.current !== null) window.clearTimeout(leaving.current);
    leaving.current = null;
  };
  useEffect(() => stopLeaving, []);
  const leaveTrigger = () => {
    if (!interactive) return setPointerIn(false);
    stopLeaving();
    leaving.current = window.setTimeout(() => setPointerIn(false), CROSS_MS);
  };
  const hovered = !quiet && (pointerIn || focusIn || panelIn);
  /* What the hint said while it was open: kept while it fades out, so words the trigger resets on leaving never flash. */
  const said = useRef<ReactNode>(children);
  if (hovered) said.current = children;
  const body = hovered ? children : said.current;
  const [present, open] = useOpenState(hovered && at !== null);
  /**
   * A compact hint whose words change while it shows: the new words come in at once with a short fade-in, nothing fades out
   * first.
   */
  const words = compact && typeof body === "string" ? body : null;
  const [fresh, setFresh] = useState(false);
  const lastWords = useRef(words);
  useEffect(() => {
    if (words === lastWords.current) return;
    lastWords.current = words;
    if (!present) return;
    setFresh(true);
    const frame = window.requestAnimationFrame(() => setFresh(false));
    return () => window.cancelAnimationFrame(frame);
  }, [words, present]);

  /**
   * Placed from the real panel, hidden until then: `GAP` from the trigger, below when there is room, else above,
   * right-aligned (a compact one centred), and clamped to the window. `getBoundingClientRect` already includes the
   * canvas transform, so a trigger in the world reports where it is on screen.
   */
  const place = useCallback(() => {
    const node = hostRef.current;
    const panel = panelRef.current;
    if (!node || !panel) return;
    const rect = node.getBoundingClientRect();
    const size = panel.getBoundingClientRect();
    const wantLeft = compact ? rect.left + rect.width / 2 - size.width / 2 : rect.right - size.width;
    const left = Math.min(Math.max(MARGIN, wantLeft), window.innerWidth - size.width - MARGIN);
    const top = hangsBelow({ anchorBottom: rect.bottom, height: size.height, gap: GAP, bottom: floorUnder(rect) - MARGIN })
      ? rect.bottom + GAP
      : Math.max(MARGIN, rect.top - GAP - size.height);
    setAt((was) => (was && Math.abs(was.left - left) <= 0.5 && Math.abs(was.top - top) <= 0.5 ? was : { left, top }));
  }, [compact]);
  /* Once per hover, before the first paint. */
  useLayoutEffect(() => {
    if (hovered && !at) place();
  }, [hovered, at, place]);
  /* A window resize moves the trigger under an open panel. */
  useEffect(() => {
    if (!hovered) return;
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [hovered, place]);
  /**
   * Opens a closed hint: placed from scratch, then shown. Focus and re-entry also call it, and a press on the trigger brings
   * both (the press focuses the button; a swapped icon under the pointer re-enters it; a copy fallback takes the focus away
   * and back), so an open hint is only kept open: resetting it would close and reopen it, with its fade, on every press.
   */
  const show = (by: "pointer" | "focus") => {
    if (!hovered) setAt(null);
    (by === "pointer" ? setPointerIn : setFocusIn)(true);
  };

  /**
   * A trigger that is itself a control (a button or a link) is the one tab stop: the wrapper takes no focus, the hint opens while
   * the control has the keyboard's focus, and the hint's words reach the control as its description, unless its name already
   * says them. A trigger that is not a control (words, a badge, an icon) is focused on the wrapper, which then draws the ring.
   */
  const descriptionId = useId();
  const control = isValidElement(label) && (label.type === "button" || label.type === "a") ? (label as ReactElement<Record<string, unknown>>) : null;
  const hintWords = [title, typeof children === "string" ? children : null].filter(Boolean).join(". ");
  const named = typeof control?.props["aria-label"] === "string" && (control.props["aria-label"] as string).includes(hintWords);
  const described = Boolean(control && hintWords && !named);
  const trigger = described && control
    ? cloneElement(control, { "aria-describedby": [control.props["aria-describedby"], descriptionId].filter(Boolean).join(" ") })
    : label;

  return (
    <span
      ref={hostRef}
      /* `data-canvas-chrome` keeps the pan surface's pointer capture off the trigger. See trap 18. */
      data-canvas-chrome=""
      data-canvas-new={part}
      className={`relative inline-flex items-center gap-1.5 align-middle ${control ? "" : `focus-visible:rounded-full ${FOCUS_RING}`} ${className}`}
      tabIndex={control ? undefined : 0}
      role={control ? undefined : "note"}
      aria-label={control ? undefined : (title ?? (typeof children === "string" ? children : undefined))}
      onPointerEnter={() => {
        stopLeaving();
        show("pointer");
      }}
      onPointerLeave={leaveTrigger}
      /* Only keyboard focus holds the hint open: a click focuses the button too, and the hint must still close when the pointer
         leaves. */
      onFocus={(event) => {
        if ((event.target as HTMLElement).matches?.(":focus-visible")) show("focus");
      }}
      onBlur={() => setFocusIn(false)}
      /* Escape closes an open hint where the focus is, as leaving closes it for the pointer. */
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !hovered) return;
        /* Taken here: the layer under the hint keeps its own Escape for the next press. */
        event.preventDefault();
        event.stopPropagation();
        setFocusIn(false);
        setPointerIn(false);
        setPanelIn(false);
      }}
    >
      {trigger}
      {described ? (
        <span id={descriptionId} hidden>
          {hintWords}
        </span>
      ) : null}
      {mark > 0 ? <IconInfo size={mark} className={markClassName} /> : null}
      {hovered || present
        ? createPortal(
            <span
              ref={panelRef}
              className={`${interactive ? PANEL.replace("pointer-events-none", "pointer-events-auto") : PANEL} ${PANEL_MOTION}${compact ? " px-3 py-2" : ""}`}
              data-open={open}
              style={{
                ...MOTION_STYLE,
                left: at?.left ?? 0,
                top: at?.top ?? 0,
                visibility: at ? undefined : "hidden",
                ...(compact ? { width: "max-content", maxWidth: WIDTH } : { width: WIDTH }),
              }}
              /* The pointer passes through a hint, so leaving the trigger closes it and it never takes a click; an interactive
                 panel holds the pointer instead, and the pan surface leaves it alone. */
              role="tooltip"
              {...(interactive
                ? {
                    "data-canvas-chrome": "",
                    onPointerEnter: () => {
                      stopLeaving();
                      setPanelIn(true);
                    },
                    onPointerLeave: () => setPanelIn(false),
                  }
                : {})}
            >
              {compact ? (
                <span className="grid text-[0.8125rem] font-medium text-white">
                  <span
                    className="col-start-1 row-start-1 text-center"
                    style={words === null ? undefined : { opacity: fresh ? 0 : 1, transition: fresh ? "none" : `opacity ${SWAP_MS}ms ease-out` }}
                  >
                    {body}
                  </span>
                </span>
              ) : (
                <>
                  <span className="block text-[0.8125rem] font-semibold text-white">
                    {title}
                  </span>
                  <span className="mt-1.5 block text-[0.75rem] leading-relaxed text-[rgb(171_173_174)]">
                    {body}
                  </span>
                </>
              )}
            </span>,
            document.body,
          )
        : null}
    </span>
  );
}
