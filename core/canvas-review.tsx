"use client";

/**
 * design-canvas core: the review row at the bottom, one bar in one fixed arrangement: the switch between the canvas and review
 * mode, the three kinds (comments, changed screens, new screens) with what is left of each, Previous and Next around one counter
 * over the whole review, and the mass action for the item's kind when it can do something (else the bar ends at the counter); and the undo bar that stands in for it after Approve All. On
 * the Design System canvas the new and changed kinds hold parts, so the words say parts.
 */

import { useEffect, useRef, useState } from "react";

import { CanvasTooltip } from "./canvas-tooltip";
import { cn } from "./cn";
import { BAR_ITEM, BAR_MOTION, BAR_MOTION_TINT, BAR_SOLID, BAR_SQUARE, MOTION_STYLE, REVIEW_SHADOW, useOpenState } from "./canvas-motion";
import { IconCommentBubble, IconEdited, IconFrames, IconLeft, IconRight } from "./icons";

export type ReviewKind = "new" | "changed" | "comments";

/** The two parts of the row's mode switch: the canvas, and review mode. */
export const CANVAS_PART = "Canvas";
export const REVIEW_MODE_PART = "Review Mode";

/**
 * The Comments bar's green, as a color value: a note waiting for the reviewer (worked, or holding the agent's question) is
 * outlined in it on its frame, so the outline and the bar that walks it agree. Keep it equal to `REVIEW_KIND.comments.bar`.
 */
export const REVIEW_GREEN = "hsl(154 46% 31.5%)";

/**
 * The three review kinds: the bar's hue (`bar`), a darker fill of it (`deep`: the marked kind and the mode switch's track), the
 * icons' color, the hover fill, the dividers, the quieter words and icons (`quiet`), and the words. Every color is solid, never
 * white at lowered opacity: `quiet` is what white at 85 percent draws over that bar.
 */
export const REVIEW_KIND = {
  new: { bar: "bg-[hsl(206_58%_36%)]", deep: "bg-[hsl(206_58%_30%)]", icon: "text-[rgb(223_232_239)]", hover: "hover:bg-[rgb(73_124_163)]", rule: "bg-[rgb(93_138_173)]", quiet: "text-[rgb(223_232_239)]", label: "New screens" },
  changed: { bar: "bg-[hsl(30_100%_36%)]", deep: "bg-[hsl(30_100%_29%)]", icon: "text-white", hover: "hover:bg-[rgb(195_118_41)]", rule: "bg-[rgb(201_133_64)]", quiet: "text-[rgb(244_231_217)]", label: "Changed screens" },
  comments: { bar: "bg-[hsl(154_46%_31.5%)]", deep: "bg-[hsl(154_46%_25.5%)]", icon: "text-[rgb(223_234_230)]", hover: "hover:bg-[rgb(77_139_112)]", rule: "bg-[rgb(96_152_128)]", quiet: "text-[rgb(223_234_230)]", label: "Comments" },
} as const;

/**
 * The bar while the item it stands on is decided in this review (an approved comment, a screen marked seen in review mode): the
 * approved grey's family (`APPROVED_GREY`, the grey note), dark enough that its words and icons keep 4.5 to 1 against it.
 */
const REVIEW_APPROVED = { bar: "bg-[rgb(92_95_95)]", deep: "bg-[rgb(78_81_81)]", icon: "text-[rgb(228_229_229)]", hover: "hover:bg-[rgb(118_121_121)]", rule: "bg-[rgb(133_136_136)]", quiet: "text-[rgb(231_231_231)]" } as const;
type Tone = { bar: string; deep: string; icon: string; hover: string; rule: string; quiet: string };

/** The words of the new and changed kinds on the Design System canvas, whose queues walk parts, not screens. */
const PART_WORDS: Partial<Record<ReviewKind, string>> = { new: "New parts", changed: "Changed parts" };
/** A kind's name, on its control's hint and in its accessible name, in the hints' sentence case: the parts' on the Design System canvas. */
export const reviewKindName = (kind: ReviewKind, parts: boolean) => (parts ? PART_WORDS[kind] : undefined) ?? REVIEW_KIND[kind].label;
/** The kinds' fixed order on the bar: the same as the canvas's queue (`REVIEW_KIND_ORDER`). */
export const KIND_ORDER = ["comments", "changed", "new"] as const;
const ICON_OF: Record<ReviewKind, () => React.ReactNode> = {
  comments: () => <IconCommentBubble />,
  changed: () => <IconEdited />,
  new: () => <IconFrames />,
};

/** The longer of the two mass actions: its slot is sized for it, so the bar keeps its width on every kind. */
const MASS_WORDS = ["Approve All", "Mark All Seen"] as const;
const LABEL_TYPE = "text-[0.8125rem] font-medium";
/** The mode switch's parts: the row's control type on a 28px part, inside the 32px track. */
const SWITCH_PART = BAR_ITEM.replace("h-8", "h-7");


/**
 * An invisible stand-in for the longest words a place can hold, in the place's one grid cell: the cell is as wide as the widest,
 * so the words can change without anything beside them moving. The words are drawn by CSS from an attribute, so they are no
 * part of the page's text nor of what assistive technology reads.
 */
function Widest({ text, className = "" }: { text: string; className?: string }) {
  return <span aria-hidden="true" data-widest={text} className={cn("invisible col-start-1 row-start-1 whitespace-nowrap before:content-[attr(data-widest)]", className)} />;
}

/** Text over its stand-ins (`Widest`), in one grid cell. */
function Fixed({ widest, children, className = "", align = "center" }: { widest: string[]; children: React.ReactNode; className?: string; align?: "start" | "center" }) {
  return (
    <span className={cn("grid", className)}>
      {widest.map((one) => (
        <Widest key={one} text={one} />
      ))}
      <span className={cn("col-start-1 row-start-1 whitespace-nowrap", align === "start" ? "justify-self-start" : "justify-self-center")}>{children}</span>
    </span>
  );
}

export function ReviewRow({
  show,
  onKind,
  done = false,
  waiting,
  totals,
  index,
  total,
  onKindPress,
  onPrev,
  onCurrent,
  onNext,
  onMass,
  mode = null,
  onMode,
  parts = false,
  approved = false,
}: {
  show: boolean;
  /** The kind of the item the bar stands on: the bar's color, the marked kind and the mass action. */
  onKind: ReviewKind;
  /** Review mode's closing step: the counter says Done, no kind is marked, the mass action and its divider are absent. */
  done?: boolean;
  /** Per kind, the items still waiting for the reviewer: what the kinds' numbers say. */
  waiting: Record<ReviewKind, number>;
  /** Per kind, every item of the review, decided or not: sizes each number's slot. */
  totals: Record<ReviewKind, number>;
  /** The place of the item among all the review's items (0 based), and their number. */
  index: number;
  total: number;
  onKindPress: (kind: ReviewKind) => void;
  onPrev: () => void;
  onCurrent: () => void;
  onNext: () => void;
  /** Approve All on a comment, Mark All Seen on a screen; null when there is nothing it could do: its place and divider go. */
  onMass: (() => void) | null;
  /** Where review mode is switched on: whether it is open now. Null leaves the switch out. */
  mode?: { open: boolean } | null;
  onMode?: (open: boolean) => void;
  /** The Design System canvas: its new and changed kinds walk parts, and say so. */
  parts?: boolean;
  /** The item the bar stands on is decided in this review: the bar is grey (`REVIEW_APPROVED`). */
  approved?: boolean;
}) {
  const [reviewPresent, reviewOpen] = useOpenState(show);
  /* The counter's slot is sized from the largest total seen, never smaller, so a decision never narrows it. */
  const digits = useRef(1);
  digits.current = Math.max(digits.current, String(Math.max(total, 1)).length);
  /* A kind under the pointer or the keyboard's focus tints the whole bar in its color while it stays there. */
  const [pointed, setPointed] = useState<ReviewKind | null>(null);
  const [focused, setFocused] = useState<ReviewKind | null>(null);
  const tinted = pointed ?? focused;
  if (!reviewPresent) return null;
  /* The closing step keeps the comments' color; a decided item turns the bar grey; a kind pointed at lends its own. */
  const kind: ReviewKind = done ? "comments" : onKind;
  const tone: Tone = tinted ? REVIEW_KIND[tinted] : !done && approved ? REVIEW_APPROVED : REVIEW_KIND[kind];
  /* Words on the orange are full white: its quiet tint falls below the contrast the other bars keep. */
  const words = tone === REVIEW_KIND.changed ? "text-white" : tone.quiet;
  const tint = "transition-[background-color,color] motion-reduce:transition-none";
  const divider = <span aria-hidden="true" className={cn("mx-1.5 h-5 w-px shrink-0", tone.rule, tint)} style={MOTION_STYLE} />;
  const eights = "8".repeat(digits.current);
  const massLabel = done || !onMass ? null : kind === "comments" ? MASS_WORDS[0] : MASS_WORDS[1];
  return (
    <div
      className="absolute bottom-6 left-1/2 z-[60] flex -translate-x-1/2 items-center"
      data-canvas-review-row=""
      /* The review row keeps its hues and white words in both themes. */
      data-canvas-theme-fixed=""
    >
      <div
        data-open={reviewOpen}
        style={MOTION_STYLE}
        /* One arrangement whatever is stepped through: every part has a fixed width, so the arrows never move. */
        className={cn("flex items-center rounded-full p-1.5", REVIEW_SHADOW, tone.bar, BAR_MOTION_TINT)}
        data-canvas-chrome=""
        data-canvas-review={kind}
        data-canvas-review-tint={tinted ?? undefined}
        data-canvas-review-done={done ? "" : undefined}
        data-canvas-review-approved={!done && approved ? "" : undefined}
      >
        {mode ? (
          <>
            {/* The way into and out of review mode: the part in effect is the filled one. */}
            <div
              role="group"
              aria-label="Review mode"
              /* A gap, not a divider, before the kinds: a step wider than the one between two kinds. */
              className={cn("mr-1.5 flex shrink-0 items-center gap-0.5 rounded-full p-0.5", tone.deep, tint)}
              style={MOTION_STYLE}
              data-canvas-review-mode-switch={mode.open ? "review" : "canvas"}
            >
              {([false, true] as const).map((open) => (
                <button
                  key={String(open)}
                  type="button"
                  aria-pressed={mode.open === open}
                  className={cn(SWITCH_PART, "px-3", mode.open === open ? BAR_SOLID : cn(tone.quiet, "hover:text-white"))}
                  onClick={() => {
                    if (mode.open !== open) onMode?.(open);
                  }}
                  data-canvas-review-mode-part={open ? "review" : "canvas"}
                >
                  {open ? REVIEW_MODE_PART : CANVAS_PART}
                </button>
              ))}
            </div>
          </>
        ) : null}
        {/* The kinds in a fixed order, each its icon and what is left of it, as wide as those; the item's kind is marked. */}
        <div className="flex shrink-0 items-center gap-0.5" data-canvas-review-kinds="">
          {KIND_ORDER.map((one) => {
            const marked = !done && one === kind;
            const name = reviewKindName(one, parts);
            return (
              <CanvasTooltip
                key={one}
                mark={0}
                compact
                part="review-hint"
                label={
                  <button
                    type="button"
                    aria-label={`${name} (${waiting[one]})`}
                    onClick={() => onKindPress(one)}
                    onPointerEnter={() => setPointed(one)}
                    onPointerLeave={() => setPointed((was) => (was === one ? null : was))}
                    /* Only keyboard focus tints: a click focuses the button too, and the tint must go when the pointer leaves. */
                    onFocus={(event) => {
                      if (event.currentTarget.matches?.(":focus-visible")) setFocused(one);
                    }}
                    onBlur={() => setFocused((was) => (was === one ? null : was))}
                    className={cn(
                      BAR_ITEM,
                      "px-2.5 tabular-nums",
                      tint,
                      marked ? cn(tone.deep, "text-white") : cn(tone.quiet, tone.hover, "hover:text-white"),
                    )}
                    style={MOTION_STYLE}
                    data-canvas-review-kind={one}
                    data-canvas-review-kind-on={marked ? "" : undefined}
                    /* Every item of the kind in the review, decided or not: what the number's slot is sized for. */
                    data-canvas-review-kind-total={totals[one]}
                    data-canvas-new={one === "changed" ? "changed-screens" : undefined}
                  >
                    <span className="grid h-4 w-4 shrink-0 place-items-center">{ICON_OF[one]()}</span>
                    {/* Sized for its own digits at the marked weight, so marking a kind never moves its neighbors. */}
                    <Fixed widest={["8".repeat(String(waiting[one]).length)]} className="font-semibold" align="start">
                      <span className={marked ? "font-semibold" : "font-medium"} data-canvas-review-kind-count="">
                        {waiting[one]}
                      </span>
                    </Fixed>
                  </button>
                }
              >
                {name}
              </CanvasTooltip>
            );
          })}
        </div>
        {divider}
        {/* Previous and Next around one counter over the whole review. */}
        <div className="flex shrink-0 items-center" data-canvas-stepper="">
          <button type="button" aria-label="Previous" className={cn(BAR_ITEM, BAR_SQUARE, tone.icon, tone.hover, "hover:text-white")} onClick={onPrev}>
            <IconLeft />
          </button>
          <button
            type="button"
            title={done ? undefined : "Go to this one"}
            /* Close to the chevrons, which already sit inside their own 32px squares. */
            className={cn(BAR_ITEM, "px-1 tabular-nums", words, tone.hover, "hover:text-white")}
            onClick={onCurrent}
            data-canvas-review-counter={done ? "done" : ""}
          >
            <Fixed widest={[`${eights} of ${eights}`, "Done"]}>{done ? "Done" : `${index + 1} of ${total}`}</Fixed>
          </button>
          <button type="button" aria-label="Next" className={cn(BAR_ITEM, BAR_SQUARE, tone.icon, tone.hover, "hover:text-white")} onClick={onNext}>
            <IconRight />
          </button>
        </div>
        {/* The mass action for the item's kind, in a place as wide as the longer of its two words; absent with its divider when it
            can do nothing (the closing step, or comments that each wait for an answer), so the bar never holds an empty place. */}
        {massLabel && onMass ? (
          <>
            {divider}
            <div className="grid shrink-0" data-canvas-review-mass={kind}>
              {MASS_WORDS.map((one) => (
                <Widest key={one} text={one} className={cn("px-2.5", LABEL_TYPE)} />
              ))}
              {/* Keyed by what it does, so a press never leaves its look or its focus on a button that now does something else. */}
              <button
                key={`mass-${kind}`}
                type="button"
                className={cn(BAR_ITEM, "col-start-1 row-start-1 justify-center px-2.5", words, tone.hover, "hover:text-white")}
                onClick={onMass}
              >
                {massLabel}
              </button>
            </div>
          </>
        ) : null}
      </div>
      {/* Without the mass action, its room stays beside the bar, empty and unseen: the row is centered as if it were there, so the
          bar's left edge, and the arrows, hold still while its right end shortens. */}
      {massLabel && onMass ? null : (
        <div aria-hidden="true" className="invisible flex shrink-0 items-center" data-canvas-review-room="">
          {divider}
          <div className="grid shrink-0">
            {MASS_WORDS.map((one) => (
              <Widest key={one} text={one} className={cn("px-2.5", LABEL_TYPE)} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** What the undo bar offers to take back: Approve All on comments, or Mark All Seen on changed or new screens or parts. */
export type UndoOffer = { done: "approved" | "seen"; kind: ReviewKind; count: number };
const UNDO_WORDS = { approved: "Approved", seen: "Marked Seen" } as const;

/** The undo window after Approve All or Mark All Seen, in the review row's place and the color of the kind it took. */
export function UndoBar({ offer, onUndo }: { offer: UndoOffer | null; onUndo: () => void }) {
  const [undoPresent, undoOpen] = useOpenState(offer !== null);
  /* Held separately because the bar outlives `offer`: it is still fading when the offer is already null. */
  const [shown, setShown] = useState<UndoOffer | null>(offer);
  useEffect(() => {
    if (offer !== null) setShown(offer);
  }, [offer]);
  if (!undoPresent || !shown) return null;
  const tone = REVIEW_KIND[shown.kind];
  return (
    <div
      data-open={undoOpen}
      style={MOTION_STYLE}
      className={cn("absolute bottom-6 left-1/2 z-[60] flex -translate-x-1/2 items-center gap-1 rounded-full p-1.5", tone.bar, REVIEW_SHADOW, BAR_MOTION)}
      data-canvas-chrome=""
      data-canvas-undo={shown.done}
      /* The review row keeps its hues and white words in both themes. */
      data-canvas-theme-fixed=""
    >
      <span className={cn("px-2.5 text-[0.8125rem] font-medium", tone.quiet)}>
        {UNDO_WORDS[shown.done]} {shown.count}
      </span>
      <button type="button" className={cn(BAR_ITEM, "px-2.5", shown.kind === "changed" ? "text-white" : tone.quiet, tone.hover, "hover:text-white transition-colors")} onClick={onUndo}>
        Undo
      </button>
    </div>
  );
}
