"use client";

/**
 * design-canvas core: the canvas. A full-viewport surface with no app shell; the app appears only inside
 * the frames. Views: User Flows (journeys as branching diagrams), Grouped Screens (the same frames grouped by
 * kind, so similar states sit side by side), Exploration (competing directions for one open question, present
 * only while the declaration has `explorations`) and Design System.
 */

import {
  cloneElement,
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

/* Relative imports only, and the core's own `cn`: this folder must compile in a repo whose aliases, component
   library and utilities are unknown to it. */
import { CanvasEdgeHitLayer, CanvasEdgeLayer, DIM, DIM_TRANSITION, flowEnds } from "./canvas-edges";
import { CanvasOriginLayer } from "./canvas-origins";
import { zoomStep } from "./picture-size";
import { CanvasExplain } from "./canvas-explain";
import { ReferencePictures } from "./canvas-references";
import { CanvasFrame, NO_ORIGINAL, NO_ORIGINAL_SIZES, type NewRegionComment } from "./canvas-frame";
import { type NoteBoxApi, NoteBoxContext } from "./canvas-comments";
import { asking, choosing } from "./note-state.mjs";
import { withoutFailed } from "./frame-status";
import { frameKey, pinsByFrame } from "./frame-pins";
import {
  CanvasSurface,
  type CanvasSurfaceHandle,
  freeRect,
  SECTION_PANEL,
  shownZoom,
  STAGE,
  STAGE_LIFTED,
  type Transform,
  VEIL_MS,
  ZOOM_STEP,
} from "./canvas-surface";
import { cn } from "./cn";
import {
  BAR_EMPTY,
  BAR_ITEM,
  BAR_PAD,
  BAR_QUIET,
  BAR_QUIET_ICON,
  BAR_SQUARE,
  BAR_TAB_ON,
  DIVIDER,
  EASE,
  ICON_QUIET,
  LATE_KEYFRAMES,
  MOTION_MS,
  MOTION_STYLE,
  PANEL_MOTION,
  PANEL_SURFACE,
  PRESSED,
  ROW,
  SIDE_SURFACE,
  TOP_DIVIDER,
  TOP_ITEM,
  TOP_SQUARE,
  TOP_SURFACE,
  useDismissOnOutside,
  useOpenState,
} from "./canvas-motion";
import { FrameRequest, HandoffButton, loadMapped, notCarried, pageHandoff, RequestCard } from "./canvas-handoff";
import { useAgentRound, useAgentStatus, useAgentStopped, useAgentWorking, useHeld } from "./agent-status";
import { answeredOnPage, onOpenComment } from "./agent-questions";
import type { CanvasRequest } from "./handoff";
import { ReviewRow, UndoBar } from "./canvas-review";
import { type ReviewFrameArgs, type ReviewItem, ReviewMode, reviewModeSwitch } from "./canvas-focus";
import { CanvasSwitcher } from "./canvas-switcher";
import { CanvasTooltip } from "./canvas-tooltip";
import { useCanvasTheme } from "./canvas-theme";
import "./canvas-light";
import { TEXT_WRAP_CSS, useLastWordsKept } from "./text-wrap";
import { useFinishSound } from "./finish-sound";
import { CanvasSearch, Findable, FindContext } from "./canvas-search";
import { OUTLINE_RIGHT, SystemOutline } from "./system-outline";
import { anchorFromHash, anchorOf, canvasSectionAnchors } from "./anchors";
import {
  IconChevron,
  IconComment,
  IconDevice,
  IconMinus,
  IconCursorClick,
  IconPlus,
} from "./icons";
import {
  addFeedback,
  clearComments,
  deleteComment,
  deleteComments,
  editComment,
  loadComments,
  markReviewed,
  unmarkReviewed,
  markViewed,
  onWaitingChanged,
  loadShots,
  loadSystem,
  loadCleanup,
  untilAnswered,
  homeFrameOf,
  inReview,
  loadReplies,
  removedNote,
  reviewable,
  sendReply,
  setApproved,
  clearWalk,
  waitingOn,
  saveComment,
  setVerdict,
  verdictsIn,
  type AttachmentRef,
  type Waiting,
} from "./comments-client";
import {
  chromeWidth,
  type LaidOutNode,
  type Layout,
  expectedViewport,
  layoutExplorations,
  layoutFlows,
  layoutKinds,
} from "./graph-layout";
import { frameNamer } from "./frame-name";
import {
  allScreens,
  type CanvasComment,
  type CanvasDeclaration,
  type CanvasRegistry,
  type CanvasDevice,
  type CanvasScreen,
  type CanvasShot,
  CANVAS_DEVICES,
  DEFAULT_DEVICE,
  DESIGN_SYSTEM_SLUG,
  DEVICE_NAME,
  devicesOf,
  openingDevice,
  twinsByDevice,
  viewportFor,
} from "./types";
import { useRouter } from "next/navigation";
import {
  besideFrame,
  fitBeside,
  fitsBeside,
  layoutFitsBeside,
  layoutSystem,
  systemChipName,
  type Box as SystemBox,
  type SystemManifest,
} from "./system";
import { SystemWorld } from "./system-world";
import { CleanupWorld } from "./cleanup-world";
import { layoutCleanup, type CleanupFile } from "./cleanup";
import { CLEANUP_SCREEN, cleanupItemOf, SYSTEM_SCREEN, systemSetOf } from "./system-id.mjs";
import { expandVariants } from "./variants";
import { placeLands, readPlace, writePlace } from "./canvas-place";
import { noteLanding } from "./note-landing";
import { type DraftRecord, DraftDot, type KeptDraft, readKeptDrafts, sameDraft, sameDraftPlace, unsavedHint, writeKeptDrafts } from "./draft-keep";

/**
 * `explore` is temporary: deleted once its question is decided, so it is optional data (see `CanvasExploration`). `cleanup`
 * is the Design System canvas's second tab, always beside it.
 */
type ViewMode = "flows" | "kinds" | "explore" | "system" | "cleanup";

/** The tabs in one fixed reading order on every canvas. The Design System canvas has its own two tabs. */
function tabsOf(declaration: CanvasDeclaration): ViewMode[] {
  if (declaration.system) return ["system", "cleanup"];
  return ["kinds", "flows", "explore"];
}

/** Where the canvas opens: its first tab with something on it, so a canvas holding only options opens on Exploration. */
function openingTab(declaration: CanvasDeclaration): ViewMode {
  const tabs = tabsOf(declaration);
  if (declaration.system) return tabs[0];
  /* A reference flow (the originals behind the before switch) draws on no tab, so it is not something to open on. */
  const screens = (declaration.flows ?? []).some((flow) => !flow.reference && flow.screens.length > 0);
  return !screens && (declaration.explorations ?? []).length > 0 ? "explore" : tabs[0];
}
/** A part's chip under a screen: its class for a plain app's part, else its file (`systemChipName` in system.ts). */
function chipName(set: { name: string; source: string; part?: string }): string {
  return systemChipName(set);
}

/** The room the top of the canvas keeps from the canvas switcher and the zoom bar beside it. */
const TOP_GAP = 8;
/** The switcher title's widest once it is cut shorter for the top (fold step 5), and the least it ever gives. */
const TITLE_SHORT = 120;
const TITLE_FLOOR = 70;
/** Where the top bar's two groups stand in review mode: the canvas switcher's left edge and the zoom bar's right edge. */
const CORNER_LEFT = 20;
const CORNER_RIGHT = 24;
/**
 * In review mode, a tab or a device that holds nothing of the review: shown in its place, off (no press, no hover), its label or
 * icon in the solid grey the off look buttons use.
 */
const BAR_REVIEW_OFF = "cursor-default text-[rgb(138_140_140)]";
export const NOTHING_TO_REVIEW = "Nothing to review here";
/** `inert` while `on`: out of the Tab order and of every press. React 18 has no typed prop for it, so it is written as is. */
const inertWhen = (on: boolean) => (on ? ({ inert: "" } as Record<string, string>) : {});

/* `swap`: reached through a tab or device switch (`swapTo`), so the new view is placed fitted and shown first, then this lands. */
type Landing =
  /* `now`: placed rather than moved, and `whole`: the screen fitted whole, both for leaving review mode, under its fade. */
  | { to: "fit"; swap?: boolean; now?: boolean }
  | { to: "screen"; id: string; view?: ViewMode; swap?: boolean; whole?: boolean }
  | { to: "group"; view: ViewMode; group: string; tried: CanvasDevice[] }
  /* A part's card on the Design System canvas, from a screen's chip. */
  | { to: "part"; id: string }
  /* A comment the review row stepped to on another tab or device: focused once that view is laid out. */
  | { to: "comment"; id: string; view: ViewMode; device: CanvasDevice; swap?: boolean };

/** The tabs that draw a screen, by where it is declared (`allScreens`); the first is where a jump to it goes. */
const TABS_OF: Record<ReturnType<typeof allScreens>[number]["view"], ViewMode[]> = {
  flow: ["kinds", "flows"],
  flowOnly: ["flows"],
  kinds: ["kinds"],
  exploration: ["explore"],
  explain: [],
  /* An exploration's hidden Today frames: drawn on no tab. */
  reference: [],
};

const TAB_LABEL: Record<ViewMode, string> = {
  kinds: "Grouped Screens",
  flows: "User Flows",
  explore: "Exploration",
  system: "Design System",
  cleanup: "Cleanup",
};

/** A group's name, in world pixels. Bigger than a frame's name and sized the same way. See canvas-frame. */
const GROUP_SIZE = 132;
/** How far a group's panel extends past the frames and labels inside it. */
const SECTION_PAD = 90;
/** The opening framing waits on this while a linked section is still being found. */
const NOWHERE = { x: 0, y: 0, w: 0, h: 0 };
/** Where an empty view is placed: any stage at all, since nothing is on it. */
const TEACH_STAGE = { x: 0, y: 0, w: 1440, h: 900 };
/** A group's panel as drawn, which is what a link to the section fits. */
const panelOf = (box: { x: number; y: number; w: number; h: number }) => ({
  x: box.x - SECTION_PAD,
  y: box.y - SECTION_PAD,
  w: box.w + SECTION_PAD * 2,
  h: box.h + SECTION_PAD * 2,
});

/**
 * Which item a tab or device pressed in review mode shows, by its place in the queue (`items`, each with where it is drawn and
 * whether it waits): the first item there still waiting, else the first there, a tab preferring the device in view. Null when
 * nothing of the review is there.
 */
export function reviewPressPick(
  items: { spot: Spot | null; waits: boolean }[],
  to: { view?: ViewMode; device?: CanvasDevice },
  shown: { tab: ViewMode; device: CanvasDevice },
): number | null {
  const tab = to.view ?? shown.tab;
  const drawn = (one: { spot: Spot | null }) => Boolean(one.spot?.tabs.includes(tab) && (!to.device || one.spot.device === to.device));
  const there = items.map((one, index) => ({ ...one, index })).filter(drawn);
  const sameDevice = there.filter((one) => one.spot?.device === shown.device);
  const pool = to.device || sameDevice.length === 0 ? there : sameDevice;
  return (pool.find((one) => one.waits) ?? pool[0])?.index ?? null;
}

/** How often the open canvas checks whether the work changed under it; nothing re-renders unless it did. */
const WATCH_MS = 4000;

/** A box's height before it was ever measured: what a note's landing keeps room for when its box cannot be measured first. */
const BOX_H_GUESS = 180;
/** How long a landing waits for its box to be measured before it lands on a known or guessed height. */
const MEASURE_WAIT_MS = 120;

/** How long Approve All can be taken back. Long enough to notice the pill, short enough not to linger. */
const UNDO_MS = 3000;

/** A manifest keyed by screen id. */
const byScreen = (manifest: CanvasShot[]) => Object.fromEntries(manifest.map((shot) => [shot.screenId, shot]));

/**
 * Where a worked comment's answer is seen, when it is not on its own frame: a comment answered by frames elsewhere on the canvas
 * (a new section of options) names them in `shownOn`, and a comment whose own frame this tab does not draw lands on the first of
 * them that it does (`commentLanding`). Undefined while the comment is unworked, or when its own frame is among them.
 */
export function shownOnFrame<T extends { screenId: string }>(comment: Pick<CanvasComment, "screenId" | "consumedAt" | "shownOn">, frames: T[]): T | undefined {
  const shown = comment.shownOn ?? [];
  if (!comment.consumedAt || shown.length === 0 || shown.includes(comment.screenId)) return undefined;
  for (const id of shown) {
    const frame = frames.find((one) => one.screenId === id);
    if (frame) return frame;
  }
  return undefined;
}

/**
 * The cleanup as drawn: the audit's items, and for every item it dropped while a note on it waits, a card held for that
 * note (its title from the note's record, its file, no pictures), so the note is never left with nowhere to be approved. A held
 * card goes with its last note.
 */
export function withHeldCleanup(file: CleanupFile, comments: CanvasComment[]): CleanupFile {
  const known = new Set(file.items.map((item) => item.id));
  const held = new Map<string, CleanupFile["items"][number]>();
  for (const comment of comments) {
    const id = cleanupItemOf(comment.screenId);
    if (!id || known.has(id) || held.has(id) || (comment.kind && comment.kind !== "note")) continue;
    const kind = (/^(copies|alike|names|unused)-/.exec(id)?.[1] ?? "copies") as CleanupFile["items"][number]["kind"];
    held.set(id, { id, kind, title: comment.label || id, suggestion: "", pictures: [], screens: [], files: comment.route ? [comment.route] : [] });
  }
  return held.size === 0 ? file : { ...file, items: [...file.items, ...held.values()] };
}

/**
 * Room kept above a grouped frame for its caption (graph-layout's `CAPTION_SPACE`), and above a phone frame, whose verdicts
 * take a line of their own under its name (`PHONE_VERDICT_LINE`). A flow draws no captions.
 */
const CAPTION_ROOM = 90;
const PHONE_CAPTION_ROOM = 160;
/** Review mode: the room the frame's row takes under it (its gap and its buttons, world pixels), and the canvas's zoom limit. */
const REVIEW_FOOT_ROOM = 80;
const REVIEW_MAX_ZOOM = 1.25;

/**
 * What opening a comment fits in the window, however it is opened (its pin, the review row, Approve & Next): the frame it was
 * drawn on, its whole picture and the caption above it, so its outline and its card are read on the screen they belong to.
 * `home` says the frame holds the comment's pin and card. A comment whose own frame this tab does not draw lands on the frame
 * its answer is shown on (`shownOnFrame`); with neither drawn here, nothing is landed on.
 */
export function commentLanding<T extends { screenId: string; groupId: string; node: SystemBox; caption?: number }>(
  comment: Pick<CanvasComment, "screenId" | "flowId" | "consumedAt" | "shownOn">,
  frames: T[],
): { box: SystemBox; picture: SystemBox; home: boolean } | undefined {
  const home = homeFrameOf(comment, frames);
  const frame = home ?? shownOnFrame(comment, frames);
  if (!frame) return undefined;
  const { node, caption = 0 } = frame;
  return { box: { x: node.x, y: node.y - caption, w: node.w, h: node.h + caption }, picture: { ...node }, home: Boolean(home) };
}

/** The smallest box holding every one of `boxes`. */
export function boxAround(boxes: Array<{ x: number; y: number; w: number; h: number }>) {
  const x = Math.min(...boxes.map((one) => one.x));
  const y = Math.min(...boxes.map((one) => one.y));
  return { x, y, w: Math.max(...boxes.map((one) => one.x + one.w)) - x, h: Math.max(...boxes.map((one) => one.y + one.h)) - y };
}

/**
 * The declaration as one device sees it, which a view is laid out from: its screens, the groups that keep any, and the edges
 * between what is left. `devices` is the devices the canvas holds (`devicesOf`).
 */
function onDevice(shown: CanvasDeclaration, devices: CanvasDevice[], device: CanvasDevice): CanvasDeclaration {
  /* A device this canvas has no screens for draws nothing, its explanation panels included. */
  if (devices.length > 0 && !devices.includes(device)) return { ...shown, flows: [], explorations: [] };
  if (devices.length < 2) return shown;
  /* An explanation panel narrates a step, not a device: the same beat exists on both, so it stays in
     whichever device's flow it is declared in rather than defaulting to desktop and vanishing. */
  const mine = (screen: CanvasScreen) => Boolean(screen.explain) || (screen.device ?? DEFAULT_DEVICE) === device;
  const flows = shown.flows
    .map((flow) => {
      const screens = flow.screens.filter(mine);
      const ids = new Set(screens.map((one) => one.id));
      return { ...flow, screens, edges: flow.edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to)) };
    })
    .filter((flow) => flow.screens.length > 0);
  const explorations = (shown.explorations ?? [])
    .map((one) => ({ ...one, screens: one.screens.filter(mine) }))
    .filter((one) => one.screens.length > 0);
  return { ...shown, flows, explorations };
}

/** One review queue item: a new or changed frame, or a worked comment. */
type QueueItem = { kind: "new" | "changed"; screenId: string } | { kind: "comment"; comment: CanvasComment };

/**
 * Where a frame is drawn: the tabs that draw it, in the canvas's tab order, and its device. A Design System part is drawn on
 * its tab, on the desktop, where its parts are photographed.
 */
type Spot = { tabs: ViewMode[]; device: CanvasDevice };

/** The frame a queue item is about. */
const screenOf = (item: QueueItem) => (item.kind === "comment" ? item.comment.screenId : item.screenId);

/**
 * The order the review row walks the kinds in, and lists their switches in: comments first (the agent's answers wait on the
 * reviewer), then changed screens, then new screens.
 */
export const REVIEW_KIND_ORDER = ["comments", "changed", "new"] as const;

/**
 * The one review queue of the whole canvas. Each item is counted once, at its home: the first tab that draws it, in the
 * canvas's tab order (`tabs`), on its device. The queue walks one kind at a time, in `REVIEW_KIND_ORDER`, and inside a kind
 * tab by tab, on each tab device by device (desktop, tablet, phone), each kind in its own order. So Next stays inside a kind
 * until it is finished everywhere, and the row's position and total inside the kind are what Next walks. An item drawn
 * nowhere is left out.
 */
export function reviewQueue({
  fresh,
  changed,
  comments,
  tabs,
  spotOf,
}: {
  fresh: string[];
  changed: string[];
  comments: CanvasComment[];
  tabs: readonly ViewMode[];
  spotOf: (screenId: string) => Spot | null;
}): QueueItem[] {
  const homeOf = (id: string) => {
    const spot = spotOf(id);
    const tab = spot ? tabs.find((one) => spot.tabs.includes(one)) : undefined;
    return spot && tab ? `${tab}/${spot.device}` : null;
  };
  /* A comment is walked on the tab it lives on (`commentShownAt`), which for one written elsewhere is not its screen's first. */
  const commentHome = (comment: CanvasComment) => {
    const spot = spotOf(comment.screenId);
    const at = spot ? commentShownAt(comment, spot) : null;
    return at?.tab ? `${at.tab}/${at.device}` : null;
  };
  const out: QueueItem[] = [];
  /* Among the comments, every note holding the agent's question comes first (`asked`), then the rest: the agent waits on it. */
  for (const kind of REVIEW_KIND_ORDER)
    for (const step of kind === "comments" ? (["asked", "rest"] as const) : (["all"] as const))
      for (const tab of tabs)
        for (const device of CANVAS_DEVICES) {
          const here = (id: string) => homeOf(id) === `${tab}/${device}`;
          if (kind === "comments")
            out.push(
              ...comments
                .filter((one) => commentHome(one) === `${tab}/${device}` && (step === "asked") === asking(one))
                .map((comment) => ({ kind: "comment" as const, comment })),
            );
          else if (kind === "changed") out.push(...changed.filter(here).map((screenId) => ({ kind: "changed" as const, screenId })));
          else out.push(...fresh.filter(here).map((screenId) => ({ kind: "new" as const, screenId })));
        }
  return out;
}

/**
 * The queue with its comments in the order they had earlier in this sitting (`sitting`, their ids): a comment keeps its place
 * when its state changes (answered, sent back, approved, approval taken back), so its number never moves under the reviewer.
 * Comments that join the queue meanwhile take the place the walk gives them.
 */
export function keptOrder(walked: QueueItem[], sitting: string[]): QueueItem[] {
  if (sitting.length === 0) return walked;
  const rank = new Map(sitting.map((id, index) => [id, index]));
  const known = (item: QueueItem) => item.kind === "comment" && rank.has(item.comment.id);
  const rankOf = (item: QueueItem) => (item.kind === "comment" ? (rank.get(item.comment.id) ?? 0) : 0);
  const kept = walked.filter(known).sort((a, b) => rankOf(a) - rankOf(b));
  let next = 0;
  return walked.map((item) => (known(item) ? kept[next++] : item));
}

/** A pin as drawn: an approved note is drawn only while it is open; otherwise it is hidden, its number kept (`FramePin.hidden`). */
export function withHidden<P extends { comment: Pick<CanvasComment, "id" | "approvedAt">; n: number }>(pin: P, openPin: string | null): P & { hidden?: boolean } {
  return pin.comment.approvedAt && pin.comment.id !== openPin ? { ...pin, hidden: true } : pin;
}

/**
 * Every note's number, one count for the whole canvas: the review row's comments (`row`, in its order) 1 to N, then every other
 * note in the same walking order (`reviewQueue`: tab by tab, device by device), then any drawn nowhere, in the order written. A
 * pin and the row show the same number, so position k of the row opens the pin that says k.
 */
export function noteNumbers({
  row,
  notes,
  tabs,
  spotOf,
}: {
  row: CanvasComment[];
  notes: CanvasComment[];
  tabs: readonly ViewMode[];
  spotOf: (screenId: string) => Spot | null;
}): Map<string, number> {
  const out = new Map<string, number>();
  for (const comment of row) if (!out.has(comment.id)) out.set(comment.id, out.size + 1);
  const rest = notes.filter((comment) => !out.has(comment.id));
  for (const item of reviewQueue({ fresh: [], changed: [], comments: rest, tabs, spotOf }))
    if (item.kind === "comment" && !out.has(item.comment.id)) out.set(item.comment.id, out.size + 1);
  for (const comment of rest) if (!out.has(comment.id)) out.set(comment.id, out.size + 1);
  return out;
}

/**
 * Where an item is shown when the review row steps to it: on the tab in view when that tab draws it, else on the first tab
 * that does, on its device.
 */
export function shownAt(spot: Spot, view: ViewMode): { tab: ViewMode; device: CanvasDevice } {
  return { tab: spot.tabs.includes(view) ? view : spot.tabs[0], device: spot.device };
}

/**
 * Where a comment is shown, wherever the reviewer is: on the tab it was written on (`writtenOn`) while that tab draws its screen,
 * on its screen's device. One written before the tab was recorded, or whose tab no longer draws its screen, lives where the review
 * row has always placed it: the first tab, in the bar's order, that draws its screen. Never on two tabs.
 */
export function commentShownAt(comment: Pick<CanvasComment, "writtenOn">, spot: Spot): { tab: ViewMode; device: CanvasDevice } {
  const written = comment.writtenOn?.view as ViewMode | undefined;
  return { tab: written && spot.tabs.includes(written) ? written : spot.tabs[0], device: spot.device };
}

/** A queue item's identity, which an item keeps while its index changes. */
const queueKey = (item: QueueItem) => (item.kind === "comment" ? `comment:${item.comment.id}` : `${item.kind}:${item.screenId}`);

/**
 * One step of the top's fold (see the top's own comment in `CanvasView`), from what is measured now: `width` the top's width,
 * `from` and `to` the room between the switcher and the zoom bar, `middle` the window's middle, `title` the switcher title's drawn
 * width. Null when nothing is left to change. Within one pass it only folds further, and the title gives room once, by what it
 * really draws (a title already under its cap gave nothing, so the old step went on a pixel at a time past React's update limit):
 * at most nine changes, seven folds, one title step and the shift, which settles last.
 */
export function topFoldStep(
  at: { fold: number; titleMax: number | null; shift: number },
  measured: { width: number; from: number; to: number; middle: number; title: number | null },
): { fold?: number; titleMax?: number; shift?: number } | null {
  const { width, from, to, middle, title } = measured;
  const centered = middle - width / 2 >= from && middle + width / 2 <= to;
  const fits = width <= to - from;
  if (!centered && !fits && at.fold < 6) return { fold: at.fold + 1 };
  if (!fits && at.fold < 7) {
    /* The title gives the room still missing, once: from the width it draws, which may be under its cap. */
    if (at.titleMax === null && title !== null) {
      const drawn = Math.min(TITLE_SHORT, title);
      const next = Math.max(TITLE_FLOOR, Math.floor(drawn - (width - (to - from))));
      if (next < drawn) return { titleMax: next };
    }
    return { fold: 7 };
  }
  const wanted = centered ? 0 : Math.round((from + to) / 2 - middle);
  return Math.abs(wanted - at.shift) >= 0.5 ? { shift: wanted } : null;
}

/** The reviewer's place in the review queue: the key of the item they stand on, and the queue's keys when they got there. */
type Place = { key: string; keys: string[] };

/**
 * The zoom in the zoom bar: a press fits everything. Folded, when the top of the canvas needs the room, it is the zoom bar's only
 * zoom control: the zoom with a chevron, opening a menu in the canvas menu's own style with Zoom In and Zoom Out, which leave it
 * open for several presses, and Fit Everything, which closes it. The zoom is written into its own text (`zoomText`), not held as
 * state, so a zoom gesture does not re-render the canvas.
 */
function ZoomMenu({
  folded,
  zoomText,
  initial,
  onFit,
  onZoom,
}: {
  folded: boolean;
  zoomText: { current: HTMLSpanElement | null };
  initial: string;
  onFit: () => void;
  onZoom: (step: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [present, shown] = useOpenState(open && folded);
  const ref = useRef<HTMLSpanElement | null>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismissOnOutside(open, ref, close);
  useEffect(() => {
    if (!folded) setOpen(false);
  }, [folded]);
  const row = cn(ROW, "w-full font-medium text-[rgb(182_183_183)] hover:bg-[rgb(27_31_31)] hover:text-white");
  return (
    <span ref={ref} className="relative flex">
      <button
        type="button"
        title={folded ? "Zoom" : "Fit everything"}
        aria-haspopup={folded ? "menu" : undefined}
        aria-expanded={folded ? open : undefined}
        onClick={() => (folded ? setOpen((was) => !was) : onFit())}
        className={cn(BAR_ITEM, "px-2", BAR_QUIET, "tabular-nums", folded && "group")}
        data-canvas-zoom=""
      >
        <span ref={zoomText}>{initial}</span>
        {folded ? <IconChevron className={cn(ICON_QUIET, "motion-reduce:transition-none", open && "rotate-180")} /> : null}
      </button>
      {present ? (
        <div
          data-open={shown}
          style={MOTION_STYLE}
          role="menu"
          className={cn("absolute right-0 top-[calc(100%+12px)] w-[200px] origin-top-right p-2", PANEL_SURFACE, PANEL_MOTION)}
          data-canvas-chrome=""
          data-canvas-zoom-menu=""
        >
          <button type="button" role="menuitem" className={row} onClick={() => onZoom(ZOOM_STEP)}>
            Zoom In
          </button>
          <button type="button" role="menuitem" className={row} onClick={() => onZoom(1 / ZOOM_STEP)}>
            Zoom Out
          </button>
          <button
            type="button"
            role="menuitem"
            className={row}
            onClick={() => {
              setOpen(false);
              onFit();
            }}
          >
            Fit Everything
          </button>
        </div>
      ) : null}
    </span>
  );
}

/**
 * The views folded to one control, the top's last fold: it names the view in view and opens a menu of every view, in the canvas
 * menu's own style; a view with nothing to show is dimmer there too. A pick switches the view and closes the menu.
 */
function ViewMenu({
  tabs,
  view,
  empty,
  label,
  onPick,
  tight = false,
}: {
  /** The top's last fold: a little narrower. */
  tight?: boolean;
  tabs: ViewMode[];
  view: ViewMode;
  empty: Set<ViewMode>;
  label: (mode: ViewMode) => string;
  onPick: (mode: ViewMode) => void;
}) {
  const [open, setOpen] = useState(false);
  const [present, shown] = useOpenState(open);
  const ref = useRef<HTMLSpanElement | null>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismissOnOutside(open, ref, close);
  return (
    <span ref={ref} className="relative flex">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        title="Switch view"
        onClick={() => setOpen((was) => !was)}
        className={cn(TOP_ITEM, tight ? "px-2.5" : BAR_PAD, BAR_TAB_ON)}
        data-canvas-view-menu=""
      >
        {label(view)}
        <IconChevron className={cn("transition-transform motion-reduce:transition-none", open && "rotate-180")} />
      </button>
      {present ? (
        <div
          data-open={shown}
          style={MOTION_STYLE}
          role="menu"
          className={cn("absolute left-0 top-[calc(100%+12px)] w-[220px] origin-top-left p-2", PANEL_SURFACE, PANEL_MOTION)}
          data-canvas-chrome=""
        >
          {tabs.map((mode) => (
            <button
              key={mode}
              type="button"
              role="menuitemradio"
              aria-checked={mode === view}
              onClick={() => {
                setOpen(false);
                onPick(mode);
              }}
              className={cn(
                ROW,
                "w-full font-medium",
                mode === view
                  ? "bg-[rgb(31_35_35)] text-white"
                  : empty.has(mode)
                    ? "text-[rgb(92_96_96)] hover:bg-[rgb(27_31_31)] hover:text-white"
                    : "text-[rgb(182_183_183)] hover:bg-[rgb(27_31_31)] hover:text-white",
              )}
              data-canvas-view-menu-item={mode}
            >
              {label(mode)}
            </button>
          ))}
        </div>
      ) : null}
    </span>
  );
}

/**
 * A place in the queue as it is now (`keys`): its item's index; or, when that item has left the queue, the index of the first
 * item after it then that is still there (else the last), with `gone` set, so Next goes to that one rather than past it.
 */
function placeIn(place: Place | null, keys: string[]): { at: number | null; gone: boolean } {
  if (!place || keys.length === 0) return { at: null, gone: false };
  const here = keys.indexOf(place.key);
  if (here >= 0) return { at: here, gone: false };
  const after = place.keys
    .slice(place.keys.indexOf(place.key) + 1)
    .map((key) => keys.indexOf(key))
    .find((index) => index >= 0);
  return { at: after ?? keys.length - 1, gone: true };
}

export function CanvasView({
  declaration: authored,
  canvas,
  canvases,
}: {
  declaration: CanvasDeclaration;
  /** Which canvas this is (`/design-canvas/<canvas>`), and the namespace its shots and comments are stored under. */
  canvas: string;
  /** Every canvas this project has, listed by the top-left switcher. None or one draws no switcher. */
  canvases?: CanvasRegistry;
}) {
  /* No word alone on a last line, where the browser cannot break lines prettily itself. */
  useLastWordsKept();
  /** The declaration as drawn: one frame per variant, expanded as the capture route does (`core/variants.ts`). */
  const declaration = useMemo(() => expandVariants(authored), [authored]);
  /** Every screen the declaration draws, with its group and the views that draw it. */
  const screens = useMemo(() => allScreens(declaration), [declaration]);
  const nameOf = useMemo(() => frameNamer(declaration), [declaration]);
  /**
   * The place kept across a reload of this browser tab (`canvas-place.tsx`), read once: none when a link in the address names a
   * place, which wins as it always did.
   */
  const [kept] = useState(() => (typeof window === "undefined" || anchorFromHash(window.location.hash) ? null : readPlace(canvas)));
  /** The canvas opens on its first tab, or on the kept one while it still exists. */
  const [view, setView] = useState<ViewMode>(() =>
    kept && tabsOf(declaration).includes(kept.view as ViewMode) ? (kept.view as ViewMode) : openingTab(declaration),
  );
  /** The devices come from the declaration; the first one in the switch's order (desktop, where it exists) opens. */
  const devices = useMemo(() => devicesOf(declaration), [declaration]);
  /**
   * The device switch offers every device from the start, so a reviewer learns a canvas can hold tablet and phone screens too:
   * the device a canvas has no screens for opens on what to ask for (`teach`).
   */
  const SWITCH_DEVICES = CANVAS_DEVICES;
  /* A canvas opens on the device that holds most of its screens, so a phone-only app opens on the phone (`openingDevice`); a
     reload, on the kept device, one with nothing on its tab included: it comes back with its empty message, as it was. */
  const [device, setDevice] = useState<CanvasDevice>(() =>
    kept && CANVAS_DEVICES.includes(kept.device as CanvasDevice) ? (kept.device as CanvasDevice) : openingDevice(declaration),
  );
  /** The kept zoom and point, used once for the opening, and only on the kept tab and device. */
  const restoring = useRef(kept && view === kept.view && device === kept.device ? kept : null);
  /**
   * Where the canvas goes once the layout holds it, since a tab or device switch rebuilds the layout first:
   * `fit` the whole view (a tab or device switch), a `screen`'s top at reading size (a twin jump, review stepping),
   * or a linked `group`'s panel (tried on each device in turn, after the pictures, whose sizes move the frames).
   */
  const [landing, setLanding] = useState<Landing | null>(null);
  /** The frames arrive once; `revealed` stays true, so a later switch renders them already visible. */
  const [revealed, setRevealed] = useState(false);
  /** What the agent is doing, and what the page holds back while it works (`agent-status.tsx`): these three are held there. */
  const round = useAgentRound(canvas);
  const [comments, setComments] = useHeld(round, "comments", [] as CanvasComment[]);
  /** The screens waiting for the reviewer, new or changed, as the capture wrote them (`CanvasCommentFile.waiting`). */
  const [queued, setQueued] = useHeld(round, "marks", {} as Waiting);
  /** The shot manifest. `null` means not read yet, not empty, so frames show the skeleton. See `manifestLoaded`. */
  const [shots, setShots] = useHeld(round, "pictures", null as Record<string, CanvasShot> | null);
  /** The design system tab's pictures: null until read, and while the project has photographed none. */
  const [system, setSystem] = useState<SystemManifest | null>(null);
  /**
   * The device the Design System's parts are drawn for: the manifest's `device` (a phone or tablet app's parts), else the desktop.
   * The Design System canvas declares no screens. A phone or tablet app's parts (a manifest that names its device) sit on that
   * device alone, so it opens there once its manifest arrives, a kept device without them included, and the kept zoom and point,
   * taken on the other device, are dropped with it. A desktop app's manifest names no device: its kept place stands, an empty
   * device included, as on every other canvas.
   */
  const partsDevice: CanvasDevice = system?.device ?? "desktop";
  const [openedOnParts, setOpenedOnParts] = useState(false);
  if (!openedOnParts && declaration.system && system) {
    setOpenedOnParts(true);
    if (system.device && device !== system.device) {
      restoring.current = null;
      setDevice(partsDevice);
    }
  }
  const [commenting, setCommenting] = useState(false);
  /** Review mode (canvas-focus.tsx): an item the address names to open it on (`?review-mode=<id>`), and whether it is open now. */
  const [reviewSwitch] = useState(() => (typeof window === "undefined" ? { on: false, openOn: null } : reviewModeSwitch(window.location.search)));
  const [reviewing, setReviewing] = useState(false);
  const reviewingNow = useRef(false);
  /** Review mode's closing step: moving forward found nothing left waiting. Any step away from it ends it. */
  const [reviewDone, setReviewDone] = useState(false);
  const reviewDoneNow = useRef(false);
  reviewDoneNow.current = reviewDone;
  /** The tab pressed in review mode: an item drawn on several tabs is shown on it. Cleared when the mode closes. */
  const [reviewTab, setReviewTab] = useState<ViewMode | null>(null);
  const reviewGoNow = useRef<(to: { view?: ViewMode; device?: CanvasDevice }) => void>(() => undefined);
  /**
   * Screens and parts marked seen in review mode during this sitting, with the mark each had: they keep their place in the review
   * row, grey, with Undo Mark Seen, as an approved comment does, until none of their kind is left to see.
   */
  const [seenHere, setSeenHere] = useState<Record<string, "new" | "changed">>({});

  /** The zoom readout is written to its own text, not held as state, so a zoom gesture does not re-render every frame. */
  const zoomText = useRef<HTMLSpanElement | null>(null);
  /** The zoom rounded up to a power of two, which picks picture sizes; updated only once a zoom rests. */
  const [zoomAt, setZoomAt] = useState(() => zoomStep(0));
  const showZoom = useCallback((zoom: number, settled: boolean) => {
    if (zoomText.current) zoomText.current.textContent = `${shownZoom(zoom)}%`;
    if (settled) setZoomAt(zoomStep(zoom));
  }, []);
  /** Which pin is open, owned here so the review pill can open one from across the canvas. */
  const [openPin, setOpenPin] = useState<string | null>(null);
  const openPinNow = useRef(openPin);
  openPinNow.current = openPin;
  /** The comment box open on the canvas when review mode opened, opened again when it closes. */
  const reviewPin = useRef<string | null>(null);
  /** New pictures wait while a pin is open or a comment is drawn, so the frame under review does not change. */
  const holdPictures = useRef(false);
  holdPictures.current = openPin !== null || commenting || reviewing;
  /**
   * True while the camera glides to a pin it opens on landing (`focus`). Pictures wait then too: a taller picture applied
   * mid-glide moves the frame away from where the camera lands.
   */
  const pinLanding = useRef(false);
  /**
   * Where the reviewer is in the review queue, or null when they have not started stepping: the item they stand on, by its key,
   * with the queue's keys as they were then. The queue changes while they step (an approval, a dismissal, the agent finishing a
   * note, a capture), so a position kept as an index would come to name another item. `at` below is this place in today's queue.
   */
  const [place, setPlace] = useState<Place | null>(null);
  /* True after a plain Approve: `at` then points at the comment after the approved one, not at one on screen. */
  const parked = useRef(false);
  /** Approve All's undo window: these comments are hidden and deleted only when it closes, so Undo stops the timer. */
  const [removing, setRemoving] = useState<string[] | null>(null);
  /**
   * Mark All Seen's undo window, as Approve All's: these screens or parts are out of the review and their edges gone meanwhile, and
   * marked seen only when it closes, so Undo stops the timer.
   */
  const [unseeing, setUnseeing] = useState<{ kind: "new" | "changed"; ids: string[] } | null>(null);
  const unseeTimer = useRef<number | null>(null);
  /**
   * Counts every change the page writes to the comments. A read of the comments started before a write may answer after it with
   * the records as they were, and putting those back would move the review row's items under the reviewer; such a read is not
   * taken.
   */
  const writes = useRef(0);
  /** Notes whose delete is being saved after the undo window: a read that answers meanwhile does not bring them back. */
  const leaving = useRef(new Set<string>());
  const undoTimer = useRef<number | null>(null);
  const surface = useRef<CanvasSurfaceHandle | null>(null);
  /* The place is kept when the page is left or hidden (a reload, Refresh, another tab), once the canvas has been placed. */
  const placeNow = useRef({ view, device, revealed });
  placeNow.current = { view, device, revealed };
  useEffect(() => {
    const keep = () => {
      const now = placeNow.current;
      const at = surface.current?.place();
      if (now.revealed && at && Number.isFinite(at.cx) && Number.isFinite(at.cy) && at.z > 0) writePlace(canvas, { view: now.view, device: now.device, ...at });
    };
    const hidden = () => {
      if (document.visibilityState === "hidden") keep();
    };
    window.addEventListener("pagehide", keep);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("pagehide", keep);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [canvas]);

  /* The design system is the project's, not this canvas's, and a capture of it is rare: read once per canvas. */
  /** Whether the design system and the cleanup have been read: until then an empty one is not yet known to be empty. */
  const [loaded, setLoaded] = useState({ system: false, cleanup: false });
  useEffect(
    () =>
      untilAnswered(
        () => loadSystem(canvas),
        (found) => {
          setSystem(found);
          setLoaded((was) => ({ ...was, system: true }));
        },
      ),
    [canvas],
  );
  /** The setup cleanup's items (`components.mjs audit`): read on the Design System canvas, the only one with its tab. */
  const [cleanupFile, setCleanup] = useState<CleanupFile>({ items: [] });
  useEffect(() => {
    if (!declaration.system) return;
    return untilAnswered(
      () => loadCleanup(canvas),
      (found) => {
        setCleanup(found);
        setLoaded((was) => ({ ...was, cleanup: true }));
      },
    );
  }, [canvas, declaration.system]);
  /* An item the audit dropped while a note on it waits keeps its card, so the note can still be read and approved. */
  const cleanup = useMemo(() => withHeldCleanup(cleanupFile, comments), [cleanupFile, comments]);
  const cleanupLayout = useMemo(() => layoutCleanup(cleanup), [cleanup]);
  const cleanupIds = useMemo(() => new Set(cleanup.items.map((item) => item.id)), [cleanup]);

  /** The verdicts, read out of the comments: they are the same records, so one count, prompt and drain cover both. */
  const verdicts = useMemo(() => verdictsIn(comments), [comments]);

  /** Kept or dropped, by screen id. Only exploration frames can carry one. */
  const verdictOf = useMemo(
    () =>
      Object.fromEntries(verdicts.map((one) => [one.screenId, one.value])) as
        Record<string, "like" | "dislike" | undefined>,
    [verdicts],
  );
  /** The Cleanup items left to decide: an item kept as it is (Keep As Is) no longer counts. */
  const cleanupLeft = cleanup.items.filter((item) => verdictOf[`${CLEANUP_SCREEN}${item.id}`] !== "dislike").length;

  /**
   * A verdict lands on the press and the write follows: it is one of two values on one screen with no other client
   * to conflict with. The server's answer wins; a failed write restores the old value and logs the error.
   */
  const onVerdict = useCallback(
    (screenId: string, value: "like" | "dislike" | null) => {
      const screen = screens.find(
        (one) => one.screen.id === screenId,
      );
      let restore: CanvasComment[] = [];
      setComments((was) => {
        restore = was;
        /* Only this screen's verdict goes; a note on the same screen is a different thing and stays. */
        const rest = was.filter(
          (one) =>
            !(
              one.screenId === screenId &&
              (one.kind === "like" || one.kind === "dislike")
            ),
        );
        if (!value) return rest;
        return [
          ...rest,
          {
            /* Provisional until the write answers with the real one. Distinct enough not to collide with `cN`. */
            id: `pending-${screenId}`,
            kind: value,
            flowId: screen?.groupId ?? "",
            screenId,
            label: screen ? nameOf(screen.screen) : screenId,
            route: screen?.screen.route ?? "",
            state: screen?.screen.state ?? null,
            region: { xPct: 0, yPct: 0, wPct: 100, hPct: 100 },
            image: shots?.[screenId]?.file ?? "",
            note: value === "like" ? "Liked." : "Disliked.",
            createdAt: new Date().toISOString(),
          },
        ];
      });
      void setVerdict(canvas, {
        screenId,
        value,
        flowId: screen?.groupId,
        label: screen ? nameOf(screen.screen) : undefined,
        route: screen?.screen.route,
        state: screen?.screen.state ?? null,
        image: shots?.[screenId]?.file,
      })
        .then((file) => setComments(file.comments ?? []))
        .catch((error: unknown) => {
          setComments(restore);
          console.error("design-canvas: could not save the verdict", error);
        });
    },
    [canvas, screens, shots],
  );

  /** Every screen this declaration still names, from both views. */
  const declared = useMemo(
    () => new Set(screens.map((one) => one.screen.id)),
    [screens],
  );

  /**
   * The permanent views' screens by id, reference flows included: what a frame's switch to today resolves against. A screen of a
   * flow taken from another app carries that app (`app`), so its Open lands there.
   */
  const permanentById = useMemo(
    () =>
      new Map(
        declaration.flows.flatMap((flow) =>
          flow.screens.map((screen) => [screen.id, flow.app && !screen.app ? { ...screen, app: flow.app } : screen] as const),
        ),
      ),
    [declaration],
  );


  /** Whether there is an Exploration tab: data-driven, since an exploration comes and goes with its question. */
  const exploring = (declaration.explorations ?? []).length > 0;

  const tabs = useMemo(() => tabsOf(declaration), [declaration]);

  /** A canvas never stays on a view it does not have: it goes to its first tab. */
  useEffect(() => {
    if (!tabs.includes(view)) {
      setView(tabs[0]);
      setLanding({ to: "fit" });
    }
  }, [view, tabs]);

  /** What can be drawn: comments whose screen is still declared and that are not inside an open undo window. */
  /** The design system's sets, whose cards take comments filed under `system:<set id>`. */
  const systemSets = useMemo(() => new Set((system?.sets ?? []).map((set) => set.id)), [system]);
  /**
   * The Design System's parts as the frames its review queue walks, under the ids their comments use, each with its picture
   * (`waitingOn` counts a frame only when it has one): new and changed parts wait exactly as screens do.
   */
  const systemLayout = useMemo(() => layoutSystem(system), [system]);
  const partFrames = useMemo(
    () =>
      systemLayout.sections.flatMap((section) => section.sets.map((set) => ({ screenId: `${SYSTEM_SCREEN}${set.id}`, groupId: "system" }))),
    [systemLayout],
  );
  const partsPictured = useMemo(() => Object.fromEntries(partFrames.map((one) => [one.screenId, true])), [partFrames]);
  const visible = useMemo(
    () =>
      comments.filter(
        (comment) =>
          (declared.has(comment.screenId) ||
            systemSets.has(systemSetOf(comment.screenId) ?? "") ||
            cleanupIds.has(cleanupItemOf(comment.screenId) ?? "")) &&
          /* A note worked by removing its own screen is closed: drawn nowhere, even if a screen of that id comes back. */
          !removedNote(comment) &&
          !(removing ?? []).includes(comment.id),
      ),
    [comments, removing, declared, systemSets, cleanupIds],
  );
  /** Every note the review row can open: those drawn on frames. A note worked by removing its own screen is closed (`removedNote`). */
  const reviewNotes = visible;

  /** Whether the exploration was built from a question map, which the prompt's round instructions depend on (`loadMapped`). */
  const [mapped, setMapped] = useState(false);
  /** The Hand Off prompt, its summary and what it counts: the waiter's own prompt (`pageHandoff`). */
  const prompt = useMemo(
    () => pageHandoff({ canvas, declaration, mapped, comments, removing }),
    [canvas, declaration, mapped, comments, removing],
  );
  /**
   * What waits on this canvas, from `waitingOn`, the function the switcher uses too, so the counts agree. Every frame
   * but the explanation panels counts.
   */
  const ownFrames = useMemo(
    () =>
      screens
        /* Explanation panels are never reviewed, and a reference flow's frames are drawn in no view. */
        .filter(({ view }) => view !== "explain" && view !== "reference")
        .map(({ screen, groupId }) => ({ screenId: screen.id, groupId })),
    [screens],
  );
  const waitingHere = useMemo(
    () =>
      declaration.system
        ? waitingOn({ frames: partFrames, shots: partsPictured, waiting: queued, comments })
        : waitingOn({ frames: ownFrames, shots, waiting: queued, comments }),
    [declaration.system, partFrames, partsPictured, ownFrames, shots, queued, comments],
  );
  const newScreens = useMemo(() => (unseeing ? waitingHere.fresh.filter((id) => !unseeing.ids.includes(id)) : waitingHere.fresh), [waitingHere, unseeing]);
  const changedScreens = useMemo(
    () => (unseeing ? waitingHere.changed.filter((id) => !unseeing.ids.includes(id)) : waitingHere.changed),
    [waitingHere, unseeing],
  );
  const isNew = useCallback((id: string) => newScreens.includes(id), [newScreens]);
  /** A kind's waiting screens with those marked seen in this sitting, in the canvas's frame order. */
  const withSeen = (waiting: string[], kind: "new" | "changed") =>
    Object.values(seenHere).includes(kind)
      ? (declaration.system ? partFrames : ownFrames).map((one) => one.screenId).filter((id) => waiting.includes(id) || seenHere[id] === kind)
      : waiting;
  const isChanged = useCallback((id: string) => changedScreens.includes(id), [changedScreens]);
  /** The parts' edges, by set id, from the same queue: new wins over changed, as on a frame. */
  const partMarks = useMemo(() => {
    const marks: Record<string, "new" | "changed"> = {};
    for (const id of changedScreens) {
      const set = systemSetOf(id);
      if (set !== null) marks[set] = "changed";
    }
    for (const id of newScreens) {
      const set = systemSetOf(id);
      if (set !== null) marks[set] = "new";
    }
    return marks;
  }, [newScreens, changedScreens]);

  /** The other canvases and their frame counts, read from the declaration so an uncaptured canvas still has a size. */
  const siblings = useMemo(
    () =>
      Object.entries(canvases ?? {}).map(([slug, one]) => {
        /* The frames each canvas draws, variants expanded; one that cannot expand is counted as declared rather than crashing the bar.
           A reference flow (an exploration's hidden Today frames) is drawn in no view, so it is not counted. */
        const drawn = allScreens(
          (() => {
            try {
              return expandVariants(one);
            } catch {
              return one;
            }
          })(),
        ).filter(({ view }) => view !== "reference");
        return {
          slug,
          title: one.title,
          section: one.section ?? null,
          /* The Design System canvas holds parts, not screens: its count is its parts, once read. */
          order: one.order ?? null,
          frames: one.system ? (system ? partFrames.length : null) : drawn.length,
          /* What `waitingOn` counts over: every frame but the explanation panels, which are never reviewed; on the Design
             System canvas, its parts. */
          reviewed: one.system
            ? partFrames
            : drawn
                .filter(({ view }) => view !== "explain")
                .map(({ screen, groupId }) => ({ screenId: screen.id, groupId })),
          system: Boolean(one.system),
        };
      }),
    [canvases, system, partFrames],
  );
  /**
   * Pictures, comments and what waits, for this canvas and the others in the switcher, read on open, every few seconds
   * and on coming back to the tab, since a capture writes to disk (a shared component can recapture several canvases).
   * State changes only when the answer differs; new pictures wait while a pin is open, and an open undo window or a
   * pending verdict is not overwritten.
   */
  const [elsewhere, setElsewhere] = useState<Record<string, { fresh: number; changed: number; comments: number }>>({});
  const removingNow = useRef(removing);
  removingNow.current = removing;
  useEffect(() => {
    let alive = true;
    const others = siblings.length < 2 ? [] : siblings.filter((one) => one.slug !== canvas);
    const lookHere = async (opening: boolean) => {
      /* The Design System canvas has no screen pictures to ask for: its parts come from their own manifest. */
      const writesBefore = writes.current;
      const began = Date.now();
      const [manifest, notes, isMapped] = await Promise.all([
        canvas === DESIGN_SYSTEM_SLUG ? Promise.resolve([]) : loadShots(canvas),
        loadComments(canvas),
        canvas === DESIGN_SYSTEM_SLUG ? Promise.resolve(false) : loadMapped(canvas),
      ]);
      /* The agent's state, read after the data, so data the agent wrote is never taken as the reviewer's (agent-status.tsx). */
      if (await round.read(began)) window.setTimeout(() => look(), 2100);
      const from = opening ? "open" : "read";
      if (!alive) return;
      setMapped(isMapped);
      /* Pictures are compared by content hash, which is what a recapture changes. */
      if (opening || !(holdPictures.current || pinLanding.current)) setShots((was) => {
        const next = byScreen(manifest);
        const signature = (of: typeof next | null) =>
          of
            ? Object.values(of)
                .map((shot) => `${shot.screenId}:${shot.hash}`)
                .sort()
                .join("|")
            : "";
        /* The first answer always lands, an empty one included (the Design System canvas has no screen pictures): a kept
           place waits for it before the canvas is placed. */
        return was !== null && signature(was) === signature(next) ? was : next;
      }, from);
      setQueued((was) => (JSON.stringify(was) === JSON.stringify(notes.waiting) ? was : notes.waiting), from);
      /* The first visit clears what the canvas collected while it was built. */
      if (opening && notes.unvisited)
        void markViewed(canvas).then((left) => {
          if (alive && left) setQueued(left);
        });
      setComments((was) => {
        if (removingNow.current || was.some((one) => one.id.startsWith("pending-")) || writes.current !== writesBefore)
          return was;
        const signature = (list: CanvasComment[]) =>
          list
            .map(
              (one) =>
                `${one.id}:${one.note}:${one.consumedAt ?? ""}:${one.stale ? 1 : 0}:${one.kind ?? "note"}:${one.handedOffAt ?? ""}:${one.removedAt ?? ""}:${one.approvedAt ?? ""}:${one.walkKeptAt ?? ""}:${JSON.stringify([one.answer ?? null, one.question ?? null])}`,
            )
            .join("|");
        const read = leaving.current.size > 0 ? notes.comments.filter((one) => !leaving.current.has(one.id)) : notes.comments;
        return signature(was) === signature(read) ? was : read;
      }, from);
      round.looked(began, opening);
    };
    const lookElsewhere = async () => {
      if (others.length === 0) return;
      const counts = await Promise.all(
        others.map(async (one) => {
          /* The Design System counts its parts from its own manifest; it has no screen pictures to ask for. */
          const [manifest, notes] = await Promise.all([one.system ? Promise.resolve([]) : loadShots(one.slug), loadComments(one.slug)]);
          const found = waitingOn({ frames: one.reviewed, shots: one.system ? partsPictured : byScreen(manifest), waiting: notes.waiting, comments: notes.comments });
          return [one.slug, { fresh: found.fresh.length, changed: found.changed.length, comments: found.comments }] as const;
        }),
      ).catch(() => null);
      /* Not held by this canvas's round: the freeze keeps this canvas's own data still while its agent works, and the other
         canvases' marks are only a status, which must follow what the reviewer did there. */
      if (!alive || !counts) return;
      const next = Object.fromEntries(counts);
      setElsewhere((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
    };
    const look = (opening = false) => {
      if (!alive || (!opening && document.visibilityState !== "visible")) return;
      /* A read that fails leaves the canvas as it was; the next look tries again. */
      void lookHere(opening).catch(() => undefined);
      void lookElsewhere();
    };
    look(true);
    const timer = window.setInterval(() => look(), WATCH_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") look();
    };
    document.addEventListener("visibilitychange", onVisible);
    /* A change this page made to another canvas's waiting screens is read at once. */
    const stopHearing = onWaitingChanged((slug) => {
      if (alive && others.some((one) => one.slug === slug)) void lookElsewhere();
    });
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      stopHearing();
    };
  }, [canvas, siblings, partsPictured]);
  /* This canvas's own row reads its live queues. */
  const waitingIn = (slug: string) =>
    slug === canvas
      ? { fresh: waitingHere.fresh.length, changed: waitingHere.changed.length, comments: waitingHere.comments }
      : elsewhere[slug];
  const waitsElsewhere = Object.values(elsewhere).some(
    (one) => one.fresh + one.changed + one.comments > 0,
  );

  /* The layout is told what was actually captured, because a whole-page shot is several viewports tall and a
     layout that assumed one viewport would overlap everything under it. */
  const captured = useCallback(
    (id: string) => {
      const shot = shots?.[id];
      /* `origins` rides along so the flow view can draw the interaction-origin rings where the capture
         actually measured them. See `CanvasEdge.origin`. */
      return shot ? { w: shot.w, h: shot.h, origins: shot.origins } : undefined;
    },
    [shots],
  );

  /**
   * The declaration as this device sees it, which the view on screen is laid out from. The review row is not scoped to it:
   * the tabs and the devices are views of one canvas, so its queue walks every frame the canvas draws (`spots`).
   */
  /** What the reviewer is shown: every frame whose capture failed is left out until a capture of it passes (`withoutFailed`). */
  const shown = useMemo(() => withoutFailed(declaration, shots), [declaration, shots]);
  const forDevice = useMemo(() => onDevice(shown, devices, device), [shown, devices, device]);

  /** A part's card on the Design System canvas, by its set id as an address names it (`anchorOf`). */
  const partCard = useCallback(
    (id: string) => {
      for (const section of systemLayout.sections) for (const set of section.sets) if (anchorOf(set.id) === id) return set.card;
      return null;
    },
    [systemLayout],
  );
  /**
   * Whether the Design System's side list shows: hidden on every visit, so the parts get the whole window; its show icon brings
   * it back, and nothing about it is remembered.
   */
  const [outlineShown, setOutlineShown] = useState(false);
  /** Whether the canvas list is open: it shares the side list's corner, so the side list steps away meanwhile. */
  const [switcherOpen, setSwitcherOpen] = useState(false);
  /** The surface's size, which the whole-layout fit beside the side list is worked out for. */
  const [viewSize, setViewSize] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const measure = () => {
      const host = document.querySelector("[data-canvas-surface]")?.getBoundingClientRect();
      /* A surface not laid out yet (no size) is measured as the window it fills. */
      const next = host && host.width > 0 ? { w: host.width, h: host.height } : { w: window.innerWidth, h: window.innerHeight };
      setViewSize((was) => (was && was.w === next.w && was.h === next.h ? was : next));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  /**
   * Frame a box, on the Design System canvas while its side list shows into the area right of the list (`fitBeside`), so a part
   * is never fitted under it; everywhere else to the whole window.
   */
  const frameBox = useCallback(
    (box: SystemBox) => {
      const list = view === "system" && outlineShown ? document.querySelector("[data-canvas-outline]")?.getBoundingClientRect() : null;
      const host = document.querySelector("[data-canvas-surface]")?.getBoundingClientRect();
      const beside = list && host ? fitBeside(box, { w: host.width, h: host.height }, list.right - host.left) : null;
      if (beside) surface.current?.centre(beside.box, beside.zoom);
      else surface.current?.frame(box);
    },
    [view, outlineShown],
  );
  /** A part pressed in the side list. Where none fits beside the list, the list steps aside first, so the part is fitted to the whole window and is in view. */
  const openListedPart = useCallback(
    (setId: string) => {
      const host = document.querySelector("[data-canvas-surface]")?.getBoundingClientRect();
      const list = document.querySelector("[data-canvas-outline]")?.getBoundingClientRect();
      if (host && list && !fitsBeside(host.width, list.right - host.left)) setOutlineShown(false);
      setLanding({ to: "part", id: anchorOf(setId) });
    },
    [],
  );
  /**
   * The card a screen's chip or the side list just opened, outlined until its outline has faded, so the eye finds it. `run`
   * counts the presses, so the same part pressed again starts its outline over.
   */
  const [flashPart, setFlashPart] = useState<{ id: string; run: number } | null>(null);
  const endFlash = useCallback(() => setFlashPart(null), []);
  const router = useRouter();
  /** Each Design System part by set id and by its file: what a screen's chips name. */
  const partsById = useMemo(() => new Map((system?.sets ?? []).map((set) => [set.id, set])), [system]);
  const partsBySource = useMemo(() => new Map((system?.sets ?? []).map((set) => [set.source, set])), [system]);
  /** On how many of this canvas's pictures each part is drawn: the app's frame (a sidebar's links) is on all of them. */
  const partSpread = useMemo(() => {
    const out = new Map<string, number>();
    for (const shot of Object.values(shots ?? {})) for (const id of Object.keys(shot.parts ?? {})) out.set(id, (out.get(id) ?? 0) + 1);
    return out;
  }, [shots]);
  /**
   * A screen's chips: the parts its picture draws, the ones most its own first (on the fewest of this canvas's pictures, then
   * the most instances), so the app's frame comes last; for a picture measured before parts were, the files it declares that
   * are Design System parts. Only parts, each named by its file (`chipName`), so it reads as a component.
   */
  const partsOf = useCallback(
    (screen: CanvasScreen, shot: CanvasShot | null) => {
      if (shot?.parts)
        return Object.entries(shot.parts)
          .filter(([id]) => partsById.has(id))
          .sort(
            (a, b) =>
              (partSpread.get(a[0]) ?? 0) - (partSpread.get(b[0]) ?? 0) ||
              b[1].length - a[1].length ||
              partsById.get(a[0])!.name.localeCompare(partsById.get(b[0])!.name),
          )
          .map(([id]) => ({ id, name: chipName(partsById.get(id)!) }));
      return (screen.source ?? []).flatMap((file) => {
        const set = partsBySource.get(file);
        return set ? [{ id: set.id, name: chipName(set) }] : [];
      });
    },
    [partsById, partsBySource, partSpread],
  );
  /**
   * A chip opens its part's card on the Design System canvas. This page's address first becomes the screen's own link, so the
   * browser's back returns to that screen, fitted to it.
   */
  const openPart = useCallback(
    (screenId: string, id: string) => {
      const { pathname, search } = window.location;
      window.history.replaceState(window.history.state, "", `${pathname}${search}#${view}-screen-${anchorOf(screenId)}`);
      router.push(`/design-canvas/${DESIGN_SYSTEM_SLUG}#part-${anchorOf(id)}`);
    },
    [router, view],
  );
  /* Only the Design System's fit depends on the window's size: no other tab is laid out again on a resize. */
  const systemViewSize = view === "system" ? viewSize : null;
  const layout = useMemo<Layout>(() => {
    /* The design system has no screens, so nothing that walks groups (edges) finds anything here; its cards are frames of their
       own to pins and the review bar (`systemCards`, `partFrames`). */
    /* The side list covers the left of the window, so while it shows a fit frames the box that lands the layout right of the
       list's real edge (`besideFrame`), at this window's size. */
    if (view === "system")
      return {
        groups: [],
        /* Nothing laid out yet stays an empty box, so the opening waits for the parts rather than framing room for them. */
        box:
          outlineShown && systemViewSize && systemLayout.box.w > 0
            ? besideFrame(systemLayout.box, systemViewSize, OUTLINE_RIGHT)
            : systemLayout.box,
        problems: [],
      };
    if (view === "cleanup") return { groups: [], box: cleanupLayout.box, problems: [] };
    /* Which flows are journeys is read from the whole declaration, not from this device's part of it (`layoutFlows`). */
    if (view === "flows") return layoutFlows(forDevice, captured, declaration);
    return (view === "explore" ? layoutExplorations : layoutKinds)(forDevice, captured);
  }, [view, forDevice, captured, systemLayout, cleanupLayout, outlineShown, systemViewSize, declaration]);
  /**
   * Whether the Design System's side list, shown by hand, would cover a whole-layout fit: the layout is too wide for the area
   * right of the list even at the smallest zoom (`layoutFitsBeside`). A fit then hides the list first and fits the whole window,
   * as the opening does.
   */
  const listCoversFit =
    view === "system" &&
    outlineShown &&
    systemViewSize !== null &&
    systemLayout.box.w > 0 &&
    !layoutFitsBeside(systemLayout.box, systemViewSize, OUTLINE_RIGHT);
  /** Fit Everything: the whole layout, never under the side list. */
  const fitAll = useCallback(() => {
    if (listCoversFit) setLanding({ to: "fit" });
    else surface.current?.frame(layout.box);
  }, [listCoversFit, layout]);
  const nodes = useMemo(() => layout.groups.flatMap((group) => group.nodes), [layout]);
  /** The Design System tab's cards, as frames a comment can sit on: `system:<set id>`, at the card's box. */
  const systemCards = useMemo(
    () =>
      view === "system"
        ? systemLayout.sections.flatMap((section) =>
            section.sets.map((set) => ({ set, screenId: `${SYSTEM_SCREEN}${set.id}`, groupId: "system" })),
          )
        : [],
    [view, systemLayout],
  );
  /** The Cleanup tab's items, as frames a comment can sit on, as the cards are: `cleanup:<item id>`, at the item's card. */
  const cleanupCards = useMemo(
    () =>
      view === "cleanup"
        ? cleanupLayout.sections.flatMap((section) =>
            section.items.map((laid) => ({ screenId: `${CLEANUP_SCREEN}${laid.item.id}`, groupId: "cleanup", node: laid.card })),
          )
        : [],
    [view, cleanupLayout],
  );

  /** Interaction-origin rings: off by default, and offered only when this view has a measured origin. */
  const [showOrigins, setShowOrigins] = useState(false);
  const hasOrigins = useMemo(
    () =>
      view === "flows" &&
      layout.groups.some((group) =>
        group.edges.some((edge) => edge.originBox),
      ),
    [view, layout],
  );
  const originsOn = hasOrigins && showOrigins;

  /**
   * One press in focus, chosen three ways: its highlighted control (a ring), its arrow's line or its arrow's label. It keeps the two
   * screens it joins and their arrow, its label fills with the highlight's violet, and everything else steps back, until the same
   * press again, a click anywhere else (a drag that pans the canvas is not a click), Escape, another tab or device, or the
   * highlights going off. `key` is the arrow's own (`flowKeys`), so two arrows between the same screens are told apart.
   */
  const [focusedPress, setFocusedPress] = useState<{ key: string; from: string; to: string } | null>(null);
  const focusKey = focusedPress?.key ?? null;
  const flowsPressable = view === "flows" && !commenting && layout.groups.some((group) => group.edges.length > 0);
  const selectFlow = useCallback((key: string | null) => {
    const ends = key ? flowEnds(key) : null;
    setFocusedPress((was) => (!key || !ends || was?.key === key ? null : { key, ...ends }));
  }, []);
  /**
   * A label reached by the keyboard is brought on screen by the camera. The browser scrolls a focused element into view, which
   * would scroll the canvas surface under its camera, so that scroll is undone first.
   */
  const showFlowLabel = useCallback((at: { x: number; y: number }) => {
    const host = document.querySelector<HTMLElement>("[data-canvas-surface]");
    const unscroll = () => {
      if (host && (host.scrollLeft !== 0 || host.scrollTop !== 0)) {
        host.scrollLeft = 0;
        host.scrollTop = 0;
      }
    };
    unscroll();
    window.requestAnimationFrame(unscroll);
    const box = (document.activeElement as HTMLElement | null)?.getBoundingClientRect();
    const view = host?.getBoundingClientRect();
    /* The top band holds the toolbar, so a label under it is not in view either. */
    if (box && view && box.left >= view.left && box.right <= view.right && box.top >= view.top + 96 && box.bottom <= view.bottom) return;
    surface.current?.centre({ x: at.x - 1, y: at.y - 1, w: 2, h: 2 }, surface.current.read().z);
  }, []);
  useEffect(() => {
    if (!originsOn) setFocusedPress(null);
  }, [originsOn]);
  useEffect(() => setFocusedPress(null), [view, device]);
  useEffect(() => {
    if (!flowsPressable) return;
    /* What was under the pointer when it went down: the surface captures the pointer, so the release lands on the surface. */
    let down: { x: number; y: number; flow: string | null; ring: Element | null } | null = null;
    const onDown = (event: PointerEvent) => {
      const target = (event.target as Element | null)?.closest?.("[data-canvas-flow]") ?? null;
      down = { x: event.clientX, y: event.clientY, flow: target?.getAttribute("data-canvas-flow") ?? null, ring: target?.hasAttribute("data-canvas-origin") ? target : null };
    };
    const onUp = (event: PointerEvent) => {
      if (!down || Math.hypot(event.clientX - down.x, event.clientY - down.y) >= 5) return;
      const { flow, ring } = down;
      setFocusedPress((was) => {
        /* A control that starts several arrows is one ring per arrow, stacked: pressed again while one of its arrows is selected, it clears. */
        const sameControl =
          ring && was
            ? [...document.querySelectorAll(`[data-canvas-origin][data-canvas-flow]`)].some(
                (one) =>
                  one.getAttribute("data-canvas-flow") === was.key &&
                  one.getAttribute("data-canvas-origin-spec") === ring.getAttribute("data-canvas-origin-spec") &&
                  flowEnds(one.getAttribute("data-canvas-flow") ?? "")?.from === flowEnds(flow ?? "")?.from,
              )
            : false;
        const ends = flow ? flowEnds(flow) : null;
        if (!flow || !ends || was?.key === flow || sameControl) return null;
        return { key: flow, ...ends };
      });
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFocusedPress(null);
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [flowsPressable]);

  /* Every section's anchor, for opening one from the address (`canvasSectionAnchors`). */
  const sectionLinks = useMemo(() => canvasSectionAnchors(declaration), [declaration]);

  /** The Design System's parts are photographed on the desktop: on another device its tabs are empty and say so. */
  const noPartsHere = (view === "system" || view === "cleanup") && device !== partsDevice;

  /**
   * What an empty view says: what would be there, and the request its button sends the waiting agent for it (`request`, one of
   * the fixed `CANVAS_REQUESTS`). A device the canvas has no screens for first, since it empties every tab; then the tab itself.
   * A view nothing can be asked for (nothing to clean up, a device without parts, a canvas of options) has no request. Null
   * when the view has something to draw.
   */
  const teachFor = useCallback((mode: ViewMode, groupCount: number): { id: string; title: string; text: string | null; request?: CanvasRequest } | null => {
    /* Asked for any tab, so the toolbar marks an empty tab by the very rule its empty state follows. */
    const view = mode;
    const noPartsHere = (mode === "system" || mode === "cleanup") && device !== partsDevice;
    if (noPartsHere)
      return {
        id: `device-${device}`,
        title: `No ${device} parts yet`,
        text: "The Design System shows parts as your desktop screens draw them",
      };
    if (view === "system")
      return systemLayout.sections.length > 0 || !loaded.system
        ? null
        : {
            id: "system",
            title: "No Design System yet",
            text: "Claude photographs every shared part in each state and puts them here",
            request: { id: "build-design-system", device },
          };
    if (view === "cleanup") {
      if (cleanup.items.length > 0 || !loaded.cleanup) return null;
      return cleanupFile.builtAt
        ? { id: "cleanup", title: "Nothing to clean up", text: null }
        : {
            id: "cleanup",
            title: "No cleanup yet",
            text: "Claude finds hand-drawn copies and look-alike parts and lists them here",
            request: { id: "run-cleanup", device },
          };
    }
    /* The device's own name is the word: "desktop", "tablet", "phone". */
    if (devices.length > 0 && !devices.includes(device))
      return {
        id: `device-${device}`,
        title: `No ${device} screens on this canvas`,
        text: `The ${device} layout of this canvas's screens shows up here`,
        request: { id: "capture-device", device },
      };
    if (groupCount > 0) return null;
    if (view === "explore")
      return exploring
        ? {
            id: `explore-${device}`,
            title: `No ${device} options in this exploration`,
            text: `Options for the ${device} show up here, beside the others`,
            request: { id: "build-device-options", device },
          }
        : {
            id: "explore",
            title: "No design options yet",
            text: "Claude builds a few versions of a screen in your real app and shows them here side by side",
            request: { id: "explore-options", device },
          };
    if (exploring)
      return {
        id: view,
        title: view === "kinds" ? "No Grouped Screens yet" : "No User Flows yet",
        text: "This canvas holds design options only. Its screens show up here once a pick is built into the app",
      };
    return view === "kinds"
      ? {
          id: view,
          title: "No Grouped Screens yet",
          text: "The screens of this canvas show up here, grouped by kind",
          request: { id: "capture-screens", device },
        }
      : {
          id: view,
          title: "No User Flows yet",
          text: "Claude draws how these screens lead to each other here",
          request: { id: "build-user-flows", device },
        };
  }, [systemLayout, cleanup, cleanupFile, loaded, devices, device, exploring, partsDevice]);
  const teach = useMemo(() => teachFor(view, layout.groups.length), [teachFor, view, layout.groups.length]);
  /**
   * The tabs with nothing to show on the device in view (`teachFor`, the empty state's own rule), drawn quieter in the toolbar.
   * The tab in view counts the layout it draws; another screen tab is laid out the way it would draw.
   */
  const emptyTabs = useMemo(() => {
    const out = new Set<ViewMode>();
    for (const mode of tabs) {
      const groups =
        mode === view
          ? layout.groups.length
          : mode === "kinds" || mode === "flows" || mode === "explore"
            ? (mode === "flows" ? layoutFlows(forDevice, captured, declaration) : (mode === "explore" ? layoutExplorations : layoutKinds)(forDevice, captured)).groups.length
            : 0;
      if (teachFor(mode, groups)) out.add(mode);
    }
    return out;
  }, [tabs, view, layout.groups.length, forDevice, captured, declaration, teachFor]);

  /** Bring one screen onto the canvas at reading size, landing on its top so its name is in view on a tall frame. */
  const goToScreen = useCallback(
    (screenId: string) => {
      const node = nodes.find((one) => one.screen.id === screenId);
      if (!node) return;
      surface.current?.centre(
        { x: node.x, y: node.y, w: node.w, h: node.h },
        1,
        "top",
      );
    },
    [nodes],
  );

  /* A section link in the address, read on open and on every hash change: it lands on that section. */
  const [hashRead, setHashRead] = useState(false);
  const linksRef = useRef(sectionLinks);
  linksRef.current = sectionLinks;
  const screenIdsRef = useRef<string[]>([]);
  screenIdsRef.current = allScreens(declaration).map((one) => one.screen.id);
  useEffect(() => {
    const read = () => {
      const wanted = anchorFromHash(window.location.hash);
      const found = wanted
        ? linksRef.current.find((one) => one.anchor === wanted)
        : undefined;
      if (found) return void setLanding({ to: "group", view: found.view, group: found.group, tried: [] });
      /* A part's card: `part-<set id>`, from a screen's chip. */
      const part = wanted?.match(/^part-(.+)$/);
      if (part) return void setLanding({ to: "part", id: part[1] });
      /* A screen's link: `<tab>-screen-<screen>`, opened on that tab, fitted to that screen. */
      const screen = wanted?.match(/^(flows|kinds|explore)-screen-(.+)$/);
      const id = screen ? screenIdsRef.current.find((one) => anchorOf(one) === screen[2]) : undefined;
      if (screen && id) setLanding({ to: "screen", id, view: screen[1] as ViewMode });
    };
    read();
    setHashRead(true);
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  const linkedGroup =
    landing?.to === "group" && landing.view === view && shots !== null
      ? layout.groups.find((one) => one.id === landing.group)
      : undefined;

  /** One landing, resolved once the layout (and for links, the pictures) can place it. */
  useEffect(() => {
    /* A comment's landing is resolved by its own effect, next to `focus`; a switch's, by `swapTo`'s. */
    if (!landing || landing.to === "comment" || ("swap" in landing && landing.swap)) return;
    if (landing.to === "fit") {
      if (layout.box.w === 0) return;
      /* The list steps aside first; the next render's layout is the whole window's, and this landing frames it then. */
      if (listCoversFit) {
        setOutlineShown(false);
        return;
      }
      surface.current?.frame(layout.box, landing.now);
    } else if (landing.to === "part") {
      if (view !== "system") {
        if (declaration.system) setView("system");
        return;
      }
      const card = partCard(landing.id);
      if (!card) return;
      frameBox(card);
      const id = landing.id;
      setFlashPart((was) => ({ id, run: (was?.run ?? 0) + 1 }));
    } else if (landing.to === "screen") {
      if (landing.view && view !== landing.view) {
        setView(landing.view);
        return;
      }
      /* A part the review row stepped to from another tab or device: its card, once its tab is in view. */
      const card = systemCards.find((one) => one.screenId === landing.id)?.set.card ?? (landing.whole ? cleanupCards.find((one) => one.screenId === landing.id)?.node : undefined);
      if (card) {
        if (landing.whole) surface.current?.frame({ ...card, h: card.h + REVIEW_FOOT_ROOM }, true);
        else surface.current?.centre(card, 1, "top");
      }
      else if (!nodes.some((one) => one.screen.id === landing.id)) return;
      else if (landing.whole) {
        const node = nodes.find((one) => one.screen.id === landing.id)!;
        const caption = view === "flows" ? 0 : (node.screen.device ?? DEFAULT_DEVICE) === "phone" ? PHONE_CAPTION_ROOM : CAPTION_ROOM;
        surface.current?.frame({ x: node.x, y: node.y - caption, w: node.w, h: node.h + caption + REVIEW_FOOT_ROOM }, true);
      } else goToScreen(landing.id);
    } else {
      if (shots === null) return;
      if (view !== landing.view) {
        setView(landing.view);
        return;
      }
      const group = layout.groups.find((one) => one.id === landing.group);
      if (!group) {
        const tried = [...landing.tried, device];
        const next = devices.find((one) => !tried.includes(one));
        setLanding(next ? { ...landing, tried } : null);
        if (next) setDevice(next);
        return;
      }
      surface.current?.frame(panelOf(group.box));
    }
    setLanding(null);
  }, [landing, layout, nodes, systemCards, shots, view, device, devices, goToScreen, partCard, declaration.system, frameBox, listCoversFit]);

  /**
   * Where the canvas opens: the whole layout fitted, as on a tab switch (`frame` never magnifies, so a small canvas
   * still lands close in). A link to one section opens on that section instead.
   */
  /* A kept place opens once the pictures, whose sizes move the frames, have arrived; where it no longer lands, the fit as always.
     A view with nothing on it keeps its zoom too: its empty stage is where it was left. */
  const keptStart =
    restoring.current &&
    shots !== null &&
    (placeLands(restoring.current, layout.box, { w: window.innerWidth, h: window.innerHeight }) || (teach && layout.box.w === 0))
      ? restoring.current
      : null;
  const opening =
    !hashRead || (restoring.current && shots === null) || (landing?.to === "group" && !linkedGroup) || (landing?.to === "part" && !partCard(landing.id))
      ? NOWHERE
      : teach && layout.box.w === 0
        ? /* Known to be empty: placed on a blank stage, so the loader gives way to what the view says. */
          TEACH_STAGE
        : linkedGroup
        ? panelOf(linkedGroup.box)
        : landing?.to === "part"
          ? (partCard(landing.id) ?? layout.box)
          : layout.box;
  /**
   * A tab or device switch: the content fades out (`veiled`), the view changes under the veil with its camera placed on the new
   * layout, fitted, then the content fades in, `VEIL_MS` each way, with no camera move; then a step's own landing (a frame, a
   * comment) runs as without a switch. With reduced motion the swap is at once. `heading` is where a switch under way goes.
   */
  const [veiled, setVeiled] = useState(false);
  /**
   * A step still on its way: a switch's own landing handed on after the fade (`swapTo`), or a note's box waiting for the camera to
   * land (`focus`). With `veiled` and `measuring`, what the canvas's own checks read as busy (`data-canvas-busy`).
   */
  const [stepPending, setStepPending] = useState(false);
  const [boxPending, setBoxPending] = useState(false);
  const [heading, setHeading] = useState<{ view: ViewMode; device: CanvasDevice } | null>(null);
  const swapTimer = useRef(0);
  const unveilFrame = useRef(0);
  const markFrame = useRef(0);
  useEffect(
    () => () => {
      window.clearTimeout(swapTimer.current);
      window.cancelAnimationFrame(unveilFrame.current);
      window.cancelAnimationFrame(markFrame.current);
    },
    [],
  );
  const stillMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
  const swapTo = useCallback((to: { view: ViewMode; device: CanvasDevice }, then: Landing) => {
    window.clearTimeout(swapTimer.current);
    window.cancelAnimationFrame(unveilFrame.current);
    window.cancelAnimationFrame(markFrame.current);
    setStepPending(false);
    const apply = () => {
      setHeading(null);
      setView(to.view);
      setDevice(to.device);
      setLanding(then);
    };
    if (stillMotion()) return apply();
    const pressedAt = performance.now();
    /* The first thing a press does is paint the veil over the old view: written to the page here, and every render waits until
       that paint is on screen. A render of every frame (the pressed tab's look included) can take long on a busy machine, and
       held the veil, and with it any sign of the press, until it was done. */
    surface.current?.veil(true);
    markFrame.current = window.requestAnimationFrame(() => {
      markFrame.current = 0;
      swapTimer.current = window.setTimeout(() => {
        setHeading(to);
        setVeiled(true);
        swapTimer.current = window.setTimeout(apply, Math.max(0, VEIL_MS - (performance.now() - pressedAt)));
      }, 0);
    });
  }, []);
  useEffect(() => {
    if (!landing || !("swap" in landing) || !landing.swap) return;
    if (landing.to === "comment" && (landing.view !== view || landing.device !== device)) return;
    /* The list steps aside first; the next render's layout is the whole window's. */
    if (listCoversFit) {
      setOutlineShown(false);
      return;
    }
    if (layout.box.w > 0) surface.current?.frame(layout.box, true);
    unveilFrame.current = window.requestAnimationFrame(() => {
      surface.current?.veil(false);
      setVeiled(false);
    });
    setLanding(null);
    if (landing.to === "fit") return;
    const rest = { ...landing, swap: false };
    setStepPending(true);
    swapTimer.current = window.setTimeout(() => {
      setStepPending(false);
      setLanding(rest);
    }, stillMotion() ? 0 : VEIL_MS);
  }, [landing, layout, view, device, listCoversFit]);
  const switchView = useCallback(
    (next: ViewMode) => {
      /* In review mode a tab shows its own item of the review, the mode staying on (`reviewGoTo`). */
      if (reviewingNow.current) return reviewGoNow.current({ view: next });
      if (next === (heading?.view ?? view)) return;
      swapTo({ view: next, device: heading?.device ?? device }, { to: "fit", swap: true });
    },
    [view, device, heading, swapTo],
  );
  const switchDevice = useCallback(
    (next: CanvasDevice) => {
      if (reviewingNow.current) return reviewGoNow.current({ device: next });
      if (next === (heading?.device ?? device)) return;
      swapTo({ view: heading?.view ?? view, device: next }, { to: "fit", swap: true });
    },
    [view, device, heading, swapTo],
  );

  /* A frame gets the pins whose home it is: a screen drawn in several groups carries a comment on the frame of the
     group it was drawn in, or on the first frame with its screen when that group is not on this tab. See `homeFrameOf`. */
  const frames = useMemo(
    () => [
      ...layout.groups.flatMap((group) =>
        group.nodes.map((node) => ({ screenId: node.screen.id, groupId: node.group.id })),
      ),
      ...systemCards.map(({ screenId, groupId }) => ({ screenId, groupId })),
      ...cleanupCards.map(({ screenId, groupId }) => ({ screenId, groupId })),
    ],
    [layout, systemCards, cleanupCards],
  );

  /**
   * Where each frame of the canvas is drawn (`Spot`): every tab that draws it and its device; on the Design System canvas, its
   * parts. A frame whose capture failed is drawn nowhere, so the row never steps to it.
   */
  const spots = useMemo(() => {
    const out = new Map<string, Spot>();
    if (declaration.system) {
      for (const { screenId } of partFrames) out.set(screenId, { tabs: ["system"], device: "desktop" });
      /* The Cleanup tab's items are walked too, after the parts, where their notes are drawn. */
      for (const item of cleanup.items) out.set(`${CLEANUP_SCREEN}${item.id}`, { tabs: ["cleanup"], device: "desktop" });
      return out;
    }
    for (const { screen, view: drawnIn } of allScreens(shown)) {
      if (TABS_OF[drawnIn].length === 0) continue;
      const drawnOn = new Set([...(out.get(screen.id)?.tabs ?? []), ...TABS_OF[drawnIn]]);
      out.set(screen.id, { tabs: tabs.filter((tab) => drawnOn.has(tab)), device: screen.device ?? DEFAULT_DEVICE });
    }
    return out;
  }, [declaration.system, partFrames, cleanup, shown, tabs]);
  const spotOf = useCallback((screenId: string) => spots.get(screenId) ?? null, [spots]);
  /** Where an item would be shown from the view on screen (`shownAt`), or null when the canvas draws it nowhere. */
  const thereOf = useCallback(
    (screenId: string) => {
      const spot = spotOf(screenId);
      return spot ? shownAt(spot, view) : null;
    },
    [spotOf, view],
  );
  /** Where a comment is shown (`commentShownAt`): its own tab, whichever tab is in view. */
  const commentThere = useCallback(
    (comment: CanvasComment) => {
      const spot = spotOf(comment.screenId);
      return spot ? commentShownAt(comment, spot) : null;
    },
    [spotOf],
  );
  /**
   * The review queue of the whole canvas, every tab and every device (`reviewQueue`). The comments in it are what the reviewer
   * owes an answer on: notes the agent has consumed and the reviewer has not closed, recaptured or not (`stale` only says the
   * picture moved under the outline). Verdicts never count. The bar's color and verb say which kind is current.
   */
  /** The comments seen waiting on the reviewer during this visit to the page: a decision keeps them in the list (`walked`). */
  const metHere = useRef(new Set<string>());
  for (const one of reviewNotes) if (inReview(one) && !one.approvedAt) metHere.current.add(one.id);
  const walked = useMemo(
    () =>
      reviewQueue({
        /* With the screens marked seen in review mode during this sitting, in their places (`seenHere`). */
        fresh: withSeen(newScreens, "new"),
        changed: withSeen(changedScreens, "changed"),
        /* The comments that need the reviewer now, and those met waiting during this visit and decided since: approved ones keep
           their place, grey, until the review ends; notes sent back keep theirs, red, while a comment still waits on the reviewer,
           so a row of the agent's notes alone is never offered. One approved or sent back on an earlier visit is not in the list. */
        comments: reviewNotes.filter((one) => {
          if (inReview(one) && !one.approvedAt) return true;
          if (!metHere.current.has(one.id)) return false;
          return inReview(one) || (Boolean(one.walkKeptAt) && reviewNotes.some((other) => inReview(other) && !other.approvedAt));
        }),
        tabs,
        spotOf,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [newScreens, changedScreens, reviewNotes, tabs, spotOf, seenHere],
  );
  /* The comments keep the order they had when the page opened while the reviewer works (`keptOrder`): a note answered or sent
     back changes its state, never its number. */
  const sitting = useRef<string[]>([]);
  const queue = useMemo(() => {
    const kept = keptOrder(walked, sitting.current);
    sitting.current = kept.flatMap((item) => (item.kind === "comment" ? [item.comment.id] : []));
    return kept;
  }, [walked]);
  /** The comments that wait, in the queue's order: what Approve All takes and an approval steps through. */
  const toReview = useMemo(() => queue.flatMap((item) => (item.kind === "comment" ? [item.comment] : [])), [queue]);
  const queueKeys = useMemo(() => queue.map(queueKey), [queue]);
  /**
   * One number per note on the whole canvas, the same on its pin and in the review row (`noteNumbers`): the row's comments 1 to N in
   * its walking order, every other note after them in the same order. Verdicts are not pins: they cover the whole frame and show as
   * the circle on the frame's caption.
   */
  const numberOf = useMemo(
    () => noteNumbers({ row: toReview, notes: visible.filter((comment) => !comment.kind || comment.kind === "note"), tabs, spotOf }),
    [toReview, visible, tabs, spotOf],
  );
  const numbered = useMemo(
    () =>
      visible
        .filter((comment) => !comment.kind || comment.kind === "note")
        .map((comment) => ({ comment, n: numberOf.get(comment.id) ?? 0 })),
    [visible, numberOf],
  );
  /* An approved note is drawn only while it is open (`FramePin.hidden`): the design shows clean behind the review. */
  /* A comment is drawn on the one tab it lives on (`commentShownAt`); a screen drawn on another tab shows no trace of it. */
  const livesHere = useCallback(
    (comment: CanvasComment) => {
      const there = commentThere(comment);
      return there === null || there.tab === view;
    },
    [commentThere, view],
  );
  /* Every frame's notes found in one pass (`pinsByFrame`), not by asking every note about every frame on each render. */
  const homes = useMemo(() => pinsByFrame(numbered, frames), [numbered, frames]);
  const pinsFor = useCallback(
    (screenId: string, groupId: string) =>
      (homes.get(frameKey(screenId, groupId)) ?? []).filter((pin) => livesHere(pin.comment)).map((pin) => withHidden(pin, openPin)),
    [homes, openPin, livesHere],
  );
  const placed = useMemo(() => placeIn(place, queueKeys), [place, queueKeys]);
  const gone = placed.gone;
  /* Before the reviewer has stepped, on every open and refresh, the row stands on its first item. */
  const at = placed.at ?? 0;
  const queueLength = queue.length;
  const kindOf = (item: QueueItem | undefined): "new" | "changed" | "comments" =>
    !item || item.kind === "comment" ? "comments" : item.kind;
  /** Which kind the reviewer is standing on, which decides the bar's color and its verb. */
  const onKind = kindOf(queue[at]);
  /* The frame knows its region and its picture; the declaration knows which flow it belongs to and what
     address it was captured at. Both go into the record, so the JSON file reads on its own. */
  const onSave = useCallback(
    async (comment: NewRegionComment) => {
      /* Both views, so a comment on an exploration direction records its question the same way a comment in a
         journey records its flow. */
      /* The frame says which group it was drawn in; the screen alone is ambiguous when it sits in several. */
      const everywhere = screens.filter(
        (one) => one.screen.id === comment.screenId,
      );
      const found =
        everywhere.find((one) => one.groupId === comment.groupId) ??
        everywhere[0];
      const { groupId: drawnIn, ...record } = comment;
      /* A component's card: the set names what the comment is about, and its file is where the fix goes. */
      const card = systemSetOf(comment.screenId);
      const set = card === null ? undefined : systemCards.find((one) => one.set.id === card)?.set;
      if (set) {
        setComments(await saveComment(canvas, { ...record, flowId: "system", label: set.name, route: set.source, state: null }));
        return;
      }
      /* A cleanup item: its title says what the comment is about, and its first file is where the change goes. */
      const item = cleanup.items.find((one) => one.id === cleanupItemOf(comment.screenId));
      if (item) {
        setComments(await saveComment(canvas, { ...record, flowId: "cleanup", label: item.title, route: item.files[0] ?? "", state: null }));
        return;
      }
      setComments(
        await saveComment(canvas, {
          ...record,
          flowId: found?.groupId ?? drawnIn ?? "",
          /* Drawn, reviewed and approved on this tab and in this group only (`commentShownAt`). */
          ...(drawnIn && (view === "kinds" || view === "flows" || view === "explore") ? { writtenOn: { view, group: drawnIn } } : {}),
          label: found ? nameOf(found.screen) : comment.screenId,
          route: shots?.[comment.screenId]?.url ?? found?.screen.route ?? "",
          state: found?.screen.state ?? null,
        }),
      );
    },
    [screens, shots, canvas, systemCards, cleanup, view],
  );

  /** A cleanup item's like or dislike, saved like an option's, filed under `cleanup:<item id>`. */
  const onCleanupVerdict = useCallback(
    (id: string, value: "like" | "dislike" | null) => {
      const item = cleanup.items.find((one) => one.id === id);
      const screenId = `${CLEANUP_SCREEN}${id}`;
      void setVerdict(canvas, { screenId, value, flowId: "cleanup", label: item?.title, route: item?.files[0] ?? "", state: null })
        .then((file) => setComments(file.comments ?? []))
        .catch((error: unknown) => console.error("design-canvas: could not save the verdict", error));
    },
    [canvas, cleanup],
  );

  /**
   * The comment layers holding a draft in progress (a new note, another round, an edit), by layer: while any does, nothing else
   * opens (no pin, no step of the review row) and no new outline starts, so there is never a second box.
   */
  const [draftingIn, setDraftingIn] = useState<string[]>([]);
  const drafting = draftingIn.length > 0;
  const draftingNow = useRef(false);
  draftingNow.current = drafting;
  /* Kept at once as well as in state, so a press that comes before the next render already finds it. */
  const draftingKeys = useRef<string[]>([]);
  const setDrafting = useCallback((key: string, on: boolean) => {
    const was = draftingKeys.current;
    if (on === was.includes(key)) return;
    const next = on ? [...was, key] : was.filter((one) => one !== key);
    draftingKeys.current = next;
    draftingNow.current = next.length > 0;
    setDraftingIn(next);
  }, []);
  /**
   * A comment opened read-only beside a draft (`PeekNote`): no step, the view stays. When the draft is saved or cancelled it becomes
   * the open note where it stands, with its actions back.
   */
  const [peek, setPeek] = useState<string | null>(null);
  useEffect(() => {
    if (drafting || !peek) return;
    setPeek(null);
    /* Only while it is still drawn: a draft left by switching the tab or the device takes its read-only box with it. */
    if (document.querySelector(`[data-canvas-peek=${JSON.stringify(peek)}]`)) setOpenPin(peek);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drafting]);
  /**
   * A comment being written is never lost by switching the tab or the device (`draft-keep.tsx`): each layer reports its draft as it
   * changes, stamped with the tab and device it is on; when the layer goes out of view the last report is kept, and the layer that
   * draws its screen again takes it back. The last report is in this browser tab's storage too, for a refresh.
   */
  const [keptDrafts, setKeptDrafts] = useState<KeptDraft[]>(() => (typeof window === "undefined" ? [] : readKeptDrafts(canvas)));
  const keptNow = useRef(keptDrafts);
  keptNow.current = keptDrafts;
  const liveDrafts = useRef(new Map<string, KeptDraft>());
  const sinceOf = useRef(new Map<string, number>(keptDrafts.map((one) => [`${one.view}|${one.device}|${one.screenId}|${one.groupId}`, one.since ?? 0])));
  const whereNow = useRef({ view: view as string, device });
  whereNow.current = { view, device };
  /* What this browser tab keeps for a refresh: the drafts out of view and those being written. */
  const keepForRefresh = useCallback(() => writeKeptDrafts(canvas, [...keptNow.current, ...liveDrafts.current.values()]), [canvas]);
  /**
   * Where the drafts being written are, as state: a switch away from one marks its tab or device from the moment it begins, not
   * once the fade is over and its layer has left (`leaveDraft`).
   */
  const [livePlaces, setLivePlaces] = useState<Pick<KeptDraft, "view" | "device">[]>([]);
  const livePlacesNow = useRef("[]");
  const syncLivePlaces = useCallback(() => {
    const next = [...liveDrafts.current.values()].filter((one) => one.words.trim()).map(({ view, device }) => ({ view, device }));
    /* Only a change of places renders: a report of the same places, or of none, leaves the canvas as it is. */
    const key = JSON.stringify(next);
    if (key === livePlacesNow.current) return;
    livePlacesNow.current = key;
    setLivePlaces(next);
  }, []);
  /** The staged pictures of every draft being written or kept: Clear Unsent leaves them. */
  const draftTokens = () =>
    [...liveDrafts.current.values(), ...keptNow.current].flatMap((one) => (one.pictures ?? []).flatMap((picture) => (picture.token ? [picture.token] : [])));
  const reportDraft = useCallback(
    (key: string, draft: DraftRecord | null) => {
      /* Stamped with where it was first reported: a layer lives on one tab and device, and leaves after a switch has begun. */
      const was = liveDrafts.current.get(key);
      if (draft) {
        const where = was ? { view: was.view, device: was.device } : whereNow.current;
        /* When it was first written, which orders the walk through the waiting drafts and survives its trips out of view. */
        const place = `${where.view}|${where.device}|${draft.screenId}|${draft.groupId}`;
        if (!sinceOf.current.has(place)) sinceOf.current.set(place, Date.now());
        liveDrafts.current.set(key, { ...draft, ...where, since: sinceOf.current.get(place) });
      } else {
        if (was) sinceOf.current.delete(`${was.view}|${was.device}|${was.screenId}|${was.groupId}`);
        liveDrafts.current.delete(key);
      }
      keepForRefresh();
      syncLivePlaces();
    },
    [keepForRefresh, syncLivePlaces],
  );
  /* A draft out of view waits where it was left, at most one per tab and device: one left there later takes its place. */
  const leaveDraft = useCallback(
    (key: string) => {
      const left = liveDrafts.current.get(key);
      liveDrafts.current.delete(key);
      syncLivePlaces();
      if (!left) return;
      const next = [...keptNow.current.filter((one) => !sameDraft(one, left)), left];
      keptNow.current = next;
      setKeptDrafts(next);
      keepForRefresh();
    },
    [keepForRefresh, syncLivePlaces],
  );
  const takeKeptDraft = useCallback((taken: KeptDraft) => {
    const next = keptNow.current.filter((one) => !sameDraft(one, taken));
    keptNow.current = next;
    setKeptDrafts(next);
  }, []);
  /* Goes to the waiting drafts in turn, in the order they were first written: the one after the draft in view, else the first. Or
     puts the focus back in the one in view when none waits. */
  const goToDraft = useCallback(() => {
    const waiting = [...keptNow.current].sort((a, b) => (a.since ?? 0) - (b.since ?? 0));
    const here = Math.max(-Infinity, ...[...liveDrafts.current.values()].map((one) => one.since ?? 0));
    const kept = waiting.find((one) => (one.since ?? 0) > here) ?? waiting[0];
    const openField = () => (document.querySelector("[data-canvas-draft-box] textarea, [data-canvas-pin-open] textarea") as HTMLTextAreaElement | null)?.focus();
    if (!kept) {
      openField();
      return;
    }
    /* Waiting where the reviewer is (its box closed by Escape): it opens in place, unless another box is open, which keeps the focus. */
    if (kept.view === whereNow.current.view && kept.device === whereNow.current.device) {
      if (draftingNow.current) openField();
      else if (kept.kind === "new") setReopen(kept);
      else setOpenPin(kept.id ?? null);
      return;
    }
    swapTo({ view: kept.view as ViewMode, device: kept.device }, { to: "screen", id: kept.screenId, view: kept.view as ViewMode, swap: true });
  }, [swapTo]);
  /** A new comment's draft waiting in view, asked back by `goToDraft`: its layer opens it (`CommentLayer`). */
  const [reopen, setReopen] = useState<KeptDraft | null>(null);
  /* Every draft waiting where the reviewer is: a box closed by Escape keeps its words here until it opens again. */
  const draftsHere = useMemo(() => keptDrafts.filter((one) => one.view === view && one.device === device), [keptDrafts, view, device]);
  /* One box at a time: on a tab and device holding several, the newest opens; the others wait their turn. */
  const keptHere = useMemo(() => keptDrafts.filter((one) => one.view === view && one.device === device).slice(-1), [keptDrafts, view, device]);
  /* The places that carry the mark: every waiting draft, and a draft being written whose tab or device a switch is leaving. */
  const marked = useMemo(
    () => [...keptDrafts, ...livePlaces.filter((one) => !keptDrafts.some((kept) => sameDraftPlace(kept, one)))],
    [keptDrafts, livePlaces],
  );
  /* How many drafts a tab or a device carries the mark for: those on another, and those waiting closed where the reviewer is
     (kept by Escape), once no switch is under way. */
  const markedTab = (mode: ViewMode) =>
    shownView !== mode
      ? marked.filter((one) => one.view === mode).length
      : heading
        ? 0
        : keptDrafts.filter((one) => one.view === mode && one.device === shownDevice).length;
  const markedDevice = (one: CanvasDevice) =>
    shownDevice !== one
      ? marked.filter((kept) => kept.device === one).length
      : heading
        ? 0
        : keptDrafts.filter((kept) => kept.device === one && kept.view === shownView).length;
  /* How many comments being written a send leaves behind: those out of view and the one in view. */
  const unsavedCount = keptDrafts.length + (drafting ? 1 : 0);
  /* The review row follows the open comment, however it was opened (its pin, its area, a link): one of its items moves it there.
     Not the box review mode opens again as it closes (`rowStays`): the row keeps the item the mode showed. */
  const rowStays = useRef(false);
  useEffect(() => {
    if (!openPin) return;
    if (rowStays.current) {
      rowStays.current = false;
      return;
    }
    const key = `comment:${openPin}`;
    if (queueKeys[at] === key || !queueKeys.includes(key)) return;
    parked.current = false;
    setPlace({ key, keys: queueKeys });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openPin]);
  /** The pin a moving camera opens once it lands (`focus`): the cancel of that wait. */
  const openOnLanding = useRef<() => void>(() => {});
  useEffect(() => () => openOnLanding.current(), []);
  /**
   * A note's box is measured before the camera moves (`measuring`, drawn unseen by its frame's comment layer), so the landing
   * keeps room for it at its real height. `landWith` lands once the height is known; a frame not drawn yet lands on the height
   * the box had when last open, or `BOX_H_GUESS`, and the box's placing moves the view if it then needs more room.
   */
  const [measuring, setMeasuring] = useState<string | null>(null);
  const landWith = useRef<((height: number) => void) | null>(null);
  const boxHeights = useRef(new Map<string, number>());
  const measureWait = useRef(0);
  useEffect(() => () => window.clearTimeout(measureWait.current), []);
  /** The free rectangle on screen, the window's own pixels: where a note lands and its box is kept. */
  const freeArea = useCallback(() => {
    const host = surface.current?.host() ?? null;
    const area = host?.getBoundingClientRect();
    const list = view === "system" && outlineShown ? document.querySelector("[data-canvas-outline]")?.getBoundingClientRect() : null;
    const free = freeRect(host, list && area ? list.right - area.left : 0);
    return { free, left: area?.left ?? 0, top: area?.top ?? 0 };
  }, [view, outlineShown]);
  /**
   * Fit one comment's frame, its whole picture and caption, in the window (`commentLanding`, through the canvas's own frame
   * fit) and open its pin: never the whole canvas, never closer than the frame. The pin opens when the camera has landed: its
   * card decides above or below by where the region is on screen, which mid-glide is not where it ends up.
   */
  const focus = useCallback(
    (comment: CanvasComment) => {
      /* A draft in progress wins: nothing opens over it. */
      if (draftingNow.current) return;
      openOnLanding.current();
      const caption = (screen: CanvasScreen) =>
        view === "flows" ? 0 : (screen.device ?? DEFAULT_DEVICE) === "phone" ? PHONE_CAPTION_ROOM : CAPTION_ROOM;
      const frames = [
        ...nodes.map((one) => ({
          screenId: one.screen.id,
          groupId: one.group.id,
          node: { x: one.x, y: one.y, w: one.w, h: one.h },
          caption: caption(one.screen),
        })),
        ...systemCards.map((one) => ({ screenId: one.screenId, groupId: one.groupId, node: one.set.card })),
        ...cleanupCards.map((one) => ({ screenId: one.screenId, groupId: one.groupId, node: one.node })),
      ];
      const landing = commentLanding(comment, frames);
      window.clearTimeout(measureWait.current);
      if (landing?.home) {
        setOpenPin(null);
        pinLanding.current = true;
        /* The whole frame centered in the free rectangle with room kept for the box (`noteLanding`), then the pin opens. */
        const land = (boxH: number) => {
          landWith.current = null;
          window.clearTimeout(measureWait.current);
          setMeasuring(null);
          const { free } = freeArea();
          surface.current?.moveTo(noteLanding({ free, frame: landing.box, picture: landing.picture, region: comment.region, boxH }));
          openOnLanding.current();
          setBoxPending(true);
          const cancel =
            surface.current?.whenLanded(() => {
              pinLanding.current = false;
              setBoxPending(false);
              setOpenPin(comment.id);
            }) ?? (() => {});
          openOnLanding.current = () => {
            cancel();
            setBoxPending(false);
          };
        };
        landWith.current = (height) => {
          boxHeights.current.set(comment.id, height);
          land(height);
        };
        setMeasuring(comment.id);
        measureWait.current = window.setTimeout(() => landWith.current?.(boxHeights.current.get(comment.id) ?? BOX_H_GUESS), MEASURE_WAIT_MS);
        return;
      }
      if (landing) frameBox(landing.box);
      /* Its own frame is not on this tab: the frame its answer is shown on is fitted, if any. */
      pinLanding.current = false;
      setOpenPin(comment.id);
    },
    [nodes, systemCards, cleanupCards, view, frameBox, freeArea],
  );
  /** A pin pressed opens its comment the way the review row does (`focus`); closing it leaves the view where it is. */
  const openPinAt = useCallback(
    (id: string | null) => {
      if (id !== null && draftingNow.current) return;
      const comment = id ? reviewNotes.find((one) => one.id === id) : undefined;
      if (comment) focus(comment);
      else setOpenPin(id);
    },
    [reviewNotes, focus],
  );
  /**
   * A comment drawn on another tab or device switches to it first (`shownAt`) and is focused once that view is laid out, as a
   * frame is.
   */
  const goToComment = useCallback(
    (comment: CanvasComment) => {
      const there = commentThere(comment);
      if (there === null || (there.tab === view && there.device === device)) {
        focus(comment);
        return;
      }
      setOpenPin(null);
      swapTo({ view: there.tab, device: there.device }, { to: "comment", id: comment.id, view: there.tab, device: there.device, swap: true });
    },
    [commentThere, view, device, focus, swapTo],
  );
  /* The current `goToComment`, for a step taken after a round trip: the layout may have been redrawn while it was out. */
  const goToCommentNow = useRef(goToComment);
  goToCommentNow.current = goToComment;
  /* The Send menu's questions line opens a comment wherever it is, on any tab or device (agent-questions.tsx). */
  useEffect(() => onOpenComment((id) => { const one = commentsNow.current.find((c) => c.id === id); if (one) goToCommentNow.current(one); }), []);
  useEffect(() => {
    if (landing?.to !== "comment" || landing.swap || landing.view !== view || landing.device !== device) return;
    const comment = reviewNotes.find((one) => one.id === landing.id);
    setLanding(null);
    if (comment) focus(comment);
  }, [landing, view, device, reviewNotes, focus]);

  /**
   * The end of the review of the comments, as Approve All ends it: the approved notes leave, with the undo bar standing in for the
   * review row until they are deleted. `also` are approvals, and `keptToo` notes sent back, that the page wrote a moment ago,
   * which the records may not show yet.
   */
  const endReview = useCallback(
    (also: string[] = [], keptToo: string[] = []) => {
      const approved = [...new Set([...comments.filter((one) => one.approvedAt && one.consumedAt).map((one) => one.id), ...also])];
      setPlace(null);
      if (approved.length === 0) {
        endWalk(keptToo);
        return;
      }
      removeAfterUndoNow.current(approved);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [comments],
  );
  /** The notes sent back during the review leave the walk once it ends: their saved place is cleared. */
  const endWalk = (also: string[] = []) => {
    const kept = [...new Set([...commentsNow.current.filter((one) => one.walkKeptAt).map((one) => one.id), ...also])];
    if (kept.length === 0) return;
    writes.current += 1;
    setComments((was) => was.map((one) => (kept.includes(one.id) ? { ...one, walkKeptAt: null } : one)));
    void clearWalk(canvas, kept)
      .then((list) => setComments(list))
      .catch((error: unknown) => console.error("design-canvas: could not end the review", error));
  };
  const commentsNow = useRef(comments);
  commentsNow.current = comments;
  /**
   * Approved notes leave after the undo window, with the undo bar in the review row's place. The bar goes the moment the window
   * ends; the delete is saved in the background, and a refused one puts the notes back and says so in the console, as a refused
   * verdict does.
   */
  const removeAfterUndo = useCallback(
    (ids: string[]) => {
      setOpenPin(null);
      setPlace(null);
      setRemoving(ids);
      if (undoTimer.current !== null) window.clearTimeout(undoTimer.current);
      undoTimer.current = window.setTimeout(() => {
        undoTimer.current = null;
        writes.current += 1;
        endWalk();
        let restore = null as CanvasComment[] | null;
        setComments((was) => {
          restore = was;
          return was.filter((one) => !ids.includes(one.id));
        });
        setRemoving(null);
        for (const id of ids) leaving.current.add(id);
        const settled = () => {
          for (const id of ids) leaving.current.delete(id);
        };
        /* One request for the whole batch: parallel deletes would each rewrite the file from the same list. */
        deleteComments(canvas, ids)
          .then((list) => {
            settled();
            setComments(list);
          })
          .catch((error: unknown) => {
            settled();
            if (restore) setComments(restore);
            console.error("design-canvas: could not delete the approved comments", error);
          });
      }, UNDO_MS);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canvas],
  );
  const removeAfterUndoNow = useRef(removeAfterUndo);
  removeAfterUndoNow.current = removeAfterUndo;
  /** Whether a note in the review row still waits on the reviewer: neither approved, nor sent back during this review. */
  const waitsOnReviewer = (one: CanvasComment) => inReview(one) && !one.approvedAt;
  /* The current `endReview` and `step`, for handlers that finish after a round trip. */
  const endReviewNow = useRef(endReview);
  endReviewNow.current = endReview;
  const stepNow = useRef<(to: number) => void>(() => undefined);
  const nextWaitingNow = useRef<(from: number, done: string | null) => number>(() => -1);
  const forwardNow = useRef<(from: number, done: string | null) => void>(() => undefined);

  /**
   * Approve: a worked note keeps its place in the review row, grey, until the review of the comments ends; plain Approve stays
   * on it, Approve & Next goes on to the item after it. Approving the last one waiting ends the review. A note that is not
   * waiting for review (the reviewer's own, unworked) is deleted, as Delete says.
   */
  const onDelete = useCallback(
    async (id: string, stay = false) => {
      const target = reviewNotes.find((one) => one.id === id);
      if (target && reviewable(target)) {
        writes.current += 1;
        const at = new Date().toISOString();
        let restore = null as CanvasComment[] | null;
        setComments((was) => {
          restore = was;
          return was.map((one) => (one.id === id ? { ...one, approvedAt: at } : one));
        });
        void setApproved(canvas, id, true)
          .then((list) => setComments(list))
          .catch((error: unknown) => {
            if (restore) setComments(restore);
            console.error("design-canvas: could not save the approval", error);
          });
        const key = queueKey({ kind: "comment", comment: target });
        const index = queueKeys.indexOf(key);
        /* In review mode the review goes on through every kind, and ends on its closing step, not here. */
        if (reviewingNow.current && !stay) {
          parked.current = false;
          setOpenPin(null);
          forwardNow.current(index, key);
          return;
        }
        const left = toReview.filter((one) => one.id !== id && waitsOnReviewer(one));
        if (left.length === 0) {
          endReviewNow.current([id]);
          return;
        }
        parked.current = false;
        /* The approved note is no longer drawn once its box closes: plain Approve closes it where the view is. */
        setOpenPin(null);
        if (stay || index < 0) {
          if (index >= 0) setPlace({ key, keys: queueKeys });
          return;
        }
        /* The next item in the list that still needs the reviewer, skipping decided ones, from the start after the last. */
        const next = nextWaitingNow.current(index, key);
        stepNow.current(next >= 0 ? next : index);
        return;
      }
      writes.current += 1;
      let restore = null as CanvasComment[] | null;
      setComments((was) => {
        restore = was;
        return was.filter((comment) => comment.id !== id);
      });
      try {
        setComments(await deleteComment(canvas, id));
      } catch (error) {
        if (restore) setComments(restore);
        throw error;
      }
    },
    /* `canvas` is listed so a switched canvas never deletes from the one this callback was created with. */
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canvas, reviewNotes, toReview, queueKeys, queue],
  );

  /** Undo Approve: the note waits for approval again, green, in the same place. */
  const undoApprove = useCallback(
    (id: string) => {
      writes.current += 1;
      setComments((was) => was.map((one) => (one.id === id ? { ...one, approvedAt: null } : one)));
      void setApproved(canvas, id, false)
        .then((list) => setComments(list))
        .catch((error: unknown) => console.error("design-canvas: could not take the approval back", error));
    },
    [canvas],
  );

  /**
   * A note sent back to the agent during this review (dismissed with new words, or answered in its box) keeps its place, red;
   * when it was the last one waiting on the reviewer, the review of the comments ends.
   */
  const keptInWalk = useCallback(
    (id: string) => {
      /* In review mode the review ends when the mode is left (`closeReview`). */
      if (reviewingNow.current) return;
      if (toReview.filter((one) => one.id !== id && waitsOnReviewer(one)).length === 0) endReviewNow.current([], [id]);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [toReview],
  );

  /** The reviewer rewriting their own words, from the pin. Awaited, so the pin closes on the saved text. */
  const onEdit = useCallback(
    async (id: string, note: string, attachments?: AttachmentRef[]) => {
      writes.current += 1;
      setComments(await editComment(canvas, id, note, attachments));
    },
    [canvas],
  );

  /** Dismissed with another round of feedback: new words, new picture, back into the agent's queue. */
  const onFeedback = useCallback(
    async (id: string, note: string, image: string, shotHash: string, attachments?: AttachmentRef[]) => {
      writes.current += 1;
      const inWalk = toReview.some((one) => one.id === id);
      setComments(await addFeedback(canvas, id, note, image, shotHash, attachments));
      if (inWalk) keptInWalk(id);
    },
    [canvas, toReview, keptInWalk],
  );

  /** The same screen on each other device (`twinsByDevice`): declared, else the same page in the same state found by the canvas. */
  const twinOf = useMemo(() => twinsByDevice(screens), [screens]);

  /**
   * Stepping to a new or changed frame crosses tab and device (`shownAt`), then lands on the frame like the device jump; a
   * comment crosses them the same way (`goToComment`).
   */
  const goToNew = useCallback(
    (screenId: string) => {
      const there = thereOf(screenId);
      if (!there) return;
      /* A part in view: its card, at reading size from its top, as a frame is landed on. */
      const card = systemCards.find((one) => one.screenId === screenId)?.set.card;
      if (card && there.device === device) {
        surface.current?.centre(card, 1, "top");
        return;
      }
      if (there.device !== device || there.tab !== view) swapTo({ view: there.tab, device: there.device }, { to: "screen", id: screenId, swap: true });
      else setLanding({ to: "screen", id: screenId });
    },
    [thereOf, device, view, systemCards, swapTo],
  );

  /**
   * Find on this tab: the words typed (null while the field is closed), which match is current, and the matches. Each text
   * the search covers marks its own matches as it draws, from these words (`Findable`); `found` is those marks in reading
   * order, read from the page after they are drawn, so the count and the current match are always the marks on screen.
   * Closing puts back the view the field opened on, when a match moved it and the tab and device are still the same.
   */
  const [find, setFind] = useState<{ query: string; at: number } | null>(null);
  const [found, setFound] = useState<string[]>([]);
  const findStart = useRef<{ camera: Transform; scope: string; moved: boolean } | null>(null);
  /** Set by a new query or another tab or device: the first match found is brought into view. */
  const findFit = useRef(false);
  /* Another tab or device: its first match is brought into view once found. Declared before the reading below, which runs
     in the same pass. */
  useEffect(() => {
    if (!findStart.current) return;
    findFit.current = true;
    setFind((was) => was && { ...was, at: 0 });
  }, [view, device]);
  const foundAt = found.length > 0 ? ((((find?.at ?? 0) % found.length) + found.length) % found.length) : 0;
  const findValue = useMemo(() => ({ query: find?.query ?? "", current: found[foundAt] ?? null }), [find?.query, found, foundAt]);
  const markOf = (key: string) => document.querySelector(`[data-canvas-world] [data-canvas-find="${CSS.escape(key)}"]`);

  /** A match into view: its frame fitted with the frame's title when it is drawn on a frame, else the text itself, legible. */
  const showMatch = useCallback((mark: Element | null) => {
    const host = document.querySelector("[data-canvas-world]")?.parentElement?.getBoundingClientRect();
    const camera = surface.current?.read();
    if (!mark || !host || !camera) return;
    if (findStart.current) findStart.current.moved = true;
    const toWorld = (box: DOMRect) => ({
      x: (box.left - host.left - camera.x) / camera.z,
      y: (box.top - host.top - camera.y) / camera.z,
      w: box.width / camera.z,
      h: box.height / camera.z,
    });
    const words = toWorld(mark.getBoundingClientRect());
    /* A part's name fits its card with it, as a screen's text fits its frame. */
    const figure = mark.closest("[data-canvas-screen]") ?? mark.closest("[data-canvas-system-set]")?.querySelector("[data-canvas-system-card]");
    if (figure) {
      const frame = toWorld(figure.getBoundingClientRect());
      const x = Math.min(frame.x, words.x);
      const y = Math.min(frame.y, words.y);
      frameBox({ x, y, w: Math.max(frame.x + frame.w, words.x + words.w) - x, h: Math.max(frame.y + frame.h, words.y + words.h) - y });
      return;
    }
    const size = Number.parseFloat(getComputedStyle(mark).fontSize) || 16;
    /* At least 16 screen pixels of type, and never wider than the window less the fit margins. */
    surface.current?.centre(words, Math.min(Math.max(camera.z, 16 / size), (host.width - 240) / Math.max(words.w, 1)));
  }, [frameBox]);

  /* The marks drawn for these words, read in reading order: top to bottom, then left to right. */
  useEffect(() => {
    const marks = find
      ? [...document.querySelectorAll("[data-canvas-world] [data-canvas-find]")].filter((one) => one.checkVisibility({ visibilityProperty: true }))
      : [];
    const order = marks
      .map((mark) => ({ key: mark.getAttribute("data-canvas-find") ?? "", box: mark.getBoundingClientRect() }))
      .sort((a, b) => (Math.abs(a.box.top - b.box.top) > 1 ? a.box.top - b.box.top : a.box.left - b.box.left))
      .map((one) => one.key);
    setFound(order);
    if (findFit.current && order[0]) showMatch(markOf(order[0]));
    findFit.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [find?.query, layout, shots, revealed, view, device, showMatch]);

  const openFind = useCallback(() => {
    const camera = surface.current?.read();
    if (!findStart.current && camera) findStart.current = { camera, scope: `${view}/${device}`, moved: false };
    setFind((was) => was ?? { query: "", at: 0 });
  }, [view, device]);
  const closeFind = useCallback(() => {
    const start = findStart.current;
    findStart.current = null;
    setFind(null);
    if (!start?.moved || start.scope !== `${view}/${device}`) return;
    const { x, y, z } = start.camera;
    surface.current?.centre({ x: (window.innerWidth / 2 - x) / z, y: (window.innerHeight / 2 - y) / z, w: 0, h: 0 }, z);
  }, [view, device]);
  const findQuery = useCallback((query: string) => {
    findFit.current = true;
    setFind({ query, at: 0 });
  }, []);
  const findStep = (by: 1 | -1) => {
    if (found.length < 2) return;
    const next = (foundAt + by + found.length) % found.length;
    setFind((was) => was && { ...was, at: next });
    showMatch(markOf(found[next]));
  };
  const step = useCallback(
    /* `open`: a press on the review row, which opens review mode where it is switched on. */
    (to: number, open = false) => {
      if (queue.length === 0 || draftingNow.current) return;
      parked.current = false;
      setReviewDone(false);
      const next = (to + queue.length) % queue.length;
      setPlace({ key: queueKeys[next], keys: queueKeys });
      const item = queue[next];
      /* A comment still landing from the step before does not open after this one, nor take the row back to it. */
      openOnLanding.current();
      window.clearTimeout(measureWait.current);
      landWith.current = null;
      setMeasuring(null);
      /* Review mode opens on the item, or moves to it while open, and nothing flies; an item drawn nowhere closes it. */
      if ((open || reviewingNow.current) && thereOf(screenOf(item))) {
        if (!reviewingNow.current) {
          reviewPin.current = openPinNow.current;
          /* Nothing moves under the mode: a glide under way when it opens ends where it was headed, where leaving finds it. */
          surface.current?.land();
        }
        setOpenPin(null);
        reviewingNow.current = true;
        setReviewing(true);
        return;
      }
      if (reviewingNow.current) closeReviewNow.current(false);
      if (item.kind === "comment") goToComment(item.comment);
      else goToNew(item.screenId);
    },
    [queue, queueKeys, goToComment, goToNew, thereOf],
  );
  stepNow.current = step;
  /**
   * Review mode's way forward from the item at `from` (Approve & Next, Mark Seen & Next, Next and the Right key): the next item
   * still waiting, after it and then from the start, so comments, then changed, then new (the queue's order). `done` is an item
   * just approved or marked seen, whose new state this render does not hold yet. With nothing left waiting, the closing step;
   * while only the item on screen waits, it stays.
   */
  /** Whether an item of the queue still waits on the reviewer in review mode. */
  const waitsInReview = (one: QueueItem) => (one.kind === "comment" ? waitsOnReviewer(one.comment) : !seenHere[one.screenId]);
  /** The next item after `from` that still needs the reviewer, wrapping to the start; `done` is one just decided. -1 when none. */
  const nextWaiting = (from: number, done: string | null) => {
    const here = queueKeys[from] ?? null;
    const order = [...queue.slice(from + 1), ...queue.slice(0, Math.max(0, from + 1))];
    const next = order.find((one) => queueKey(one) !== here && queueKey(one) !== done && waitsInReview(one));
    return next ? queue.indexOf(next) : -1;
  };
  nextWaitingNow.current = nextWaiting;
  const reviewForward = (from: number, done: string | null) => {
    const next = nextWaiting(from, done);
    if (next >= 0) {
      step(next);
      return;
    }
    if (queue[from] && queueKey(queue[from]) !== done && waitsInReview(queue[from])) return;
    setOpenPin(null);
    setReviewDone(true);
  };
  forwardNow.current = reviewForward;
  /**
   * The bar's Next and the Right key in review mode: the exact next item of the list, decided or not. From the last item, the
   * closing step once nothing needs the reviewer, else round to the first, as on the canvas.
   */
  const reviewNext = () => {
    if (reviewDone) return;
    const from = gone ? at - 1 : at;
    if (from + 1 < queueLength) {
      step(from + 1);
      return;
    }
    if (queue.some(waitsInReview)) step(0);
    else {
      setOpenPin(null);
      setReviewDone(true);
    }
  };
  /*
   * The review row's numbers. Per kind, what still waits on the reviewer, and every item of the kind (which sizes its slot). A
   * decided item stays in the queue while review mode is open, so the counter's total holds during a review while the kinds count
   * down, and up again on an Undo.
   */
  const kindTotals: Record<"comments" | "changed" | "new", number> = { comments: 0, changed: 0, new: 0 };
  const kindWaiting: Record<"comments" | "changed" | "new", number> = { comments: 0, changed: 0, new: 0 };
  for (const item of queue) {
    kindTotals[kindOf(item)] += 1;
    if (waitsInReview(item)) kindWaiting[kindOf(item)] += 1;
  }
  /** Where a kind's press goes: the kind's first item still waiting, else its first item; -1 when the review holds none. */
  const firstOfKind = (kind: "comments" | "changed" | "new") => {
    const own = queue.flatMap((item, index) => (kindOf(item) === kind ? [{ item, index }] : []));
    return (own.find((one) => waitsInReview(one.item)) ?? own[0])?.index ?? -1;
  };

  /**
   * Review mode (canvas-focus.tsx): the item the review row stands on, a comment, a changed or a new screen or part. A screen
   * marked seen on its own leaves the queue but stays shown, seen, until the reviewer moves (`reviewSeen`). The canvas under the
   * mode never moves, so leaving finds it exactly as it was when the mode opened, with the comment box that was open then (a tab or
   * device pressed in the mode stays in it, `reviewGoTo`).
   */
  const reviewAt: QueueItem | null = reviewing ? (queue[at] ?? null) : null;
  const reviewKey = reviewAt ? queueKey(reviewAt) : null;
  /* `moving`: the reviewer asked to see the item on the canvas (`reviewShowOnCanvas`), which moves the canvas itself; nothing is
     put back and no box opens. */
  const closeReview = (land = true, moving = false) => {
    if (!reviewingNow.current) return;
    reviewingNow.current = false;
    setReviewing(false);
    setReviewDone(false);
    setReviewTab(null);
    const pin = reviewPin.current;
    reviewPin.current = null;
    if (!land) return;
    /* The review of the comments ends as the mode is left once none waits on the reviewer, as it ends on the canvas after the
       last answer: approved notes leave behind the undo bar, notes sent back leave the walk. */
    if (toReview.length > 0 && !toReview.some(waitsOnReviewer)) endReviewNow.current();
    if (moving) return;
    /* The box open when the mode opened opens again; the row stays on the item that was under review, so the mode opens on it
       again. */
    if (pin && comments.some((one) => one.id === pin)) {
      rowStays.current = true;
      setOpenPin(pin);
    }
  };
  const closeReviewNow = useRef(closeReview);
  closeReviewNow.current = closeReview;
  /* The mode closes onto the last item once nothing it shows is left: the last one done, Approve All, or nothing left waiting. */
  useEffect(() => {
    if (!reviewing) return;
    if (!reviewAt || removing !== null || unseeing !== null) closeReviewNow.current();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reviewing, reviewKey, removing, unseeing]);
  /*
   * Screens marked seen keep their place in the row, grey with Undo Mark Seen, while anything in the row still waits, as approved
   * comments do through the review: once nothing waits, they leave, except the one review mode stands on, until the reviewer
   * moves on from it. Mark All Seen takes its kind's at once.
   */
  useEffect(() => {
    /* Kept whole while the mode is open: its closing step steps back to the last item, which Undo makes waiting again. */
    if (Object.keys(seenHere).length === 0 || reviewing) return;
    const waits = newScreens.length + changedScreens.length > 0 || reviewNotes.some((one) => inReview(one) && !one.approvedAt);
    if (waits) return;
    const standing = reviewing && place ? place.key : null;
    const keep = ([id, kind]: [string, "new" | "changed"]) => `${kind}:${id}` === standing;
    setSeenHere((was) => Object.fromEntries(Object.entries(was).filter(keep)));
  }, [newScreens, changedScreens, reviewNotes, seenHere, reviewing, place]);
  /* Opening the canvas list closes it too. */
  useEffect(() => {
    if (switcherOpen) closeReviewNow.current();
  }, [switcherOpen]);
  /* An address that names an item (`?review-mode=<comment or screen id>`) opens the mode on it once the canvas is placed. */
  const reviewOpened = useRef(false);
  useEffect(() => {
    if (!reviewSwitch.openOn || reviewOpened.current || !revealed) return;
    const index = ["comment", "changed", "new"].map((kind) => queueKeys.indexOf(`${kind}:${reviewSwitch.openOn}`)).find((one) => one >= 0) ?? -1;
    if (index < 0) return;
    reviewOpened.current = true;
    step(index, true);
  }, [reviewSwitch.openOn, queueKeys, revealed, step]);
  /**
   * Mark Seen on the screen or part in review: it stays, grey, with Undo Mark Seen. `next` also moves on to the next item that
   * still needs the reviewer, forward and wrapping. Undo puts its mark back as it was.
   */
  const reviewMarkSeen = (next: boolean) => {
    const item = queue[at];
    if (!reviewing || !item || item.kind === "comment" || seenHere[item.screenId]) return;
    const kind = item.kind;
    setSeenHere((was) => ({ ...was, [item.screenId]: kind }));
    if (next) reviewForward(at, queueKey(item));
    void markReviewed(canvas, [item.screenId]).then(setQueued);
  };
  const reviewUnmarkSeen = () => {
    const item = queue[at];
    if (!item || item.kind === "comment" || !seenHere[item.screenId]) return;
    const kind = seenHere[item.screenId];
    setSeenHere((was) => Object.fromEntries(Object.entries(was).filter(([id]) => id !== item.screenId)));
    setQueued((was) => ({ ...was, [item.screenId]: kind }));
    void unmarkReviewed(canvas, { [item.screenId]: kind }).then(setQueued);
  };
  /**
   * Where review mode shows an item: a changed or new screen on every tab that draws it; a comment only on the one tab it lives on
   * (`commentShownAt`), so the mode's tabs, its press on a tab and its count each take a comment on its own tab alone.
   */
  const reviewSpotOf = (item: QueueItem): Spot | null => {
    const spot = spotOf(screenOf(item));
    if (!spot || item.kind !== "comment") return spot;
    return { ...spot, tabs: [commentShownAt(item.comment, spot).tab] };
  };
  const reviewItem = useMemo<ReviewItem | null>(() => {
    if (!reviewAt) return null;
    const screenId = screenOf(reviewAt);
    const comment = reviewAt.kind === "comment" ? reviewAt.comment : null;
    const base = {
      key: queueKey(reviewAt),
      kind: reviewAt.kind,
      comment,
      screenId,
      n: comment ? (numberOf.get(comment.id) ?? 0) : 0,
      seen: Boolean(seenHere[screenId]),
      /* Real size, within the canvas's own zoom limit. */
      real: Math.min(1 / declaration.frameScale, REVIEW_MAX_ZOOM),
    };
    /* A part's card, or a cleanup item's, alone: the card is the picture. */
    const setId = systemSetOf(screenId);
    const laidSet = setId === null ? undefined : systemLayout.sections.flatMap((one) => one.sets).find((one) => one.id === setId);
    if (laidSet) return { ...base, name: laidSet.name, at: { x: laidSet.card.x, y: laidSet.card.y }, frame: { w: laidSet.card.w, h: laidSet.card.h }, real: 1 };
    const itemId = cleanupItemOf(screenId);
    const laidItem = itemId === null ? undefined : cleanupLayout.sections.flatMap((one) => one.items).find((one) => one.item.id === itemId);
    if (laidItem) return { ...base, name: laidItem.item.title, at: { x: laidItem.card.x, y: laidItem.card.y }, frame: { w: laidItem.card.w, h: laidItem.card.h }, real: 1 };
    const found = screens.find((one) => one.screen.id === screenId);
    if (!found) return null;
    const screen = permanentById.get(found.screen.id) ?? found.screen;
    const shot = shots?.[screen.id];
    const size = shot ? { w: shot.w, h: shot.h } : expectedViewport(screen, shown, captured);
    return {
      ...base,
      name: nameOf(screen),
      at: { x: 0, y: 0 },
      frame: { w: Math.round(size.w * declaration.frameScale), h: Math.round(size.h * declaration.frameScale) },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reviewKey, reviewAt, seenHere, screens, permanentById, shots, shown, captured, declaration.frameScale, declaration.system, numberOf, nameOf, systemLayout, cleanupLayout]);
  /* The tab the item is shown on in the mode: a comment's own, a screen's in view (or the one pressed in the mode). */
  const reviewSpot = reviewAt ? reviewSpotOf(reviewAt) : null;
  const reviewTabShown = reviewSpot ? shownAt(reviewSpot, reviewTab && reviewSpot.tabs.includes(reviewTab) ? reviewTab : view).tab : null;
  /* The comments drawn on the item's picture: those of its screen that live on that tab (`commentShownAt`), none of another's. */
  const reviewPins = useMemo(
    () =>
      reviewItem
        ? numbered.filter((pin) => {
            if (pin.comment.screenId !== reviewItem.screenId) return false;
            const there = commentThere(pin.comment);
            return there === null || there.tab === reviewTabShown;
          })
        : [],
    [numbered, reviewItem, commentThere, reviewTabShown],
  );
  /**
   * The item's picture in review mode: the canvas's own frame of that screen, with its row and its comment layer; on the Design
   * System canvas the part's own card, or the cleanup item's, drawn by the tab that draws it, alone.
   */
  const reviewFrame = (item: ReviewItem, args: ReviewFrameArgs) => {
    const comments = {
      pinsFor: () => args.pins,
      nextNumber: numbered.length + 1,
      commenting,
      onSave: args.onSave,
      onDeletePin: onDelete,
      onEditPin: onEdit,
      onFeedback,
      openPin: args.openPin,
      onOpenPin: args.onOpenPin,
    };
    const setId = systemSetOf(item.screenId);
    const section = setId === null ? undefined : systemLayout.sections.find((one) => one.sets.some((laid) => laid.id === setId));
    if (section) {
      const alone = { box: systemLayout.box, sections: [{ ...section, title: "", panel: { x: 0, y: 0, w: 0, h: 0 }, sets: section.sets.filter((laid) => laid.id === setId) }] };
      /* The item keeps its kind while the mode shows it, seen or not, so its box and Hold to See Before stay where they were. */
      const marks = item.kind === "comment" || !setId ? partMarks : { ...partMarks, [setId]: item.kind };
      return <SystemWorld layout={alone} canvas={canvas} comments={comments} uses={system?.uses} useCounts={system?.useCounts} marks={marks} previous={(system as { previous?: Record<string, { hash: string; cells: string[] }> } | null)?.previous} />;
    }
    const itemId = cleanupItemOf(item.screenId);
    const kind = itemId === null ? undefined : cleanupLayout.sections.find((one) => one.items.some((laid) => laid.item.id === itemId));
    if (kind) {
      const alone = { box: cleanupLayout.box, sections: [{ ...kind, title: "", panel: { x: 0, y: 0, w: 0, h: 0 }, items: kind.items.filter((laid) => laid.item.id === itemId) }] };
      return <CleanupWorld layout={alone} canvas={canvas} uses={cleanup.uses} verdictOf={(id) => verdictOf[`${CLEANUP_SCREEN}${id}`] ?? null} onVerdict={onCleanupVerdict} comments={comments} />;
    }
    const found = screens.find((one) => one.screen.id === item.screenId);
    if (!found) return null;
    const screen = permanentById.get(found.screen.id) ?? found.screen;
    const today = typeof screen.redesigns === "string" ? permanentById.get(screen.redesigns) : undefined;
    const groupId = item.comment && screens.some((one) => one.screen.id === screen.id && one.groupId === item.comment?.flowId) ? item.comment.flowId : found.groupId;
    return (
      <CanvasFrame
        canvas={canvas}
        screen={screen}
        name={item.name}
        groupId={groupId}
        shot={shots?.[screen.id] ?? null}
        manifestLoaded={shots !== null}
        scale={declaration.frameScale}
        viewport={expectedViewport(screen, shown, captured)}
        pins={args.pins}
        /* The item keeps its kind while the mode shows it, seen or not, so its box and Hold to See Before stay where they were. */
        isNew={isNew(screen.id) || item.kind === "new"}
        isChanged={isChanged(screen.id) || item.kind === "changed"}
        zoomStep={args.zoomStep}
        chromeW={chromeWidth(screen, shown, captured)}
        today={today ? { screen: today, shot: shots?.[today.id] ?? null } : undefined}
        addOriginal={
          today ? undefined : (
            <FrameRequest
              canvas={canvas}
              declaration={authored}
              request={{ id: "add-original", device: screen.device ?? DEFAULT_DEVICE, frame: screen.id }}
              text={NO_ORIGINAL}
              sizes={NO_ORIGINAL_SIZES}
            />
          )
        }
        nextNumber={numbered.length + 1}
        showTitle={false}
        commenting={commenting}
        onSave={args.onSave}
        onDeletePin={onDelete}
        onEditPin={onEdit}
        onFeedback={onFeedback}
        openPin={args.openPin}
        onOpenPin={args.onOpenPin}
      />
    );
  };
  /* Where the item after this one is, said from the item's own tab and device while the mode shows it. */
  const reviewThere = (() => {
    const spot = reviewAt ? reviewSpotOf(reviewAt) : null;
    return spot ? shownAt(spot, reviewTab && spot.tabs.includes(reviewTab) ? reviewTab : view) : null;
  })();
  /**
   * What review mode's tabs and devices offer: a tab holds the review when an item of the queue (waiting or decided) is drawn on
   * it, a device when one is drawn on it on the tab in view. The queue is the whole canvas's, every tab and device.
   */
  const reviewSpots = useMemo(
    () => queue.map((item, index) => ({ item, index, spot: reviewSpotOf(item) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [queue, spotOf],
  );
  const reviewTabs = useMemo(() => new Set(reviewSpots.flatMap((one) => one.spot?.tabs ?? [])), [reviewSpots]);
  const reviewDevices = useMemo(
    () => new Set(reviewSpots.flatMap((one) => (one.spot && reviewThere && one.spot.tabs.includes(reviewThere.tab) ? [one.spot.device] : []))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [reviewSpots, reviewThere?.tab],
  );
  /**
   * A tab or a device pressed in review mode: the mode stays and shows that tab's or device's first item still waiting, else its
   * first item (a tab prefers the device in view). One holding nothing of the review is off and never gets here.
   */
  const reviewGoTo = (to: { view?: ViewMode; device?: CanvasDevice }) => {
    const pick = reviewPressPick(
      reviewSpots.map((one) => ({ spot: one.spot, waits: waitsInReview(one.item) })),
      to,
      { tab: reviewThere?.tab ?? view, device: reviewThere?.device ?? device },
    );
    if (pick === null) return;
    if (to.view) setReviewTab(to.view);
    if (pick !== at) step(pick);
  };
  reviewGoNow.current = reviewGoTo;
  /**
   * Show on Canvas: leaves review mode and brings the item's screen (or part's card) into view on the tab and device it was shown
   * on, as the review row brings a screen into view (reading size, its top in view); a cleanup card whole. No box opens. The one way of leaving that does not
   * put the canvas back where the mode found it; the row stays on the item.
   */
  const reviewShowOnCanvas = () => {
    const item = reviewAt;
    const there = reviewThere;
    if (!item || !there) return;
    const id = screenOf(item);
    closeReview(true, true);
    const card = systemCards.find((one) => one.screenId === id)?.set.card;
    const landingFor: Landing = { to: "screen", id, whole: cleanupItemOf(id) !== null ? true : undefined };
    if (there.tab !== view || there.device !== device) {
      swapTo({ view: there.tab, device: there.device }, { ...landingFor, swap: true });
      return;
    }
    if (card) surface.current?.centre(card, 1, "top");
    else setLanding(landingFor);
  };

  /**
   * Review only: the handle `check-canvas.mjs` drives the canvas with, since an infinite canvas has no scroll
   * position to set. Delete with the design-canvas/ folder.
   */
  useEffect(() => {
    const api = {
      goTo: goToScreen,
      fit: fitAll,
      zoomBy: (factor: number) => surface.current?.zoomBy(factor),
      setView: switchView,
      /* Which view is actually rendered, so the oracle asks rather than waits and guesses. */
      view: () => view,
      /** Lets the oracle assert every device without clicking the toolbar, and reports which devices exist. */
      setDevice: switchDevice,
      devices: () => devices,
      setCommenting,
      /* Open one comment's box, so the oracle can assert what is drawn under the pin (the answer). */
      openPin: (id: string | null) => setOpenPin(id),
      read: () => surface.current?.read(),
      /* What is grouped with what, so the oracle can assert it rather than measure pixels for it. */
      groups: () =>
        layout.groups.map((group) => ({
          id: group.id,
          title: group.title,
          screens: group.nodes.map((node) => node.screen.id),
        })),
    };
    (window as unknown as { __devCanvas?: typeof api }).__devCanvas = api;
    return () => {
      delete (window as unknown as { __devCanvas?: typeof api }).__devCanvas;
    };
  }, [goToScreen, fitAll, layout, view, devices, switchView, switchDevice]);

  /** Comment mode on `c`; Escape leaves it. */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const el = event.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
      /* No shortcut into a layer that is not there. */
      if (event.key === "c") setCommenting((on) => !on);
      else if (event.key === "Escape") setCommenting(false);
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /** Options per panel: verdicts choose between options, so a panel of one gets no verdict buttons. */
  const optionsInPanel = useMemo(() => {
    const count = new Map<string, number>();
    for (const group of layout.groups)
      for (const node of group.nodes)
        /* Directions, not frames: an option's later steps do not count. */
        if (!node.supporting)
          count.set(node.group.id, (count.get(node.group.id) ?? 0) + 1);
    return count;
  }, [layout]);

  const frameFor = (node: LaidOutNode) =>
    node.explain ? (
      /* A text panel, not a picture: no shot, no Open, no pins, no verdicts. See canvas-explain.tsx. */
      <div
        key={`${node.group.id}-${node.screen.id}`}
        className="absolute"
        style={{ left: node.x, top: node.y }}
      >
        <CanvasExplain screen={node.screen} />
      </div>
    ) : (
    <div
      key={`${node.group.id}-${node.screen.id}`}
      className="absolute"
      data-canvas-frame-group={node.group.id}
      style={{
        left: node.x,
        top: node.y,
        /* A press in focus keeps its two screens; the rest steps back. */
        opacity: focusedPress && focusedPress.from !== node.screen.id && focusedPress.to !== node.screen.id ? DIM : 1,
        transition: DIM_TRANSITION,
      }}
      data-canvas-dimmed={focusedPress && focusedPress.from !== node.screen.id && focusedPress.to !== node.screen.id ? "" : undefined}
    >
      {view === "explore" && node.references?.length ? (
        <ReferencePictures canvas={canvas} frameId={node.screen.id} groupId={node.group.id} tiles={node.references} />
      ) : null}
      <CanvasFrame
        canvas={canvas}
        screen={view === "explore" ? node.screen : (permanentById.get(node.screen.id) ?? node.screen)}
        name={view === "explore" ? node.caption : nameOf(permanentById.get(node.screen.id) ?? node.screen)}
        groupId={node.group.id}
        shot={shots?.[node.screen.id] ?? null}
        manifestLoaded={shots !== null}
        scale={declaration.frameScale}
        viewport={expectedViewport(node.screen, forDevice, captured)}
        pins={pinsFor(node.screen.id, node.group.id)}
        revealed={revealed}
        isNew={isNew(node.screen.id)}
        isChanged={isChanged(node.screen.id)}
        zoomStep={zoomAt}
        /* The flow's own reading order: a column at a time, left to right, and nothing later than 240ms. */
        entranceDelay={Math.min(node.rank * 60, 240)}
        /* Wider than the picture for a phone, so nothing under the frame has to shrink — see `chromeWidth`. */
        chromeW={chromeWidth(node.screen, forDevice, captured)}
        parts={(() => {
          const items = partsOf(node.screen, shots?.[node.screen.id] ?? null);
          return items.length > 0 ? { items, open: (id: string) => openPart(node.screen.id, id) } : null;
        })()}
        /** The jumps to the twins on the other devices: each switches device and lands on its twin once laid out. */
        twins={(twinOf.get(node.screen.id) ?? [])
          .filter((other) => (other.device ?? DEFAULT_DEVICE) !== device)
          /* Only a twin the canvas draws: it lands on the tab in view when that tab draws it, else on the first that does. */
          .flatMap((other) => {
            const there = thereOf(other.id);
            if (!there) return [];
            return [
              {
                device: there.device,
                go: () => swapTo({ view: there.tab, device: there.device }, { to: "screen", id: other.id, swap: true }),
              },
            ];
          })}
        /* The original screen for the frame's switch (`node.today`, its `redesigns`), on every tab; none flips to a note that there is no original version. */
        today={(() => {
          const screen = node.today ? permanentById.get(node.today) : undefined;
          return screen ? { screen, shot: shots?.[screen.id] ?? null } : undefined;
        })()}
        /* A frame with no original asks the agent for one from its note: Add Original sends the request for this frame. */
        addOriginal={
          node.today && permanentById.has(node.today) ? undefined : (
            <FrameRequest
              canvas={canvas}
              declaration={authored}
              request={{ id: "add-original", device: node.screen.device ?? DEFAULT_DEVICE, frame: node.screen.id }}
              text={NO_ORIGINAL}
              sizes={NO_ORIGINAL_SIZES}
            />
          )
        }
        /* Notes, not verdicts: the next pin's number has to match the numbering above. */
        nextNumber={numbered.length + 1}
        /* Titles in the grouped view and the exploration, where the title is the direction's name; in a flow the
           arrows explain what happened. */
        showTitle={view !== "flows"}
        /* Numbering and verdicts exist only in the exploration. */
        explore={view === "explore" ? { option: node.option } : undefined}
        verdict={verdictOf[node.screen.id] ?? null}
        onVerdict={
          view === "explore" &&
          !node.supporting &&
          node.option !== undefined &&
          (optionsInPanel.get(node.group.id) ?? 0) > 1
            ? (value) => onVerdict(node.screen.id, value)
            : undefined
        }
        commenting={commenting}
        onSave={onSave}
        onDeletePin={onDelete}
        onEditPin={onEdit}
        onFeedback={onFeedback}
        openPin={openPin}
        onOpenPin={openPinAt}
      />
    </div>
  );

  /**
   * What the note boxes reach on the canvas (`NoteBoxContext`): the reviewer's answer in a box is sent, and the records the route
   * answers with replace the canvas's.
   */
  const noteBox = useMemo<NoteBoxApi>(
    () => ({
      canvas,
      mapped,
      sendReply: async (id, reply) => {
        writes.current += 1;
        const inWalk = toReviewNow.current.some((one) => one.id === id);
        const result = await sendReply(canvas, id, reply);
        if (result.comments) setComments(result.comments);
        if (result.ok && inWalk) keptInWalkNow.current(id);
        if (result.ok) answeredOnPage(canvas, id);
        return result;
      },
      loadReplies: () => loadReplies(canvas),
      undoApprove,
      measuring,
      boxMeasured: (id, height) => {
        if (id === measuring) landWith.current?.(height);
      },
      boxShown: (id, height) => boxHeights.current.set(id, height),
      freeArea: () => {
        const { free, left, top } = freeArea();
        return { top: top + free.y, bottom: top + free.y + free.h, left: left + free.x, right: left + free.x + free.w };
      },
      panBy: (dx, dy) => surface.current?.panBy(dx, dy),
      drafting,
      setDrafting,
      peek,
      setPeek,
      /* Taken back only by a layer on the tab and device it was written on. */
      keptHere,
      waitingHere: draftsHere,
      reopen,
      reopened: () => setReopen(null),
      reportDraft,
      leaveDraft,
      takeKeptDraft,
      openNow: (id: string) => setOpenPin(id),
    }),
    [canvas, mapped, undoApprove, measuring, freeArea, drafting, setDrafting, peek, keptHere, draftsHere, reopen, reportDraft, leaveDraft, takeKeptDraft],
  );
  const toReviewNow = useRef(toReview);
  toReviewNow.current = toReview;
  const keptInWalkNow = useRef(keptInWalk);
  keptInWalkNow.current = keptInWalk;

  /** Approve All: new and changed screens are marked reviewed; worked comments go after an undo window. */
  /* The comments Approve All takes: worked, and not waiting on the reviewer's answer (`offerOf`, the box's own rule). With none, it
     is not offered: a press that can do nothing never looks pressable. */
  const approvableNow = toReview.filter((comment) => reviewable(comment) && !asking(comment) && !choosing(comment));
  const approveAll = () => {
    /** New and changed screens have no per-frame approval: they are something to look at, not a claim to answer. */
    if (onKind !== "comments") {
      const ids = queue.flatMap((item) => (item.kind === onKind ? [item.screenId] : []));
      if (ids.length === 0) return;
      setPlace(null);
      setUnseeing({ kind: onKind, ids });
      if (unseeTimer.current !== null) window.clearTimeout(unseeTimer.current);
      unseeTimer.current = window.setTimeout(() => {
        unseeTimer.current = null;
        /* Out of the waiting list at once, as the server will answer, so nothing comes back between the two. */
        setQueued((was) => Object.fromEntries(Object.entries(was).filter(([id]) => !ids.includes(id))));
        setUnseeing(null);
        void markReviewed(canvas, ids).then(setQueued);
      }, UNDO_MS);
      return;
    }
    /* A note whose box waits on the reviewer's answer (the agent's question, or options to pick from) is answered, never approved
       in bulk. */
    /* What is left is approved, and the review ends as after the last approval: everything approved leaves. Notes sent back
       during this review are the agent's again and stay. */
    const ids = approvableNow.map((comment) => comment.id);
    if (ids.length === 0) return;
    removeAfterUndo(ids);
  };

  /**
   * How the top of the canvas fits between the canvas switcher and the zoom bar, by measuring it, the least read first. At each
   * step it is centered in the window while that leaves it clear of both, else centered in the room between them (`shift`, its
   * distance from the window's middle); only when neither fits does the next step fold: 1 Comment to its icon, 2 Send to Agent to
   * its count, 3 the zoom bar to search and the zoom, which opens Zoom In, Zoom Out and Fit Everything (`ZoomMenu`), 4 the devices
   * tighter, 5 the switcher's title shorter, 6 the views to one control that names the view in view and opens the others
   * (`ViewMenu`). Past that the switcher's title gives what is still missing, down to `TITLE_FLOOR`, and last, 7, the top draws
   * tighter: the views control, the devices, Comment and the divider each a little narrower. Unfolded again
   * whenever the window or what the bar holds changes.
   */
  const topRef = useRef<HTMLDivElement | null>(null);
  const [fold, setFold] = useState(0);
  const [shift, setShift] = useState(0);
  /** The switcher title's widest, in pixels, once it has to give room past the last step: never under `TITLE_FLOOR`. */
  const [titleMax, setTitleMax] = useState<number | null>(null);
  /* While the agent works the send button stays, to say so; a comment box, Comment mode or a draft keeps its refresh away. */
  const working = useAgentWorking(round, openPin !== null || commenting || drafting || reviewing);
  const stopped = useAgentStopped(round);
  const handoffShown = prompt.waiting.length > 0 || working || stopped;
  /*
   * What the closing step counts, as the Send button does: with an agent to take a send, the records no hand-off carried yet; with
   * none, everything Copy puts on the clipboard.
   */
  const agentNow = useAgentStatus(canvas);
  const toCarry = agentNow === null || agentNow.working || agentNow.listening ? prompt.waiting.filter(notCarried).length : prompt.waiting.length;
  /**
   * Review mode's closing step offers the top bar's own Send button (`HandoffButton`) in its box. A send that reaches the agent
   * from there, or from the top bar while the step shows, leaves the mode as Close Review does; one that found no agent waiting
   * keeps the mode, so its menu's Copy Prompt stays in view. The top bar's button is drawn again after a send from the box
   * (`sendRound`), since each button keeps its own state and reads the last send from the browser's storage when drawn.
   */
  const [sendRound, setSendRound] = useState(0);
  const onSentFromReview = useCallback((outcome: "sent" | "kept", fromBox = false) => {
    if (!reviewingNow.current || !reviewDoneNow.current) return;
    if (fromBox) setSendRound((was) => was + 1);
    if (outcome === "sent") closeReviewNow.current();
  }, []);
  /* The tab and device the top bar shows chosen: a switch under way (`heading`) shows at the press, not after the fade. In review
     mode, the item's own tab and device. */
  const shownView = reviewThere?.tab ?? heading?.view ?? view;
  const shownDevice = reviewThere?.device ?? heading?.device ?? device;
  useLayoutEffect(() => {
    setFold(0);
    setTitleMax(null);
  }, [handoffShown, view, tabs.length, hasOrigins, commenting, device, reviewing]);
  useEffect(() => {
    /* Only a change of the window's width unfolds: a resize of its height leaves the top as it is. */
    let width = window.innerWidth;
    const unfold = () => {
      if (window.innerWidth === width) return;
      width = window.innerWidth;
      setFold(0);
      setTitleMax(null);
    };
    window.addEventListener("resize", unfold);
    return () => window.removeEventListener("resize", unfold);
  }, []);
  /**
   * In review mode the canvas switcher and the zoom bar are gone, and the two groups slide into their corners: the views and
   * devices to the switcher's corner, Comment and Send to the zoom bar's. Each group keeps its place in the bar's layout and is
   * moved by a transform, measured from that place (`offsetLeft` ignores transforms), so leaving slides both back.
   */
  const barGroup = useRef<HTMLDivElement | null>(null);
  const actionsGroup = useRef<HTMLDivElement | null>(null);
  const actionsShown = useRef<HTMLDivElement | null>(null);
  const [corners, setCorners] = useState<{ left: number; right: number } | null>(null);
  useLayoutEffect(() => {
    const top = topRef.current;
    const bar = barGroup.current;
    const group = actionsGroup.current;
    const shown = actionsShown.current;
    const room = (top?.offsetParent as HTMLElement | null)?.clientWidth ?? window.innerWidth;
    if (!reviewing || !top || !bar || !group || !shown) {
      if (corners) setCorners(null);
      return;
    }
    const at = top.getBoundingClientRect().left;
    /* Measured from the groups themselves, whose offset parent is the bar: once the actions group carries its transform it becomes
       the offset parent of what it holds, so an offset read inside it would no longer be from the bar. The shown actions start at
       the group's left edge (`justify-self-start`). */
    const next = { left: CORNER_LEFT - (at + bar.offsetLeft), right: room - CORNER_RIGHT - (at + group.offsetLeft + shown.offsetWidth) };
    if (!corners || Math.abs(corners.left - next.left) > 0.5 || Math.abs(corners.right - next.right) > 0.5) setCorners(next);
  });
  useLayoutEffect(() => {
    const width = topRef.current?.offsetWidth ?? 0;
    if (width === 0) return;
    /* In review mode the two groups stand in the corners: they fold only once they would meet, and never to the views' menu, so
       every tab keeps its place (and its off look when it holds nothing of the review). */
    if (reviewing) {
      if (fold >= 5) return;
      const room = (topRef.current?.offsetParent as HTMLElement | null)?.clientWidth ?? window.innerWidth;
      const left = barGroup.current?.offsetWidth ?? 0;
      const right = actionsShown.current?.offsetWidth ?? 0;
      if (CORNER_LEFT + left + TOP_GAP > room - CORNER_RIGHT - right) setFold(fold + 1);
      return;
    }
    const left = document.querySelector("[data-canvas-switcher] > div")?.getBoundingClientRect();
    const right = document.querySelector("[data-canvas-zoombar]")?.getBoundingClientRect();
    const title = document.querySelector("[data-canvas-switcher] > div > button > span")?.getBoundingClientRect().width ?? null;
    const next = topFoldStep(
      { fold, titleMax, shift },
      {
        width,
        from: left && left.width > 0 ? left.right + TOP_GAP : 0,
        to: right && right.width > 0 ? right.left - TOP_GAP : window.innerWidth,
        middle: window.innerWidth / 2,
        title,
      },
    );
    if (!next) return;
    if (next.fold !== undefined) setFold(next.fold);
    if (next.titleMax !== undefined) setTitleMax(next.titleMax);
    if (next.shift !== undefined) setShift(next.shift);
  });
  /**
   * The top stays centered in the window, so a change of its width (Send arriving or leaving, a state or a count that widens it, a
   * fold) moves its groups. They slide from where they were drawn to their new place, with the canvas's own timing; a window
   * resize, and reduced motion, place them at once.
   */
  const slid = useRef<{ width: number; lefts: number[] } | null>(null);
  useLayoutEffect(() => {
    const top = topRef.current;
    if (!top) return;
    const groups = [...top.children] as HTMLElement[];
    /* Where each group is laid out, without any slide under way: the top's own left (it is centered by a transform) plus the
       group's place in it. */
    const lefts = groups.map((one) => top.offsetLeft - top.offsetWidth / 2 + one.offsetLeft);
    const was = slid.current;
    slid.current = { width: window.innerWidth, lefts };
    if (!was || was.width !== window.innerWidth || was.lefts.length !== lefts.length) return;
    /* Review mode moves the groups to the corners by its own transform (`corners`), which this slide must not take over. */
    if (reviewing || corners) return;
    /* A page without these (a test's document) draws no motion. */
    if (typeof DOMMatrixReadOnly === "undefined" || !window.matchMedia || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    groups.forEach((one, at) => {
      /* Where it is drawn now: its old place plus what is left of a slide under way. */
      const drawn = was.lefts[at] + new DOMMatrixReadOnly(getComputedStyle(one).transform).m41;
      const from = drawn - lefts[at];
      if (Math.abs(from) < 0.5) return;
      one.style.transition = "none";
      one.style.transform = `translateX(${from}px)`;
      void one.offsetWidth;
      one.style.transition = `transform ${MOTION_MS}ms ${EASE}`;
      one.style.transform = "";
    });
  });
  /* The theme the whole canvas reads (canvas-theme.ts), and the sound when the agent finishes, while it is switched on. */
  const { theme: canvasTheme } = useCanvasTheme();
  useFinishSound(canvas);

  return (
    /**
     * The font is named here rather than inherited, like the literal colors, so the canvas looks the same in every
     * project. `--canvas-font` lets a project use the font it already loads, since same-named fonts can differ in metrics.
     */
    <div
      className="fixed inset-0 overflow-hidden bg-[hsl(192_12%_13%)]"
      style={{
        fontFamily:
          'var(--canvas-font, Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif)',
      }}
      /* Whether a draft in progress holds the canvas (`drafting`), for the canvas's own checks to read. */
      data-canvas-drafting={drafting ? "" : undefined}
      data-canvas-busy={veiled || stepPending || boxPending || measuring !== null ? "" : undefined}
      data-canvas-theme={canvasTheme}
    >
      {/* What the drawn text marks itself from while the search is open (`Findable`). */}
      <NoteBoxContext.Provider value={noteBox}>
      <FindContext.Provider value={findValue}>
      <CanvasSurface
        ref={surface}
        /* The Exploration tab swaps the stage and the section panels, so it is told apart at a glance. */
        stage={view === "explore" ? STAGE_LIFTED : STAGE}
        world={layout.box}
        opening={opening}
        start={keptStart}
        onZoom={showZoom}
        locked={commenting}
        /* Placed means pointing somewhere worth looking at, which is when the frames may start arriving. */
        onPlaced={() => {
          restoring.current = null;
          setRevealed(true);
        }}
      >
        {view === "system" && !noPartsHere ? (
          <SystemWorld
            layout={systemLayout}
            flash={flashPart?.id ?? null}
            flashRun={flashPart?.run}
            onFlashEnd={endFlash}
            uses={system?.uses}
            useCounts={system?.useCounts}
            previous={(system as { previous?: Record<string, { hash: string; cells: string[] }> } | null)?.previous}
            marks={partMarks}
            canvas={canvas}
            comments={{
              pinsFor: (set) => pinsFor(`${SYSTEM_SCREEN}${set}`, "system"),
              nextNumber: numbered.length + 1,
              commenting,
              onSave,
              onDeletePin: onDelete,
              onEditPin: onEdit,
              onFeedback,
              openPin,
              onOpenPin: openPinAt,
            }}
          />
        ) : null}
        {view === "cleanup" && !noPartsHere ? (
          <CleanupWorld
            layout={cleanupLayout}
            canvas={canvas}
            uses={cleanup.uses}
            verdictOf={(id) => verdictOf[`${CLEANUP_SCREEN}${id}`] ?? null}
            onVerdict={onCleanupVerdict}
            comments={{
              pinsFor: (id) => pinsFor(`${CLEANUP_SCREEN}${id}`, "cleanup"),
              nextNumber: numbered.length + 1,
              commenting,
              onSave,
              onDeletePin: onDelete,
              onEditPin: onEdit,
              onFeedback,
              openPin,
              onOpenPin: openPinAt,
            }}
          />
        ) : null}
        {/* Every section first, so the panels paint under the edges and the frames rather than over them. */}
        
        {layout.groups.map((group) => (
          <div
            key={`section-${group.id}`}
            className={cn("absolute rounded-[36px]", view === "explore" ? STAGE : SECTION_PANEL)}
            style={{
              left: group.box.x - SECTION_PAD,
              top: group.box.y - SECTION_PAD,
              width: group.box.w + SECTION_PAD * 2,
              height: group.box.h + SECTION_PAD * 2,
            }}
            data-canvas-section={group.id}
          />
        ))}
        {/* The arrows' press areas, over the sections and under the frames: a frame keeps every press that lands on it. */}
        {flowsPressable ? <CanvasEdgeHitLayer groups={layout.groups} showOrigins={originsOn} /> : null}
        {layout.groups.map((group) => (
          <Fragment key={group.id}>
            <h2
              className="absolute flex items-center whitespace-nowrap font-semibold tracking-[-0.025em] text-white"
              style={{
                left: group.box.x,
                top: group.box.y,
                fontSize: GROUP_SIZE,
                lineHeight: 1.05,
              }}
              data-canvas-group={group.id}
            >
              <Findable id={`heading:${group.id}`} text={group.title} />
            </h2>
            {group.nodes.map(frameFor)}
          </Fragment>
        ))}
        {/* The edges come after the frames in the DOM, so they draw above them where the two meet. */}
        <CanvasEdgeLayer groups={layout.groups} showOrigins={originsOn} focus={focusKey} pressable={flowsPressable} onSelect={selectFlow} onFocusLabel={showFlowLabel} />
        {/* Above everything, or a highlight around a control would paint under the picture it marks. */}
        {originsOn ? <CanvasOriginLayer groups={layout.groups} focus={focusKey} pressable={!commenting} /> : null}
      </CanvasSurface>
      </FindContext.Provider>

      </NoteBoxContext.Provider>

      {/* A tab, or a device, with nothing on it says what would be there and offers the button that asks the agent for it,
          rather than showing an empty stage: every capability is in view from the start. Only the card takes presses, so the
          empty stage around it still pans. */}
      {teach ? (
        <div
          className="pointer-events-none absolute inset-0 flex items-center justify-center"
          data-canvas-new="empty-tab"
          data-canvas-empty={teach.id}
        >
          <div
            className={cn(
              "flex max-w-[30rem] flex-col items-center gap-2 rounded-[36px] px-10 py-10 text-center [&_[data-canvas-request]]:flex-wrap [&_[data-canvas-request]]:justify-center [&_[data-canvas-request]_button]:whitespace-nowrap",
              teach.request && "pointer-events-auto",
              /* A section panel's look, swapped with the stage on the Exploration tab like the panels on the canvas. */
              view === "explore" ? STAGE : SECTION_PANEL,
            )}
          >
            <p className="m-0 text-[0.8125rem] font-semibold text-white">{teach.title}</p>
            {teach.request && teach.text ? (
              <RequestCard canvas={canvas} declaration={authored} request={teach.request} text={teach.text} />
            ) : teach.text ? (
              <p className="m-0 text-[0.75rem] text-[rgb(160_164_164)] [.canvas-explore_&]:text-[rgb(153_156_157)]">{teach.text}</p>
            ) : null}
          </div>
        </div>
      ) : null}

      {/** The canvas switcher, top left, on every canvas: it names the canvas in view, a project's only one included. Review mode
          walks one canvas, so there it fades out and takes no press, focus or key (`inert`). */}
      {siblings.length > 0 ? (
        <div
          className={cn("transition-opacity motion-reduce:transition-none", reviewing && "pointer-events-none opacity-0")}
          style={MOTION_STYLE}
          aria-hidden={reviewing || undefined}
          {...inertWhen(reviewing)}
          data-canvas-switcher-place=""
        >
          <CanvasSwitcher
            title={declaration.title}
            canvas={canvas}
            siblings={siblings}
            waitingIn={waitingIn}
            waitsElsewhere={waitsElsewhere}
            onOpenChange={setSwitcherOpen}
            titleMax={titleMax ?? (fold >= 5 ? TITLE_SHORT : null)}
          />
        </div>
      ) : null}

      {/** The Design System canvas's side list, under the canvas list: a field that filters it, its groups with their counts, its parts. */}
      {view === "system" && !noPartsHere && systemLayout.sections.length > 0 ? (
        /* Part of the canvas: under review mode's veil while the mode is open, dimmed and out of reach like the rest. */
        <div className={cn("pointer-events-none absolute inset-0 [&>*]:pointer-events-auto", reviewing && "z-[54]")} data-canvas-outline-layer="">
        <SystemOutline
          layout={systemLayout}
          onPart={openListedPart}
          shown={outlineShown}
          onShown={setOutlineShown}
          away={switcherOpen}
          aboveRow={queueLength > 0 || removing !== null || unseeing !== null}
        />
        </div>
      ) : null}

      {/* Every loading state's fade-in (`LATE_STYLE`), and how lines of words break (`TEXT_WRAP_CSS`), written once. */}
      <style>{LATE_KEYFRAMES}</style>
      <style>{TEXT_WRAP_CSS}</style>

      {/* The top of the canvas, centered, there from the first frame: two groups, each holding its controls directly. The first
          holds the views, one divider and the devices; the second Comment, then Send to Agent while something waits to be sent.
          It stays centered in the window: when its width changes, its groups slide to their new place. Level with the canvas
          switcher's and the zoom bar's middle. All of it is
          `data-canvas-toolbar`, the top area the note box keeps clear of. */}
      <div
        ref={topRef}
        className="absolute left-1/2 top-[22px] z-[60] flex -translate-x-1/2 items-center gap-2"
        style={shift ? { left: `calc(50% + ${shift}px)` } : undefined}
        data-canvas-toolbar=""
        data-canvas-fold={fold}
      >
        <div
          ref={barGroup}
          className={cn("flex items-center transition-transform motion-reduce:transition-none", TOP_SURFACE)}
          style={{ ...MOTION_STYLE, transform: corners ? `translateX(${corners.left}px)` : undefined }}
          data-canvas-chrome=""
          data-canvas-bar=""
        >
          {/* A canvas with one view (the Design System canvas) has no tabs: a lone tab chooses nothing. A tab whose view has
              nothing for the device in view (`emptyTabs`) is dimmer, and still opens its empty state. */}
          {tabs.length > 1 && fold >= 6 ? (
            <ViewMenu tabs={tabs} view={shownView} empty={emptyTabs} label={(mode) => TAB_LABEL[mode]} onPick={switchView} tight={fold >= 7} />
          ) : null}
          {(tabs.length > 1 && fold < 6 ? tabs : []).map((mode) => {
            /* In review mode a tab with nothing of the review is off, in its place (`BAR_REVIEW_OFF`). */
            if (reviewing && !reviewTabs.has(mode))
              return (
                <CanvasTooltip
                  key={mode}
                  mark={0}
                  compact
                  part="review-off"
                  label={
                    <button
                      type="button"
                      aria-disabled="true"
                      aria-pressed={false}
                      className={cn(TOP_ITEM.replace(PRESSED, ""), BAR_PAD, BAR_REVIEW_OFF)}
                      data-canvas-review-off={mode}
                      onClick={(event) => event.preventDefault()}
                    >
                      {TAB_LABEL[mode]}
                    </button>
                  }
                >
                  {NOTHING_TO_REVIEW}
                </CanvasTooltip>
              );
            return (
            <button
              key={mode}
              type="button"
              aria-pressed={shownView === mode}
              onClick={() => switchView(mode)}
              data-canvas-new={mode === "system" ? "design-system" : mode === "cleanup" ? "cleanup" : undefined}
              data-canvas-tab-empty={emptyTabs.has(mode) ? "" : undefined}
              title={markedTab(mode) > 0 ? unsavedHint(markedTab(mode)) : undefined}
              className={cn(TOP_ITEM, BAR_PAD, shownView === mode ? BAR_TAB_ON : emptyTabs.has(mode) ? BAR_EMPTY : BAR_QUIET)}
            >
              {TAB_LABEL[mode]}
              {/* A comment being written there, out of view. */}
              {markedTab(mode) > 0 ? <DraftDot /> : null}
              {/* How many cleanup cards are left, a card held for a waiting note included; no count when none is. 6px from the
                  label: the bar item's 8px gap, less 2. */}
              {mode === "cleanup" && cleanupLeft > 0 ? <span className="-ml-0.5 text-[rgb(158_159_159)]">({cleanupLeft} left)</span> : null}
            </button>
            );
          })}

          {/** The press-highlights toggle, with the User Flows tab when a measured origin exists; violet like its highlights. */}
          {hasOrigins ? (
            <button
              type="button"
              aria-pressed={showOrigins}
              aria-label="Show where each press happens"
              title="Show where each press happens"
              onClick={() => setShowOrigins((was) => !was)}
              className={cn(TOP_ITEM, TOP_SQUARE, showOrigins ? "bg-[rgb(37_30_56)] text-[hsl(262_83%_74%)]" : BAR_QUIET_ICON)}
              data-canvas-origins-toggle=""
            >
              <IconCursorClick />
            </button>
          ) : null}

          {/** The devices after one divider, each a control of the group like a view, the one in view with a view's selected
              fill. On every canvas; on the design system they stay pressable too, and a device without parts shows an empty
              state that says why, so the tabs never move. */}
          {SWITCH_DEVICES.length > 1 ? (
            <>
              {tabs.length > 1 || hasOrigins ? (fold >= 7 ? cloneElement(TOP_DIVIDER, { className: TOP_DIVIDER.props.className.replace("mx-2", "mx-1") }) : TOP_DIVIDER) : null}
              {SWITCH_DEVICES.map((one) =>
                /* In review mode a device with nothing of the review on the tab in view is off, in its place. */
                reviewing && !reviewDevices.has(one) ? (
                  <CanvasTooltip
                    key={one}
                    mark={0}
                    compact
                    part="review-off"
                    label={
                      <button
                        type="button"
                        aria-disabled="true"
                        aria-pressed={false}
                        aria-label={`${DEVICE_NAME[one]} screens`}
                        className={cn(TOP_ITEM.replace(PRESSED, ""), "justify-center", fold >= 7 ? "w-7" : fold >= 4 ? "w-8" : "w-9", BAR_REVIEW_OFF)}
                        data-canvas-device={one}
                        data-canvas-review-off={one}
                        onClick={(event) => event.preventDefault()}
                      >
                        <IconDevice device={one} />
                      </button>
                    }
                  >
                    {NOTHING_TO_REVIEW}
                  </CanvasTooltip>
                ) : (
                <button
                  key={one}
                  type="button"
                  aria-pressed={shownDevice === one}
                  aria-label={`${DEVICE_NAME[one]} screens`}
                  title={(() => {
                    const waiting = markedDevice(one);
                    return waiting > 0 ? `${DEVICE_NAME[one]} screens · ${unsavedHint(waiting)}` : `${DEVICE_NAME[one]} screens`;
                  })()}
                  onClick={() => switchDevice(one)}
                  className={cn(TOP_ITEM, "justify-center", fold >= 7 ? "w-7" : fold >= 4 ? "w-8" : "w-9", shownDevice === one ? BAR_TAB_ON : BAR_QUIET_ICON)}
                  data-canvas-device={one}
                  data-canvas-new={one === "tablet" ? "device-tablet" : undefined}
                >
                  <IconDevice device={one} />
                  {markedDevice(one) > 0 ? <DraftDot /> : null}
                </button>
                ),
              )}
            </>
          ) : null}
        </div>

        {/* Comment, a plain item, its icon and its word; on, it takes a view's selected fill. Its key, C, works without being drawn.
            Then Send to Agent, which counts only what the agent has not read (answered comments wait in the review bar), shown while
            something waits to be handed off or the agent works (`handoffShown`). */}
        <div
          ref={(node) => {
            actionsGroup.current = node;
            actionsShown.current = node;
          }}
          className={cn("flex items-center gap-1 transition-transform motion-reduce:transition-none", TOP_SURFACE)}
          style={{ ...MOTION_STYLE, transform: corners ? `translateX(${corners.right}px)` : undefined }}
          data-canvas-chrome=""
          data-canvas-actions=""
          data-canvas-actions-group=""
        >
          <button
            type="button"
            aria-pressed={commenting}
            aria-keyshortcuts="C"
            title={
              view === "system"
                ? commenting
                  ? "Drag a box on any component"
                  : "Comment on a component"
                : commenting
                  ? "Drag a box on any screen"
                  : "Comment on a screen"
            }
            onClick={() => setCommenting((on) => !on)}
            className={cn(TOP_ITEM, fold >= 7 ? "w-8 justify-center" : fold >= 1 ? TOP_SQUARE : BAR_PAD, "group", commenting ? BAR_TAB_ON : BAR_QUIET)}
            data-canvas-comment=""
          >
            <IconComment className={commenting ? undefined : ICON_QUIET} />
            <span className={fold >= 1 ? "sr-only" : undefined}>Comment</span>
          </button>
          {handoffShown ? (
            <HandoffButton
              /* Drawn again after a send from review mode's closing step, so it reads how that send went. */
              key={sendRound}
              prompt={prompt}
              canvas={canvas}
              onClearAll={() => void clearComments(canvas, draftTokens()).then(setComments)}
              folded={fold >= 2}
              unsaved={unsavedCount > 0 ? { count: unsavedCount, go: goToDraft } : null}
              onSent={onSentFromReview}
            />
          ) : null}
        </div>
      </div>
      {/** The zoom, in its own flush bar at the top right, apart from the row of one-off choices. Review mode never moves the
          canvas, so there it fades out and takes no press, focus or key (`inert`). */}
      <div
        className={cn("absolute right-6 top-[22px] z-[60] flex items-center transition-opacity motion-reduce:transition-none max-[759px]:right-3", SIDE_SURFACE, reviewing && "pointer-events-none opacity-0")}
        style={MOTION_STYLE}
        aria-hidden={reviewing || undefined}
        {...inertWhen(reviewing)}
        data-canvas-chrome=""
        data-canvas-zoombar=""
      >
        {/* Search sits with zoom: both move the view, and this corner stays on screen and on top at phone width. On the Design
            System canvas it sits at the top of the side list while the list shows, so there is always exactly one. */}
        {/* Hidden in review mode: it searches a tab. */}
        {reviewing || (view === "system" && !noPartsHere && systemLayout.sections.length > 0 && outlineShown) ? null : (
          <>
            <CanvasSearch
              query={find?.query ?? null}
              at={foundAt}
              total={found.length}
              onOpen={openFind}
              onQuery={findQuery}
              onStep={findStep}
              onClose={closeFind}
            />
            {cloneElement(DIVIDER, { "data-canvas-new": "search" })}
          </>
        )}
        {/* Zoom out, the zoom that fits everything on a press, zoom in. Once the top needs the room, the zoom alone, which opens
            them all as a menu (`ZoomMenu`). */}
        {fold >= 3 ? null : (
          <button
            type="button"
            aria-label="Zoom out"
            className={cn(BAR_ITEM, BAR_QUIET_ICON, BAR_SQUARE)}
            onClick={() => surface.current?.zoomBy(1 / ZOOM_STEP)}
          >
            <IconMinus />
          </button>
        )}
        <ZoomMenu
          folded={fold >= 3}
          zoomText={zoomText}
          initial={`${shownZoom(0.3)}%`}
          onFit={fitAll}
          onZoom={(step) => surface.current?.zoomBy(step)}
        />
        {fold >= 3 ? null : (
          <button
            type="button"
            aria-label="Zoom in"
            className={cn(BAR_ITEM, BAR_QUIET_ICON, BAR_SQUARE)}
            onClick={() => surface.current?.zoomBy(ZOOM_STEP)}
          >
            <IconPlus />
          </button>
        )}
      </div>

      {/** Review mode, under the top bar and the review row, over the canvas. */}
      <ReviewMode
        open={reviewing && (reviewItem !== null || reviewDone)}
        onMarkSeen={reviewMarkSeen}
        onUnmarkSeen={reviewUnmarkSeen}
        item={reviewItem}
        pins={reviewPins}
        frame={reviewFrame}
        noteBox={noteBox}
        commenting={commenting}
        onSave={onSave}
        onClose={() => closeReview()}
        onShowOnCanvas={reviewShowOnCanvas}
        parts={Boolean(declaration.system)}
        done={reviewDone}
        finish={{
          count: toCarry,
          send: handoffShown ? (
            <HandoffButton
              prompt={prompt}
              canvas={canvas}
              onClearAll={() => void clearComments(canvas, draftTokens()).then(setComments)}
              unsaved={unsavedCount > 0 ? { count: unsavedCount, go: goToDraft } : null}
              onSent={(outcome) => onSentFromReview(outcome, true)}
            />
          ) : null,
        }}
        onStep={(by) => {
          if (by < 0) step(reviewDone ? at : at - 1);
          else reviewNext();
        }}
      />

      {/** The review row: the mode switch, the kinds, the arrows around the counter and the mass action; a comment's verdict is
          given in its box. */}
      <ReviewRow
        /* Absent while the undo bar stands in its place. On every tab and device: the queue is the whole canvas's, and
           stepping goes to each item's tab and device. */
        show={queueLength > 0 && removing === null && unseeing === null}
        onKind={onKind}
        done={reviewing && reviewDone}
        waiting={kindWaiting}
        totals={kindTotals}
        index={at}
        total={queueLength}
        /* On the canvas the bar navigates the canvas; in review mode it moves the mode. Only the switch enters or leaves it. */
        onKindPress={(kind) => {
          const to = firstOfKind(kind);
          if (to >= 0) step(to);
        }}
        onPrev={() => step(reviewing && reviewDone ? at : at - 1)}
        onCurrent={() => {
          if (!(reviewing && reviewDone)) step(at);
        }}
        onNext={() => {
          if (!reviewing) step(parked.current || gone ? at : at + 1);
          else reviewNext();
        }}
        mode={{ open: reviewing }}
        /* Review Mode opens on the item the bar stands on, or on the first waiting one before any step; Canvas leaves as Escape. */
        onMode={(open) => {
          if (!open) closeReview();
          else if (!reviewing) {
            const first = queue.findIndex(waitsInReview);
            step(place === null && first >= 0 ? first : at, true);
          }
        }}
        onMass={
          onKind !== "comments" || approvableNow.length > 0
            ? () => {
                closeReview();
                if (onKind !== "comments") setSeenHere((was) => Object.fromEntries(Object.entries(was).filter(([, kind]) => kind !== onKind)));
                approveAll();
              }
            : null
        }
        parts={Boolean(declaration.system)}
        approved={queue[at]?.kind === "comment" ? Boolean(queue[at].comment.approvedAt) : Boolean(queue[at] && seenHere[screenOf(queue[at])])}
      />

      {/** The undo window of Approve All or Mark All Seen, in the review row's place. */}
      <UndoBar
        offer={
          removing !== null
            ? { done: "approved", kind: "comments", count: removing.length }
            : unseeing
              ? { done: "seen", kind: unseeing.kind, count: unseeing.ids.length }
              : null
        }
        onUndo={() => {
          if (removing !== null) {
            if (undoTimer.current !== null) {
              window.clearTimeout(undoTimer.current);
              undoTimer.current = null;
            }
            setRemoving(null);
            return;
          }
          if (unseeTimer.current !== null) {
            window.clearTimeout(unseeTimer.current);
            unseeTimer.current = null;
          }
          setUnseeing(null);
        }}
      />
    </div>
  );
}
