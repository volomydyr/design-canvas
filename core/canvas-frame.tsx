"use client";

/**
 * design-canvas core: one screen on the canvas, the captured picture of a real route and the comments drawn on it.
 *
 * A picture rather than the live page, so dozens of frames pan and zoom smoothly; `capture.mjs` proves at capture
 * time what the frame claims, and the manifest carries it. A comment is a rectangle drawn on the picture, and the
 * agent gets the screenshot with that outline burned in.
 */

import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

/* Relative imports only, nothing from the host project, so a frame's chrome looks the same in every repo. */
import { FOCUS_RING, MOTION_STYLE, PULSE_LATER_STYLE } from "./canvas-motion";
import { drawsSmall } from "./picture-size";
import { cn } from "./cn";
import { Findable } from "./canvas-search";
import { ClaimLook, CommentLayer, type CommentPicture, type FramePin, type NewRegionComment, NOTE_LOOK } from "./canvas-comments";
import { HOLD_LABEL, HoldPlace, useHoldBefore, type HoldBefore } from "./canvas-hold";
import { reviewable } from "./comments-client";
import { CanvasTooltip, CutTextHint, isCut } from "./canvas-tooltip";
import {
  IconClose,
  IconDislike,
  IconLike,
  IconDevice,
  IconBefore,
  IconExpand,
  IconInfo,
  IconLeft,
  IconOpenExternal,
  IconRight,
  IconToday,
} from "./icons";
import {
  REMARK_OFFSET,
  remarkTiles,
  STICKY_FONT,
  STICKY_LINE,
  STICKY_TOP,
  STICKY_W,
  TILE_LABEL,
} from "./remarks-layout";
import type {
  CanvasDevice,
  CanvasEvidence,
  CanvasScreen,
  CanvasShot,
} from "./types";
import { DEVICE_NAME, openHint, openHref } from "./types";
import { shotFailed } from "./frame-status";

export type { FramePin, NewRegionComment } from "./canvas-comments";

/**
 * A phone or a tablet frame's Open: the page in a window of that device's screen size (`size`, the frame's viewport), as the
 * device shows it, instead of a desktop tab. A click with a modifier key (a new tab, a new window, a download), a click another
 * handler took, and every desktop frame keep what the link does by itself.
 */
function openAtDeviceSize(event: ReactMouseEvent<HTMLAnchorElement>, device: CanvasDevice, size?: { w: number; h: number }) {
  if (device === "desktop" || !size?.w || !size?.h) return;
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  window.open(event.currentTarget.href, "_blank", `popup,noopener,noreferrer,width=${Math.round(size.w)},height=${Math.round(size.h)}`);
}

/** How long a frame takes to fade in when the canvas first shows it (its entrance, after its own delay). */
const ENTRANCE_MS = 260;
/**
 * The type scale, in world pixels, so labels zoom with the canvas like the frames. Three steps far enough apart to
 * tell at a glance: the name, what it is for, the developer's line. The group title sits above, in canvas-view.tsx.
 */
const NAME_SIZE = 42;
/** A phone frame's name: a little smaller, so it fits inside the narrow picture it heads. */
const PHONE_NAME_SIZE = 34;
/** A verdict button's circle, in ems of the frame's name; its glyph is one em. `PHONE_VERDICT_LINE` in graph-layout.ts follows it. */
const VERDICT_BOX = 1.7;
/**
 * Remark colors, one meaning each. Yellow is the sticky-note paper. Orange is where to look: every highlight and the
 * line from a note to its target. Red is kept for comments.
 */
const STICKY_PAPER = "#ffe766";
const ANNOTATE = "#f76707";
const NOTE_SIZE = 28;
const META_SIZE = 23;
/** The open button under a frame: fixed, so it is the same target in the same place on every frame. */
const BUTTON_W = 116;
const BUTTON_H = 52;

/** Space between the caption and the frame, and under the frame. */
const CAPTION_GAP = 26;
const FOOT_GAP = 20;

/**
 * The frame's edge, as a shadow rather than a border: a border on a scaled element rounds differently from the
 * picture inside it and leaves a seam. Two rings: a light hairline for dark screens, a soft shadow for light ones.
 */
const RING = 3;
/* A literal red rather than the host's `--destructive`, so an annotation stays red and findable on any design. */
export const RED = "hsl(0 84.2% 60.2%)";
const FRAME_EDGE = `0 0 0 ${RING}px var(--canvas-frame-line, hsl(0 0% 100% / 0.14)), var(--canvas-frame-shadow, 0 ${RING * 8}px ${RING * 22}px hsl(0 0% 0% / 0.55))`;
/**
 * Every status edge, one shape: a line in the status's color with a gap of the canvas ground between it and the picture,
 * so it reads on light screenshots too, held at a few screen pixels at any zoom so it shows when the canvas is fitted.
 * Blue for a screen not seen before, orange for a seen screen whose picture changed since, red for one that is not what it
 * claims. The element must carry
 * `data-canvas-zoom-vars`, which is how it reads the zoom.
 */
export const statusLine = (color: string) =>
  `0 0 0 calc(2px * var(--canvas-inv-zoom, 1)) var(--canvas-stage, hsl(192 12% 13%)), 0 0 0 calc(4px * var(--canvas-inv-zoom, 1)) ${color}`;
/** The new and changed status lines, shared with the Design System's cards (system-world.tsx), which cast no shadow. */
export const NEW_EDGE = statusLine("hsl(206 92% 66% / 0.95)");
export const CHANGED_EDGE = statusLine("hsl(32 100% 62% / 0.95)");
/** A frame's status edge: the line, and the soft shadow every frame casts. */
const statusEdge = (line: string) => `${line}, var(--canvas-frame-shadow, 0 ${RING * 8}px ${RING * 22}px hsl(0 0% 0% / 0.55))`;
const FAILED_EDGE = statusEdge(statusLine(RED));

/** The pills under a frame (file badges, the failure pill), and the file badge's own look. */
const PILL = { fontSize: META_SIZE, lineHeight: 1.5, padding: "6px 14px" } as const;
const BADGE = "shrink-0 rounded-full bg-[rgb(63_69_70)] [.canvas-explore_&]:bg-[rgb(49_55_57)] font-mono text-[rgb(179_181_181)] [.canvas-explore_&]:text-[rgb(171_173_174)]";
/** The round icon buttons under a frame (the original version, the other device), outlined at rest. */
export const ROUND = `inline-flex shrink-0 items-center justify-center rounded-full font-medium transition-colors duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${FOCUS_RING}`;
export const OUTLINED = "text-white ring-1 ring-[rgb(92_96_96)] [.canvas-explore_&]:ring-[rgb(80_83_83)] hover:bg-[rgb(71_75_75)] [.canvas-explore_&]:hover:bg-[rgb(58_62_62)]";
const ROUND_SIZE = { height: BUTTON_H, width: BUTTON_H, lineHeight: 1 } as const;
/**
 * What a frame linked to no original screen (no `redesigns`, or `null`) shows while its switch is pressed: in place of a picture,
 * this title over this body, in the empty-tab look, with Add Original under it where the canvas offers it (`addOriginal`).
 */
export const NO_ORIGINAL_TITLE = "No original version";
export const NO_ORIGINAL = "If this screen existed before your changes, how it looked shows up here";
/** Below this frame width (world units) the no-original note keeps a narrower margin, so its buttons fit a phone frame. */
const NARROW_NOTE_W = 640;
const NARROW_NOTE_PAD = 24;
/** The note's and the foot's own sizes, in world units, which Add Original under the note is drawn at. */
export const NO_ORIGINAL_SIZES = { note: NOTE_SIZE, meta: META_SIZE, button: BUTTON_H } as const;

/**
 * How many badges fit under a frame, by arithmetic rather than measurement, so dragging causes no reflow: the
 * badges are monospace, so a width is characters times size times ratio, plus padding. The rest go to a `+N` badge.
 */
const MONO_RATIO = 0.6;
const SANS_RATIO = 0.55;
/** 14px each side, from the badge's own padding. */
const BADGE_PAD = 28;
/** The gap between everything in the caption row, from the row's own `gap`. */
const CAPTION_GAP_X = 12;
const monoBadgeW = (text: string) =>
  Math.round(text.length * META_SIZE * MONO_RATIO) + BADGE_PAD;
const sansBadgeW = (text: string) =>
  Math.round(text.length * META_SIZE * SANS_RATIO) + BADGE_PAD;

/** The failure pill's words, and its width in the row. */
const FAILED_WORDS = "Not what it claims";

/** How the row under a frame fits its width: each item's form, and the parts chips that fit. See `fitFoot`. */
export type FootFit<T> = {
  open: "words" | "icon";
  failed: "pill" | "icon" | null;
  twins: "each" | "one";
  parts: { shown: T[]; hidden: T[]; plus: boolean };
  /** Narrower than the row's every item in its smallest form: it goes on in lines under the frame, never past its edge. */
  wrap: boolean;
  /** The row's reckoned width. */
  width: number;
};

/**
 * One fitting rule for the whole row under a frame, reckoned from widths so nothing reflows while the canvas moves. The row is, in
 * this order: the original switch (`clock`), hold to see before (`hold`), Open, the other devices' icons (`twins`), the failure pill
 * (`failed`), the parts chips. Until it fits `room` (the frame's width), it gives way in a fixed order: the chips (to `+N`, then
 * gone), then Open becomes its icon, then the failure pill becomes an icon with its words in the hint, then the devices' icons
 * become one button offering them. A frame narrower still keeps every item in its smallest form and goes on in lines under the
 * frame: an action is never dropped, never scaled, and never past the frame's edge.
 */
export function fitFoot<T extends { name: string }>({
  room,
  clock,
  hold,
  twins,
  failed,
  parts = [],
}: {
  room: number;
  clock: boolean;
  hold: boolean;
  twins: number;
  failed: boolean;
  parts?: readonly T[];
}): FootFit<T> {
  const widthOf = (items: number[]) => items.reduce((sum, one) => sum + one, 0) + Math.max(0, items.length - 1) * CAPTION_GAP_X;
  const itemsOf = (open: "words" | "icon", fail: "pill" | "icon", many: "each" | "one") => [
    ...(clock ? [BUTTON_H] : []),
    ...(hold ? [BUTTON_H] : []),
    open === "words" ? BUTTON_W : BUTTON_H,
    ...(many === "each" ? Array.from({ length: twins }, () => BUTTON_H) : twins > 0 ? [BUTTON_H] : []),
    ...(failed ? [fail === "pill" ? sansBadgeW(FAILED_WORDS) : BUTTON_H] : []),
  ];
  const none = { shown: [] as T[], hidden: [] as T[], plus: false };
  const steps: Array<["words" | "icon", "pill" | "icon", "each" | "one"]> = [
    ["words", "pill", "each"],
    ["icon", "pill", "each"],
    ["icon", "icon", "each"],
    ["icon", "icon", "one"],
  ];
  for (const [index, [open, fail, many]] of steps.entries()) {
    const fixed = widthOf(itemsOf(open, fail, many));
    if (fixed > room) continue;
    const base = { open, failed: failed ? fail : null, twins: many, wrap: false } as const;
    /* Only the full row keeps its chips: they are the first to give way. */
    if (index > 0 || parts.length === 0) return { ...base, parts: { ...none, hidden: index > 0 ? [...parts] : [] }, width: fixed };
    for (let k = parts.length; k >= 0; k -= 1) {
      const shown = parts.slice(0, k);
      const hidden = parts.length - k;
      const chips = shown.reduce((sum, one) => sum + CAPTION_GAP_X + monoBadgeW(one.name), 0) + (hidden > 0 ? CAPTION_GAP_X + monoBadgeW(`+${hidden}`) : 0);
      if (fixed + chips <= room) return { ...base, parts: { shown, hidden: parts.slice(k), plus: hidden > 0 }, width: fixed + chips };
    }
    return { ...base, parts: { ...none, hidden: [...parts] }, width: fixed };
  }
  return { open: "icon", failed: failed ? "icon" : null, twins: "one", parts: { ...none, hidden: [...parts] }, wrap: true, width: widthOf(itemsOf("icon", "icon", "one")) };
}

/**
 * Hold to see before's button: the original switch's round outlined button, its hover, and while held the switch's look when it
 * is on. Its name is the canvas's hint (closed while held) and its accessible name. Used by frames and Design System cards alike.
 */
export function HoldBeforeButton({ hold }: { hold: HoldBefore }) {
  const place = useContext(HoldPlace);
  /* In review mode, in the strip under the item's box: the box's outlined pill, its words on it, held as it is hovered. */
  if (place)
    return createPortal(
      <>
        <ClaimLook which="hold" />
        <button {...hold.button} aria-label={undefined} data-canvas-hold-shown="" className={cn(NOTE_LOOK, hold.held && "bg-[rgb(42_46_46)]")} style={{ touchAction: "none" }}>
          <IconBefore size={16} />
          {HOLD_TO_SEE_BEFORE}
        </button>
      </>,
      place,
    );
  return (
    <CanvasTooltip
      mark={0}
      compact
      part="hold-before"
      quiet={hold.hintQuiet}
      label={
        <button
          {...hold.button}
          data-canvas-hold-shown=""
          className={cn(ROUND, hold.held ? "bg-white text-[hsl(180_15%_5.5%)] hover:bg-[rgb(223_224_225)] [.canvas-explore_&]:hover:bg-[rgb(221_222_222)]" : OUTLINED)}
          style={{ ...ROUND_SIZE, touchAction: "none" }}
        >
          <IconBefore size={META_SIZE + 2} />
        </button>
      }
    >
      {HOLD_LABEL}
    </CanvasTooltip>
  );
}

/** Hold to see before's words where they show on its button (review mode's strip). */
export const HOLD_TO_SEE_BEFORE = "Hold to See Before";

/** The row under a frame, in world units, for a Design System card's own row under it: the gap below the picture and a button. */
export const FOOT_ROW = { gap: FOOT_GAP, button: BUTTON_H } as const;

/** Where an evidence screenshot is served: the shots route, which only serves files a declaration names. */
function evidenceSrc(canvas: string, file: string): string {
  return `/api/design-canvas/shots?canvas=${encodeURIComponent(canvas)}&evidence=${encodeURIComponent(file)}`;
}

/** The part of a screenshot that matters, outlined in the annotation orange. Boxes are fractions of the picture. */
function EvidenceMarks({ marks, stroke }: { marks?: CanvasEvidence["marks"]; stroke: number }) {
  if (!marks || marks.length === 0) return null;
  return (
    <>
      {marks.map((box, index) => (
        <span
          key={index}
          className="pointer-events-none absolute"
          style={{
            left: `${box.x * 100}%`,
            top: `${box.y * 100}%`,
            width: `${box.w * 100}%`,
            height: `${box.h * 100}%`,
            border: `${stroke}px solid ${ANNOTATE}`,
            borderRadius: 8,
            boxShadow: `0 0 0 ${Math.max(2, stroke / 2)}px hsl(0 0% 100% / 0.7)`,
          }}
          aria-hidden
        />
      ))}
    </>
  );
}

/**
 * One screenshot opened large. Portalled to the body, since a fixed overlay inside the transformed world would pan
 * and scale with it; it stops presses and wheels at its root because React still bubbles them to the pan surface.
 * Escape or a press outside closes it; the arrows step through the frame's other screenshots. An item with its own `src` is a
 * picture from elsewhere on the canvas (a screen a Design System part is drawn on).
 */
export function EvidenceLarge({
  canvas,
  items,
  at,
  onAt,
  onClose,
  counted,
  actions,
}: {
  canvas: string;
  items: Array<CanvasEvidence & { src?: string }>;
  /** Buttons for the picture shown, under it (a comment's picture being written with offers Remove). */
  actions?: ReactNode;
  at: number;
  onAt: (index: number) => void;
  onClose: () => void;
  /**
   * What the pictures are of, said once above them with where you are in them ("Button · 1 of 3"), and nothing under the
   * picture: the outlines say the rest. Without it, the screenshot's name, source and caption are under it.
   */
  counted?: string;
}) {
  const item = items[at];
  const step = useCallback(
    (by: number) => onAt((at + by + items.length) % items.length),
    [at, items.length, onAt],
  );
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      else if (event.key === "ArrowRight" && items.length > 1) step(1);
      else if (event.key === "ArrowLeft" && items.length > 1) step(-1);
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [items.length, onClose, step]);
  if (typeof document === "undefined") return null;
  const stop = (event: { stopPropagation: () => void }) => event.stopPropagation();
  const round = `grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[rgb(31_35_35)] text-white transition-colors duration-[220ms] hover:bg-[rgb(58_62_62)] ${FOCUS_RING}`;
  return createPortal(
    <div
      className="fixed inset-0 flex flex-col items-center justify-center gap-4 bg-[hsl(180_15%_4%_/_0.9)] p-8"
      style={{ zIndex: 2147483000 }}
      role="dialog"
      aria-modal="true"
      aria-label={`${item.name}, opened large`}
      onPointerDown={stop}
      onWheel={stop}
      onClick={(event) => {
        event.stopPropagation();
        if (event.target === event.currentTarget) onClose();
      }}
      data-canvas-evidence-large={item.file}
    >
      {/* Counted, it is the viewer of "Where it's used" (the Design System's and the Cleanup tab's): its close, count line and
          picture row are that part's look. The backdrop is not, since everything behind it shows through. */}
      <button
        type="button"
        onClick={onClose}
        aria-label="Close"
        className={cn(round, "absolute right-6 top-6")}
        data-canvas-new={counted ? "part-uses" : undefined}
      >
        <IconClose size={20} />
      </button>
      {counted ? (
        /* One line: long words are cut with an ellipsis, the count always shows, and the full words are the heading's title. */
        <div className="flex max-w-[min(56rem,100%)] text-[0.9375rem] font-medium text-[rgb(182_183_183)]" title={counted} data-canvas-evidence-count="" data-canvas-new="part-uses">
          <span className="min-w-0 truncate">{counted}</span>
          <span className="shrink-0 whitespace-pre">{` · ${at + 1} of ${items.length}`}</span>
        </div>
      ) : null}
      <div className="flex max-w-full items-center gap-4" data-canvas-new={counted ? "part-uses" : undefined}>
        {items.length > 1 ? (
          <button type="button" onClick={() => step(-1)} aria-label="Previous" className={round}>
            <IconLeft size={20} />
          </button>
        ) : null}
        {/* Square: a picture is never rounded, which would cut into it. */}
        <div className="relative inline-block overflow-hidden bg-white leading-[0]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={item.src ?? evidenceSrc(canvas, item.file)}
            alt={item.caption ?? item.name}
            draggable={false}
            className="block select-none"
            /* Fitted to the window, up as well as down, in exact pixels rather than object-fit so the marks stay on
               the part they outline. */
            style={(() => {
              const fit = Math.min(
                (window.innerWidth * 0.84) / item.w,
                (window.innerHeight * 0.72) / item.h,
                2.5,
              );
              return { width: Math.round(item.w * fit), height: Math.round(item.h * fit) };
            })()}
          />
          <EvidenceMarks marks={item.marks} stroke={4} />
        </div>
        {items.length > 1 ? (
          <button type="button" onClick={() => step(1)} aria-label="Next" className={round}>
            <IconRight size={20} />
          </button>
        ) : null}
      </div>
      {actions}
      {counted ? null : (
        <div className="max-w-[72ch] text-center text-white">
          <div className="text-[1.25rem] font-semibold">{item.name}</div>
          {item.source ? <div className="mt-1 text-[0.875rem] text-[rgb(158_159_159)]">{item.source}</div> : null}
          {item.caption ? <div className="mt-2 text-[1rem] leading-relaxed text-[rgb(219_219_219)]">{item.caption}</div> : null}
        </div>
      )}
    </div>,
    document.body,
  );
}

/**
 * Like and dislike, as icons beside a name: an exploration option's, and a cleanup item's. Pressing the one already given
 * clears it. `size` is the name's type size, which the circle and the glyph follow.
 */
export function VerdictButtons({
  verdict,
  onVerdict,
  size,
  className,
  style,
}: {
  verdict: "like" | "dislike" | null;
  onVerdict: (value: "like" | "dislike" | null) => void;
  size: number;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <span className={cn("flex shrink-0 items-center", className)} style={{ gap: 4, ...style }}>
      {(["like", "dislike"] as const).map((value) => {
        const on = verdict === value;
        const Glyph = value === "like" ? IconLike : IconDislike;
        return (
          <button
            key={value}
            type="button"
            onClick={() => onVerdict(on ? null : value)}
            /* Without this the pan surface captures the pointer on pointerdown and the click never fires. */
            onPointerDown={(event) => event.stopPropagation()}
            aria-pressed={on}
            aria-label={value === "like" ? "Like" : "Dislike"}
            title={value === "like" ? "Like" : "Dislike"}
            data-canvas-verdict={value}
            className={cn(
              "inline-flex shrink-0 items-center justify-center rounded-full transition-colors duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)]",
              FOCUS_RING,
              /**
               * At rest no circle, just the glyph in its own color; on hover the circle appears; once given it
               * stays solid. The alpha goes inside `hsl()`: Tailwind drops a slash opacity on an arbitrary value.
               */
              value === "like" &&
                (on
                  ? "bg-[hsl(152_58%_42%)] text-white hover:bg-[hsl(152_58%_33%)]"
                  : "text-[hsl(152_58%_72%)] hover:bg-[rgb(34_76_60)] hover:text-[hsl(152_58%_82%)]"),
              value === "dislike" &&
                (on
                  ? "bg-[hsl(0_84.2%_58%)] text-white hover:bg-[hsl(0_84.2%_47%)]"
                  : "text-[hsl(0_84.2%_80%)] hover:bg-[rgb(88_45_46)] hover:text-[hsl(0_84.2%_88%)]"),
            )}
            style={{ width: size * VERDICT_BOX, height: size * VERDICT_BOX }}
          >
            <Glyph size={Math.round(size)} />
          </button>
        );
      })}
    </span>
  );
}

export function CanvasFrame({
  canvas,
  screen,
  name,
  groupId,
  shot,
  manifestLoaded,
  scale,
  viewport,
  pins,
  nextNumber,
  showTitle,
  explore,
  verdict,
  onVerdict,
  commenting,
  onSave,
  onDeletePin,
  onEditPin,
  onFeedback,
  openPin,
  onOpenPin,
  twins = [],
  today,
  chromeW,
  revealed = true,
  entranceDelay = 0,
  isNew = false,
  isChanged = false,
  zoomStep = 1,
  parts = null,
  addOriginal,
}: {
  /**
   * Under the note of a frame with no original, in place of its body: the note and its Add Original button (`FrameRequest`).
   * Absent draws the note alone.
   */
  addOriginal?: ReactNode;
  /**
   * The Design System parts this screen draws, as measured on its picture, most used first: its chips, each opening that
   * part's card. Only parts: a file or page name helps no one. Absent or empty draws no chips.
   */
  parts?: { items: Array<{ id: string; name: string }>; open: (id: string) => void } | null;
  /** Which canvas this frame belongs to; sent with every picture request so the route never guesses between canvases. */
  canvas: string;
  /** The same screen on each other device, in the switch's order, shown by moving the canvas. Empty draws no control. */
  twins?: Array<{ device: CanvasDevice; go: () => void }>;
  /** The screen this frame redesigns (its `redesigns`) and its shot, shown in place, on every tab. Absent, a press shows that there is no original version. */
  today?: { screen: CanvasScreen; shot: CanvasShot | null };
  /** Caption and foot width in world units (`chromeWidth` in graph-layout.ts). */
  chromeW?: number;
  /** Whether the world has been placed; the frame is invisible until then. Defaults to true outside a surface. */
  revealed?: boolean;
  /** Milliseconds this frame waits before arriving, so a flow composes itself in its own order. */
  entranceDelay?: number;
  /** A screen the reviewer has not seen before: its edge turns blue. */
  isNew?: boolean;
  /** The reviewer had seen this frame and its picture changed since: the changed-screens queue. */
  isChanged?: boolean;
  /** The canvas zoom rounded up to a power of two (`zoomStep` in picture-size.ts): picks the full picture or its small copy. */
  zoomStep?: number;
  screen: CanvasScreen;
  /** The frame's name as the canvas builds it (core/frame-name.ts); absent, its label. */
  name?: string;
  /** What was captured for this screen, or null when it has never been captured. */
  shot: CanvasShot | null;
  /** Whether the manifest has arrived: until then every frame is a skeleton, never "Not captured yet". */
  manifestLoaded: boolean;
  /** How much of real size the picture is drawn at on the canvas. */
  scale: number;
  /** The size of the screen this frame shows (`viewportFor`): what it is drawn at before its picture arrives. */
  viewport?: { w: number; h: number };
  /** The group this frame is drawn in, so its pins and its new comments are its own. */
  groupId: string;
  pins: FramePin[];
  /** The number the next comment anywhere on the canvas will carry, burned into its picture. */
  nextNumber: number;
  /** Name the frame above it: on when grouped, off in a flow, where the arrows explain the screens. */
  showTitle: boolean;
  /**
   * Present only on the Exploration tab, with the frame's place there: its 1-based option number. The screen's own
   * remarks (`evidence`, `sticky`, `marks`) are drawn only there too.
   */
  explore?: { option?: number };
  /** This option's standing, or null. Only meaningful with `onVerdict`. */
  verdict?: "like" | "dislike" | null;
  /** Present only in an exploration: without it the two buttons are not drawn at all. */
  onVerdict?: (value: "like" | "dislike" | null) => void;
  /** Comment mode is on: a drag on this frame draws an outline instead of panning the canvas. */
  commenting: boolean;
  onSave: (comment: NewRegionComment) => Promise<void>;
  /** `stay` keeps the view where it is; without it, approving a comment moves on to the next one. */
  onDeletePin: (id: string, stay?: boolean) => void;
  /** Rewrite a comment's words in place, from its own pin. Region and picture untouched. */
  onEditPin: (id: string, note: string) => Promise<void>;
  /** Another round on an answered comment: new words and a picture cut from the current shot; reopens the comment. */
  onFeedback: (id: string, note: string, image: string, shotHash: string) => Promise<void>;
  /** Owned by the canvas, so the review queue can open a pin from outside. */
  openPin: string | null;
  onOpenPin: (id: string | null) => void;
}) {
  /* A section per option already names the option in its heading, so its frames carry no number of their own. */
  const optionNumber = screen.byOption ? undefined : explore?.option;
  const evidence = explore ? screen.evidence : undefined;
  const { sticky, marks, stickyOn } = explore ? screen : ({} as Partial<CanvasScreen>);
  const imageRef = useRef<HTMLImageElement | null>(null);
  /** Whether the picture has arrived. The effect on `src` reads `complete`, since a cached image may never fire `onLoad`. */
  const [loaded, setLoaded] = useState(false);
  /**
   * Until when the frame itself is still fading in (its entrance, `revealed`): a picture that arrives before then, or while the
   * frame is not shown yet, lands with the frame rather than fading in on its own (`landsQuietly`).
   */
  const enteringUntil = useRef(Number.POSITIVE_INFINITY);
  useEffect(() => {
    if (revealed && enteringUntil.current === Number.POSITIVE_INFINITY) enteringUntil.current = performance.now() + entranceDelay + ENTRANCE_MS;
  }, [revealed, entranceDelay]);
  const [landsQuietly, setLandsQuietly] = useState(false);

  /* A phone frame's caption and foot stay inside its narrow picture: a smaller name that truncates (the whole of it on hover;
     on an exploration's frames it wraps to a second line instead),
     the verdicts on a line of their own under it, and no file badges. */
  const phone = (screen.device ?? "desktop") === "phone";
  const nameSize = phone ? PHONE_NAME_SIZE : NAME_SIZE;
  /** A phone frame's name is a row of its own. */
  const nameLine = (children: ReactNode) =>
    phone ? (
      <span className="flex w-full min-w-0 items-center" style={{ gap: 12 }}>
        {children}
      </span>
    ) : (
      children
    );
  /* Until its picture arrives, a frame is the size of its own device's screen, the size the layout keeps for it. */
  const w = Math.round((shot?.w ?? viewport?.w ?? 1440) * scale);
  const h = Math.round((shot?.h ?? viewport?.h ?? 900) * scale);
  /* A declared-animated screen records `stable: false` by design; only a real failure gets the red pill. A failed frame is left
     off the canvas before it gets here (`withoutFailed`); this mark remains for any other page that draws one. */
  const failed = shotFailed(shot, screen);
  const missing = (shot?.claims ?? [])
    .filter((claim) => !claim.met)
    .map((claim) => claim.claim);
  /**
   * What a comment is drawn on: the full capture, whichever copy the frame is drawing. The pictures are served same-origin so
   * the canvas is not tainted and `toDataURL` works.
   */
  const commentPicture = useMemo<CommentPicture | null>(
    () =>
      shot
        ? {
            w: shot.w,
            h: shot.h,
            hash: shot.hash,
            draw: async (ctx) => {
              let image = imageRef.current;
              if (!image) return false;
              if (image.src.endsWith("&size=small")) {
                const full = new Image();
                full.src = image.src.slice(0, -"&size=small".length);
                try {
                  await full.decode();
                  image = full;
                } catch {
                  /* Drawn from the copy on screen rather than not at all. */
                }
              }
              ctx.drawImage(image, 0, 0, shot.w, shot.h);
              return true;
            },
          }
        : null,
    [shot],
  );

  /** The switch to today: while flipped, everything below reads `pictured` rather than `shot`. */
  const [showingToday, setShowingToday] = useState(false);
  /** The name above the picture, and whether its whole is showing in the hint because its ellipsis cuts it. */
  const nameRef = useRef<HTMLSpanElement | null>(null);
  const [nameHint, setNameHint] = useState(false);
  /** Which evidence tile is open large, or null. See `EvidenceLarge`. */
  const [openEvidence, setOpenEvidence] = useState<number | null>(null);
  /* Pressed: a linked frame shows the original screen (`flipped`), a frame linked to none shows that it has none (`noOriginal`). */
  const flipped = showingToday && today ? today : null;
  const noOriginal = showingToday && !today;
  const turned = Boolean(flipped) || noOriginal;
  const pictured = flipped ? flipped.shot : shot;
  const picturedId = flipped ? flipped.screen.id : screen.id;
  /* Hold to see before (`canvas-hold.tsx`): with an earlier picture, on a changed screen, one with comments to review, or one the
     latest round changed, until the agent takes work again. */
  const hold = useHoldBefore({
    canvas,
    screenId: screen.id,
    label: screen.label,
    shot,
    frameW: w,
    eligible: isChanged || pins.some((pin) => reviewable(pin.comment)),
    away: turned,
  });
  /* The row under the frame, fitted to its width (`fitFoot`). */
  const hasSwitch = !screen.context && !screen.explain;
  const foot = fitFoot({
    room: chromeW ?? w,
    clock: hasSwitch,
    hold: hold.offered,
    twins: twins.length,
    failed,
    parts: turned || phone || !parts ? [] : parts.items,
  });
  const openName = `Open ${flipped ? flipped.screen.label : (name ?? screen.label)}`;
  const failedWhy =
    missing.length > 0
      ? `Captured a page without ${missing.map((claim) => `"${claim}"`).join(", ")}`
      : "Two captures of this page came out different, so it was still moving";
  const fullSrc = useMemo(
    () =>
      pictured
        ? `/api/design-canvas/shots?canvas=${encodeURIComponent(canvas)}&id=${encodeURIComponent(picturedId)}&v=${pictured.hash}`
        : null,
    [canvas, pictured, picturedId],
  );
  /**
   * The small copy while the frame is small on screen, used only when it has at least as many pixels as the frame
   * shows, so it looks the same and a zoomed-out canvas skips decoding full captures.
   */
  const small = drawsSmall(
    pictured?.small,
    w,
    zoomStep,
    typeof window === "undefined" ? 1 : window.devicePixelRatio || 1,
    pictured?.scale,
  );
  const src = fullSrc && small ? `${fullSrc}&size=small` : fullSrc;
  /**
   * The last arrived picture of this same shot stays under the new one while it loads, so switching between the
   * small copy and the full capture never shows the skeleton. A different shot has a different key.
   */
  const pictureKey = pictured ? `${picturedId}:${pictured.hash}` : null;
  const [arrived, setArrived] = useState<{ key: string; src: string } | null>(null);
  const backdrop =
    arrived && arrived.key === pictureKey && arrived.src !== src ? arrived.src : null;

  /*
   * After `src`, because it is what this watches: a new picture for the same frame is shown when it has arrived. Before the first
   * paint, so a picture the browser already holds (a frame seen before, drawn again after a tab or device switch) is on screen
   * from the frame's first frame, with no fade of its own.
   */
  useLayoutEffect(() => {
    const image = imageRef.current;
    const done = image?.complete === true && image.naturalWidth > 0;
    if (done) setLandsQuietly(true);
    setLoaded(image?.complete === true);
    if (done && src && pictureKey) setArrived({ key: pictureKey, src });
  }, [src, pictureKey]);



  return (
    <figure
      {...hold.frame}
      className="group/frame relative m-0"
      style={{
        width: w,
        height: h,
        /**
         * The entrance, the only motion here: opacity alone, since a transform on dozens of panned elements
         * stutters. `entranceDelay` follows the diagram's reading order, so the canvas composes left to right.
         */
        opacity: revealed ? 1 : 0,
        transition: `opacity ${ENTRANCE_MS}ms cubic-bezier(0.16, 1, 0.3, 1) ${revealed ? entranceDelay : 0}ms`,
      }}
      data-canvas-screen={screen.id}
      data-canvas-showing={flipped ? "today" : noOriginal ? "no-original" : hold.held ? "before" : undefined}
    >
      {/* Above the frame: its title when the screens are grouped. A flow has none; its arrows explain the screens. */}
      {showTitle ? (
        <figcaption
          /* `left-0` and a width rather than `inset-x-0`: the chrome's width is the layout's (`chromeWidth`). A phone frame
             stacks its name line over its verdicts. */
          className={cn("absolute bottom-full left-0 flex text-white", phone ? "flex-col items-start" : "items-center")}
          style={{
            marginBottom: CAPTION_GAP,
            gap: 12,
            width: chromeW ?? "100%",
          }}
          title={screen.note}
        >
          {nameLine(<>
          {/* An exploration option's number is plain text before its name, since options are referred to by number. */}
          <span
            className={cn(
              /* An option's name on a narrow phone frame wraps to a second line rather than losing its words to an ellipsis:
                 the name says what the option does (graph-layout keeps the room, PHONE_NAME_SECOND_LINE). */
              phone && explore ? "line-clamp-2 min-w-0 break-words font-semibold tracking-[-0.015em]" : "min-w-0 truncate font-semibold tracking-[-0.015em]",
              phone ? "flex-initial" : "flex-1",
            )}
            style={{ fontSize: nameSize, lineHeight: 1.15 }}
            ref={nameRef}
            /* A name its ellipsis cuts shows its whole in the canvas's hint while the pointer is on it; one that fits, nothing. */
            onPointerEnter={() => setNameHint(isCut(nameRef.current))}
            onPointerLeave={() => setNameHint(false)}
          >
            {/* The original screen says what it is the same way the options say their number: as plain text. */}
            <Findable
              id={`title:${groupId}/${screen.id}`}
              text={[
                turned ? "Original: " : optionNumber ? `${optionNumber}. ` : "",
                flipped ? flipped.screen.label : (name ?? screen.label),
              ]}
            />
            <CutTextHint
              anchor={nameRef.current}
              open={nameHint}
              text={`${turned ? "Original: " : optionNumber ? `${optionNumber}. ` : ""}${flipped ? flipped.screen.label : (name ?? screen.label)}`}
            />
          </span>
          </>)}

          {/**
           * Like and dislike, as icons. A verdict says whether an option survives, apart from the comments on what
           * is wrong with it. Pressing the one already given clears it.
           */}
          {/* A phone frame's verdicts start where its name and picture do: the row moves left by the circle's margin around the
              glyph, so the glyph, not its circle, lines up with them. */}
          {onVerdict ? (
            <VerdictButtons
              verdict={verdict ?? null}
              onVerdict={onVerdict}
              size={nameSize}
              className={cn(!phone && "ml-auto")}
              style={{ marginLeft: phone ? (-(VERDICT_BOX - 1) * nameSize) / 2 : undefined }}
            />
          ) : null}
        </figcaption>
      ) : null}

      {/**
       * Below the frame: a fixed-size Open button, the same target in the same place on every frame, and badges
       * naming the files the screen is built from, with the full path on hover.
       */}
      <figcaption
        className={cn("absolute left-0 top-full flex items-center", foot.wrap && "flex-wrap")}
        style={{ marginTop: FOOT_GAP, gap: 12, width: chromeW ?? "100%" }}
        data-canvas-chrome=""
        data-canvas-foot=""
      >
        {/* The switch to the original screen: outlined while the redesign shows, solid while the original does. A real screen shown
            around an exploration's options (`context`) is the app as it is, so it has no original to compare with. */}
        {!screen.context && !screen.explain ? (
          <CanvasTooltip
            mark={0}
            compact
            /* Outside the Exploration tab the switch is an added part of the frame's foot, for the design test. */
            part={explore ? undefined : "original-switch"}
            label={
              <button
                type="button"
                onClick={() => setShowingToday((on) => !on)}
                aria-pressed={turned}
                /* The tooltip is not the button's name, and an icon has none: named with the frame, so each switch is told apart. */
                aria-label={`${turned ? "Show the redesign" : "Show the original, before the redesign"}: ${screen.label}`}
                className={cn(ROUND, turned ? "bg-white text-[hsl(180_15%_5.5%)] hover:bg-[rgb(223_224_225)] [.canvas-explore_&]:hover:bg-[rgb(221_222_222)]" : OUTLINED)}
                style={ROUND_SIZE}
                data-canvas-today={today ? today.screen.id : undefined}
                data-canvas-today-missing={today ? undefined : ""}
              >
                <IconToday size={META_SIZE + 2} />
              </button>
            }
          >
            {/* Short and generic, no full stop: the copy rule for a hint on an icon. */}
            {turned ? "Show the redesign" : "Show the original, before the redesign"}
          </CanvasTooltip>
        ) : null}

        {/* Hold to see before, right after the switch it sits beside in meaning and in look. */}
        {hold.offered ? <HoldBeforeButton hold={hold} /> : null}

        {foot.open === "words" ? (
          <a
            /* Open lands on what the frame shows: the original screen while the switch shows it, on the app that screen is taken from. */
            href={flipped ? openHref(flipped.screen, flipped.shot?.url) : openHref(screen, shot?.url)}
            target="_blank"
            rel="noreferrer"
            onClick={(event) => openAtDeviceSize(event, (flipped ? flipped.screen : screen).device ?? "desktop", viewport)}
            /* Solid white: the way from a picture back to the running page, the first thing to find under a frame. */
            className={cn("inline-flex shrink-0 items-center justify-center rounded-full bg-white font-medium text-[hsl(180_15%_5.5%)] transition-colors duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-[rgb(223_224_225)] [.canvas-explore_&]:hover:bg-[rgb(221_222_222)]", FOCUS_RING)}
            style={{
              fontSize: META_SIZE,
              lineHeight: 1,
              height: BUTTON_H,
              width: BUTTON_W,
              gap: 8,
            }}
            /* Where it goes and what the reviewer would not otherwise know, such as the presses that reach the state.
               One pure function (`openHint`), so the words are held by a test. */
            title={flipped ? openHint(flipped.screen, flipped.shot?.url) : openHint(screen, shot?.url)}
            /* Every frame has an Open: its name says which screen it opens, and keeps the visible word first. */
            aria-label={openName}
            data-canvas-open=""
          >
            Open
            <IconOpenExternal size={META_SIZE + 1} />
          </a>
        ) : (
          /* Too narrow a row for its word: Open's arrow alone in the same solid round button, its word in the hint. */
          <CanvasTooltip
            mark={0}
            compact
            part="foot-fit"
            label={
              <a
                href={flipped ? openHref(flipped.screen, flipped.shot?.url) : openHref(screen, shot?.url)}
                target="_blank"
                rel="noreferrer"
                onClick={(event) => openAtDeviceSize(event, (flipped ? flipped.screen : screen).device ?? "desktop", viewport)}
                className={cn(ROUND, "bg-white text-[hsl(180_15%_5.5%)] hover:bg-[rgb(223_224_225)] [.canvas-explore_&]:hover:bg-[rgb(221_222_222)]")}
                style={ROUND_SIZE}
                aria-label={openName}
                data-canvas-open=""
              >
                <IconOpenExternal size={META_SIZE + 1} />
              </a>
            }
          >
            Open
          </CanvasTooltip>
        )}

        {/* The same screen on each other device: an outlined icon beside Open that moves the canvas, only when declared. */}
        {foot.twins === "each"
          ? twins.map((twin) => (
              /* The canvas tooltip names the device, since the icon has no word; `mark={0}` as the button is visibly pressable. */
              <CanvasTooltip
                key={twin.device}
                mark={0}
                title={`Show on ${twin.device}`}
                label={
                  <button
                    type="button"
                    onClick={twin.go}
                    className={cn(ROUND, OUTLINED)}
                    style={ROUND_SIZE}
                    aria-label={`Show on ${twin.device}`}
                    data-canvas-twin={twin.device}
                  >
                    <IconDevice device={twin.device} size={META_SIZE + 2} />
                  </button>
                }
              >
                {`The same screen at a ${twin.device}'s size. The canvas switches device and lands on it.`}
              </CanvasTooltip>
            ))
          : twins.length > 0 ? (
              /* Too narrow a row for each device's icon: one, the first other device's, whose hint offers them all. */
              <CanvasTooltip
                mark={0}
                title="Show on another device"
                interactive
                part="foot-fit"
                label={
                  <button
                    type="button"
                    onClick={twins[0].go}
                    className={cn(ROUND, OUTLINED)}
                    style={ROUND_SIZE}
                    aria-label={`Show on ${twins[0].device}`}
                    data-canvas-twins=""
                  >
                    <IconDevice device={twins[0].device} size={META_SIZE + 2} />
                  </button>
                }
              >
                {twins.map((twin) => (
                  <button
                    key={twin.device}
                    type="button"
                    className={cn("block rounded transition-colors duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:text-white hover:underline", FOCUS_RING)}
                    onClick={twin.go}
                    onPointerDown={(event) => event.stopPropagation()}
                    data-canvas-twin={twin.device}
                  >
                    {`Show on ${DEVICE_NAME[twin.device]}`}
                  </button>
                ))}
              </CanvasTooltip>
            ) : null}

        {foot.failed === "pill" ? (
          <span
            className="shrink-0 rounded-full bg-[hsl(0_84.2%_60.2%)] font-medium text-[hsl(210_40%_98%)]"
            style={PILL}
            title={failedWhy}
          >
            {FAILED_WORDS}
          </span>
        ) : foot.failed === "icon" ? (
          /* Too narrow a row for its words: the same red, round, its words in the hint. */
          <CanvasTooltip
            mark={0}
            compact
            part="foot-fit"
            label={
              <span
                role="img"
                aria-label={`Not what it claims: ${failedWhy}`}
                className={cn(ROUND, "bg-[hsl(0_84.2%_60.2%)] text-[hsl(210_40%_98%)]")}
                style={ROUND_SIZE}
                data-canvas-failed=""
              >
                <IconInfo size={META_SIZE + 2} />
              </span>
            }
          >
            {`Not what it claims: ${failedWhy}`}
          </CanvasTooltip>
        ) : null}
        {parts
          ? foot.parts.shown.map((part) => (
          <button
            key={part.id}
            type="button"
            className={cn(BADGE, "transition-colors duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-[rgb(73_78_79)] [.canvas-explore_&]:hover:bg-[rgb(61_67_68)] hover:text-white", FOCUS_RING)}
            style={PILL}
            title={`${part.name} in the Design System`}
            onClick={() => parts.open(part.id)}
            onPointerDown={(event) => event.stopPropagation()}
            data-canvas-new="part-chips"
            data-canvas-part-chip={part.id}
          >
            <Findable id={`badge:${groupId}/${screen.id}/${part.id}`} text={part.name} />
          </button>
        ))
          : null}
        {foot.parts.plus ? (
          <CanvasTooltip
            title="Also on this screen"
            /* No mark: the badge is already visibly a stand-in for what it is not showing. */
            mark={0}
            className="shrink-0 text-[rgb(171_173_174)] [.canvas-explore_&]:text-[rgb(165_167_168)]"
            /* Its names open their parts, like the chips, so the list stays open under the pointer. */
            interactive={Boolean(parts)}
            label={
              <span className={BADGE} style={PILL}>
                {`+${foot.parts.hidden.length}`}
              </span>
            }
          >
            {foot.parts.hidden.map((part) => (
              <button
                key={part.id}
                type="button"
                className={cn("block rounded font-mono transition-colors duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:text-white hover:underline", FOCUS_RING)}
                onClick={() => parts?.open(part.id)}
                onPointerDown={(event) => event.stopPropagation()}
                data-canvas-new="part-chips"
                data-canvas-part-link={part.id}
              >
                {part.name}
              </button>
            ))}
          </CanvasTooltip>
        ) : null}
      </figcaption>

      {/* Only the picture gets paint containment: `content-visibility` clips, so the comment layer lives outside it. */}
      <div
        /* White behind today's picture: it is drawn to fit the option's frame, and the band it does not fill
           reads as paper rather than as a hole in the canvas. */
        className={cn("relative h-full w-full", flipped ? "bg-[#fff]" : noOriginal ? "bg-[rgb(61_67_68)] [.canvas-explore_&]:bg-[rgb(46_50_50)]" : "bg-[rgb(53_59_60)] [.canvas-explore_&]:bg-[rgb(37_43_44)]")}
        /* The status edges read the zoom, so they keep their width while the canvas zooms. */
        data-canvas-zoom-vars={failed || isNew || isChanged ? "" : undefined}
        data-canvas-new={isChanged && !isNew && !failed ? "changed-screens" : undefined}
        style={{
          /* A failed claim outranks everything. */
          boxShadow: failed
            ? FAILED_EDGE
            : isNew
              ? statusEdge(NEW_EDGE)
              : isChanged
                ? statusEdge(CHANGED_EDGE)
                : FRAME_EDGE,
          contentVisibility: "auto",
          containIntrinsicSize: `${w}px ${h}px`,
        }}
      >
        {/* A picture, or the skeleton standing in for one that is still on its way — see `manifestLoaded`. */}
        {noOriginal ? (
          /* Drawn at the frame's own sizes, so a narrow (phone) frame keeps less margin, and its two buttons stack, centered, when
             they do not fit side by side; each keeps its words on one line. */
          <div
            className="flex h-full w-full flex-col items-center justify-center text-center [&_[data-canvas-request]]:flex-wrap [&_[data-canvas-request]]:justify-center [&_[data-canvas-request]_button]:whitespace-nowrap"
            style={{ gap: 16, padding: w < NARROW_NOTE_W ? NARROW_NOTE_PAD : 80 }}
            data-canvas-no-original=""
          >
            <p className="m-0 font-semibold text-white" style={{ fontSize: NAME_SIZE, lineHeight: 1.15 }}>
              {NO_ORIGINAL_TITLE}
            </p>
            {addOriginal ?? (
              <p className="m-0 text-[rgb(167_170_170)] [.canvas-explore_&]:text-[rgb(160_164_164)]" style={{ fontSize: NOTE_SIZE, lineHeight: 1.45, maxWidth: 900, textWrap: "balance" }}>
                {NO_ORIGINAL}
              </p>
            )}
          </div>
        ) : src || !manifestLoaded ? (
          <>
            {/**
             * The skeleton: plain fills and an opacity pulse, no shimmer, since a moving gradient repaints on every
             * frame while panning. Offscreen frames never build it, thanks to `content-visibility: auto` above.
             */}
            {loaded || backdrop ? null : (
              /* From the frame's first painted frame, so a frame without its picture reads as loading; it pulses only once the
                 wait has lasted (`PULSE_LATER_STYLE`). */
              <div className="absolute inset-0" aria-hidden>
                {/* Solid greys of the stage's hue: what the white washes they replace drew over a frame on a section panel. */}
                <div className="absolute inset-0 motion-reduce:animate-none" style={PULSE_LATER_STYLE}>
                  <div className="h-full w-full bg-[rgb(63_69_70)]" />
                  <div className="absolute left-0 right-0 top-0 h-[9%] bg-[rgb(73_78_79)]" />
                  <div className="absolute left-[6%] top-[16%] h-[4%] w-[38%] rounded-full bg-[rgb(75_80_81)]" />
                </div>
              </div>
            )}
            {/* A plain <img>, not next/image: it must stay same-origin and untainted so the annotated PNG can be drawn
               from it. No <img> without a source, which would request the page's own URL. */}
            {backdrop ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={backdrop}
                alt=""
                aria-hidden
                draggable={false}
                className={cn(
                  "absolute inset-0 h-full w-full select-none",
                  flipped ? "object-contain object-left-top" : "",
                )}
              />
            ) : null}
            {src ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              ref={imageRef}
              /* The frame's own picture, told apart from the evidence screenshots beside it by the oracle. */
              data-canvas-shot=""
              src={src}
              alt={flipped ? flipped.screen.label : (name ?? screen.label)}
              width={pictured?.w}
              height={pictured?.h}
              loading="lazy"
              decoding="async"
              draggable={false}
              onLoad={(event) => {
                /* A sharper copy of the picture already on screen: it replaces the old one in one frame once decoded, and the old one
                   leaves from under it only after that, so the frame never shows anything but a whole picture. */
                if (backdrop) {
                  const image = event.currentTarget;
                  const shown = src;
                  void Promise.resolve(image.decode?.())
                    .catch(() => undefined)
                    .then(() => {
                      if (imageRef.current !== image || image.getAttribute("src") !== shown) return;
                      setLandsQuietly(true);
                      setLoaded(true);
                      window.requestAnimationFrame(() => {
                        if (shown && pictureKey) setArrived({ key: pictureKey, src: shown });
                      });
                    });
                  return;
                }
                setLandsQuietly(performance.now() < enteringUntil.current);
                setLoaded(true);
                if (src && pictureKey) setArrived({ key: pictureKey, src });
              }}
              /* Fades in over the skeleton, opacity only, with the canvas's one duration (`canvas-motion.tsx`). */
              style={MOTION_STYLE}
              className={cn(
                "relative h-full w-full select-none motion-reduce:transition-none",
                /* No fade over the old picture or a frame still entering: the swap is one frame. */
                landsQuietly || backdrop ? "transition-none" : "transition-opacity",
                /* Today's shot keeps its own proportions inside the option's frame, pinned to the top left. */
                flipped ? "object-contain object-left-top" : "",
                loaded ? "opacity-100" : "opacity-0",
              )}
            />
            ) : null}
            {/* The earlier picture while the action is held, at the current picture's scale from the top left. */}
            {hold.picture ? (
              <div style={hold.picture.ground} data-canvas-before="">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={hold.picture.src} alt={`${screen.label}, before`} draggable={false} className="select-none" style={hold.picture.style} />
              </div>
            ) : null}
          </>
        ) : (
          <div className="grid h-full w-full place-items-center">
            <span className="text-[rgb(133_136_136)] [.canvas-explore_&]:text-[rgb(125_129_130)]" style={{ fontSize: NOTE_SIZE }}>
              Not captured yet
            </span>
          </div>
        )}
      </div>

      {/* Remarks over the design: highlights and the sticky note with its line. Never on today's picture, and
          pointer events pass through so a comment can still be drawn anywhere. */}
      {!turned && (sticky || (marks && marks.length)) ? (
        <div className="pointer-events-none absolute inset-0" aria-hidden>
          {(marks ?? []).map((mark, index) => (
            <div
              key={index}
              className="absolute"
              style={{
                left: `${mark.x * 100}%`,
                top: `${mark.y * 100}%`,
                width: `${mark.w * 100}%`,
                height: `${mark.h * 100}%`,
                border: `7px solid ${ANNOTATE}`,
                borderRadius: 14,
              }}
            >
              {mark.label ? (
                <span
                  className="absolute whitespace-nowrap font-semibold"
                  style={{
                    left: -7,
                    bottom: "100%",
                    marginBottom: 2,
                    background: ANNOTATE,
                    color: "#ffffff",
                    fontSize: 22,
                    lineHeight: 1.15,
                    padding: "4px 12px",
                    borderRadius: 8,
                  }}
                >
                  <Findable id={`mark-label:${groupId}/${screen.id}/${index}`} text={mark.label} />
                </span>
              ) : null}
            </div>
          ))}
          {/* The line from the note to the thing it is about: from the note's left edge to the highlight's right
              side, mid height, with a dot where it lands, drawn in the frame's own units so it scales with it. */}
          {sticky && marks && stickyOn !== undefined && marks[stickyOn] ? (() => {
            const target = marks[stickyOn];
            const sx = w + REMARK_OFFSET;
            const sy = STICKY_TOP + 64;
            const endX = (target.x + target.w) * w;
            const ty = (target.y + target.h / 2) * h;
            const d = `M${sx},${sy} C${sx - 120},${sy} ${endX + 140},${ty} ${endX},${ty}`;
            return (
              <svg
                className="absolute left-0 top-0 overflow-visible"
                width={w}
                height={h}
                style={{ zIndex: 2 }}
              >
                <path d={d} stroke={ANNOTATE} strokeWidth={7} fill="none" strokeLinecap="round" />
                <circle cx={endX} cy={ty} r={14} fill={ANNOTATE} />
              </svg>
            );
          })() : null}
          {sticky ? (
            <div
              className="absolute font-medium"
              style={{
                top: STICKY_TOP,
                left: w + REMARK_OFFSET,
                width: STICKY_W,
                background: STICKY_PAPER,
                color: "#1c1a0a",
                fontSize: STICKY_FONT,
                lineHeight: `${STICKY_LINE}px`,
                padding: "26px 28px 30px",
                /* Balanced lines: a note never ends on one word alone, as with any wrapping copy. */
                textWrap: "balance",
                transform: "rotate(1.6deg)",
                boxShadow: "0 18px 40px hsl(0 0% 0% / 0.45)",
                zIndex: 3,
              }}
            >
              <Findable id={`sticky:${groupId}/${screen.id}`} text={sticky} />
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Evidence beside the frame: other systems' screens, laid out by `remarkTiles`; a press opens one large. */}
      {!turned && evidence && evidence.length ? (
        <div className="absolute left-0 top-0" style={{ width: 0, height: 0 }}>
          {remarkTiles({ sticky, evidence }, w, h).map((tile, index) => (
            <div
              key={`${tile.evidence.file}-${index}`}
              className="absolute"
              style={{ left: tile.x, top: tile.y - TILE_LABEL, width: tile.w }}
            >
              <div
                className="truncate font-semibold text-white"
                style={{ fontSize: 28, lineHeight: `${TILE_LABEL - 8}px`, height: TILE_LABEL }}
              >
                <Findable id={`evidence:${groupId}/${screen.id}/${index}`} text={tile.evidence.name} />
              </div>
              <button
                type="button"
                /* The pan surface would take the press and eat the click; see the verdict buttons. */
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => setOpenEvidence(index)}
                aria-label={`Open ${tile.evidence.name} large`}
                title={tile.evidence.source ?? tile.evidence.name}
                data-canvas-evidence={tile.evidence.file}
                /* The tile's edge and shadow as a class, not a style, so the focus ring draws beside them. */
                className={cn("group relative block cursor-zoom-in overflow-hidden bg-[#fff] p-0 shadow-[0_0_0_3px_hsl(0_0%_100%_/_0.22),0_14px_36px_hsl(0_0%_0%_/_0.5)]", FOCUS_RING)}
                /* Square: a picture is never rounded, which would cut into it. */
                style={{
                  width: tile.w,
                  height: tile.h,
                }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={evidenceSrc(canvas, tile.evidence.file)}
                  alt={tile.evidence.caption ?? tile.evidence.name}
                  width={tile.evidence.w}
                  height={tile.evidence.h}
                  loading="lazy"
                  decoding="async"
                  draggable={false}
                  className="block h-full w-full select-none object-cover object-left-top"
                />
                <EvidenceMarks marks={tile.evidence.marks} stroke={5} />
                {/* The disc fades, not the icon: a translucent icon draws lighter where its strokes cross. */}
                <span
                  className="absolute grid place-items-center rounded-full bg-[hsl(180_15%_5.5%)] text-white transition-colors duration-[220ms] group-hover:bg-[rgb(42_46_46)]"
                  style={{ right: 12, bottom: 12, width: 48, height: 48 }}
                  aria-hidden
                >
                  <IconExpand size={24} />
                </span>
              </button>
            </div>
          ))}
        </div>
      ) : null}
      {openEvidence !== null && evidence && evidence[openEvidence] ? (
        <EvidenceLarge
          canvas={canvas}
          items={evidence}
          at={openEvidence}
          onAt={setOpenEvidence}
          onClose={() => setOpenEvidence(null)}
        />
      ) : null}

      {/* The annotation layer: outlines, pins and the note box, over the picture and outside its containment. No comments on
          today's picture: a note drawn there would be filed on the option. */}
      <CommentLayer
        w={w}
        h={h}
        picture={commentPicture}
        target={{ screenId: screen.id, groupId }}
        pins={pins}
        nextNumber={nextNumber}
        commenting={commenting}
        hidden={turned}
        onSave={onSave}
        onDeletePin={onDeletePin}
        onEditPin={onEditPin}
        onFeedback={onFeedback}
        openPin={openPin}
        onOpenPin={onOpenPin}
      />
    </figure>
  );
}
