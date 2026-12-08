"use client";

/**
 * design-canvas core: review mode. The review row opens one item over the canvas, as the view of a note whose screen was removed
 * draws it: a veil of the canvas's stage grey over the canvas (still seen under it), the screen's picture as a card on the left,
 * and on the right the canvas's own box for the item, the two centered as a pair and lifted by the box's shadow, with the
 * canvas's top bar (its two groups in the corners) and review row kept. Forward moves go to the next item still waiting; once
 * none is left, the closing step (`FinishBox`) stands in the pair's place. The box is the comment box the canvas draws
 * (`CommentLayer`, placed here through `NoteBoxApi.panel`), so every action and word is its own; a changed or new screen or part
 * is a review card with only Mark Seen. Only the item in review is drawn on the picture, with any comment written there during
 * this visit.
 *
 * It is entered and left by the review row's switch (Canvas, Review Mode); an address naming an item (`?review-mode=<comment or
 * screen id>`, read by `reviewModeSwitch`) opens it on that item.
 */

import { type CSSProperties, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import {
  type FramePin,
  HIDE_HIGHLIGHT,
  LookClaims,
  type LookName,
  type NewRegionComment,
  NOTE_BOX_SHADOW,
  NOTE_CLOSE,
  NOTE_GHOST,
  NOTE_LOOK_OFF,
  NOTE_LOOK_ROUND,
  NOTE_PRIMARY,
  NOTE_SECONDARY,
  type NoteBoxApi,
  NoteBoxContext,
  NoteBoxShell,
} from "./canvas-comments";
import { HOLD_TO_SEE_BEFORE } from "./canvas-frame";
import { HoldPlace } from "./canvas-hold";
import { MOTION_MS, MOTION_STYLE, useOpenState } from "./canvas-motion";
import { CanvasTooltip } from "./canvas-tooltip";
import { NOTE_BOX_W } from "./note-landing";
import { zoomStep } from "./picture-size";
import { IconBefore, IconCheck, IconClose, IconEdited, IconEye, IconFrames } from "./icons";
import { REVIEW_KIND } from "./canvas-review";
import { IconLocate } from "./canvas-focus-icons";
import { cn } from "./cn";
import type { CanvasComment, CanvasRegion } from "./types";

/** Whether the address carries `review-mode`, and the item it names to open the mode on. */
export type ReviewModeSwitch = { on: boolean; openOn: string | null };

/** Read once per page, from the address. */
export function reviewModeSwitch(search: string): ReviewModeSwitch {
  const params = new URLSearchParams(search);
  if (!params.has("review-mode")) return { on: false, openOn: null };
  return { on: true, openOn: params.get("review-mode") || null };
}

/** The canvas's ease (`EASE`, fast out of the gate, settled at the end), for a scroll stepped by hand. */
const easeOut = (t: number) => 1 - (1 - t) ** 3;

/** The blur under the veil, in pixels: the canvas behind keeps its shapes, nothing in it reads. */
const BLUR = 10;
/** How much of the canvas the veil covers: the canvas stays recognizable behind the pair, its words not readable at a glance. */
const VEIL = 0.8;
/** The space between the picture card and the box's column (`gap-10` on the pair). */
export const PAIR_GAP = 40;
/** The room the picture leaves across (the box, the gap and the veil's sides) and down (the bars), as the original view keeps it. */
const ROOM_ACROSS = 136 + PAIR_GAP;
/** The narrowest the box gets in a narrow window: its own row of buttons and the strip under it still fit on one line. */
const BOX_LEAST = 380;
/** In a narrow window the box takes this share of the room beside it at most, so the picture keeps the larger part. */
const BOX_SHARE = 0.45;

/** The box's width in a view `viewW` wide: the full box where there is room, narrower (never under `BOX_LEAST`) where there is not. */
export function reviewBoxW(viewW: number): number {
  return Math.round(Math.min(NOTE_BOX_W, Math.max(BOX_LEAST, (viewW - ROOM_ACROSS) * BOX_SHARE)));
}
const ROOM_DOWN = 260;
/** The most a picture is enlarged, of its real size. */
const MOST = 1.5;
/** Below this share of its real size a whole screen is too small to read: it is shown at reading width and scrolled instead. */
const LONG_BELOW = 0.5;
/** Room kept above an outline taller than the card when a long page opens on it. */
const ABOVE_OUTLINE = 40;

/**
 * How the picture card is drawn in a view of `view` pixels: a screen that fits is whole, fitted beside the box (never above `MOST`
 * of its real size, `real`). One that would then be drawn under `LONG_BELOW` of its real size is long: drawn at reading width (real
 * size, or the room across), its card as tall as the room down, scrolled inside so the comment's outline (`region`) is in the middle,
 * or at the top with room above it when taller than the card, never past the page's top or bottom.
 */
export function reviewFit({
  view,
  frame,
  real,
  region,
  boxW = reviewBoxW(view.w),
}: {
  view: { w: number; h: number };
  frame: { w: number; h: number };
  real: number;
  region: CanvasRegion | null;
  boxW?: number;
}): { zoom: number; long: boolean; card: { w: number; h: number }; scrollTop: number } {
  const w = Math.max(1, frame.w);
  const h = Math.max(1, frame.h);
  const across = Math.max(1, view.w - boxW - ROOM_ACROSS) / w;
  const down = Math.max(1, view.h - ROOM_DOWN) / h;
  const fitted = Math.min(across, down, real * MOST);
  const long = fitted < real * LONG_BELOW && down < across;
  const zoom = long ? Math.min(real, across) : fitted;
  const card = { w: Math.round(w * zoom), h: Math.round(long ? Math.min(h * zoom, Math.max(1, view.h - ROOM_DOWN)) : h * zoom) };
  let scrollTop = 0;
  if (long && region) {
    const top = (h * region.yPct * zoom) / 100;
    const tall = (h * region.hPct * zoom) / 100;
    const wanted = tall > card.h - ABOVE_OUTLINE * 2 ? top - ABOVE_OUTLINE : top + tall / 2 - card.h / 2;
    scrollTop = Math.round(Math.min(Math.max(0, h * zoom - card.h), Math.max(0, wanted)));
  }
  return { zoom, long, card, scrollTop };
}

/** The item review mode shows: a comment, its number, the screen it is on and how that screen's frame is drawn. */
export type ReviewItem = {
  /** The review row's own key for the item (`comment:<id>`, `changed:<screen>`, `new:<screen>`). */
  key: string;
  kind: "comment" | "changed" | "new";
  /** The comment, for a comment; null for a changed or new screen or part. */
  comment: CanvasComment | null;
  screenId: string;
  /** The comment's number; 0 for a screen or part. */
  n: number;
  name: string;
  /** A screen or part marked seen in this sitting: grey, with Undo Mark Seen. */
  seen: boolean;
  /** Where the picture's own top left is in the world it is drawn in (a part's card sits inside its tab's layout). */
  at: { x: number; y: number };
  /** The picture's size in world pixels. */
  frame: { w: number; h: number };
  /** The zoom at which the picture is at its real size. */
  real: number;
};

/** The frame the canvas draws for the item (`CanvasFrame`), with what review mode decides about it. */
export type ReviewFrameArgs = {
  pins: FramePin[];
  openPin: string;
  onOpenPin: (id: string | null) => void;
  onSave: (comment: NewRegionComment) => Promise<void>;
  zoomStep: number;
};

const sameRegion = (a: CanvasRegion, b: CanvasRegion) =>
  Math.abs(a.xPct - b.xPct) < 1e-6 && Math.abs(a.yPct - b.yPct) < 1e-6 && Math.abs(a.wPct - b.wPct) < 1e-6 && Math.abs(a.hPct - b.hPct) < 1e-6;

export function ReviewMode({
  open,
  item,
  pins,
  frame,
  noteBox,
  commenting,
  onSave: saveComment,
  onMarkSeen,
  onUnmarkSeen,
  onClose,
  onStep,
  onShowOnCanvas,
  parts = false,
  done = false,
  finish,
}: {
  /** The Design System canvas, whose review walks parts rather than screens. */
  parts?: boolean;
  /** Leaves the mode with the item's screen brought into view on the canvas. */
  onShowOnCanvas?: () => void;
  /** The closing step: nothing waits any more. No picture, one box in the pair's place. */
  done?: boolean;
  /** The closing step's send: how many comments wait to be sent (the top bar's count), and the top bar's own Send button. */
  finish?: { count: number; send: ReactNode };
  open: boolean;
  /** The item in review; while the mode leaves, the one it showed last is kept. */
  item: ReviewItem | null;
  /** The numbered notes on the item's screen. */
  pins: FramePin[];
  frame: (item: ReviewItem, args: ReviewFrameArgs) => ReactNode;
  /** The canvas's own box context: the box drawn here reaches the canvas through it. */
  noteBox: NoteBoxApi;
  commenting: boolean;
  /** The canvas's own save for a new comment: one written here is saved as one written on the canvas. */
  onSave: (comment: NewRegionComment) => Promise<void>;
  /** Mark Seen on a changed or new screen or part, going on to the next item still waiting (`next`); Undo Mark Seen. */
  onMarkSeen: (next: boolean) => void;
  onUnmarkSeen: () => void;
  onClose: () => void;
  onStep: (by: 1 | -1) => void;
}) {
  const [present, shown] = useOpenState(open);
  const last = useRef<ReviewItem | null>(item);
  if (item) last.current = item;
  const showing = item ?? last.current;
  const comment = showing?.comment ?? null;
  /* The closing step is kept while the mode fades out, as the item is. */
  const lastDone = useRef(done);
  if (open) lastDone.current = done;
  const finishing = lastDone.current;

  /* The column's places for the canvas's boxes, and the place under the card for Hold to See Before, once they are in the page. */
  const [body, setBody] = useState<HTMLElement | null>(null);
  const [draft, setDraft] = useState<HTMLElement | null>(null);
  /* The row under the box: the places the canvas draws its two look controls into, the reviewed comment's highlight toggle
     (`NoteBoxApi.panel.look`) and Hold to See Before (`HoldPlace`). */
  const [look, setLook] = useState<HTMLElement | null>(null);
  const [hold, setHold] = useState<HTMLElement | null>(null);
  /* How many working controls claim each place now (`ClaimLook`): a place shows its off twin only at zero. A count, so a control
     of the next item mounting before the last one's leaves never reads as none. */
  const [claimed, setClaimed] = useState<Record<LookName, number>>({ highlight: 0, hold: 0 });
  const claim = useCallback((which: LookName, by: 1 | -1) => setClaimed((was) => ({ ...was, [which]: Math.max(0, was[which] + by) })), []);
  /* The column itself, stepped back while another box is open on the picture. */
  const [side, setSide] = useState<HTMLElement | null>(null);
  /* A comment written during this visit, opened again from its pin: its box is placed on the picture as on the canvas. */
  const [also, setAlso] = useState<string | null>(null);
  const closeNow = useRef(onClose);
  closeNow.current = onClose;
  const close = useCallback(() => closeNow.current(), []);
  /* The view's size, measured below; the box narrows with it (`reviewBoxW`). */
  const [view, setView] = useState<{ w: number; h: number } | null>(null);
  const boxW = reviewBoxW(view?.w ?? NOTE_BOX_W * 3);
  const context = useMemo<NoteBoxApi>(
    () => ({
      ...noteBox,
      panel: { body, draft, look, also, width: boxW, onClose: close },
      /* The box is placed by the mode, not against the picture, and only the item in review opens. */
      measuring: null,
      boxMeasured: undefined,
      boxShown: undefined,
      freeArea: undefined,
      panBy: undefined,
      peek: null,
      setPeek: () => undefined,
    }),
    [noteBox, body, draft, look, also, boxW, close],
  );

  /* Comments written here during this visit stay drawn until another item is shown. */
  const [kept, setKept] = useState<string[]>([]);
  const saving = useRef<{ screenId: string; region: CanvasRegion } | null>(null);
  useEffect(() => {
    setKept([]);
    setAlso(null);
    saving.current = null;
  }, [showing?.key]);
  /* A pin pressed on the picture: a comment written during this visit opens (or closes) as on the canvas; the reviewed one stays
     in the column, whatever is pressed. */
  const keptNow = useRef(kept);
  keptNow.current = kept;
  const onOpenPin = useCallback((pin: string | null) => setAlso(pin && keptNow.current.includes(pin) ? pin : null), []);
  useEffect(() => {
    const wanted = saving.current;
    if (!wanted) return;
    const found = pins.find((pin) => pin.comment.screenId === wanted.screenId && sameRegion(pin.comment.region, wanted.region) && !kept.includes(pin.comment.id));
    if (!found) return;
    saving.current = null;
    setKept((was) => [...was, found.comment.id]);
  }, [pins, kept]);
  const onSave = useCallback(
    async (one: NewRegionComment) => {
      saving.current = { screenId: one.screenId, region: one.region };
      await saveComment(one);
    },
    [saveComment],
  );

  const drawn = useMemo(
    () => pins.filter((pin) => pin.comment.id === comment?.id || kept.includes(pin.comment.id)).map((pin) => ({ ...pin, hidden: false })),
    [pins, comment, kept],
  );

  /* ------------------------------------------------------------------ the picture card */
  const veil = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (!present) return;
    const measure = () => {
      const rect = veil.current?.getBoundingClientRect();
      if (rect && rect.width > 0 && rect.height > 0) setView((was) => (was && was.w === rect.width && was.h === rect.height ? was : { w: rect.width, h: rect.height }));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [present]);
  const fit = view && showing ? reviewFit({ view, frame: showing.frame, real: showing.real, region: showing.comment?.region ?? null, boxW }) : null;
  /* A long page opens on the comment's outline; a later resize keeps where the reviewer scrolled to. */
  const scroller = useRef<HTMLDivElement | null>(null);
  const [scrolled, setScrolled] = useState(0);
  /*
   * Once per item, the card is brought to the item's outlined area (`reviewFit`'s `scrollTop`): gliding over the canvas's motion
   * when the screen stays the same, at once on another screen, on opening or with reduced motion. Kept by the item, not by the
   * render: it runs again on each opening (the card is drawn anew) and while the item's own size is still settling, until the
   * reviewer scrolls the card, which is then left alone.
   */
  const placed = useRef<{ key: string | null; screen: string | null; theirs: boolean }>({ key: null, screen: null, theirs: false });
  const glide = useRef(0);
  useEffect(() => {
    if (present) return;
    placed.current = { key: null, screen: null, theirs: false };
    cancelAnimationFrame(glide.current);
  }, [present]);
  const target = fit ? fit.scrollTop : null;
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!present || !el || target === null || !showing) return;
    const was = placed.current;
    const fresh = was.key !== showing.key;
    if (!fresh && was.theirs) return;
    const moves = fresh && was.key !== null && was.screen === showing.screenId && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    placed.current = { key: showing.key, screen: showing.screenId, theirs: false };
    cancelAnimationFrame(glide.current);
    const from = el.scrollTop;
    if (!moves || Math.abs(target - from) < 1) {
      el.scrollTop = target;
      setScrolled(el.scrollTop);
      return;
    }
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / MOTION_MS);
      el.scrollTop = from + (target - from) * easeOut(t);
      if (t < 1) glide.current = requestAnimationFrame(step);
    };
    glide.current = requestAnimationFrame(step);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [present, showing?.key, target]);
  /* The reviewer's own scrolling: the card is theirs until the next item. */
  const theirs = () => {
    placed.current.theirs = true;
    cancelAnimationFrame(glide.current);
  };

  /* ------------------------------------------------------------------ keys */
  const drafting = Boolean(noteBox.drafting);
  /*
   * While a new comment's box is open on the picture (being written, or opened again), the item's box and its strip step back:
   * dimmed, taking no press or focus, until that box is saved, cancelled or closed. Only then: the item's own fields (Dismiss, an
   * answer, Edit) are drafts too, and must stay usable.
   */
  const [otherOpen, setOtherOpen] = useState(false);
  useEffect(() => {
    if (!draft) return;
    const read = () => setOtherOpen(Boolean(draft.querySelector("[data-canvas-draft-box], [data-canvas-pin-open]")));
    read();
    const watch = new MutationObserver(read);
    watch.observe(draft, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-canvas-draft-box", "data-canvas-pin-open"] });
    return () => watch.disconnect();
  }, [draft]);
  useEffect(() => {
    if (side) side.inert = otherOpen;
  }, [side, otherOpen]);
  /* Whether the column holds more past its edges: only an edge with more past it fades (`columnFade`). */
  const [more, setMore] = useState({ above: false, below: false });
  const fade = columnFade(more);
  useEffect(() => {
    if (!side) return;
    const read = () => {
      const above = side.scrollTop > 1;
      const below = side.scrollTop + side.clientHeight < side.scrollHeight - 1;
      setMore((was) => (was.above === above && was.below === below ? was : { above, below }));
    };
    read();
    side.addEventListener("scroll", read, { passive: true });
    const sized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    sized?.observe(side);
    for (const one of side.children) sized?.observe(one);
    const grown = new MutationObserver(() => {
      for (const one of side.children) sized?.observe(one);
      read();
    });
    grown.observe(side, { childList: true });
    return () => {
      side.removeEventListener("scroll", read);
      sized?.disconnect();
      grown.disconnect();
    };
  }, [side]);
  const keys = useRef({ onClose, onStep, commenting, drafting, also });
  keys.current = { onClose, onStep, commenting, drafting, also };
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest?.("input, textarea, select, [contenteditable='true']")) return;
      const now = keys.current;
      const take = () => {
        event.preventDefault();
        event.stopPropagation();
      };
      /* The canvas's zoom keys: the canvas never moves under the mode, and its zoom is not shown here. */
      if (ZOOM_KEYS.includes(event.key) && !event.metaKey && !event.ctrlKey && !event.altKey) {
        take();
        return;
      }
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        if (event.metaKey || event.ctrlKey || event.altKey) return;
        take();
        if (!now.drafting) now.onStep(event.key === "ArrowLeft" ? -1 : 1);
        return;
      }
      if (event.key !== "Escape") return;
      /* One layer per press: comment mode leaves first, an open menu closes first, and a comment being written is kept. */
      if (now.commenting || now.drafting) return;
      if (now.also) {
        take();
        setAlso(null);
        return;
      }
      if (document.querySelector("[data-canvas-toolbar] [aria-expanded='true'], [data-canvas-switcher] [aria-expanded='true'], [data-canvas-review-finish] [aria-expanded='true']")) return;
      take();
      now.onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);

  if (!present || (!showing && !finishing)) return null;
  const openPin = comment?.id ?? "";
  const id = finishing ? "done" : (comment?.id ?? showing?.screenId ?? "");
  const screenKind = !showing || showing.kind === "comment" ? null : showing.kind;
  const zoom = fit?.zoom ?? 1;
  return (
    <>
    {/* The blur behind the veil, so the canvas stays as soft shapes that draw no eye. A layer of its own, outside the mode's fading
        root: a parent fading through its opacity would cut the blur off from the canvas behind it for that time. It is never faded
        through its own opacity and carries a fill, however faint: WebKit draws no backdrop for a layer with nothing to paint or
        while its opacity is below one. The blur itself eases in and out. */}
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 z-[55] transition-[backdrop-filter,-webkit-backdrop-filter] motion-reduce:transition-none"
      style={{ ...MOTION_STYLE, background: "rgb(0 0 0 / 0.01)", backdropFilter: `blur(${shown ? BLUR : 0}px)`, WebkitBackdropFilter: `blur(${shown ? BLUR : 0}px)` }}
      data-open={shown}
      data-canvas-review-blur=""
    />
    <div
      ref={veil}
      data-open={shown}
      className="absolute inset-0 z-[55] flex items-center justify-center gap-10 px-10 pb-24 pt-20 transition-opacity motion-reduce:transition-none data-[open=false]:pointer-events-none data-[open=false]:opacity-0 data-[open=true]:opacity-100"
      style={MOTION_STYLE}
      role="dialog"
      aria-modal="true"
      aria-label={finishing || !showing ? EVERYTHING_REVIEWED : showing.name}
      data-canvas-review-mode-view={id}
      data-canvas-review-mode-kind={finishing || !showing ? "done" : showing.kind}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        /* A press on the veil closes the mode, as the view it copies does; never while a comment is being written. */
        const target = event.target as HTMLElement;
        if ((target === event.currentTarget || target.hasAttribute("data-canvas-review-veil")) && !keys.current.drafting) onClose();
      }}
    >
      {/* The veil: the canvas's own stage grey over the canvas (the light stage in light), the canvas quiet behind it. */}
      <div aria-hidden className="absolute inset-0" style={{ background: "var(--canvas-stage, hsl(192 12% 13%))", opacity: VEIL }} data-canvas-review-veil="" />
      {finishing || !showing ? (
        <FinishBox open={shown} count={finish?.count ?? 0} send={finish?.send ?? null} onClose={onClose} />
      ) : (
      <LookClaims.Provider value={claim}>
      <NoteBoxContext.Provider value={context}>
        {/* Hold to See Before wherever the item's picture has an earlier one: the frame decides, and draws it into the row. */}
        <HoldPlace.Provider value={hold}>
          <div className="relative shrink-0" data-canvas-review-picture="" style={fit ? undefined : { opacity: 0 }}>
            <div
              ref={scroller}
              onScroll={(event) => setScrolled(event.currentTarget.scrollTop)}
              onWheel={theirs}
              onTouchStart={theirs}
              onKeyDown={theirs}
              onPointerDown={(event) => {
                /* A press on the scroll bar, not on the picture. */
                if (event.target === event.currentTarget) theirs();
              }}
              className="overflow-y-auto overflow-x-hidden overscroll-contain bg-[#fff] leading-[0]"
              /* Lifted off the veil by the comment box's own shadow; in light also the frames' hairline. */
              style={{ ...(fit ? { width: fit.card.w, height: fit.card.h } : { width: 1, height: 1 }), boxShadow: CARD_SHADOW }}
              data-canvas-review-card={fit?.long ? "long" : "whole"}
            >
              <div className="relative" style={{ width: Math.round(showing.frame.w * zoom), height: Math.round(showing.frame.h * zoom) }}>
                {/* The canvas's own frame, at the card's zoom; its name above and its row below are not drawn here. */}
                <div
                  className="absolute left-0 top-0 origin-top-left [&_[data-canvas-foot]]:hidden [&_[data-canvas-system-foot]]:hidden"
                  style={{ width: showing.frame.w, height: showing.frame.h, transform: `scale(${zoom})`, "--canvas-inv-zoom": String(1 / zoom) } as CSSProperties}
                  data-canvas-world=""
                >
                  <div key={showing.screenId} className="absolute" style={{ left: -showing.at.x, top: -showing.at.y }}>
                    {frame(showing, { pins: drawn, openPin, onOpenPin, onSave, zoomStep: zoomStep(zoom) })}
                  </div>
                </div>
              </div>
            </div>
            {/* A new comment's box, placed against its outline as on the canvas: a layer the picture's size over the card, following
                its scroll, outside the card so the box is never cut by it. */}
            <div
              ref={setDraft}
              className="pointer-events-none absolute left-0 top-0 origin-top-left [&>*]:pointer-events-auto"
              style={{ width: showing.frame.w, height: showing.frame.h, transform: `translateY(${-scrolled}px) scale(${zoom})`, "--canvas-inv-zoom": String(1 / zoom) } as CSSProperties}
              data-canvas-review-draft=""
            />
          </div>
          {/* The column's lane, as tall as the room between the bars. Two spacers share the room the column leaves, so the column
              is centered as before; the upper one never gets less than `PUSH_DOWN`, so a column that fills the window starts low
              enough to keep its edge `ROW_GAP` under the top bar, and nothing moves until it does. Presses on the lane fall through
              to the veil. */}
          <div className="pointer-events-none flex shrink-0 flex-col self-stretch" data-canvas-review-lane="">
            <div aria-hidden className="shrink-0 grow basis-0" style={{ minHeight: PUSH_DOWN }} />
          {/* A scroller clips what its children paint past its edge: the box's shadow is kept whole by moving that edge out by the
              shadow's reach (padding), with an equal negative margin so the box stays where it is: `SHADOW_ROOM` on the sides,
              `SHADOW_ROOM_ABOVE` above, and below only `SHADOW_ROOM_BELOW`, so a full column never scrolls its strip under the
              review row. The padding lies over the card's edge, so it lets presses through to it. */}
          <div
            ref={setSide}
            className="pointer-events-none relative flex min-h-0 shrink-0 flex-col gap-3 overflow-y-auto overscroll-contain transition-opacity motion-reduce:transition-none [&>*]:pointer-events-auto"
            style={{
              ...MOTION_STYLE,
              maxHeight: `calc(100% - ${PUSH_DOWN}px + ${SHADOW_ROOM_ABOVE + SHADOW_ROOM_BELOW}px)`,
              margin: `-${SHADOW_ROOM_ABOVE}px -${SHADOW_ROOM}px -${SHADOW_ROOM_BELOW}px`,
              padding: `${SHADOW_ROOM_ABOVE}px ${SHADOW_ROOM}px ${SHADOW_ROOM_BELOW}px`,
              opacity: otherOpen ? STEPPED_BACK : 1,
              ...(fade ? { maskImage: fade, WebkitMaskImage: fade } : null),
            }}
            data-canvas-review-side-more={more.below ? "" : undefined}
            data-canvas-review-side-more-above={more.above ? "" : undefined}
            data-canvas-review-side={id}
          >
            {/* The item's box: the canvas draws it here. */}
            <div ref={setBody} className={cn("flex flex-col", screenKind && "hidden")} data-canvas-review-body="" />
            {screenKind ? (
              /* A changed or new screen or part, as a review card in a comment box's place: its badge, title and one quiet line
                 (`CardHead`), and one action where Approve & Next sits, in its look. */
              <NoteBoxShell open={shown} width={boxW} data-canvas-review-screen={showing.screenId}>
                <button type="button" aria-label="Close" className={NOTE_CLOSE} onClick={onClose} data-canvas-box-close="">
                  <IconClose size={16} />
                </button>
                <CardHead
                  kind={screenKind}
                  icon={screenKind === "changed" ? <IconEdited size={16} /> : <IconFrames size={16} />}
                  title={reviewCardTitle(screenKind, parts)}
                  line={SINCE_LAST_REVIEW}
                />
                <div className="mt-4 flex justify-end gap-1.5">
                  {showing.seen ? (
                    <button key="undo-seen" type="button" className={NOTE_SECONDARY} data-canvas-undo-seen={showing.screenId} onClick={onUnmarkSeen}>
                      {UNDO_MARK_SEEN}
                    </button>
                  ) : (
                    <button key="seen-next" type="button" className={NOTE_PRIMARY} data-canvas-mark-seen={showing.screenId} onClick={() => onMarkSeen(true)}>
                      Mark Seen &amp; Next
                    </button>
                  )}
                </div>
              </NoteBoxShell>
            ) : null}
            {/* The look controls, directly under the box with no container of their own, left aligned, after the box's buttons
                in Tab order: Show on Canvas, then the two looks. All three are always there, so the row never moves between items: where a look does not apply, its place
                shows it off (`LookSlot`) until the canvas draws the working one into it. */}
            <div className="flex shrink-0 flex-nowrap items-center gap-2" data-canvas-chrome="" data-canvas-review-strip="">
              {/* First, on every item: leave the mode with the item in view on the canvas. */}
              <div className="grid shrink-0" data-canvas-review-look-place="canvas">
                <CanvasTooltip
                  mark={0}
                  compact
                  part="review-show-on-canvas"
                  label={
                    <button type="button" aria-label={SHOW_ON_CANVAS} className={NOTE_LOOK_ROUND} data-canvas-show-on-canvas="" onClick={() => onShowOnCanvas?.()}>
                      <IconLocate size={16} />
                    </button>
                  }
                >
                  {SHOW_ON_CANVAS}
                </CanvasTooltip>
              </div>
              <LookSlot which="highlight" slot={setLook} off={claimed.highlight === 0} label={HIDE_HIGHLIGHT} icon={<IconEye size={16} />} why={NOTHING_TO_HIDE} />
              <LookSlot which="hold" slot={setHold} off={claimed.hold === 0} label={HOLD_TO_SEE_BEFORE} icon={<IconBefore size={16} />} why={NOTHING_TO_COMPARE} />
            </div>
          </div>
            <div aria-hidden className="shrink-0 grow basis-0" />
          </div>
        </HoldPlace.Provider>
      </NoteBoxContext.Provider>
      </LookClaims.Provider>
      )}
    </div>
    </>
  );
}

/**
 * How far the comment box's shadow reaches past the box, at most (`NOTE_BOX_SHADOW`: 18px down and a 44px blur in dark, 8px and
 * 20px in light): the room the box's column keeps around it so its scroll edge never cuts the shadow.
 */
export const SHADOW_ROOM = 64;
/** The room the veil keeps under the pair for the review row (its `pb-24`). */
export const ROOM_UNDER_PAIR = 96;
/** How far the review row reaches up from the window's bottom: its `bottom-6` and its 44px bar (canvas-review.tsx). */
export const REVIEW_ROW_REACH = 68;
/** The space kept between the box's column and the review row. */
const ROW_GAP = 12;
/**
 * The column's room below its last part: as far as it can reach and still stop `ROW_GAP` above the review row, so a column that
 * fills the window scrolls inside that edge, never under the row. The strip under the box (a gap and a 36px row) carries the
 * box's shadow the rest of its reach.
 */
export const SHADOW_ROOM_BELOW = ROOM_UNDER_PAIR - REVIEW_ROW_REACH - ROW_GAP;
/** The veil's room above the pair (its `pt-20`). */
export const ROOM_ABOVE_PAIR = 80;
/** How far the top bar reaches down from the window's top: its `top-[22px]` and its 44px height (canvas-view.tsx). */
export const TOP_BAR_REACH = 66;
/** The column's room above the box: the dark shadow reaches 26px up (44px blur less its 18px drop), the light one 12px. */
export const SHADOW_ROOM_ABOVE = 32;
/**
 * The least the column's lane keeps above it: with it, a column that fills the window has its edge `ROW_GAP` under the top bar,
 * with `SHADOW_ROOM_ABOVE` over the box at rest. The bar's passing notices float over the column like any hint.
 */
export const PUSH_DOWN = TOP_BAR_REACH + ROW_GAP + SHADOW_ROOM_ABOVE - ROOM_ABOVE_PAIR;
/** How much of an edge fades while the column holds more past it. */
export const EDGE_FADE = 16;
/**
 * The column's mask: each edge with more past it fades out over `EDGE_FADE`, so whatever is cut there (the box's shadow and words,
 * the strip's rings) dissolves in either theme and over any canvas instead of ending in a line; null when nothing is past either.
 */
export function columnFade({ above, below }: { above: boolean; below: boolean }): string | null {
  if (!above && !below) return null;
  return `linear-gradient(to bottom, ${above ? `transparent, #000 ${EDGE_FADE}px` : "#000"}, ${below ? `#000 calc(100% - ${EDGE_FADE}px), transparent` : "#000"})`;
}
/** The picture card's lift: the comment box's shadow, and in light the frames' hairline (`--canvas-frame-line`). */
const CARD_SHADOW = `0 0 0 1px var(--canvas-frame-line, transparent), ${NOTE_BOX_SHADOW}`;
/** Why a screen or part is in the review, the quiet line under its card's title. */
export const SINCE_LAST_REVIEW = "Since your last review";
/** A changed or new item's card title: the review row's noun for its kind, singular (parts on the Design System canvas). */
export const reviewCardTitle = (kind: "changed" | "new", parts: boolean) => `${kind === "changed" ? "Changed" : "New"} ${parts ? "Part" : "Screen"}`;

/**
 * The head of a review card: a round badge in the review row's color for the kind holding the row's icon for it (its hues are
 * the row's in both themes), the title and one quiet line. The close X sits over the head's right end.
 */
function CardHead({ kind, icon, title, line }: { kind: "changed" | "new" | "done"; icon: ReactNode; title: string; line: string }) {
  const tone = kind === "done" ? REVIEW_KIND.comments : REVIEW_KIND[kind];
  return (
    <div className="flex items-center gap-3 pr-9" data-canvas-review-card-head={kind}>
      <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-full", tone.bar, tone.icon)} data-canvas-theme-fixed="" data-canvas-review-badge={kind}>
        {icon}
      </span>
      <div className="min-w-0">
        <p className="text-[0.875rem] font-semibold leading-snug text-white" data-canvas-review-card-title="">
          {title}
        </p>
        <p className="text-[0.75rem] leading-snug text-[rgb(160_164_164)]" data-canvas-review-why="">
          {line}
        </p>
      </div>
    </div>
  );
}
/** Taking back Mark Seen, where Undo Approve sits on a comment. */
export const UNDO_MARK_SEEN = "Undo Mark Seen";

/** The closing step's words. */
export const EVERYTHING_REVIEWED = "Everything Is Reviewed";
export const NOTHING_TO_SEND = "Nothing new to send to Claude";
export const CLOSE_REVIEW = "Close Review";
export const readyToSend = (count: number) => (count === 1 ? "1 comment is ready for Claude" : `${count} comments are ready for Claude`);

/**
 * The closing step: one box of the comment box's make where the pair sits, with no picture. With comments to send, Close Review
 * as the box's quiet button and the top bar's own Send button (`send`, the same part with its states and its menu); with nothing
 * to send, Close Review alone as the primary.
 */
function FinishBox({ open, count, send, onClose }: { open: boolean; count: number; send: ReactNode; onClose: () => void }) {
  const sending = count > 0 && send !== null;
  return (
    <div className="relative shrink-0" data-canvas-review-finish={sending ? "send" : "none"}>
      <NoteBoxShell open={open}>
        <button type="button" aria-label="Close" className={NOTE_CLOSE} onClick={onClose} data-canvas-box-close="">
          <IconClose size={16} />
        </button>
        <CardHead kind="done" icon={<IconCheck size={16} />} title={EVERYTHING_REVIEWED} line={sending ? readyToSend(count) : NOTHING_TO_SEND} />
        <div className="mt-4 flex items-center justify-end gap-1.5">
          <button type="button" className={sending ? NOTE_GHOST : NOTE_PRIMARY} onClick={onClose} data-canvas-review-close="">
            {CLOSE_REVIEW}
          </button>
          {sending ? send : null}
        </div>
      </NoteBoxShell>
    </div>
  );
}

/** The row's first action, its name and its tooltip. */
export const SHOW_ON_CANVAS = "Show on Canvas";

/** Why a look control is off, in its tooltip. */
export const NOTHING_TO_HIDE = "Nothing to hide here";
export const NOTHING_TO_COMPARE = "Nothing to compare yet";

/**
 * One look control's place in the row, a grid of one cell: the working control the canvas draws into `slot` (a portal), or, only
 * while no working control claims the place (`off`, from `ClaimLook`), its off twin with the same words and icon. Nothing in CSS
 * decides which shows. The cell keeps the place one width, so the row never moves and nothing reaches into the 8px between places.
 */
function LookSlot({ which, slot, off, label, icon, why }: { which: LookName; slot: (el: HTMLElement | null) => void; off: boolean; label: string; icon: ReactNode; why: string }) {
  return (
    <div className="grid shrink-0" data-canvas-review-look-place={which}>
      <div ref={slot} className="col-start-1 row-start-1 grid [&>*]:col-start-1 [&>*]:row-start-1" data-canvas-review-look={which} />
      {off ? (
        <span className="col-start-1 row-start-1 flex" data-canvas-look-off-place="">
          <CanvasTooltip
            mark={0}
            compact
            part="review-look-off"
            label={
              /* Off, not disabled: it keeps the focus so the tooltip says why, and a press does nothing. */
              <button type="button" aria-disabled="true" className={NOTE_LOOK_OFF} data-canvas-look-off={which} onClick={(event) => event.preventDefault()}>
                {icon}
                {label}
              </button>
            }
          >
            {why}
          </CanvasTooltip>
        </span>
      ) : null}
    </div>
  );
}

/** The keys the canvas zooms and fits with (canvas-surface.tsx), held back while the mode is open. */
const ZOOM_KEYS = ["+", "=", "-", "_", "0"];

/** The column's strength while another box is open on the picture: stepped back, still legible. */
const STEPPED_BACK = 0.55;
