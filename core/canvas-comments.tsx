"use client";

/**
 * design-canvas core: the comment layer laid over one picture, whatever draws the picture: a screen's capture, or a
 * component's card on the Design System tab. A comment is a rectangle drawn on the picture, and the agent gets the
 * picture with that outline burned in.
 */

import { createContext, type CSSProperties, Fragment, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { COPIED_MS, copyText, NO_AGENT_WAITING, SENT_MS } from "./canvas-handoff";
import { CanvasTooltip } from "./canvas-tooltip";
import { DANGER, FOCUS_RING, FOCUS_RING_ON_PART, MOTION_STYLE, PANEL_MOTION, useOpenState } from "./canvas-motion";
import { REVIEW_GREEN } from "./canvas-review";
import { cn } from "./cn";
import { QuestionBoxLine } from "./agent-questions";
import { type AttachmentRef, inReview, reviewable } from "./comments-client";
import { offeredIn, replyPrompt } from "./handoff";
import { IconCheck, IconClose, IconCopy, IconEye, IconEyeOff, IconSpinner } from "./icons";
import { asking } from "./note-state.mjs";
import { placeBox } from "./picture-size";
import { BOX_GAP, dropPct as boxDropPct, LANDING_MARGIN, NOTE_BOX_W, opensAbove, placeBeside, placeOpenBox } from "./note-landing";
import { EASE, MOTION_MS } from "./canvas-motion";
import { type CarriedPictures, FieldPictures, OptionPictures, type PictureDraft, PictureWords, roundPictures, SavedPictures, SURFACE_TAKING, usePictureDraft } from "./note-attachments";
import { type DraftRecord, type KeptDraft, PICTURES_NOT_KEPT } from "./draft-keep";
import type { AgentPictures, CanvasComment, CanvasRegion, CanvasReply } from "./types";

/** Smaller than this, in frame pixels, and it was a click rather than an outline. */
const MIN_REGION = 12;
/**
 * A new comment's box still empty (no words, spaces only count as none, and no picture) gives way to a new area drawn elsewhere:
 * the area was not the one meant, so drawing again replaces it. Once it holds anything, drawing elsewhere is refused.
 */
export const draftReplaceable = (words: string, pictures: number) => words.trim() === "" && pictures === 0;
/**
 * Asked on the window by a layer about to draw while a draft is open anywhere: every layer holding a draft answers, refusing
 * (`preventDefault`) unless its draft is a new comment's empty box, which it gives up when `detail.discard` is set.
 */
const DRAFT_REPLACE = "design-canvas:draft-replace";
/** A press that moves less than this, in screen pixels, before it is let go is a click on what is under it, not a pan or a drag. */
const CLICK_SLOP = 5;
/** A pin's number, and a smaller one for three digits or more, which then still clears the disc's edge. */
const CHIP_SIZE = 18;
const CHIP_SIZE_LONG = 15;
/** A comment pin, in world pixels, so it sits on the design the way a sticker would. */
const PIN_SIZE = 35;
/** The pin's press area, larger than its disc and centered on it, so a smaller disc is still easy to hit. */
const PIN_HIT = 44;
/** Where the disc's center sits from the outline's corner, toward the inside. */
const PIN_INSET = PIN_SIZE / 6;
const REGION_RADIUS = 14;
/* A literal red rather than the host's `--destructive`, so an annotation stays red and findable on any design. */
const RED = "hsl(0 84.2% 60.2%)";
const RED_TINT = "hsl(0 84.2% 60.2% / 0.22)";
/** The outline's width around a commented area, in world pixels; the red one carries a tint just outside it. */
const RING_W = 3;
const SAVED_REGION = `0 0 0 ${RING_W}px ${RED}, 0 0 0 ${RING_W + 2}px ${RED_TINT}`;
/* A note waiting for the reviewer (worked, or holding the agent's question) takes the Comments to Review bar's green, so the
   outline matches the bar that walks it; one still waiting for the agent stays red. */
const REVIEW_REGION = `0 0 0 ${RING_W}px ${REVIEW_GREEN}`;
/* Approved while the review of the comments runs: the chrome's quiet icon grey, less attention than red or green. */
export const APPROVED_GREY = "rgb(121 124 124)";
const APPROVED_REGION = `0 0 0 ${RING_W}px ${APPROVED_GREY}`;
type Tone = "red" | "green" | "grey";
/**
 * Which color a saved note's outline and pin wear: red while it waits for the agent (the reviewer's own words), green while it
 * waits for the reviewer, grey once approved, until the review of the comments ends.
 */
export const noteTone = (comment: CanvasComment): Tone => (comment.approvedAt && comment.consumedAt ? "grey" : inReview(comment) ? "green" : "red");
export const toneColor = (tone: Tone) => (tone === "grey" ? APPROVED_GREY : tone === "green" ? REVIEW_GREEN : RED);
/*
 * The outline's color follows the note's state (`noteTone`), never its history. While a box is open on a frame, the open note
 * is the only outline drawn there, at its usual weight and color: the other notes of that frame keep their pins and their
 * outlines fade out (`quiet`), so the area being read is the one outlined. Closing the box brings them back.
 */
const PIN_SHADOW = "shadow-[0_6px_19px_hsl(0_0%_0%_/_0.45)]";

/** The buttons in a note box, in screen pixels like the box. */
export const NOTE_GHOST = `h-9 rounded-full px-4 text-[0.8125rem] font-medium text-[rgb(182_183_183)] transition-colors duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-[rgb(31_35_35)] hover:text-white ${FOCUS_RING}`;
export const NOTE_PRIMARY = `inline-flex h-9 items-center justify-center rounded-full bg-white px-4 text-[0.8125rem] font-medium text-[hsl(180_15%_5.5%)] transition-colors duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)] enabled:hover:bg-[rgb(223_224_225)] ${FOCUS_RING}`;
/**
 * A note box's Save, for a new comment and an edit alike: the write is long enough to notice, so while it is on its way the button
 * says so with a spinner and refuses a second press. `busyLabel` is what it says meanwhile.
 */
function SaveButton({ busy, empty, label, busyLabel, onPress }: { busy: boolean; empty: boolean; label: string; busyLabel: string; onPress: () => void }) {
  return (
    <button type="button" disabled={busy || empty} className={cn(NOTE_PRIMARY, "gap-1.5 disabled:bg-[rgb(109_112_112)] [&:disabled:has(.animate-spin)]:bg-[rgb(138_140_140)]")} onClick={onPress}>
      {busy ? <IconSpinner size={16} className="animate-spin" /> : null}
      {busy ? busyLabel : label}
    </button>
  );
}
/** The secondary beside a primary: the outlined treatment of the buttons under a frame, at the note box's size. */
export const NOTE_SECONDARY = `h-9 rounded-full px-4 text-[0.8125rem] font-medium text-white ring-1 ring-[rgb(63_69_70)] transition-colors duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-[rgb(42_46_46)] ${FOCUS_RING}`;
/**
 * Review mode's look buttons under the item's box (Hide Highlight, Hold to See Before): `NOTE_SECONDARY` with its ring
 * lifted, since they sit on the mode's veil rather than on the box, and their icon beside the words.
 */
export const NOTE_LOOK = `${NOTE_SECONDARY.replace("ring-[rgb(63_69_70)]", "ring-[rgb(104_110_110)]")} inline-flex items-center gap-1.5 whitespace-nowrap`;
/**
 * Review mode's record of which look controls are drawn for the item under review: each working control, drawn into its place
 * under the box, says so while it is mounted (`ClaimLook`), and the mode shows a place's off twin only while no control claims it.
 * One source for both, set in layout effects, so a place is never empty or doubled for a frame.
 */
export type LookName = "highlight" | "hold";
export const LookClaims = createContext<((which: LookName, by: 1 | -1) => void) | null>(null);
export function ClaimLook({ which }: { which: LookName }) {
  const claim = useContext(LookClaims);
  useLayoutEffect(() => {
    if (!claim) return;
    claim(which, 1);
    return () => claim(which, -1);
  }, [claim, which]);
  return null;
}
/** The row's icon-only action (Show on Canvas): `NOTE_LOOK` as a circle at the same height. */
export const NOTE_LOOK_ROUND = NOTE_LOOK.replace("px-4", "w-9 justify-center");
/**
 * A look button that does not apply to the item: the working one's ring, no fill, its words and icon in one solid grey that keeps
 * 4.5 to 1 on the mode's dark veil (the light theme maps it to its own legible grey), no hover.
 */
export const NOTE_LOOK_OFF = `inline-flex h-9 cursor-default items-center gap-1.5 whitespace-nowrap rounded-full px-4 text-[0.8125rem] font-medium text-[rgb(138_140_140)] ring-1 ring-[rgb(104_110_110)] ${FOCUS_RING}`;
/** The one destructive treatment, shared with Clear All in the toolbar. */
const NOTE_DANGER = cn("h-9 rounded-full px-4 text-[0.8125rem] font-medium", DANGER, FOCUS_RING);
/**
 * The X in the corner of an open pin. A control, so it keeps its size on screen like the box does. Its grey is solid, what
 * white/45 draws over the note box, since a translucent icon draws lighter where its strokes cross.
 */
export const NOTE_CLOSE = `absolute right-3 top-3 grid h-7 w-7 place-items-center rounded-full text-[rgb(121_124_124)] transition-colors duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-[rgb(31_35_35)] hover:text-white ${FOCUS_RING}`;
/* The note field, shared by a new note, an edit and a reply. `select-text` because the world disables selection
   (`canvas-surface.tsx`) and Safari, unlike Chrome, inherits that into form fields. */
export const NOTE_FIELD =
  "w-full cursor-text select-text resize-none rounded-xl bg-[rgb(27_31_31)] px-4 py-3.5 text-[0.875rem] font-medium leading-relaxed text-white outline-none placeholder:text-[rgb(118_121_121)] focus-visible:ring-1 focus-visible:ring-[rgb(71_75_75)]";
/**
 * A field with pictures: its surface (`NOTE_FIELD_SHELL`) holds them at its top and the words under them (`NOTE_FIELD_WITH`,
 * clear, on that surface), so a picture is part of the field it was pasted into. Without pictures the field is the plain
 * `NOTE_FIELD` and the shell adds nothing. Only classes change between the two, so the text field keeps its focus and caret.
 */
const NOTE_FIELD_SHELL =
  "w-full cursor-text rounded-xl bg-[rgb(27_31_31)] has-[textarea:focus-visible]:ring-1 has-[textarea:focus-visible]:ring-[rgb(71_75_75)]";
const NOTE_FIELD_WITH =
  "block w-full cursor-text select-text resize-none rounded-xl bg-transparent px-4 py-3.5 text-[0.875rem] font-medium leading-relaxed text-white outline-none placeholder:text-[rgb(118_121_121)]";
/** The text field's classes, with the space above the field (`gap`), which sits on the shell once pictures are in it. */
const fieldClass = (pictures: PictureDraft, gap: string) => (pictures.items.length > 0 ? NOTE_FIELD_WITH : cn(NOTE_FIELD, gap));

/**
 * The field and its pictures (`FieldPictures`, inside it at its top), then the line that refuses a picture, under it. A section
 * rather than a div, so the box's own blocks keep their places among its divs.
 */
function PictureField({ pictures, gap, children }: { pictures: PictureDraft; gap: string; children: React.ReactNode }) {
  const filled = pictures.items.length > 0;
  return (
    <>
      <section className={filled ? cn(NOTE_FIELD_SHELL, gap) : undefined} data-canvas-field="" data-canvas-new="note-attachments">
        <FieldPictures draft={pictures} />
        {children}
      </section>
      <PictureWords draft={pictures} />
    </>
  );
}
/** The button that hides and shows the open note's highlight: the close button's quiet round look, at the row's height. */
const NOTE_EYE = `grid h-9 w-9 place-items-center rounded-full text-[rgb(121_124_124)] transition-colors duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-[rgb(31_35_35)] hover:text-white ${FOCUS_RING}`;
/** The small label over each piece of a round, naming who speaks in it; tight to its words. */
const PIECE_LABEL = "mb-1 text-[0.6875rem] font-medium text-[rgb(133_136_136)]";
/** The words of a piece. */
const PIECE_TEXT = "whitespace-pre-wrap break-words text-[0.875rem] leading-normal text-[rgb(244_246_246)]";
/** The two labels a piece can carry: the reviewer's words, and the agent's (a question, or an answer about finished work). */
export const YOU_LABEL = "You";
export const AGENT_LABEL = "Claude";
/**
 * The space between one piece of a round and the next, and before the actions row: clearly more than any space inside a piece
 * (4 under a label, 10 under the words), so nearness alone groups what belongs together; no rule is drawn.
 */
const PIECE_GAP = "mt-[18px]";
/**
 * One look for whatever scrolls inside a box (a round taller than the box, a long list of options): a thin thumb in the quiet
 * control grey, solid, on a clear track, shown without hovering. Browsers without the scrollbar parts take the same colors.
 */
const BOX_SCROLLBAR =
  "[&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar]:h-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-[rgb(121_124_124)] supports-[not_selector(::-webkit-scrollbar)]:[scrollbar-width:thin] supports-[not_selector(::-webkit-scrollbar)]:[scrollbar-color:rgb(121_124_124)_transparent]";
/** The band at the top of a box with round tabs: the box's top padding, the tabs' row, and the gap between pieces under it. */
const TABS_BAND = 66;
/**
 * A box's action row, pinned to the box's bottom while its words scroll (the box is capped to the room on screen, `placeOpenBox`):
 * flush with the bottom, holding the box's bottom padding in the box's own color, so nothing scrolled shows under or below it
 * (`data-canvas-pinned-row`, which takes the scroller's own bottom padding away).
 */
const PINNED_ROW = "sticky bottom-0 z-[1] bg-[hsl(180_15%_5.5%)] pb-[14px]";
/** How long a move of the view asked for by an open box is taken as still under way, ms: longer than the view's glide. */
const PAN_SETTLE_MS = 1200;
/** The band at an open note's top, over its scrolled words: the X's row with the box's top padding, screen pixels. */
const TOP_BAND = 40;

/**
 * The tallest an open note's box is drawn, screen pixels: two thirds of the window's height, and never more than the free room on
 * screen between its margins (`placeOpenBox`). Past that, the middle of the round it shows scrolls.
 */
export const boxCap = (free: { top: number; bottom: number }, view: number = typeof window === "undefined" ? Infinity : window.innerHeight) =>
  Math.max(160, Math.min(free.bottom - free.top - 2 * LANDING_MARGIN, Math.floor((view * 2) / 3)));

/**
 * One piece of a round: who speaks in it over what they said, with what belongs to it (options, pictures) close under. Pieces are
 * set apart by space alone.
 */
function Piece({ first = false, label, mark, className, children }: { first?: boolean; label: string; mark?: Record<string, string | undefined>; className?: string; children: React.ReactNode }) {
  return (
    <div className={cn(first ? null : PIECE_GAP, className)} data-canvas-piece="" {...mark}>
      <div className={PIECE_LABEL} data-canvas-piece-label="">
        {label}
      </div>
      {children}
    </div>
  );
}

/**
 * The tabs of a comment with more than one round, one per round, in one pill-shaped group at the box's top left. Too many to fit
 * the box's width, the group scrolls sideways inside itself, the shown round's tab kept in view. The arrow keys move between tabs
 * and show the round; Home and End go to the first and the newest.
 */
function RoundTabs({ count, shown, onShow, ids }: { count: number; shown: number; onShow: (n: number) => void; ids: (n: number) => { tab: string; panel: string } }) {
  const list = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const node = list.current;
    const tab = node?.querySelector<HTMLElement>(`[data-canvas-round-tab="${shown}"]`);
    if (!node || !tab) return;
    /* The group's own padding is kept on either side of the tab brought into view. */
    const edge = 3;
    if (tab.offsetLeft + tab.offsetWidth + edge > node.scrollLeft + node.clientWidth) node.scrollLeft = tab.offsetLeft + tab.offsetWidth + edge - node.clientWidth;
    else if (tab.offsetLeft - edge < node.scrollLeft) node.scrollLeft = Math.max(0, tab.offsetLeft - edge);
  }, [shown, count]);
  /* The canvas turns a wheel into a pan; over tabs that overflow, a wheel either way scrolls them sideways instead. */
  useEffect(() => {
    const node = list.current;
    if (!node) return;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey || node.scrollWidth <= node.clientWidth) return;
      event.stopPropagation();
      event.preventDefault();
      node.scrollLeft += Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => node.removeEventListener("wheel", onWheel);
  }, []);
  const onKeyDown = (event: React.KeyboardEvent) => {
    const to =
      event.key === "ArrowRight" ? (shown % count) + 1 : event.key === "ArrowLeft" ? ((shown + count - 2) % count) + 1 : event.key === "Home" ? 1 : event.key === "End" ? count : null;
    if (to === null) return;
    event.preventDefault();
    event.stopPropagation();
    onShow(to);
    list.current?.querySelector<HTMLElement>(`[data-canvas-round-tab="${to}"]`)?.focus();
  };
  return (
    /* Only the group takes presses: beside it, the band under it still drags the box. */
    <div className="pointer-events-none absolute left-[14px] right-[48px] top-[14px] flex">
      <div
        ref={list}
        role="tablist"
        aria-label="Rounds"
        className="pointer-events-auto relative inline-flex max-w-full gap-0.5 overflow-x-auto overscroll-contain rounded-full bg-[rgb(27_31_31)] p-[3px] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        data-canvas-new="comment-rounds"
        data-canvas-round-tabs=""
        onKeyDown={onKeyDown}
      >
        {Array.from({ length: count }, (_, at) => at + 1).map((n) => (
          <button
            key={n}
            type="button"
            role="tab"
            id={ids(n).tab}
            aria-selected={n === shown}
            aria-controls={ids(n).panel}
            tabIndex={n === shown ? 0 : -1}
            className={cn(
              "h-7 shrink-0 whitespace-nowrap rounded-full px-3 text-[0.8125rem] font-medium transition-colors duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)]",
              n === shown ? "bg-[rgb(58_63_63)] text-white" : "text-[rgb(158_159_159)] hover:text-white",
              FOCUS_RING,
            )}
            data-canvas-round-tab={n}
            onClick={() => onShow(n)}
          >
            Round {n}
          </button>
        ))}
      </div>
    </div>
  );
}

type EarlierRoundRecord = NonNullable<CanvasComment["history"]>[number];

/**
 * An earlier round under its tab, read only, in the order it happened: the words that opened it (the comment's own, or those it was
 * sent back with), the agent's question with what it offered and what the reviewer answered, then the agent's answer with the same.
 * Options are shown, not offered to pick; pictures are thumbnails that still open large.
 */
function EarlierRound({ comment, round, n }: { comment: CanvasComment; round: EarlierRoundRecord; n: number }) {
  const api = useContext(NoteBoxContext);
  return (
    <>
      <Piece first label={YOU_LABEL} mark={{ "data-canvas-round-words": "" }}>
        <p className={PIECE_TEXT}>{round.note}</p>
        <SavedPictures canvas={api?.canvas ?? ""} list={round.attachments} />
      </Piece>
      {round.question?.text ? (
        <>
          <Piece label={AGENT_LABEL} mark={{ "data-canvas-round-piece": "question" }}>
            <p className={PIECE_TEXT}>{round.question.text}</p>
          </Piece>
          <NoteChoices comment={comment} box={round.question} mode="static" />
        </>
      ) : null}
      {/* Words only: an answer written any other way is not drawn, rather than stopping the page. */}
      {typeof round.answer === "string" && round.answer ? (
        <>
          <Piece label={AGENT_LABEL} mark={{ "data-canvas-round-piece": "answer" }}>
            <p className={PIECE_TEXT}>{round.answer}</p>
          </Piece>
          <NoteChoices comment={comment} box={{ text: round.answer, options: round.options, reply: round.reply }} mode="static" />
        </>
      ) : null}
    </>
  );
}

/** The agent's question and answer in a note's box, in the order they happened (an equal time keeps the question first). */
export function exchangesOf(comment: Pick<CanvasComment, "question" | "answer">): Array<{ kind: "question" | "answer"; box: Offered }> {
  const all: Array<{ kind: "question" | "answer"; box: Offered }> = [];
  if (comment.question?.text) all.push({ kind: "question", box: comment.question as Offered });
  if (comment.answer) all.push({ kind: "answer", box: comment.answer as Offered });
  return all.sort((a, b) => Date.parse(a.box.at ?? "") - Date.parse(b.box.at ?? "") || 0);
}
const NOTE_BOX_RADIUS = 18;
export const NOTE_BOX_FILL = "bg-[hsl(180_15%_5.5%)] ring-1 ring-[rgb(46_50_50)]";
export const NOTE_BOX_SHADOW = "var(--canvas-box-shadow, 0 18px 44px hsl(0 0% 0% / 0.55))";
/**
 * Inside the counter-scaled box everything is at screen size again, so what reads the zoom there (the focus ring) is told so:
 * the box's own `--canvas-inv-zoom` is for its transform alone.
 */
const AT_SCREEN_SIZE = { "--canvas-inv-zoom": "1" } as CSSProperties;

/**
 * A comment's outline on the frame, as percentages of it: red, or green for a note waiting for the reviewer (`noteTone`); `fill`
 * tints the one being dragged. `cover`, in pixels, paints over the outline burned into a saved picture, for a note drawn on its own.
 */
function Outline({
  region,
  fill,
  open = false,
  quiet = false,
  tone = "red",
  cover = 0,
  leaving = false,
}: {
  region: CanvasRegion;
  fill?: string;
  open?: boolean;
  /** Another note's box is open on this frame: faded out, with the canvas's own motion. */
  quiet?: boolean;
  tone?: Tone;
  cover?: number;
  leaving?: boolean;
}) {
  const color = toneColor(tone);
  /* `cover` paints a line of that width on both sides of the edge, over the outline burned into a saved picture. */
  const ring =
    cover > 0 ? `0 0 0 ${cover}px ${color}, inset 0 0 0 ${cover}px ${color}` : tone === "grey" ? APPROVED_REGION : tone === "green" ? REVIEW_REGION : SAVED_REGION;
  return (
    /* An area may reach past its picture's edges; on the canvas its outline is cut at them (the stored region and the picture sent
       to the agent keep the whole area), while its pin, drawn outside this clip, stays whole and pressable. */
    <div className="pointer-events-none absolute inset-0 overflow-hidden" data-canvas-outline-clip="">
    <div
      className="pointer-events-none absolute transition-[box-shadow,opacity] motion-reduce:transition-none"
      data-canvas-outline-current={open ? "" : undefined}
      data-canvas-outline-quiet={quiet ? "" : undefined}
      data-canvas-new={open ? "open-pin" : undefined}
      data-canvas-outline-tone={tone}
      aria-hidden={quiet ? true : undefined}
      style={{
        left: `${region.xPct}%`,
        top: `${region.yPct}%`,
        width: `${region.wPct}%`,
        height: `${region.hPct}%`,
        /* Square over a saved picture, whose burned outline is square. */
        borderRadius: cover > 0 ? 0 : REGION_RADIUS,
        boxShadow: ring,
        ...MOTION_STYLE,
        opacity: quiet ? 0 : 1,
        ...(fill ? { background: fill } : {}),
        ...(leaving ? LEAVING_STYLE : {}),
      }}
    />
    </div>
  );
}

export type FramePin = {
  comment: CanvasComment;
  /** Its number in the canvas-wide list, which is what the designer will say out loud. */
  n: number;
  /**
   * Not drawn: an approved note while it is not open, so the design shows clean. Its box is still measured before a landing on it,
   * unseen, and its outline and pin fade out where they stood when it is hidden.
   */
  hidden?: boolean;
};

/** An outline and a pin fading out as their note is hidden: not pressable, not a tab stop, gone when the box's motion ends. */
const LEAVING_STYLE = { opacity: 0, pointerEvents: "none", transition: `opacity ${MOTION_MS}ms ${EASE}` } as const;

export type NewRegionComment = {
  screenId: string;
  /** The flow or exploration the frame was drawn in, since one screen can sit in several. See `belongsOnFrame`. */
  groupId: string;
  region: CanvasRegion;
  note: string;
  /** The shot with the outline drawn on it, as a data URL. Written to a file beside the JSON. */
  image: string;
  shotHash: string;
  /** The pictures pasted or dropped into the box, staged (`note-attachments.tsx`). */
  attachments?: AttachmentRef[];
};

/** What the layer draws its comments on: the picture's own pixel size, its hash, and how to paint it for the handoff. */
export type CommentPicture = {
  w: number;
  h: number;
  /** Sent with a new comment, so a later recapture can tell the picture changed under it. */
  hash: string;
  /** Paints the whole picture at `w` by `h`; false when it cannot (the picture never arrived). */
  draw: (ctx: CanvasRenderingContext2D) => Promise<boolean>;
};

/**
 * The comment layer over one picture: saved outlines and their pins, the open pin's note box, and the drag that draws a new
 * one while comment mode is on. It fills its positioned parent; `w` and `h` are the parent's size in world pixels.
 */
export function CommentLayer({
  w,
  h,
  picture,
  target,
  pins,
  nextNumber,
  commenting,
  hidden = false,
  onSave,
  onDeletePin,
  onEditPin,
  onFeedback,
  openPin,
  onOpenPin,
}: {
  w: number;
  h: number;
  /** Null while there is nothing to draw on (never captured): no comment can be made. */
  picture: CommentPicture | null;
  /** Where a new comment is filed. */
  target: { screenId: string; groupId: string };
  pins: FramePin[];
  /** The number the next comment anywhere on the canvas will carry, burned into its picture. */
  nextNumber: number;
  /** Comment mode is on: a drag draws an outline instead of panning the canvas. */
  commenting: boolean;
  /** Pins hidden and no new comment, while the parent shows a picture the comments are not about (today's screen). */
  hidden?: boolean;
  onSave: (comment: NewRegionComment) => Promise<void>;
  /** `stay` keeps the view where it is; without it, approving a comment moves on to the next one. */
  onDeletePin: (id: string, stay?: boolean) => void;
  /** Rewrite a comment's words in place, from its own pin. Region and picture untouched. */
  onEditPin: (id: string, note: string, attachments?: AttachmentRef[]) => Promise<void>;
  /** Another round on an answered comment: new words and a picture cut from the current one; reopens the comment. */
  onFeedback: (id: string, note: string, image: string, shotHash: string, attachments?: AttachmentRef[]) => Promise<void>;
  /** Owned by the canvas, so the review queue can open a pin from outside. */
  openPin: string | null;
  onOpenPin: (id: string | null) => void;
}) {
  const [drag, setDrag] = useState<{
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  } | null>(null);
  /* A draft kept while this screen was out of view (another tab or device, or a refresh), taken back as it was (`draft-keep.tsx`). */
  const keeping = useContext(NoteBoxContext);
  const [restored] = useState<KeptDraft | null>(() => {
    return keeping?.keptHere?.find((kept) => kept.screenId === target.screenId && kept.groupId === target.groupId) ?? null;
  });
  const [draft, setDraft] = useState<CanvasRegion | null>(restored?.kind === "new" ? (restored.region ?? null) : null);
  const [note, setNote] = useState(restored?.kind === "new" ? restored.words : "");
  const [saving, setSaving] = useState(false);
  /** An open pin's words being rewritten (`edit`) or answered with another round (`feedback`), and the words so far. */
  const [pinDraft, setPinDraft] = useState<{ id: string; note: string; mode: "edit" | "feedback" } | null>(
    restored && restored.id && (restored.kind === "edit" || restored.kind === "feedback") ? { id: restored.id, note: restored.words, mode: restored.kind } : null,
  );
  /**
   * The round shown by its tab in the open box, and in the read-only box beside a draft; each opens on the newest round, every time
   * it opens.
   */
  const [roundPick, setRoundPick] = useState<{ id: string; n: number } | null>(null);
  const [peekPick, setPeekPick] = useState<{ id: string; n: number } | null>(null);
  const roundOf = (pick: { id: string; n: number } | null, comment: CanvasComment) => {
    const rounds = (comment.history?.length ?? 0) + 1;
    return pick?.id === comment.id ? Math.min(pick.n, rounds) : rounds;
  };
  useEffect(() => setRoundPick(null), [openPin]);
  const uid = useId();
  const roundIds = (id: string, peek = false) => (n: number) => ({ tab: `${uid}-${peek ? "peek" : "box"}-${id}-tab-${n}`, panel: `${uid}-${peek ? "peek" : "box"}-${id}-round-${n}` });
  /**
   * The open box's note whose highlight is hidden for now, to see what it covers ("draft" for a note just drawn): its outline and
   * its pin both, while its box stays where it is (the box is placed from the note's region, never from the pin). Another note's
   * highlight never hides; closing the box, or opening another, always shows it again. The eye keeps the focus, so a hidden pin
   * never holds it.
   */
  const [unlit, setUnlit] = useState<string | null>(null);
  const api = useContext(NoteBoxContext);
  /*
   * In review mode the reviewed note's box is the column's (`openPin`), and a note written there during the visit can be open on
   * the picture as on the canvas (`NoteBoxApi.panel.also`). `live` is the note whose box is placed against its outline: on the
   * canvas, the open one.
   */
  const placed = api?.panel ? (api.panel.also ?? null) : null;
  const live = api?.panel ? placed : openPin;
  const isOpen = (id: string) => id === openPin || id === placed;
  /* The pictures of a new note, and of an edit or another round: an edit starts from the words' own. */
  const newPictures = usePictureDraft(api?.canvas ?? "", draft !== null, undefined, draft, saving, restored?.kind === "new" ? restored.pictures : null);
  const pinPictures = usePictureDraft(
    api?.canvas ?? "",
    pinDraft !== null,
    pinDraft?.mode === "edit" ? pins.find((one) => one.comment.id === pinDraft.id)?.comment.attachments : undefined,
    pinDraft ? `${pinDraft.id}:${pinDraft.mode}` : null,
    saving,
    restored?.kind === "edit" || restored?.kind === "feedback" ? restored.pictures : null,
  );
  useEffect(() => setUnlit(null), [openPin, placed, draft]);
  /**
   * Escape closes the open note's box as its X does, from the box's own fields too. Only one layer per press: not from a field
   * outside the box, not when something above the box took it (an open hint keeps the press to itself), not while a menu is open,
   * and in comment mode only from the box's fields (elsewhere Escape leaves the mode). Words written and not saved in it (an edit,
   * another round, an answer) are never thrown away: they wait as a kept draft and come back when the box opens again.
   */
  const boxOpenHere = openPin !== null && pins.some((pin) => pin.comment.id === openPin);
  useEffect(() => {
    if (!boxOpenHere) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const target = event.target as HTMLElement | null;
      const inBox = Boolean(target?.closest?.("[data-canvas-pin-open]"));
      if (!inBox && (commenting || target?.closest?.("input, textarea, select, [contenteditable='true']"))) return;
      if (document.querySelector("[data-canvas-toolbar] [aria-expanded='true'], [data-canvas-switcher] [aria-expanded='true']")) return;
      if (savingNow.current) return;
      keepOpenBox();
      onOpenPin(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boxOpenHere, commenting, onOpenPin]);
  /** The eye in a box's row of controls, at its start (`push` keeps the rest of the row at the end). */
  const eye = (key: string, push = true) => {
    const hidden = unlit === key;
    /* In review mode the reviewed comment's eye is a labeled button in the strip under its box (`NoteBoxApi.panel.look`), not in
       the box's row; a comment written there keeps its own, in its box on the picture. */
    if (api?.panel && key === openPin) {
      const look = api.panel.look;
      return look
        ? createPortal(
            <>
            <ClaimLook which="highlight" />
            <button
              key="look"
              type="button"
              aria-pressed={hidden}
              className={NOTE_LOOK}
              data-canvas-highlight-toggle={key}
              onClick={() => setUnlit(hidden ? null : key)}
            >
              {hidden ? <IconEyeOff size={16} /> : <IconEye size={16} />}
              {hidden ? SHOW_HIGHLIGHT : HIDE_HIGHLIGHT}
            </button>
            </>,
            look,
            "look",
          )
        : null;
    }
    const words = hidden ? "Show highlight" : "Hide highlight";
    const button = (
      <span key="eye" className={push ? "mr-auto flex" : "flex"}>
        <CanvasTooltip
          mark={0}
          compact
          part="note-highlight"
          label={
            <button
              type="button"
              aria-label={words}
              aria-pressed={hidden}
              className={NOTE_EYE}
              data-canvas-highlight-toggle={key}
              onClick={() => setUnlit(hidden ? null : key)}
            >
              {hidden ? <IconEyeOff size={16} /> : <IconEye size={16} />}
            </button>
          }
        >
          {words}
        </CanvasTooltip>
      </span>
    );
    return button;
  };
  /*
   * The open box, as a ref that also says when it arrives: a box appears a frame after its pin opens (`useOpenState`), and is
   * placed then (`shownBox`, below).
   */
  const [shownBox, setShownBox] = useState<HTMLDivElement | null>(null);
  const [popRef] = useState(() => {
    let node: HTMLDivElement | null = null;
    return {
      get current() {
        return node;
      },
      set current(value: HTMLDivElement | null) {
        node = value;
        setShownBox(value);
      },
    } as React.MutableRefObject<HTMLDivElement | null>;
  });
  const draftBoxRef = useRef<HTMLDivElement | null>(null);
  /**
   * Whether the open note box (an open pin, or a new note) hangs above its region, and how far it is moved to stay whole between
   * the top bars and the bottom limit (screen pixels): see `useLayoutEffect` below `boxAnchor`.
   */
  const [boxAbove, setBoxAbove] = useState(false);
  const [boxNudge, setBoxNudge] = useState(0);
  /**
   * The notes not drawn now (`FramePin.hidden`), and those fading out because they were just hidden: drawn without a hit area
   * until the box's motion ends.
   */
  const hiddenPins = new Set(pins.filter((one) => one.hidden).map((one) => one.comment.id));
  const [fadingPins, setFadingPins] = useState<string[]>([]);
  const shownBefore = useRef(new Set<string>());
  useEffect(() => {
    const now = new Set(pins.filter((one) => !one.hidden).map((one) => one.comment.id));
    const hiding = [...shownBefore.current].filter((id) => !now.has(id) && hiddenPins.has(id));
    shownBefore.current = now;
    if (hiding.length === 0) return;
    setFadingPins((was) => [...was, ...hiding]);
    window.setTimeout(() => setFadingPins((was) => was.filter((id) => !hiding.includes(id))), MOTION_MS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pins]);
  /* This layer's draft in progress, told to the canvas, which then opens nothing else (`NoteBoxApi.drafting`). */
  /* Its own key: a screen can be drawn by more than one layer at once. */
  const [layerKey] = useState(() => `${target.screenId}|${target.groupId}|${Math.random().toString(36).slice(2)}`);
  /** Words typed as an answer in the open box's field (`NoteChoices`): a draft like the others. */
  const [answerTyped, setAnswerTyped] = useState(false);
  const drafting = draft !== null || (pinDraft !== null && (pinDraft.id === openPin || pinDraft.id === placed)) || (answerTyped && boxOpenHere);
  useLayoutEffect(() => {
    api?.setDrafting?.(layerKey, drafting);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drafting, layerKey]);
  useEffect(
    () => () => api?.setDrafting?.(layerKey, false),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [layerKey],
  );
  const replaceableNow = useRef(false);
  replaceableNow.current = draft !== null && !(pinDraft !== null && (pinDraft.id === openPin || pinDraft.id === placed)) && !(answerTyped && boxOpenHere) && draftReplaceable(note, newPictures.items.length);
  /**
   * The draft in progress here, told to the canvas as it changes, so it is kept when this screen goes out of view and across a
   * refresh (`draft-keep.tsx`). A new comment's empty box is no draft: it closes when its screen goes.
   */
  const answerDraft = useRef<{ id: string; words: string; picked: number | null; handOver: () => CarriedPictures } | null>(null);
  const [answerTick, setAnswerTick] = useState(0);
  const typingAnswer = (id: string) => (typed: { words: string; picked: number | null; handOver: () => CarriedPictures } | null) => {
    answerDraft.current = typed ? { id, ...typed } : null;
    setAnswerTyped(typed !== null);
    setAnswerTick((tick) => tick + 1);
  };
  const recordNow = (): DraftRecord | null => {
    const at = { screenId: target.screenId, groupId: target.groupId };
    if (draft && !replaceableNow.current) return { ...at, kind: "new", region: draft, words: note, pictures: newPictures.items };
    if (pinDraft && pinDraft.id === openPin) return { ...at, kind: pinDraft.mode, id: pinDraft.id, words: pinDraft.note, pictures: pinPictures.items };
    const typed = answerDraft.current;
    if (typed && typed.id === openPin) return { ...at, kind: "answer", id: typed.id, words: typed.words, picked: typed.picked };
    return null;
  };
  const restoredAnswer = (id: string) => (restored?.kind === "answer" && restored.id === id ? { words: restored.words, picked: restored.picked ?? null, pictures: restored.pictures } : null);
  /* Brought back by a refresh, which could not keep the pictures it had: the box says so while it is written. */
  const lostLine = (kind: "new" | "pin" | "answer", id?: string) =>
    restored?.picturesLost && (kind === "new" ? restored.kind === "new" : kind === "pin" ? restored.kind === "edit" || restored.kind === "feedback" : restored.kind === "answer") && (!id || restored.id === id) ? (
      <p className="mt-2 text-[0.75rem] leading-snug text-[rgb(134_136_136)]" role="status" data-canvas-pictures-lost="">
        {PICTURES_NOT_KEPT}
      </p>
    ) : null;
  const startPinDraft = (next: { id: string; note: string; mode: "edit" | "feedback" }) => setPinDraft(next);
  const recordNowRef = useRef(recordNow);
  recordNowRef.current = recordNow;
  const savingNow = useRef(saving);
  savingNow.current = saving;
  /* Whether a draft holds anything not saved: words, a pick, or (for an edit) words or pictures other than the comment's own. */
  const unsaved = (left: DraftRecord) => {
    if (left.kind === "edit") {
      const own = pins.find((pin) => pin.comment.id === left.id)?.comment.note ?? "";
      return left.words !== own || pinPictures.changed;
    }
    return left.words.trim().length > 0 || (left.picked ?? null) !== null;
  };
  /* A box closed by Escape with something not saved in it: what it holds waits as a kept draft where it stands (`draft-keep.tsx`). */
  const keepClosed = (left: DraftRecord, pictures: CarriedPictures | undefined) => {
    api?.reportDraft?.(layerKey, { ...left, pictures });
    api?.leaveDraft?.(layerKey);
  };
  const keepOpenBox = () => {
    const left = recordNowRef.current();
    if (left && left.kind !== "new" && unsaved(left))
      keepClosed(left, left.kind === "answer" ? answerDraft.current?.handOver() : pinPictures.keep());
    setPinDraft(null);
    answerDraft.current = null;
  };
  const keepNewBox = () => {
    const left = recordNowRef.current();
    if (left?.kind === "new" && unsaved(left)) keepClosed(left, newPictures.keep());
    setDraft(null);
    setNote("");
  };
  /* A new comment's box: Escape closes it and keeps its words, from its field or from anywhere outside a field, before Escape
     reaches comment mode (the box is on top of it). A menu, the large picture and a read-only box above it take Escape first. */
  useEffect(() => {
    if (draft === null) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const target = event.target as HTMLElement | null;
      if (target?.closest?.("input, textarea, select, [contenteditable='true']") && !target.closest("[data-canvas-draft-box]")) return;
      if (document.querySelector("[aria-expanded='true']")) return;
      if (savingNow.current) return;
      event.stopPropagation();
      keepNewBox();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);
  /* A draft that waits here, kept when its box was closed: opening its comment's box again brings it back as it was. */
  const waitingFor = (id: string) =>
    keeping?.waitingHere?.find((one) => one.screenId === target.screenId && one.groupId === target.groupId && one.id === id && one.kind !== "new") ?? null;
  /* Taken back as its box opens, and held while it is open: the box's contents mount a frame after it opens (`useOpenState`), when
     the canvas no longer lists the draft, so the answer's field reads it from here. */
  const [heldBack, setHeldBack] = useState<KeptDraft | null>(null);
  const backAnswer = (id: string) => {
    const back = waitingFor(id) ?? (heldBack?.id === id ? heldBack : null);
    return back?.kind === "answer" ? { words: back.words, picked: back.picked ?? null, pictures: back.pictures } : null;
  };
  useEffect(() => {
    const back = openPin ? waitingFor(openPin) : null;
    setHeldBack(back && back !== restored ? back : null);
    if (!openPin) return;
    if (!back || back === restored) return;
    api?.takeKeptDraft?.(back);
    if (back.id && (back.kind === "edit" || back.kind === "feedback")) {
      pinPictures.bringBack(back.pictures);
      setPinDraft({ id: back.id, note: back.words, mode: back.kind });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openPin]);
  /* A new comment's draft kept here, asked back from Send to Agent's menu: its box opens again where it was. */
  useEffect(() => {
    const back = keeping?.reopen;
    if (!back || back.kind !== "new" || back.screenId !== target.screenId || back.groupId !== target.groupId || draft !== null) return;
    api?.takeKeptDraft?.(back);
    api?.reopened?.();
    newPictures.bringBack(back.pictures);
    setDraft(back.region ?? null);
    setNote(back.words);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keeping?.reopen]);
  const handOverNow = useRef({ fresh: newPictures.handOver, pin: pinPictures.handOver });
  handOverNow.current = { fresh: newPictures.handOver, pin: pinPictures.handOver };
  useEffect(
    () => api?.reportDraft?.(layerKey, recordNow()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [draft, note, pinDraft, openPin, answerTick, newPictures.items.length, pinPictures.items.length],
  );
  useEffect(() => {
    /* Taken back: the canvas no longer keeps it, and a comment's own draft opens its box. */
    if (!restored) return;
    api?.takeKeptDraft?.(restored);
    if (restored.id) api?.openNow?.(restored.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    /* Out of view (a tab or a device switched): what is being written is kept, its pictures handed over alive. */
    return () => {
      const left = recordNowRef.current();
      if (!left) {
        api?.reportDraft?.(layerKey, null);
        return;
      }
      const pictures = left.kind === "new" ? handOverNow.current.fresh() : left.kind === "answer" ? answerDraft.current?.handOver() : handOverNow.current.pin();
      api?.reportDraft?.(layerKey, { ...left, pictures });
      api?.leaveDraft?.(layerKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!drafting) return;
    const answer = (event: Event) => {
      if (!replaceableNow.current) {
        event.preventDefault();
        return;
      }
      if ((event as CustomEvent<{ discard: boolean }>).detail?.discard) setDraft(null);
    };
    window.addEventListener(DRAFT_REPLACE, answer);
    return () => window.removeEventListener(DRAFT_REPLACE, answer);
  }, [drafting]);
  /* While a new note is written here, a press anywhere else keeps its field's focus and words: nothing else takes the press. */
  useEffect(() => {
    if (!draft) return;
    const keep = (event: PointerEvent) => {
      if (draftBoxRef.current?.contains(event.target as Node | null)) return;
      /* The read-only box beside the draft is read, selected from and copied from. */
      if (event.target instanceof Element && event.target.closest("[data-canvas-peek]")) return;
      event.preventDefault();
    };
    document.addEventListener("pointerdown", keep, true);
    return () => document.removeEventListener("pointerdown", keep, true);
  }, [draft]);
  /** How far an open pin's box is moved across to stay inside the free rectangle (`placeOpenBox`), screen pixels. */
  const [boxShift, setBoxShift] = useState(0);
  const boxShiftNow = useRef(0);
  /**
   * The view's move last asked for to keep the open box whole, with where the layer stood then (screen pixels) and when: the view
   * glides there, so until it arrives the part not yet travelled is added to what is read, and the move is never asked twice.
   */
  const panAsked = useRef<{ dy: number; from: number; at: number } | null>(null);
  boxShiftNow.current = boxShift;

  /** Percentages of the frame, so a comment means the same at any zoom and after any recapture. */
  const asRegion = (box: {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  }): CanvasRegion => ({
    xPct: (Math.min(box.x1, box.x2) / w) * 100,
    yPct: (Math.min(box.y1, box.y2) / h) * 100,
    wPct: (Math.abs(box.x2 - box.x1) / w) * 100,
    hPct: (Math.abs(box.y2 - box.y1) / h) * 100,
  });

  /* Measured from the box, whose size already includes both the frame's `scale` and the canvas zoom. */
  const pointIn = (event: React.PointerEvent) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * w,
      y: ((event.clientY - rect.top) / rect.height) * h,
    };
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!commenting || event.button !== 0) return;
    event.stopPropagation();
    /* A draft in progress anywhere on the canvas wins: no second outline, and this one stays as it is; unless it is a new
       comment's empty box, which the area drawn now replaces once the drag is a real area (`draftReplaceable`). */
    const replacing = Boolean(api?.drafting) && window.dispatchEvent(new CustomEvent(DRAFT_REPLACE, { cancelable: true, detail: { discard: false } }));
    if (api?.drafting && !replacing) {
      event.preventDefault();
      return;
    }
    replacingRef.current = replacing;
    /* Drawing a rectangle must not also select text. */
    event.preventDefault();
    const at = pointIn(event);
    if (!replacing) setDraft(null);
    setDrag({ x1: at.x, y1: at.y, x2: at.x, y2: at.y });
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  /* The empty box being replaced stays until the drag is big enough to be an area: one outline and one box at any moment. */
  const replacingRef = useRef(false);
  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    const at = pointIn(event);
    if (replacingRef.current && Math.abs(at.x - drag.x1) >= MIN_REGION && Math.abs(at.y - drag.y1) >= MIN_REGION) {
      replacingRef.current = false;
      window.dispatchEvent(new CustomEvent(DRAFT_REPLACE, { cancelable: true, detail: { discard: true } }));
    }
    setDrag({ ...drag, x2: at.x, y2: at.y });
  };

  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    const box = drag;
    setDrag(null);
    replacingRef.current = false;
    if (
      Math.abs(box.x2 - box.x1) < MIN_REGION ||
      Math.abs(box.y2 - box.y1) < MIN_REGION
    )
      return;
    event.stopPropagation();
    setDraft(asRegion(box));
    setNote("");
  };

  /**
   * The handoff picture: the whole picture with the outline burned in. No number: a note's number follows the review row's order
   * and changes over time, and the prompt and the drain listing name notes by id.
   */
  const annotate = useCallback(
    async (region: CanvasRegion): Promise<string | null> => {
      if (!picture) return null;
      const canvas = document.createElement("canvas");
      canvas.width = picture.w;
      canvas.height = picture.h;
      const ctx = canvas.getContext("2d");
      if (!ctx || !(await picture.draw(ctx))) return null;
      const x = (region.xPct / 100) * picture.w;
      const y = (region.yPct / 100) * picture.h;
      const rw = (region.wPct / 100) * picture.w;
      const rh = (region.hPct / 100) * picture.h;
      /* Red, so the outline is findable on any design. */
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = "#e11d48";
      ctx.strokeRect(x, y, rw, rh);
      return canvas.toDataURL("image/png");
    },
    [picture],
  );

  const save = async () => {
    if (!draft || !picture || note.trim().length === 0) return;
    const image = await annotate(draft);
    if (!image) return;
    setSaving(true);
    let staged: Awaited<ReturnType<typeof newPictures.prepare>> = null;
    try {
      staged = await newPictures.prepare();
      if (!staged) return;
      await onSave({
        screenId: target.screenId,
        groupId: target.groupId,
        region: draft,
        note: note.trim(),
        image,
        shotHash: picture.hash,
        ...(staged.refs.length > 0 ? { attachments: staged.refs } : {}),
      });
      setDraft(null);
      setNote("");
    } catch (error) {
      if (staged) newPictures.release(staged.tokens);
      throw error;
    } finally {
      setSaving(false);
    }
  };

  /** Another round on a comment already answered: new words, new picture, back into the agent's queue. */
  const sendFeedback = async (draft: { id: string; note: string }) => {
    if (!picture) return;
    const pin = pins.find((one) => one.comment.id === draft.id);
    if (!pin) return;
    const image = await annotate(pin.comment.region);
    if (!image) return;
    setSaving(true);
    let staged: Awaited<ReturnType<typeof pinPictures.prepare>> = null;
    try {
      staged = await pinPictures.prepare();
      if (!staged) return;
      await onFeedback(draft.id, draft.note.trim(), image, picture.hash, staged.refs.length > 0 ? staged.refs : undefined);
      setPinDraft(null);
    } catch (error) {
      if (staged) pinPictures.release(staged.tokens);
      throw error;
    } finally {
      setSaving(false);
    }
  };

  /** Send the pin draft: another round of feedback, or the rewritten words and pictures (nothing else about the comment changes). */
  const sendPinDraft = async () => {
    if (!pinDraft || pinDraft.note.trim().length === 0) return;
    if (pinDraft.mode === "feedback") return sendFeedback(pinDraft);
    setSaving(true);
    try {
      const staged = pinPictures.changed ? await pinPictures.prepare() : { refs: undefined, tokens: [] };
      if (!staged) return;
      await onEditPin(pinDraft.id, pinDraft.note.trim(), staged.refs).catch((error: unknown) => {
        pinPictures.release(staged.tokens);
        throw error;
      });
      setPinDraft(null);
    } finally {
      setSaving(false);
    }
  };

  /**
   * A press outside closes an open pin. Capture phase, so it runs before the pan handler; the pin buttons are
   * excluded, or opening one would close it again.
   */
  useEffect(() => {
    /* Only the frame that renders the open pin listens; every other frame's `popRef` is null and would close it. */
    if (!live || !pins.some((pin) => pin.comment.id === live)) return;
    const closeIfOutside = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (popRef.current?.contains(target ?? null)) return;
      /* Words being written in the box (another round, an edit, an answer) keep it open until its own controls close it. */
      if ((pinDraft && pinDraft.id === live) || answerTyped) return;
      if (target instanceof Element && target.closest("[data-canvas-pin], [data-canvas-evidence-large], [data-canvas-peek]"))
        return;
      onOpenPin(null);
    };
    document.addEventListener("pointerdown", closeIfOutside, true);
    return () =>
      document.removeEventListener("pointerdown", closeIfOutside, true);
  }, [live, onOpenPin, pins, pinDraft, answerTyped]);

  /**
   * A comment's pin or outlined area pressed. While a draft is written anywhere on the canvas, the comment opens read-only beside
   * it (`PeekBox`), and its own note's pin does nothing; otherwise it opens, or closes when it is the open one.
   */
  const press = (id: string) => {
    if (api?.drafting) {
      if (id !== openPin) api.setPeek?.(api.peek === id ? null : id);
      return;
    }
    onOpenPin(live === id ? null : id);
  };
  const pressNow = useRef(press);
  pressNow.current = press;
  /** The drawn note whose outlined area holds a point (percent of the picture), the smallest where several do. */
  /*
   * The box that has the focus decides the frame whose other outlines step back: the box holding the focused element, or with the
   * focus in none, the draft being written (a new note, an edit, another round, an answer typed), else the open note's box. On that
   * frame only the box's own outline is drawn (`lit`: a note's id, or "draft" for a new note's area); every frame without it draws
   * all of its outlines. Only a layer holding a box follows the focus, so the canvas's other frames are not drawn again on it.
   */
  const layerRef = useRef<HTMLDivElement | null>(null);
  const peekHere = Boolean(api?.peek && api.peek !== openPin && pins.some((one) => one.comment.id === api.peek));
  const holdsBox = draft !== null || boxOpenHere || peekHere;
  const [, setFocusMoved] = useState(0);
  useEffect(() => {
    if (!holdsBox) return;
    const moved = () => setFocusMoved((n) => n + 1);
    document.addEventListener("focusin", moved);
    document.addEventListener("focusout", moved);
    return () => {
      document.removeEventListener("focusin", moved);
      document.removeEventListener("focusout", moved);
    };
  }, [holdsBox]);
  let lit: string | null = null;
  if (holdsBox && typeof document !== "undefined") {
    const focused = document.activeElement?.closest?.("[data-canvas-draft-box], [data-canvas-pin-open], [data-canvas-peek]") ?? null;
    if (focused) {
      /* A box of this layer's notes, also when review mode draws it elsewhere (its column, or the layer over its picture). */
      const ownBox = focused.getAttribute("data-canvas-pin-open");
      if (layerRef.current?.contains(focused) || (ownBox !== null && pins.some((pin) => pin.comment.id === ownBox)))
        lit = focused.hasAttribute("data-canvas-draft-box") ? "draft" : (focused.getAttribute("data-canvas-pin-open") ?? focused.getAttribute("data-canvas-peek"));
    } else if (draft !== null) lit = "draft";
    else if (boxOpenHere && (!api?.drafting || (pinDraft !== null && pinDraft.id === openPin) || answerTyped)) lit = openPin;
  }
  const quiet = (id: string) => lit !== null && lit !== id;
  const drawn = pins.filter((one) => !hiddenPins.has(one.comment.id) && !fadingPins.includes(one.comment.id) && !quiet(one.comment.id));
  const areaAt = (x: number, y: number) =>
    drawn
      .filter(({ comment: { region } }) => x >= region.xPct && x <= region.xPct + region.wPct && y >= region.yPct && y <= region.yPct + region.hPct)
      .sort((a, b) => a.comment.region.wPct * a.comment.region.hPct - b.comment.region.wPct * b.comment.region.hPct)[0]?.comment.id ?? null;
  const areaAtNow = useRef(areaAt);
  areaAtNow.current = areaAt;
  /*
   * A click on a comment's outlined area opens it, as its pin does: a press let go where it started, on the picture, not on a pin,
   * a box or a control. A press that moves is a pan, or in comment mode a drag that draws. The press is seen starting on the
   * layer's parent (the layer lets presses through to the picture outside comment mode), and its end on the window: the canvas
   * takes the pointer for its pan, so the release, and any click, land on the canvas rather than on the picture.
   */
  useEffect(() => {
    const layer = layerRef.current;
    const host = layer?.parentElement;
    if (!layer || !host || hidden) return;
    let down: { x: number; y: number; id: number } | null = null;
    const onDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      down =
        event.button === 0 && !target?.closest?.("[data-canvas-chrome], button, a, input, textarea, select")
          ? { x: event.clientX, y: event.clientY, id: event.pointerId }
          : null;
    };
    const onUp = (event: PointerEvent) => {
      const from = down;
      down = null;
      if (!from || from.id !== event.pointerId || Math.hypot(event.clientX - from.x, event.clientY - from.y) > CLICK_SLOP) return;
      const rect = layer.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const id = areaAtNow.current(((event.clientX - rect.left) / rect.width) * 100, ((event.clientY - rect.top) / rect.height) * 100);
      if (id) pressNow.current(id);
    };
    host.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointerup", onUp, true);
    return () => {
      host.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointerup", onUp, true);
    };
  }, [hidden]);

  /* While the empty box being replaced still stands, the drag draws no second outline. */
  const dragBox = drag && !replacingRef.current ? asRegion(drag) : null;

  /* The drop below the region's top is capped at 420 frame pixels, so on a tall frame the box stays near the drag. */
  const dropPct = (region: CanvasRegion) => boxDropPct(region, h);

  /**
   * Where a note box hangs: the region's left edge, or its right edge past the middle, so it stays by its region. Below
   * the region, or above it when `above` (its buttons would otherwise sit under the window's edge or the review row).
   */
  const boxAnchor = (region: CanvasRegion, above = false, move = { x: boxShift, y: boxNudge }) => {
    const flip = region.xPct + region.wPct / 2 > 55;
    return {
      ...(flip
        ? { right: `${100 - (region.xPct + region.wPct)}%` }
        : { left: `${region.xPct}%` }),
      ...(above
        ? { bottom: `${100 - region.yPct}%`, marginBottom: 12 }
        : { top: `${region.yPct + dropPct(region)}%`, marginTop: 12 }),
      width: NOTE_BOX_W,
      /* Screen-constant, growing away from the corner it hangs from rather than across the frame. The move that keeps it on
         screen is in screen pixels, so it is scaled by the same factor. */
      transform: `translate(calc(${move.x}px * var(--canvas-inv-zoom, 1)), calc(${move.y}px * var(--canvas-inv-zoom, 1))) scale(var(--canvas-inv-zoom, 1))`,
      transformOrigin: `${above ? "bottom" : "top"} ${flip ? "right" : "left"}`,
    };
  };

  /**
   * A note box appears and leaves with the motion of the canvas's other panels (`PANEL_MOTION` through `useOpenState`), on a
   * surface inside the placed box: the placed box keeps its own transform (the zoom and the move that keeps it on screen), which
   * must never animate, so only the surface fades and travels. A box stays mounted through its exit, showing what it showed.
   */
  const lastDraft = useRef<CanvasRegion | null>(null);
  if (draft) lastDraft.current = draft;
  const [draftPresent, draftOpen] = useOpenState(draft !== null);
  const shownDraft = draft ?? (draftPresent ? lastDraft.current : null);
  const draftDrag = useBoxDrag(draft !== null);
  const surface = (open: boolean) => ({
    "data-open": open,
    className: cn(NOTE_BOX_FILL, PANEL_MOTION, SURFACE_TAKING),
    style: { ...MOTION_STYLE, ...AT_SCREEN_SIZE, borderRadius: NOTE_BOX_RADIUS, boxShadow: NOTE_BOX_SHADOW, padding: 14 },
  });

  /**
   * Below or above, measured when a box opens or changes what it holds (`placeBox`): below when it fits between the top bars
   * and the bottom limit (the window's edge, or the review row), else above the region, else moved until it does. The bars
   * and the review row sit over the canvas, so a box under them would hide the words typed or the buttons that save them.
   * Measured again whenever the open box changes height (an earlier round expanded or folded, an answer shown), so it stays
   * whole as it grows.
   */
  const openRegion = draft ?? pins.find((one) => one.comment.id === live)?.comment.region ?? null;
  useLayoutEffect(() => {
    const box = draft ? draftBoxRef.current : popRef.current;
    const layer = box?.offsetParent;
    /* A box leaving keeps the place it had, so it fades where it stood. */
    if (!box || !layer || !openRegion) return;
    const place = () => {
      const area = layer.getBoundingClientRect();
      /* An open pin's box keeps its side and is kept whole by moving the view (`placeOpenBox`); moved over its region only as a
         last resort. A new note's box is placed as before. */
      const placing = !draft && live && api?.freeArea ? { api, id: live, free: api.freeArea() } : null;
      if (placing && layer instanceof HTMLElement) {
        const { free } = placing;
        /* Where the layer will stand once the view has finished the move already asked for. */
        const asked = panAsked.current;
        const ahead = asked && performance.now() - asked.at < PAN_SETTLE_MS ? asked.dy - (area.top - asked.from) : 0;
        if (asked && Math.abs(ahead) < 0.5) panAsked.current = null;
        const areaTop = area.top + ahead;
        /* Never taller than the room between the top bars and the review row: its words scroll inside, so it always lands whole. */
        const surface = box.querySelector<HTMLElement>("[data-canvas-note-surface]");
        const cap = `${Math.floor(boxCap(free))}px`;
        if (surface && surface.style.maxHeight !== cap) surface.style.maxHeight = cap;
        const height = box.getBoundingClientRect().height;
        const z = area.height / Math.max(1, layer.offsetHeight);
        const regionTop = areaTop + (openRegion.yPct / 100) * area.height;
        const anchorBottom = areaTop + ((openRegion.yPct + dropPct(openRegion)) / 100) * area.height;
        const placed = placeOpenBox({
          free,
          regionTop,
          belowTop: anchorBottom + BOX_GAP * z,
          aboveBottom: regionTop - BOX_GAP * z,
          boxLeft: box.getBoundingClientRect().left - boxShiftNow.current,
          boxH: height,
          above: opensAbove(openRegion),
        });
        placing.api.boxShown?.(placing.id, height);
        setBoxShift(placed.shiftX);
        if (!placed.last) {
          setBoxAbove(placed.above);
          setBoxNudge(0);
          if (Math.abs(placed.panY) >= 0.5) {
            placing.api.panBy?.(0, placed.panY);
            panAsked.current = { dy: ahead + placed.panY, from: area.top, at: performance.now() };
          }
          return;
        }
        const regionBottom = areaTop + ((openRegion.yPct + openRegion.hPct) / 100) * area.height;
        const last = placeBox({ regionTop, regionBottom, anchorBottom, height, gap: 12, top: free.top + 12, bottom: free.bottom - 12 });
        setBoxAbove(last.above);
        setBoxNudge(last.nudge);
        return;
      }
      const rows = [...document.querySelectorAll("[data-canvas-review-row], [data-canvas-undo]")].map((one) => one.getBoundingClientRect()).filter((one) => one.height > 0);
      const bottom = Math.min(window.innerHeight, ...rows.map((one) => one.top)) - 12;
      /* The top bars: the view's toolbar and the zoom bar, whichever reaches lower. */
      const bars = [...document.querySelectorAll("[data-canvas-toolbar], [data-canvas-zoombar]")].map((bar) => bar.getBoundingClientRect()).filter((bar) => bar.height > 0);
      const top = Math.max(0, ...bars.map((bar) => bar.bottom)) + 12;
      const regionTop = area.top + (openRegion.yPct / 100) * area.height;
      const regionBottom = area.top + ((openRegion.yPct + openRegion.hPct) / 100) * area.height;
      const anchorBottom = area.top + ((openRegion.yPct + dropPct(openRegion)) / 100) * area.height;
      const placed = placeBox({ regionTop, regionBottom, anchorBottom, height: box.getBoundingClientRect().height, gap: 12, top, bottom });
      setBoxAbove(placed.above);
      setBoxNudge(placed.nudge);
    };
    place();
    /*
     * A move (above or below, the nudge) does not change the box's size, so only a change in what it holds re-places it. The
     * observer also reports the size it starts with, while the view still glides by the move just asked: placing again then would
     * read the box where it stood before that move and ask for it a second time, carrying the box past the window's edge.
     */
    if (typeof ResizeObserver === "undefined") return;
    let placedAt = box.getBoundingClientRect().height;
    const resized = new ResizeObserver(() => {
      const height = box.getBoundingClientRect().height;
      if (Math.abs(height - placedAt) < 0.5) return;
      place();
      placedAt = box.getBoundingClientRect().height;
    });
    resized.observe(box);
    return () => resized.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, draft, pinDraft?.id, pinDraft?.mode, shownBox]);

  /*
   * The read-only box (`PeekNote`): another comment opened while a draft is written, beside the draft and never over it
   * (`placeBeside`), without moving the view. `peekMove` is how far it is moved from its usual place under its area, screen pixels.
   */
  const peekId = api?.peek && api.peek !== openPin && pins.some((one) => one.comment.id === api.peek) ? api.peek : null;
  useEffect(() => setPeekPick(null), [peekId]);
  const [peekMove, setPeekMove] = useState({ x: 0, y: 0 });
  const peekMoveNow = useRef(peekMove);
  peekMoveNow.current = peekMove;
  const [shownPeek, setShownPeek] = useState<HTMLDivElement | null>(null);
  const [peekRef] = useState(() => {
    let node: HTMLDivElement | null = null;
    return {
      get current() {
        return node;
      },
      set current(value: HTMLDivElement | null) {
        node = value;
        setShownPeek(value);
      },
    } as React.MutableRefObject<HTMLDivElement | null>;
  });
  const peekRegion = peekId ? (pins.find((one) => one.comment.id === peekId)?.comment.region ?? null) : null;
  useLayoutEffect(() => {
    const box = shownPeek;
    const host = layerRef.current;
    if (!box || !host || !peekRegion) return;
    const place = () => {
      const rect = box.getBoundingClientRect();
      const was = peekMoveNow.current;
      const below = { x: rect.left - was.x, y: rect.top - was.y };
      const area = host.getBoundingClientRect();
      const z = area.height / Math.max(1, host.offsetHeight);
      const regionTop = area.top + (peekRegion.yPct / 100) * area.height;
      const drafted = document.querySelector("[data-canvas-draft-box]") ?? document.querySelector("[data-canvas-pin-open]");
      const d = drafted?.getBoundingClientRect();
      const at = placeBeside({
        free: api?.freeArea?.() ?? { top: 0, bottom: window.innerHeight, left: 0, right: window.innerWidth },
        view: { w: window.innerWidth, h: window.innerHeight },
        draft: d ? { x: d.left, y: d.top, w: d.width, h: d.height } : null,
        box: { w: rect.width, h: rect.height },
        below,
        above: { x: below.x, y: regionTop - BOX_GAP * z - rect.height },
      });
      const next = { x: at.x - below.x, y: at.y - below.y };
      if (Math.abs(next.x - was.x) >= 0.5 || Math.abs(next.y - was.y) >= 0.5) setPeekMove(next);
    };
    place();
    if (typeof ResizeObserver === "undefined") return;
    const resized = new ResizeObserver(place);
    resized.observe(box);
    const drafted = document.querySelector("[data-canvas-draft-box]") ?? document.querySelector("[data-canvas-pin-open]");
    if (drafted) resized.observe(drafted);
    return () => resized.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [peekId, shownPeek]);
  /* Escape closes the read-only box first, before anything else takes it (the draft's own Escape comes with the next press). */
  useEffect(() => {
    if (!peekId) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      event.preventDefault();
      api?.setPeek?.(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [peekId]);

  return (
    <div
      ref={layerRef}
      className={cn(
        "absolute inset-0",
        commenting && !hidden ? "cursor-crosshair" : "pointer-events-none",
      )}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
    >
      {/* Saved comments: the region, and a marker that opens it. */}
      {hidden
        ? null
        : pins.map(({ comment, n }) => (
        <div key={comment.id}>
          {(unlit === comment.id && isOpen(comment.id)) || (hiddenPins.has(comment.id) && !fadingPins.includes(comment.id)) ? null : (
            <>
            <Outline region={comment.region} open={isOpen(comment.id)} quiet={quiet(comment.id)} tone={noteTone(comment)} leaving={fadingPins.includes(comment.id)} />
          <button
            type="button"
            /* The press area: invisible, centered on the disc, which draws the pin and the keyboard's ring. */
            className="group pointer-events-auto absolute grid place-items-center rounded-full outline-none"
            data-canvas-pin-tone={noteTone(comment)}
            style={{
              left: `${comment.region.xPct}%`,
              top: `${comment.region.yPct}%`,
              width: PIN_HIT,
              height: PIN_HIT,
              marginLeft: PIN_INSET - PIN_HIT / 2,
              marginTop: PIN_INSET - PIN_HIT / 2,
              /* The open note's pin over any other pin at its place, so the number seen there is the open note's. */
              ...(openPin === comment.id ? { zIndex: 1 } : {}),
              ...(fadingPins.includes(comment.id) ? LEAVING_STYLE : {}),
            }}
            tabIndex={fadingPins.includes(comment.id) ? -1 : undefined}
            aria-hidden={fadingPins.includes(comment.id) ? true : undefined}
            data-canvas-chrome=""
            data-canvas-pin={comment.id}
            data-canvas-pin-current={openPin === comment.id ? "" : undefined}
            data-canvas-new={openPin === comment.id ? "open-pin" : undefined}
            title={comment.note}
            /* Clickable in either mode: otherwise the press reaches the annotation layer and starts a new outline. */
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => press(comment.id)}
          >
            <span
              className={cn(
                "grid place-items-center rounded-full transition-transform motion-reduce:transition-none",
                "font-semibold group-hover:scale-105",
                /* The pin's shadow as a class, not a style, so the focus ring draws beside it. */
                PIN_SHADOW,
                FOCUS_RING_ON_PART,
                /* Every pin solid in its outline's color with a white number, the open one too: its faded outline is what marks it. */
                "text-[hsl(210_40%_98%)]",
              )}
              style={{ ...MOTION_STYLE, backgroundColor: toneColor(noteTone(comment)), width: PIN_SIZE, height: PIN_SIZE, fontSize: String(n).length > 2 ? CHIP_SIZE_LONG : CHIP_SIZE }}
              data-canvas-pin-disc=""
            >
              {n}
            </span>
          </button>
            </>
          )}
          <BoxPresence
            id={comment.id}
            open={isOpen(comment.id)}
            inColumn={Boolean(api?.panel) && openPin === comment.id}
            place={boxAnchor(comment.region, boxAbove)}
            boxRef={popRef}
            band={(comment.history?.length ?? 0) > 0 ? TABS_BAND : TOP_BAND}
            top={
              <>
                {/* An X, not a button in the row. Closing is not one of the decisions being offered. First in the box's order, so
                    the Tab key goes from the round tabs into the round. In review mode it closes the mode. */}
                <button
                  type="button"
                  aria-label="Close"
                  className={NOTE_CLOSE}
                  onClick={() => (api?.panel && openPin === comment.id ? api.panel.onClose() : onOpenPin(null))}
                  data-canvas-box-close=""
                >
                  <IconClose size={16} />
                </button>
                {comment.history?.length ? (
                  <>
                    <RoundTabs count={comment.history.length + 1} shown={roundOf(roundPick, comment)} onShow={(n) => setRoundPick({ id: comment.id, n })} ids={roundIds(comment.id)} />
                  </>
                ) : null}
              </>
            }
            measure={api?.measuring === comment.id && openPin !== comment.id ? (height) => api.boxMeasured?.(comment.id, Math.min(height, boxCap(api.freeArea?.() ?? { top: 0, bottom: window.innerHeight }))) : undefined}>
            {() => {
              /* A comment sent back has one tab per round; the box shows one round at a time, the newest when it opens. */
              const rounds = (comment.history?.length ?? 0) + 1;
              const tabbed = rounds > 1;
              const shown = roundOf(roundPick, comment);
              const ids = roundIds(comment.id);
              const panel = (n: number) => (tabbed ? { role: "tabpanel", id: ids(n).panel, "aria-labelledby": ids(n).tab, "data-canvas-round": n } : {});
              return (
            <>
              {tabbed && shown < rounds ? (
                /* Read only, so the panel itself takes the focus after the tabs. */
                <div {...panel(shown)} tabIndex={0} className={cn("rounded-lg", FOCUS_RING)}>
                  <EarlierRound comment={comment} round={comment.history![shown - 1]} n={shown} />
                  {/* The eye hides the whole comment's highlight, so it stays on every round; nothing else acts on an earlier one. */}
                  <div className={cn(PIECE_GAP, "flex", PINNED_ROW)} data-canvas-pinned-row="">
                    {eye(comment.id)}
                  </div>
                </div>
              ) : null}
              {/* The newest round stays drawn while an earlier one is shown, so an answer or words being written keep their place. */}
              <div {...panel(rounds)} hidden={shown !== rounds}>
              <Piece first label={YOU_LABEL} mark={{ "data-canvas-round-words": "" }}>
                <p className={PIECE_TEXT}>{comment.note}</p>
                {pinDraft?.id === comment.id && pinDraft.mode === "edit" ? null : <SavedPictures canvas={api?.canvas ?? ""} list={comment.attachments} />}
              </Piece>

              {lostLine("answer", comment.id)}
              {/* The agent's question and answer under the words, in the order they happened, the newest last, right above the
                  actions, each shown whole. */}
              {exchangesOf(comment).map((exchange) => {
                const { kind, box } = exchange;
                const key = `${comment.id}:${kind}`;
                const choices =
                  kind === "question" ? (
                    pinDraft?.id === comment.id ? null : (
                      <NoteChoices
                        key={`${comment.id}:question`}
                        comment={comment}
                        box={box}
                        mode={choiceModeOf(comment, box)}
                        onEdit={() => startPinDraft({ id: comment.id, note: comment.note, mode: "edit" })}
                        onDelete={() => {
                          onOpenPin(null);
                          onDeletePin(comment.id);
                        }}
                        lead={eye(comment.id, false)}
                        onTyping={typingAnswer(comment.id)}
                        restore={restoredAnswer(comment.id) ?? backAnswer(comment.id)}
                      />
                    )
                  ) : box.options?.length && pinDraft?.id !== comment.id ? (
                    <NoteChoices key={`${comment.id}:answer`} comment={comment} box={box} mode={choiceModeOf(comment, box)} lead={eye(comment.id, false)} onTyping={typingAnswer(comment.id)} restore={restoredAnswer(comment.id) ?? backAnswer(comment.id)} />
                  ) : null;
                return (
                  <Fragment key={key}>
                    <Piece
                      label={AGENT_LABEL}
                      mark={{ ...(kind === "question" ? { "data-canvas-question": comment.id } : { "data-canvas-answer": comment.id }), "data-canvas-exchange": kind }}
                    >
                      <p className={PIECE_TEXT}>{box.text}</p>
                      <SavedPictures canvas={api?.canvas ?? ""} list={box.pictures} />
                      {kind === "question" ? <QuestionBoxLine canvas={api?.canvas ?? ""} id={comment.id} /> : null}
                    </Piece>
                    {choices}
                  </Fragment>
                );
              })}

              {/**
               * Waiting (not read, or not recaptured since): Edit and Delete. Reviewable: Approve deletes the
               * comment, and Dismiss asks for another round on the same rectangle, reopening it.
               */}
              {pinDraft?.id === comment.id ? (
                <>
                  <PictureField pictures={pinPictures} gap={PIECE_GAP}>
                  <textarea
                    autoFocus
                    rows={3}
                    value={pinDraft.note}
                    placeholder={pinDraft.mode === "feedback" ? "What is still wrong?" : undefined}
                    className={fieldClass(pinPictures, PIECE_GAP)}
                    style={{ minHeight: 112 }}
                    ref={pinPictures.fieldRef}
                    onPaste={pinPictures.onPaste}
                    onChange={(event) => setPinDraft({ ...pinDraft, note: event.target.value })}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void sendPinDraft();
                    }}
                  />
                  </PictureField>
                  {lostLine("pin", comment.id)}
                  <div className={cn(PIECE_GAP, "flex justify-end gap-1.5", PINNED_ROW)} data-canvas-pinned-row="">
                    {eye(comment.id)}
                    <button
                      key="cancel"
                      type="button"
                      className={NOTE_GHOST}
                      onClick={() => saving || setPinDraft(null)}
                    >
                      Cancel
                    </button>
                    <SaveButton
                      key={pinDraft.mode === "feedback" ? "send" : "save"}
                      busy={saving}
                      empty={pinDraft.note.trim().length === 0}
                      label={pinDraft.mode === "feedback" ? "Send" : "Save"}
                      busyLabel={pinDraft.mode === "feedback" ? "Send" : "Saving"}
                      onPress={() => void sendPinDraft()}
                    />
                  </div>
                </>
              ) : choiceShown(comment) ? null : reviewable(comment) && comment.approvedAt ? (
                /* Approved while the review runs: it keeps its place, grey, and can be taken back. */
                <div className={cn(PIECE_GAP, "flex justify-end gap-1.5", PINNED_ROW)} data-canvas-pinned-row="">
                  {eye(comment.id)}
                  <button key="undo-approve" type="button" className={NOTE_SECONDARY} data-canvas-undo-approve={comment.id} onClick={() => api?.undoApprove(comment.id)}>
                    Undo Approve
                  </button>
                </div>
              ) : reviewable(comment) ? (
                <div className={cn(PIECE_GAP, "flex justify-end gap-1.5", PINNED_ROW)} data-canvas-pinned-row="">
                  {eye(comment.id)}
                  <button
                    key="dismiss"
                    type="button"
                    className={NOTE_GHOST}
                    onClick={() => startPinDraft({ id: comment.id, note: "", mode: "feedback" })}
                  >
                    Dismiss
                  </button>
                  {/* Review mode walks the items: there the one way to approve is Approve & Next. */}
                  {api?.panel ? null : (
                    <button
                      key="approve"
                      type="button"
                      className={NOTE_SECONDARY}
                      data-canvas-new="approve-next"
                      onClick={() => {
                        onOpenPin(null);
                        onDeletePin(comment.id, true);
                      }}
                    >
                      Approve
                    </button>
                  )}
                  <button
                    key="approve-next"
                    type="button"
                    className={NOTE_PRIMARY}
                    data-canvas-new="approve-next"
                    onClick={() => {
                      onOpenPin(null);
                      onDeletePin(comment.id);
                    }}
                  >
                    Approve &amp; Next
                  </button>
                </div>
              ) : (
                <div className={cn(PIECE_GAP, "flex justify-end gap-1.5", PINNED_ROW)} data-canvas-pinned-row="">
                  {eye(comment.id)}
                  <button
                    key="delete"
                    type="button"
                    className={NOTE_DANGER}
                    onClick={() => {
                      onOpenPin(null);
                      onDeletePin(comment.id);
                    }}
                  >
                    Delete
                  </button>
                  <button
                    key="edit"
                    type="button"
                    className={NOTE_PRIMARY}
                    onClick={() => startPinDraft({ id: comment.id, note: comment.note, mode: "edit" })}
                  >
                    Edit
                  </button>
                </div>
              )}
              </div>
            </>
              );
            }}
          </BoxPresence>
          <BoxPresence
            id={comment.id}
            open={peekId === comment.id}
            place={boxAnchor(comment.region, false, peekMove)}
            boxRef={peekRef}
            peek
            {...(comment.history?.length
              ? {
                  band: TABS_BAND,
                  top: (
                    <>
                      {api?.panel ? null : (
                        <button type="button" aria-label="Close" className={NOTE_CLOSE} onClick={() => api?.setPeek?.(null)} data-canvas-peek-close="">
                          <IconClose size={16} />
                        </button>
                      )}
                      <RoundTabs count={comment.history.length + 1} shown={roundOf(peekPick, comment)} onShow={(n) => setPeekPick({ id: comment.id, n })} ids={roundIds(comment.id, true)} />
                      </>
                  ),
                }
              : {})}
          >
            {() => <PeekNote comment={comment} onClose={() => api?.setPeek?.(null)} shown={roundOf(peekPick, comment)} ids={roundIds(comment.id, true)} />}
          </BoxPresence>
        </div>
      ))}

      {/* The outline being dragged. */}
      {dragBox ? (
        <Outline region={dragBox} fill="hsl(0 84.2% 60.2% / 0.1)" />
      ) : null}

      {/* The outline just drawn, and the note going with it. */}
      {shownDraft ? (
        <>
          {draft && unlit !== "draft" ? <Outline region={draft} /> : null}
          {inPanel(api?.panel?.draft, <div
            ref={draftBoxRef}
            className={cn("absolute z-[50] cursor-default", draft ? "pointer-events-auto" : "pointer-events-none")}
            style={boxAnchor(shownDraft, boxAbove)}
            data-canvas-chrome=""
            data-canvas-zoom-vars=""
            data-canvas-draft-box={draft ? "" : undefined}
            onPointerDown={(event) => event.stopPropagation()}
          >
          <div {...surface(draftOpen && Boolean(draft))} style={{ ...surface(false).style, ...draftDrag.style }} data-canvas-note-surface="">
            {draft ? draftDrag.strip : null}
            <PictureField pictures={newPictures} gap="">
            <textarea
              autoFocus
              value={note}
              rows={3}
              placeholder="What should change?"
              className={fieldClass(newPictures, "")}
              style={{ minHeight: 132 }}
              ref={newPictures.fieldRef}
              onPaste={newPictures.onPaste}
              onChange={(event) => setNote(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.metaKey || event.ctrlKey))
                  void save();
              }}
            />
            </PictureField>
            {lostLine("new")}
            <div className="mt-2.5 flex items-center justify-end">
              {eye("draft")}
              <div className="flex gap-1.5">
                <button
                  type="button"
                  className={NOTE_GHOST}
                  onClick={() => saving || setDraft(null)}
                >
                  Cancel
                </button>
                <SaveButton busy={saving} empty={note.trim().length === 0} label="Save" busyLabel="Saving" onPress={() => void save()} />
              </div>
            </div>
          </div>
          </div>)}
        </>
      ) : null}
    </div>
  );
}

/** A box drawn in a place review mode gives for it (`NoteBoxApi.panel`), else where it stands. */
const inPanel = (slot: HTMLElement | null | undefined, node: React.ReactElement) => (slot ? createPortal(node, slot) : node);

/**
 * One note's box, placed: it appears and leaves with the panels' motion (`PANEL_MOTION` through `useOpenState`) on its own, so
 * opening another note on the same frame fades this one out where it stood while the other fades in. The placed box keeps its
 * transform (the zoom and the move that keeps it on screen), which never animates; only the surface inside fades and travels.
 */
function BoxPresence({
  id,
  open,
  place,
  boxRef,
  children,
  measure,
  peek = false,
  top = null,
  band,
  inColumn = false,
}: {
  id: string;
  open: boolean;
  /** Review mode's reviewed note: drawn whole in the mode's column (`NoteBoxApi.panel.body`) rather than beside its outline. */
  inColumn?: boolean;
  place: React.CSSProperties;
  boxRef: React.MutableRefObject<HTMLDivElement | null>;
  children: () => React.ReactNode;
  /** Draws the box unseen while closed and reports its height on screen, so a landing keeps room for it (`noteLanding`). */
  measure?: (height: number) => void;
  /** The read-only box beside a draft (`PeekNote`): its own marks, and under the draft where they meet. */
  peek?: boolean;
  /** What sits in the band at the box's top, over its scrolled words (the X); the band is then as tall as the X's row. */
  top?: React.ReactNode;
  /** The band's height when what sits in it is taller than the X's row (the round tabs). */
  band?: number;
}) {
  const bandH = band ?? (top ? TOP_BAND : 14);
  const [present, shown] = useOpenState(open);
  const drag = useBoxDrag(open);
  /* The canvas turns a wheel into a pan; over a box whose words scroll, the wheel scrolls the box, as over a list of options. */
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey && surface.scrollHeight > surface.clientHeight) event.stopPropagation();
    };
    surface.addEventListener("wheel", onWheel);
    return () => surface.removeEventListener("wheel", onWheel);
  }, [present]);
  /* Where it stood when it was last open: a box leaving keeps that place while the open one is placed anew. */
  const kept = useRef(place);
  if (open) kept.current = place;
  const mode = useContext(NoteBoxContext)?.panel;
  /* In review mode the reviewed note's box is drawn whole in the mode's column, placed by it rather than beside the outline: the
     same box (its band with the X and the round tabs, its words), never dragged there. */
  if (mode?.body && inColumn)
    return open
      ? createPortal(
          <div className="pointer-events-auto relative shrink-0" style={{ width: mode.width ?? NOTE_BOX_W }} data-canvas-chrome="" data-canvas-pin-open={id} onPointerDown={(event) => event.stopPropagation()}>
            <div
              data-open={shown}
              className={cn("flex flex-col overflow-hidden", NOTE_BOX_FILL, PANEL_MOTION, SURFACE_TAKING)}
              style={{ ...MOTION_STYLE, ...AT_SCREEN_SIZE, borderRadius: NOTE_BOX_RADIUS, boxShadow: NOTE_BOX_SHADOW }}
              data-canvas-note-surface=""
            >
              <div className="relative shrink-0" style={{ height: bandH }}>
                {top}
              </div>
              <div
                ref={surfaceRef}
                className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain px-[14px] pb-[14px] has-[[data-canvas-pinned-row]]:pb-0", BOX_SCROLLBAR)}
                data-canvas-note-scroll=""
              >
                {children()}
              </div>
            </div>
          </div>,
          mode.body,
        )
      : null;
  if (!present) return measure ? <BoxMeasure onHeight={measure} band={bandH}>{children()}</BoxMeasure> : null;
  /* Any other box in review mode is placed as on the canvas, in the layer over the picture that its card never cuts. */
  return inPanel(mode?.draft, (
    <div
      ref={open ? boxRef : undefined}
      /* The canvas's grab cursor stops at the box: only its drag strip shows it (`useBoxDrag`). */
      className={cn("absolute cursor-default", peek ? "z-[49]" : "z-[50]", open ? "pointer-events-auto" : "pointer-events-none")}
      style={open ? place : kept.current}
      data-canvas-chrome=""
      data-canvas-zoom-vars=""
      data-canvas-pin-open={open && !peek ? id : undefined}
      data-canvas-pin-leaving={open || peek ? undefined : id}
      data-canvas-peek={open && peek ? id : undefined}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {/* One painted surface with one edge; inside it a band that never scrolls (the drag strip, the X) and the words, which
          scroll in a clear layer under the band and the pinned action row, never past the box's edge. */}
      <div
        data-open={shown && open}
        className={cn("flex flex-col overflow-hidden", NOTE_BOX_FILL, PANEL_MOTION, SURFACE_TAKING)}
        style={{ ...MOTION_STYLE, ...AT_SCREEN_SIZE, borderRadius: NOTE_BOX_RADIUS, boxShadow: NOTE_BOX_SHADOW, ...drag.style }}
        data-canvas-note-surface=""
      >
        <div className="relative shrink-0" style={{ height: bandH }}>
          {open ? <div {...drag.handle} className={cn(drag.handle.className, "absolute inset-0")} /> : null}
          {top}
        </div>
        <div
          ref={surfaceRef}
          className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain px-[14px] pb-[14px] has-[[data-canvas-pinned-row]]:pb-0", BOX_SCROLLBAR)}
          data-canvas-note-scroll=""
        >
          {children()}
        </div>
      </div>
    </div>
  ));
}

/**
 * The note box's own shell, at its width, placed by its parent rather than beside an outline: review mode draws the open note's
 * box in it, and the box of a changed or new screen, so every box there has the same fill, ring, radius, shadow and padding.
 */
export function NoteBoxShell({
  open,
  width = NOTE_BOX_W,
  boxRef,
  children,
  ...data
}: {
  open: boolean;
  /** The box's width: review mode narrows it in a narrow window. */
  width?: number;
  boxRef?: React.Ref<HTMLDivElement>;
  children: React.ReactNode;
} & { [key: `data-${string}`]: string | undefined }) {
  return (
    <div ref={boxRef} className="pointer-events-auto relative shrink-0" style={{ width }} data-canvas-chrome="" {...data} onPointerDown={(event) => event.stopPropagation()}>
      <div
        data-open={open}
        className={cn(NOTE_BOX_FILL, PANEL_MOTION, SURFACE_TAKING)}
        style={{ ...MOTION_STYLE, ...AT_SCREEN_SIZE, borderRadius: NOTE_BOX_RADIUS, boxShadow: NOTE_BOX_SHADOW, padding: 14 }}
        data-canvas-note-surface=""
      >
        {children}
      </div>
    </div>
  );
}

/**
 * An open box moved by hand, for as long as it stays open: pressed on its top strip (the padding above its first line) and
 * dragged, it follows the pointer, mouse, touch or pen, and stops at the window's edges, below the top bars and above the review
 * row where it can. Forgotten when the box closes, so it opens again by its highlight. The strip is the only place a drag starts,
 * so words stay selectable and fields, buttons and pictures keep their presses; the canvas never sees the drag.
 */
function useBoxDrag(open: boolean) {
  const [moved, setMoved] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (!open) setMoved(null);
  }, [open]);
  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const strip = event.currentTarget;
    const surface = strip.closest<HTMLElement>("[data-canvas-note-surface]");
    if (!surface) return;
    strip.setPointerCapture(event.pointerId);
    const start = { x: event.clientX, y: event.clientY, from: moved ?? { x: 0, y: 0 }, rect: surface.getBoundingClientRect() };
    const bars = [...document.querySelectorAll("[data-canvas-toolbar], [data-canvas-zoombar]")].map((one) => one.getBoundingClientRect()).filter((one) => one.height > 0);
    const rows = [...document.querySelectorAll("[data-canvas-review-row], [data-canvas-undo]")].map((one) => one.getBoundingClientRect()).filter((one) => one.height > 0);
    const top = Math.max(0, ...bars.map((one) => one.bottom));
    const bottom = Math.min(window.innerHeight, ...rows.map((one) => one.top));
    const move = (next: PointerEvent) => {
      const dx = next.clientX - start.x;
      const dy = next.clientY - start.y;
      const left = start.rect.left + dx;
      const upper = start.rect.top + dy;
      /* Inside the window; under the bars and over the review row when the box fits between them, else under the bars. */
      const x = Math.min(Math.max(left, 0), Math.max(0, window.innerWidth - start.rect.width)) - start.rect.left;
      const roomBottom = start.rect.height <= bottom - top ? bottom : window.innerHeight;
      const y = Math.min(Math.max(upper, top), Math.max(top, roomBottom - start.rect.height)) - start.rect.top;
      setMoved({ x: start.from.x + x, y: start.from.y + y });
    };
    const end = () => {
      strip.removeEventListener("pointermove", move);
      strip.removeEventListener("pointerup", end);
      strip.removeEventListener("pointercancel", end);
    };
    strip.addEventListener("pointermove", move);
    strip.addEventListener("pointerup", end);
    strip.addEventListener("pointercancel", end);
  };
  const style: CSSProperties = moved ? { translate: `${moved.x}px ${moved.y}px` } : {};
  /* The strip's own props: the cursors, touch taken by the drag, and the press that starts it. */
  const handle = { className: "cursor-grab touch-none active:cursor-grabbing", "data-canvas-box-drag": "", "aria-hidden": true, onPointerDown };
  /* A new note's box, whose words never scroll: the strip over its top padding. */
  const strip = (
    <div className="relative h-0">
      <div {...handle} style={{ position: "absolute", top: -14, left: -14, right: -14, height: 14 }} />
    </div>
  );
  return { style, strip, handle, moved };
}

/**
 * A box drawn unseen, out of the way and of the accessibility tree, at the box's width and padding, to learn its height before it
 * opens. Its width is on screen, as the open box's is, so its height is too.
 */
function BoxMeasure({ onHeight, band, children }: { onHeight: (height: number) => void; band: number; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (ref.current) onHeight(ref.current.offsetHeight);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div
      ref={ref}
      aria-hidden
      data-canvas-box-measure=""
      className="pointer-events-none absolute left-0 top-0"
      style={{ width: NOTE_BOX_W, padding: 14, paddingTop: band, visibility: "hidden" }}
    >
      {children}
    </div>
  );
}

/** `NOTE_SECONDARY`'s look with its ring and hover as the solid greys they draw on the box. */
const PEEK_SECONDARY = `h-9 rounded-full px-4 text-[0.8125rem] font-medium text-white ring-1 ring-[rgb(66_69_69)] transition-colors duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-[rgb(41_45_45)] ${FOCUS_RING}`;
/** The reviewed comment's eye in review mode, as words. */
export const HIDE_HIGHLIGHT = "Hide Highlight";
export const SHOW_HIGHLIGHT = "Show Highlight";
/** The read-only box's one action. */
export const PEEK_COPY = "Copy";
export const PEEK_COPIED = "Copied";

/**
 * Another comment, read while a draft is written (`CommentLayer`'s `press`): its words, its earlier rounds, the agent's answer or
 * question with what was offered and answered, and its pictures, which still open large. Nothing in it changes the comment: its
 * one action copies its words, to take into the draft. Its usual actions come back when the draft is saved or cancelled.
 */
function PeekNote({ comment, onClose, shown, ids }: { comment: CanvasComment; onClose: () => void; shown: number; ids: (n: number) => { tab: string; panel: string } }) {
  const api = useContext(NoteBoxContext);
  const [copied, setCopied] = useState<"copied" | "blocked" | null>(null);
  useEffect(() => {
    if (copied !== "copied") return;
    const timer = window.setTimeout(() => setCopied(null), COPIED_MS);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const offered = (box: Offered | null | undefined) => Boolean(box && (box.options?.length || box.reply));
  /* With more than one round, its tabs and X sit in the box's top band (`CommentLayer`), and one round shows at a time. */
  const rounds = (comment.history?.length ?? 0) + 1;
  const tabbed = rounds > 1;
  const panel = (n: number) => (tabbed ? { role: "tabpanel", id: ids(n).panel, "aria-labelledby": ids(n).tab, "data-canvas-round": n, tabIndex: 0, className: cn("rounded-lg", FOCUS_RING) } : {});
  return (
    /* Its text can be selected and copied, which the canvas's world otherwise prevents. */
    <div className="select-text">
      {tabbed || api?.panel ? null : (
        <button type="button" aria-label="Close" className={NOTE_CLOSE} onClick={onClose} data-canvas-peek-close="">
          <IconClose size={16} />
        </button>
      )}
      {tabbed && shown < rounds ? (
        <div {...panel(shown)}>
          <EarlierRound comment={comment} round={comment.history![shown - 1]} n={shown} />
        </div>
      ) : (
        <div {...panel(rounds)}>
          {/* Without tabs the X sits in the corner beside the first piece, so its words keep clear of it. */}
          <Piece first label={YOU_LABEL} mark={{ "data-canvas-round-words": "" }} className={tabbed ? undefined : "pr-9"}>
            <p className={PIECE_TEXT} data-canvas-peek-words="">
              {comment.note}
            </p>
            <SavedPictures canvas={api?.canvas ?? ""} list={comment.attachments} />
          </Piece>
          {comment.question?.text ? (
            <>
              <Piece label={AGENT_LABEL} mark={{ "data-canvas-question": comment.id }}>
                <p className={PIECE_TEXT}>{comment.question.text}</p>
                <SavedPictures canvas={api?.canvas ?? ""} list={comment.question.pictures} />
              </Piece>
              {offered(comment.question) ? <NoteChoices comment={comment} box={comment.question} mode="static" /> : null}
            </>
          ) : null}
          {comment.answer ? (
            <>
              <Piece label={AGENT_LABEL} mark={{ "data-canvas-answer": comment.id }}>
                <p className={PIECE_TEXT}>{comment.answer.text}</p>
                <SavedPictures canvas={api?.canvas ?? ""} list={comment.answer.pictures} />
              </Piece>
              {offered(comment.answer) ? <NoteChoices comment={comment} box={comment.answer} mode="static" /> : null}
            </>
          ) : null}
        </div>
      )}
      {copied === "blocked" ? (
        <p className="mt-3 text-[0.75rem] leading-snug text-[rgb(134_136_136)]" role="status">
          The browser blocked copying
        </p>
      ) : null}
      <div className={cn(PIECE_GAP, "flex justify-end")}>
        <button
          type="button"
          className={cn(PEEK_SECONDARY, "inline-flex items-center gap-1.5")}
          data-canvas-peek-copy=""
          onClick={() => void copyText(comment.note).then((done) => setCopied(done ? "copied" : "blocked"))}
        >
          {copied === "copied" ? <IconCheck size={16} /> : <IconCopy size={16} />}
          {copied === "copied" ? PEEK_COPIED : PEEK_COPY}
        </button>
      </div>
    </div>
  );
}

/** What the note boxes need from the canvas around them: its slug, whether its exploration has a question map, and the answers. */
export type NoteBoxApi = {
  canvas: string;
  mapped: boolean;
  /** Sends the reviewer's answer in a note's box (`sendReply`); the canvas takes the records it answers with. */
  sendReply: (id: string, reply: { option: number | null; text: string; attachments?: AttachmentRef[] }) => Promise<{ ok: boolean; status: number | null; listening: boolean; error: string | null }>;
  /** What became of the answers sent (`loadReplies`). */
  loadReplies: () => Promise<Array<{ id: string; state: "taken" | "sent" | "kept" }> | null>;
  /** Takes an approval back: the note waits for approval again, in the same place. */
  undoApprove: (id: string) => void;
  /** The note whose box is measured before its landing, unseen (`BoxMeasure`), and where its height goes. */
  measuring?: string | null;
  boxMeasured?: (id: string, height: number) => void;
  /** An open box's height on screen, kept for the next landing on the same note. */
  boxShown?: (id: string, height: number) => void;
  /** The part of the window the bars over the canvas leave free, the window's own pixels. */
  freeArea?: () => { top: number; bottom: number; left: number; right: number };
  /** Moves the view by screen pixels, so an open box stays whole. */
  panBy?: (dx: number, dy: number) => void;
  /** Whether a draft is in progress anywhere on the canvas (a new note, another round, an edit): nothing else opens meanwhile. */
  drafting?: boolean;
  /** Each comment layer says whether it holds a draft in progress, by its own key. */
  setDrafting?: (key: string, on: boolean) => void;
  /** A draft kept while its screen is out of view (`draft-keep.tsx`), taken back by the layer that draws its screen. */
  /** The drafts kept out of view that were written on the tab and device in view: the layer that draws each one's screen takes it back. */
  keptHere?: KeptDraft[];
  /** Every draft waiting at this tab and device, the ones kept by Escape included. */
  waitingHere?: KeptDraft[];
  /** A new comment's draft asked back where it waits, in view (`goToDraft`); `reopened` says it was taken. */
  reopen?: KeptDraft | null;
  reopened?: () => void;
  /** Each layer tells its draft in progress as it changes (null: none), and when it goes out of view, so the canvas keeps it. */
  reportDraft?: (key: string, draft: DraftRecord | null) => void;
  leaveDraft?: (key: string) => void;
  takeKeptDraft?: (draft: KeptDraft) => void;
  /** Opens a comment's box where it stands, the view unmoved (a kept edit, round or answer coming back). */
  openNow?: (id: string) => void;
  /** The comment open read-only beside a draft (`PeekNote`), at most one; it becomes the open note when the draft is saved or cancelled. */
  peek?: string | null;
  setPeek?: (id: string | null) => void;
  /**
   * Review mode's places: the column where the open note's box is drawn whole instead of beside its outline (`body`), and a layer
   * the picture's size over the picture, outside its card, where a new note's box is placed against its outline as on the canvas
   * (`draft`), where a note written during the visit opens again when its pin is pressed (`also`, its id); the strip under the
   * box where the reviewed comment's eye is a labeled button (`look`); the reviewed box's X closes the mode (`onClose`). Absent
   * on the canvas.
   */
  panel?: { body: HTMLElement | null; draft: HTMLElement | null; look?: HTMLElement | null; also?: string | null; width?: number; onClose: () => void } | null;
};

/** Provided by the canvas (`canvas-view.tsx`), so the comment layer reaches it without passing through every frame. */
export const NoteBoxContext = createContext<NoteBoxApi | null>(null);

/** How often an answer waiting for the agent asks what became of it, while its box is open. */
const REPLY_POLL_MS = 4000;
/** The options list scrolls inside the box past this height, in screen pixels: long options are shown whole, never cut. */
export const OPTIONS_MAX_H = 240;
/** The line under the field when Send is pressed with nothing picked and nothing typed. */
export const PICK_OR_WRITE = "Pick an option or write an answer";
/** What the box says once the answer reached a waiting agent. */
export const ANSWER_SENT = "Sent to Claude";

type Offered = { text: string; at?: string; options?: string[]; reply?: CanvasReply } & AgentPictures;

/**
 * What a box with something to answer shows: `form` (the options and the field, to answer), `sent` (the answer, waiting for the
 * agent), `static` (what was answered, once the agent worked the note).
 */
export function choiceModeOf(comment: CanvasComment, box: Offered): "form" | "sent" | "static" {
  const offered = offeredIn(comment);
  if (offered !== box) return "static";
  if (!box.reply) return "form";
  return comment.consumedAt ? "static" : "sent";
}

/** Whether the box's own answer controls stand in for its usual buttons (a question or options waiting to be answered or taken). */
const choiceShown = (comment: CanvasComment) => {
  const offered = offeredIn(comment);
  return Boolean(offered) && choiceModeOf(comment, offered as Offered) !== "static";
};

/**
 * The options of an answer or of the agent's question, the one field and the send button. A pick alone sends the pick; a pick with
 * words sends the words as a remark on it; words alone are the reviewer's own answer; nothing picked and nothing typed shows one
 * line under the field, and the button stays pressable. Once sent, the box shows what was sent and offers Change until the agent
 * has taken it, and Copy when no agent is waiting.
 */
export function NoteChoices({
  comment,
  box,
  mode,
  onEdit,
  onDelete,
  lead = null,
  onTyping,
  restore = null,
}: {
  comment: CanvasComment;
  box: Offered;
  mode: "form" | "sent" | "static";
  /**
   * Told what is typed as an answer, or null: a draft in progress, which keeps the box open and opens others read-only, and which
   * the canvas keeps when its screen goes out of view (`handOver` gives it the pictures).
   */
  onTyping?: (draft: { words: string; picked: number | null; handOver: () => CarriedPictures } | null) => void;
  /** An answer kept while its screen was out of view, written on from where it was. */
  restore?: { words: string; picked: number | null; pictures?: CarriedPictures } | null;
  /** For the agent's question: the note is the reviewer's to remove, with its question, as a waiting note is. */
  onDelete?: () => void;
  /** What starts the row of controls (the box's highlight eye), drawn whenever the row is. */
  lead?: React.ReactNode;
  /** For the agent's question: rewrite the note instead of answering, which drops the question. */
  onEdit?: () => void;
}) {
  const api = useContext(NoteBoxContext);
  const options = box.options ?? [];
  const [picked, setPicked] = useState<number | null>(restore ? restore.picked : (box.reply?.option ?? null));
  const [words, setWords] = useState(restore ? restore.words : (box.reply?.text ?? ""));
  const [changing, setChanging] = useState(false);
  const [missing, setMissing] = useState(false);
  const [sending, setSending] = useState(false);
  /** This box's own last send, until the canvas's poll says more. */
  const [outcome, setOutcome] = useState<"sent" | "kept" | "failed" | null>(null);
  const [why, setWhy] = useState("");
  const [polled, setPolled] = useState<"taken" | "sent" | "kept" | null>(null);
  const [copied, setCopied] = useState<"copied" | "blocked" | null>(null);
  /** A send that just went through: Sent, with its check, in Send's place for a moment, as Copy says Copied. */
  const [justSent, setJustSent] = useState(false);
  const scroller = useRef<HTMLDivElement | null>(null);
  const answering = mode === "form" || (mode === "sent" && changing);
  const shownPick = answering ? picked : (box.reply?.option ?? null);
  /* The answer's pictures: a changed answer starts from the ones it was sent with. */
  const pictures = usePictureDraft(api?.canvas ?? "", answering, changing ? box.reply?.attachments : undefined, `${mode}:${changing}`, sending, restore?.pictures);
  /* An answer on its way is no longer a draft: an Escape then closes the box and keeps nothing to bring back. */
  const typed = answering && words.trim().length > 0 && !sending;
  const onTypingNow = useRef(onTyping);
  onTypingNow.current = onTyping;
  const handOverNow = useRef(pictures.handOver);
  handOverNow.current = pictures.handOver;
  useEffect(
    () => onTypingNow.current?.(typed ? { words, picked, handOver: () => handOverNow.current() } : null),
    [typed, words, picked, pictures.items.length],
  );
  useEffect(() => () => onTypingNow.current?.(null), []);

  /* The canvas turns a wheel into a pan; over a list that can scroll, the wheel scrolls the list instead. */
  useEffect(() => {
    const list = scroller.current;
    if (!list) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey && list.scrollHeight > list.clientHeight) event.stopPropagation();
    };
    list.addEventListener("wheel", onWheel);
    return () => list.removeEventListener("wheel", onWheel);
  }, []);

  /* While the answer waits for the agent, what became of it: taken (no longer changeable), heard, or kept with no agent waiting. */
  useEffect(() => {
    if (mode !== "sent" || !api) return;
    let alive = true;
    const look = () =>
      void api.loadReplies().then((found) => {
        const mine = found?.find((one) => one.id === comment.id);
        if (alive && mine) setPolled(mine.state);
      });
    look();
    const timer = window.setInterval(look, REPLY_POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [api, mode, comment.id, box.reply?.at]);

  useEffect(() => {
    if (copied !== "copied") return;
    const timer = window.setTimeout(() => setCopied(null), COPIED_MS);
    return () => window.clearTimeout(timer);
  }, [copied]);
  useEffect(() => {
    if (!justSent) return;
    const timer = window.setTimeout(() => setJustSent(false), SENT_MS);
    return () => window.clearTimeout(timer);
  }, [justSent]);

  const send = async () => {
    if (picked === null && !words.trim()) {
      setMissing(true);
      return;
    }
    if (!api || sending) return;
    setSending(true);
    try {
      const staged = await pictures.prepare();
      if (!staged) return;
      const result = await api.sendReply(comment.id, { option: picked, text: words, ...(staged.refs.length > 0 ? { attachments: staged.refs } : {}) });
      if (!result.ok) {
        pictures.release(staged.tokens, false);
        setOutcome("failed");
        setWhy(result.error ? `Not sent: ${result.error}` : "Not sent. The canvas server is not answering");
        return;
      }
      setOutcome(result.listening ? "sent" : "kept");
      setPolled(null);
      setChanging(false);
      setJustSent(true);
    } finally {
      setSending(false);
    }
  };

  const state = polled === "taken" ? "taken" : outcome === "failed" ? "failed" : (polled ?? outcome);
  /*
   * A note the agent already worked shows what was answered (`static`); an answer sent from this box just now still says where it
   * went, as one on a note not yet worked does.
   */
  const toldHere = mode === "static" && (outcome === "sent" || outcome === "kept");
  /* Changeable until a wait has taken it, and only while the note waits for the agent. */
  const changeable = mode === "sent" && state !== "taken" && state !== "failed";
  const statusLine =
    (mode !== "sent" && !toldHere) || answering ? (outcome === "failed" ? why : null) : state === "kept" ? NO_AGENT_WAITING : state === "failed" ? why : ANSWER_SENT;
  const copy = async () =>
    setCopied((await copyText(replyPrompt({ canvas: api?.canvas ?? "", comment, mapped: api?.mapped ?? false }))) ? "copied" : "blocked");

  return (
    /* No box of its own, so its action row is pinned to the note box's bottom, not to this block's. */
    <div className="contents" data-canvas-choices={comment.id} data-canvas-choices-mode={answering ? "form" : mode}>
      {options.length > 0 ? (
        <div
          ref={scroller}
          role={answering ? "radiogroup" : undefined}
          aria-label={answering ? "Options" : undefined}
          className={cn("mt-2.5 flex flex-col gap-1.5 overflow-y-auto overscroll-contain", BOX_SCROLLBAR)}
          style={{ maxHeight: OPTIONS_MAX_H }}
          data-canvas-options={comment.id}
        >
          {options.map((text, at) => {
            const on = shownPick === at + 1;
            const body = (
              <>
                <span
                  className={cn(
                    "mt-px grid h-4 w-4 shrink-0 place-items-center rounded-full",
                    on ? "bg-white text-[hsl(180_15%_5.5%)]" : "ring-1 ring-[rgb(106_109_109)]",
                  )}
                >
                  {on ? <IconCheck size={11} /> : null}
                </span>
                <span className="min-w-0 whitespace-pre-wrap break-words">{text}</span>
              </>
            );
            const look = cn(
              "flex w-full items-start gap-2.5 rounded-xl px-3.5 py-2.5 text-left text-[0.8125rem] leading-snug",
              on ? "bg-[rgb(46_50_50)] text-white ring-1 ring-inset ring-[rgb(152_154_154)]" : answering ? "bg-[rgb(27_31_31)] text-[rgb(219_219_219)]" : "bg-[rgb(22_26_26)] text-[rgb(138_140_140)]",
            );
            const pick = () => {
              setMissing(false);
              setPicked(on ? null : at + 1);
            };
            /* An option with the agent's pictures: the same row, its radio filling it, the thumbnails over its end (a button holds no button). */
            const pictured = box.optionPictures?.[at]?.length ? <OptionPictures canvas={api?.canvas ?? ""} list={box.optionPictures[at]} heading={text} /> : null;
            return answering && pictured ? (
              <div key={at} role="group" aria-label={`Option ${at + 1}`} className={cn(look, "relative transition-colors duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)]", on ? null : "hover:bg-[rgb(38_42_42)]")} data-canvas-option-row={at + 1}>
                <button type="button" role="radio" aria-checked={on} aria-label={text} className={cn("absolute inset-0 rounded-xl", FOCUS_RING)} data-canvas-option={at + 1} onClick={pick} />
                <span className="pointer-events-none contents">{body}</span>
                {pictured}
              </div>
            ) : answering ? (
              <button
                key={at}
                type="button"
                role="radio"
                aria-checked={on}
                className={cn(look, "transition-colors duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)]", on ? null : "hover:bg-[rgb(38_42_42)]", FOCUS_RING)}
                data-canvas-option={at + 1}
                onClick={pick}
              >
                {body}
              </button>
            ) : (
              <div key={at} className={look} data-canvas-option={at + 1} data-canvas-option-picked={on ? "" : undefined}>
                {body}
                {pictured}
              </div>
            );
          })}
        </div>
      ) : null}

      {answering ? (
        <>
          <PictureField pictures={pictures} gap="mt-2.5">
          <textarea
            rows={2}
            value={words}
            placeholder="Add a note, or write your own answer"
            className={fieldClass(pictures, "mt-2.5")}
            style={{ minHeight: 76 }}
            data-canvas-reply-field={comment.id}
            ref={pictures.fieldRef}
            onPaste={pictures.onPaste}
            onChange={(event) => {
              setMissing(false);
              setWords(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void send();
            }}
          />
          </PictureField>
          {missing ? (
            <p role="alert" className="mt-2 text-[0.75rem] font-medium leading-snug text-[hsl(0_84.2%_60.2%)]" data-canvas-reply-missing="">
              {PICK_OR_WRITE}
            </p>
          ) : null}
        </>
      ) : box.reply && (box.reply.text || box.reply.option || box.reply.attachments?.length) ? (
        /* What the reviewer sent back: the pick and their words joined, with the pictures they added close under. */
        <Piece label={YOU_LABEL} mark={{ "data-canvas-reply-words": comment.id, "data-canvas-reply-from-chat": box.reply.fromChat ? "" : undefined }}>
          <p className={PIECE_TEXT}>{[box.reply.option ? options[box.reply.option - 1] : null, box.reply.text].filter(Boolean).join(". ")}</p>
          <SavedPictures canvas={api?.canvas ?? ""} list={box.reply.attachments} />
        </Piece>
      ) : null}

      {statusLine || copied === "blocked" ? (
        <p className="mt-3 text-[0.75rem] leading-snug text-[rgb(133_136_136)]" role="status" data-canvas-reply-status={state ?? ""}>
          {copied === "blocked" ? "The browser blocked copying" : statusLine}
        </p>
      ) : null}

      {(mode === "static" && !toldHere) || (!lead && !answering && !changeable && !justSent && state !== "kept") ? null : (
        <div className={cn(PIECE_GAP, "flex items-center gap-1.5", PINNED_ROW)} data-canvas-pinned-row="">
          {lead}
          {/* The eye alone on the left; the actions on the right, Edit quiet beside Send, as Dismiss sits beside Approve. */}
          <span className="flex-1" />
          {onDelete && !changing ? (
            <button type="button" className={NOTE_DANGER} data-canvas-note-delete="" onClick={onDelete}>
              Delete
            </button>
          ) : null}
          {answering && onEdit && !changing ? (
            <button type="button" className={NOTE_GHOST} data-canvas-note-edit="" onClick={onEdit}>
              Edit
            </button>
          ) : null}
          {answering && changing ? (
            <button
              type="button"
              className={NOTE_GHOST}
              onClick={() => {
                if (sending) return;
                setChanging(false);
                setMissing(false);
                setPicked(box.reply?.option ?? null);
                setWords(box.reply?.text ?? "");
              }}
            >
              Cancel
            </button>
          ) : null}
          {!answering && changeable ? (
            <button type="button" className={NOTE_GHOST} data-canvas-reply-change="" onClick={() => setChanging(true)}>
              Change
            </button>
          ) : null}
          {!answering && state === "kept" ? (
            <button type="button" className={cn(NOTE_SECONDARY, "inline-flex items-center gap-1.5")} onClick={() => void copy()}>
              {copied === "copied" ? <IconCheck size={16} /> : <IconCopy size={16} />}
              {copied === "copied" ? "Copied" : "Copy"}
            </button>
          ) : null}
          {!answering && justSent ? (
            <span role="status" className={cn(NOTE_PRIMARY, "inline-flex cursor-default items-center gap-1.5")} data-canvas-reply-sent="">
              <IconCheck size={16} />
              Sent
            </span>
          ) : null}
          {answering ? (
            <button type="button" className={cn(NOTE_PRIMARY, "gap-1.5")} data-canvas-reply-send="" onClick={() => void send()}>
              {sending ? <IconSpinner size={16} className="animate-spin" /> : null}
              Send
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}

