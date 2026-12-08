/**
 * design-canvas core: turns a declared graph into world positions on the canvas.
 *
 * It knows only nodes with sizes and edges between them, and positions are derived rather than hand-placed,
 * so adding a screen and its edge re-lays the diagram. A small layered (Sugiyama-style) layout in three passes:
 *
 *   Rank   each node sits one column right of the furthest node leading to it (longest path); edges that
 *          would close a cycle are left out of this pass.
 *   Row    a node sits nearest the middle of its parents, so the spine stays straight and branches fan out.
 *   Place  columns as wide as their widest frame, rows as tall as their tallest, plus room for edges and labels.
 */

import type {
  CanvasDeclaration,
  CanvasEdge,
  CanvasExploration,
  CanvasFlow,
  CanvasReference,
  CanvasScreen,
} from "./types";
import { DEFAULT_DEVICE, isJourney, TABLET_VIEWPORT } from "./types";
import { remarkRoom } from "./remarks-layout";

/* ---------------------------------------------------------------- world metrics
   World units are canvas pixels: at zoom 1 one world unit is one screen pixel. */

/** Between a frame's right edge and the next column. Wide enough for an edge label to sit clear. */
const COLUMN_GAP = 380;

/**
 * Height of a frame's three-line caption above it; every vertical gap on the canvas is derived from it.
 * It must follow the caption type scale in canvas-frame.tsx.
 */
const CAPTION_SPACE = 90;
/** A phone frame's verdict line under its name: the caption's 12 of gap and a 1.7 em circle at its 34 name size (canvas-frame.tsx). */
const PHONE_VERDICT_LINE = 70;
/** An option's name on a phone frame may take a second line (canvas-frame.tsx): one more line of its 34 size at 1.15. */
const PHONE_NAME_SECOND_LINE = 40;
/** Height of the line under a frame. */
const FOOT_SPACE = 92;
/** Air between one row's foot and the next row's caption. */
const EDGE_LANE = 210;
/** Above a group: its own title, then air. */
const TITLE_SPACE = 300;
/** Vertical space between two groups, in world pixels: big enough that two diagrams never read as one. */
export const FLOW_GAP = 560;
/** Rows in the by-kind view, which has no edges and so needs only enough room to compare frames. */
const KIND_GAP = 150;
/**
 * Estimated width of one heading character in world pixels, at `GROUP_SIZE` (132px, `canvas-view.tsx`) bold.
 * The layout runs before anything is drawn, so it cannot measure; rounded up so a heading never overruns its panel.
 */
const TITLE_CHAR_W = 62;

/** A panel is never narrower than its heading and link button; every layout that builds a group box calls this. */
function atLeastTitleWide(width: number, title: string): number {
  return Math.max(width, title.length * TITLE_CHAR_W + TITLE_LINK_GAP + TITLE_LINK_SIZE);
}

/**
 * The link button after every heading, in world pixels: the gap before it and its diameter. The team page draws it
 * (tool/review-build.mjs lays out with this file), and the canvas keeps the same room so both lay out alike.
 */
export const TITLE_LINK_GAP = 13;
export const TITLE_LINK_SIZE = 106;

/**
 * The name above a reference picture, in the type of the frame titles beside it (canvas-frame.tsx: `NAME_SIZE`, and
 * `PHONE_NAME_SIZE` on a phone frame, at a line height of 1.15) and on as many lines as those titles take: one on a desktop frame,
 * where a long name is cut, and two on a phone frame, where it wraps on the picture's width. The same gap to its picture as a frame
 * title has to its frame (`CAPTION_GAP` there), and the name's room never shorter than a frame's caption room (`CAPTION_SPACE`), so
 * a name sits as high above its picture as a frame title does. Pictures side by side keep the frames' gap (`KIND_GAP`), and under
 * the row comes a frame's foot room (`FOOT_SPACE`) before the option's caption, as between two rows of frames.
 */
export const REFERENCE_NAME_SIZE = 42;
export const REFERENCE_PHONE_NAME_SIZE = 34;
export const REFERENCE_NAME_GAP = 26;
export const referenceNameSize = (device: CanvasScreen["device"]) => ((device ?? "desktop") === "phone" ? REFERENCE_PHONE_NAME_SIZE : REFERENCE_NAME_SIZE);
export const referenceNameLine = (size: number) => Math.round(size * 1.15);
/** The lines a reference's name may take: two at the phone size, one at the desktop size. */
export const referenceNameLines = (size: number) => (size === REFERENCE_PHONE_NAME_SIZE ? 2 : 1);
export const referenceLabel = (size: number) => Math.max(CAPTION_SPACE, referenceNameLine(size) * referenceNameLines(size) + REFERENCE_NAME_GAP);
export const REFERENCE_GAP = KIND_GAP;
export const REFERENCE_AFTER = FOOT_SPACE;

/**
 * A reference picture placed above its frame, relative to the frame's top-left corner (so its `y` is negative), with the size of
 * the name drawn above it.
 */
export type PlacedReference = { x: number; y: number; w: number; h: number; nameSize: number; reference: CanvasReference };

/**
 * The reference pictures above one option frame, side by side, each under its name: in the same world units per picture pixel as
 * every frame (`frameScale`), never scaled up, and never wider than the frame they sit above (`frameW`, world units), so a picture
 * kept at a phone's full pixel density reads at the size of the option beside it. `h` is the whole block's height with the air
 * before the frame's caption; `tiles` are relative to the block's top-left corner. Nothing for a frame with none.
 */
export function referenceBlock(
  screen: Pick<CanvasScreen, "references" | "device">,
  scale: number,
  frameW = Number.POSITIVE_INFINITY,
): { w: number; h: number; tiles: PlacedReference[] } {
  const tiles: PlacedReference[] = [];
  const nameSize = referenceNameSize(screen.device);
  const label = referenceLabel(nameSize);
  let x = 0;
  let tallest = 0;
  for (const reference of screen.references ?? []) {
    if (!(reference.w > 0 && reference.h > 0)) continue;
    const fit = Math.min(scale, frameW > 0 ? frameW / reference.w : scale);
    const w = Math.round(reference.w * fit);
    const h = Math.round(reference.h * fit);
    tiles.push({ x, y: label, w, h, nameSize, reference });
    x += w + REFERENCE_GAP;
    tallest = Math.max(tallest, h);
  }
  if (tiles.length === 0) return { w: 0, h: 0, tiles };
  return { w: x - REFERENCE_GAP, h: label + tallest + REFERENCE_AFTER, tiles };
}

/**
 * A frame's name without the words its section's heading already says: an option's section names the option, so a frame
 * named "<option>: <screen>" or "<screen>: <option>" is shown as "<screen>". Anything else is kept as declared.
 */
export function withoutHeading(label: string, heading: string): string {
  const head = heading.trim();
  if (!head) return label;
  const lower = label.toLowerCase();
  const said = head.toLowerCase();
  if (lower.startsWith(`${said}: `) && label.length > head.length + 2) return label.slice(head.length + 2).trim();
  if (lower.endsWith(`: ${said}`) && label.length > head.length + 2) return label.slice(0, label.length - head.length - 2).trim();
  return label;
}

export type LaidOutNode = {
  screen: CanvasScreen;
  /** The flow or exploration this frame sits in, used as a React key and as the group recorded on a comment. */
  group: { id: string; title: string };
  /** World position of the frame's top-left corner. */
  x: number;
  y: number;
  w: number;
  h: number;
  rank: number;
  /** Exploration only: this option's spoken number, 1-based. Absent on an option's later steps. */
  option?: number;
  /**
   * The id of the screen this frame's switch flips to, its own `redesigns`: in an exploration, a screen of the permanent views;
   * on Grouped Screens and User Flows, a frame of a reference flow (today's app). Absent on a frame that declared
   * `redesigns: null` (nothing like it in the original app) or nothing, whose switch shows that there is no original version.
   */
  today?: string;
  /**
   * Exploration only: not an option of its own, so no number and no verdicts: a later step of an option's flow
   * (`CanvasScreen.under`), or a real screen shown around the options (`CanvasScreen.context`).
   */
  supporting?: boolean;
  /** Flows only: this node is an explanation panel, not a picture. See `CanvasScreen.explain`. */
  explain?: boolean;
  /** Exploration only: the reference pictures drawn above the frame (`referenceBlock`), relative to its top-left corner. */
  references?: PlacedReference[];
  /** Exploration only: the name shown under the section's heading, when it differs from the frame's declared label. */
  caption?: string;
};

export type LaidOutEdge = CanvasEdge & {
  /** The whole path, built by the router. An edge knows its own shape; the view only draws it. */
  d: string;
  /** Where the label goes. On a straight hop that is the middle of the curve; on a long one, the middle of
   *  the lane it travels along, which is the only part of it with room for a chip. */
  mx: number;
  my: number;
  /** True when it could not go straight across and had to travel round. */
  longWay: boolean;
  /**
   * The interaction-origin ring in world coordinates: the capture's picture-pixel rectangle mapped onto the frame.
   * Set only when the capture measured it, so an unmeasured origin draws nothing rather than a guess.
   */
  originBox?: Box;
  /** The path re-anchored to start at the ring's border, drawn instead of `d` when the mode is on. */
  dOrigin?: string;
  /** Where the label goes while the highlights mode is on, computed on the re-anchored path so it stays on its line. */
  mxOrigin?: number;
  myOrigin?: number;
};

export type LaidOutGroup = {
  id: string;
  title: string;
  nodes: LaidOutNode[];
  edges: LaidOutEdge[];
  /** The group's own bounding box, title space included. What "zoom to this flow" zooms to. */
  box: Box;
};

export type Box = { x: number; y: number; w: number; h: number };

export type Layout = {
  groups: LaidOutGroup[];
  /** Everything, so the canvas can fit the whole thing in one press. */
  box: Box;
  /** Declaration faults found while laying out. Only the tests read them; the canvas does not show them. */
  problems: string[];
};

/** A phone's screen before anything says otherwise: snap's own phone size, in portrait. */
export const PHONE_VIEWPORT = { w: 402, h: 874 };

type Captured = (id: string) => { w: number; h: number } | undefined;
/** The pictures already taken per device and fold, counted once per declaration and picture source. */
const takenSizes = new WeakMap<CanvasDeclaration, WeakMap<Captured, Map<string, Array<{ w: number; h: number; count: number }>>>>();
const slotKey = (screen: CanvasScreen) => `${screen.device ?? DEFAULT_DEVICE}|${screen.fold ?? ""}`;
function sizesTaken(declaration: CanvasDeclaration, captured: Captured) {
  let byPictures = takenSizes.get(declaration);
  if (!byPictures) takenSizes.set(declaration, (byPictures = new WeakMap()));
  let bySlot = byPictures.get(captured);
  if (bySlot) return bySlot;
  bySlot = new Map();
  for (const flow of declaration.flows ?? [])
    for (const one of flow.screens ?? []) {
      if (one.explain || one.fullPage) continue;
      const shot = captured(one.id);
      if (!shot) continue;
      const list = bySlot.get(slotKey(one)) ?? [];
      const same = list.find((size) => size.w === shot.w && size.h === shot.h);
      if (same) same.count += 1;
      else list.push({ w: shot.w, h: shot.h, count: 1 });
      bySlot.set(slotKey(one), list);
    }
  byPictures.set(captured, bySlot);
  return bySlot;
}

/**
 * The size a frame's device shows it at: what its picture will have, and the size its Open window opens at. Never the picture's
 * own size, since a page captured whole is taller than the device. In order: the screen's own `viewport`; else the size most of
 * the pictures already taken on the same device and fold have (whole-page pictures left out; a tie goes to the declared device
 * size, then to the size first met in the declaration), so a frame's box does not jump when its picture lands; else the canvas's
 * declared size for the device; else the device's own default: a tablet in landscape, a phone in portrait (`PHONE_VIEWPORT`), the
 * canvas `viewport` on the desktop. Without the phone's own default, a phone frame with no picture took the desktop's landscape box.
 */
export function expectedViewport(
  screen: CanvasScreen,
  declaration: CanvasDeclaration,
  captured?: Captured,
): { w: number; h: number } {
  if (screen.viewport) return { w: screen.viewport.w, h: screen.viewport.h };
  const device = screen.device ?? DEFAULT_DEVICE;
  const entry = declaration.devices?.[device];
  const declared = entry ? { w: entry.w, h: entry.h } : null;
  const sizes = captured ? sizesTaken(declaration, captured).get(slotKey(screen)) ?? [] : [];
  if (sizes.length > 0) {
    const most = Math.max(...sizes.map((one) => one.count));
    const tied = sizes.filter((one) => one.count === most);
    const pick = tied.find((one) => declared && one.w === declared.w && one.h === declared.h) ?? tied[0];
    return { w: pick.w, h: pick.h };
  }
  if (declared) return declared;
  if (device === "tablet") return { ...TABLET_VIEWPORT };
  if (device === "phone") return { ...PHONE_VIEWPORT };
  return { w: declaration.viewport.w, h: declaration.viewport.h };
}

/**
 * The size a screen's frame takes on the canvas, in world units. Taken from the capture when there is one, since
 * a long page is captured whole and is several viewports tall; the size its device shows it at is the fallback
 * (`expectedViewport`).
 */
export function frameSize(
  screen: CanvasScreen,
  declaration: CanvasDeclaration,
  captured?: Captured,
): { w: number; h: number } {
  /* An explanation frame is a text panel with no capture, so it takes the panel's fixed size. */
  if (screen.explain)
    return (screen.explainKind ?? "").startsWith("canvas:")
      ? { ...BOUNDARY_SIZE }
      : { ...EXPLAIN_SIZE };
  const shot = captured?.(screen.id);
  const view = shot ?? expectedViewport(screen, declaration, captured);
  return {
    w: Math.round(view.w * declaration.frameScale),
    h: Math.round(view.h * declaration.frameScale),
  };
}

/**
 * The fixed size of an explanation panel, in world units: room for a step name and a few sentences, and
 * narrower than any screen frame so a flow reads as screens with notes between them.
 */
export const EXPLAIN_SIZE = { w: 460, h: 280 };

/** A boundary card is taller than the other explanation panels because it also carries the Open Canvas button. */
export const BOUNDARY_SIZE = { w: 460, h: 360 };

/**
 * The horizontal room a screen's caption and foot take: its picture's width, a phone frame's too. A phone frame's chrome fits
 * inside its picture (a smaller title that truncates, the verdicts below it, no file badges), so nothing overhangs the screen.
 */
export function chromeWidth(
  screen: CanvasScreen,
  declaration: CanvasDeclaration,
  captured?: (id: string) => { w: number; h: number } | undefined,
): number {
  return frameSize(screen, declaration, captured).w;
}

/** One interaction-origin rectangle as the capture measured it, in picture pixels. See `CanvasEdge.origin`. */
export type CapturedOrigin = {
  to: string;
  origin: string;
  x: number;
  y: number;
  w: number;
  h: number;
};

/** How the layout is told what was captured. Absent for a project with nothing captured yet. `origins`
 *  rides along so the flow view can place the interaction-origin rings in world coordinates. */
export type CapturedSizes = (
  id: string,
) => { w: number; h: number; origins?: CapturedOrigin[] } | undefined;

/* ------------------------------------------------------------------- ranking */

/**
 * Which edges may be counted when ranking: everything except the ones declared `back`, minus any that
 * would close a cycle. Found by a depth-first walk — an edge into a node already on the current path is
 * a cycle-closer, and treating it as forward would make the ranks never settle.
 */
function forwardEdges(flow: CanvasFlow, ids: Set<string>): CanvasEdge[] {
  const candidates = flow.edges.filter(
    (edge) => ids.has(edge.from) && ids.has(edge.to),
  );
  const out = new Map<string, CanvasEdge[]>();
  for (const edge of candidates)
    out.set(edge.from, [...(out.get(edge.from) ?? []), edge]);

  const kept: CanvasEdge[] = [];
  const state = new Map<string, "open" | "done">();
  const walk = (id: string) => {
    state.set(id, "open");
    for (const edge of out.get(id) ?? []) {
      if (state.get(edge.to) === "open") continue; // closes a cycle: not a step forward
      kept.push(edge);
      if (!state.has(edge.to)) walk(edge.to);
    }
    state.set(id, "done");
  };
  for (const screen of flow.screens) if (!state.has(screen.id)) walk(screen.id);
  return kept;
}

/** One column further right than the furthest thing that leads here. */
function rankNodes(
  flow: CanvasFlow,
  forward: CanvasEdge[],
): Map<string, number> {
  const rank = new Map<string, number>(
    flow.screens.map((screen) => [screen.id, 0]),
  );
  /* Longest path, relaxed until nothing moves; a DAG never needs more passes than it has nodes. */
  for (let pass = 0; pass < flow.screens.length + 1; pass += 1) {
    let moved = false;
    for (const edge of forward) {
      const next = (rank.get(edge.from) ?? 0) + 1;
      if (next > (rank.get(edge.to) ?? 0)) {
        rank.set(edge.to, next);
        moved = true;
      }
    }
    if (!moved) break;
  }
  return rank;
}

/**
 * A row for every node: as near as possible to the middle of whatever leads to it, and the nearest free
 * row when that one is taken. Walked in column order so a node's parents are always placed first.
 */
function rowNodes(
  flow: CanvasFlow,
  forward: CanvasEdge[],
  rank: Map<string, number>,
): Map<string, number> {
  const incoming = new Map<string, string[]>();
  for (const edge of forward)
    incoming.set(edge.to, [...(incoming.get(edge.to) ?? []), edge.from]);

  const row = new Map<string, number>();
  const takenPerRank = new Map<number, Set<number>>();
  const ordered = [...flow.screens].sort(
    (a, b) =>
      (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0) ||
      flow.screens.indexOf(a) - flow.screens.indexOf(b),
  );

  for (const screen of ordered) {
    const column = rank.get(screen.id) ?? 0;
    const taken = takenPerRank.get(column) ?? new Set<number>();
    const parents = (incoming.get(screen.id) ?? [])
      .map((id) => row.get(id))
      .filter((value): value is number => value !== undefined);
    const wanted =
      parents.length > 0
        ? Math.round(
            parents.reduce((sum, value) => sum + value, 0) / parents.length,
          )
        : 0;
    /* Nearest free row to the one it wants, searched outwards — below, above, below — so a branch lands
       beside its parent rather than at the bottom of the column. Rows may go negative: a branch above
       the spine is as ordinary as one below it, and the columns are laid out from the rows that exist. */
    let chosen = wanted;
    for (let step = 0; taken.has(chosen); step += 1) {
      chosen =
        wanted + (step % 2 === 0 ? step / 2 + 1 : -(Math.floor(step / 2) + 1));
    }
    taken.add(chosen);
    takenPerRank.set(column, taken);
    row.set(screen.id, chosen);
  }
  return row;
}

/* ------------------------------------------------------------------- placing */

function placeNodes(
  flow: CanvasFlow,
  declaration: CanvasDeclaration,
  captured: CapturedSizes | undefined,
  rank: Map<string, number>,
  row: Map<string, number>,
  originY: number,
  /** How much room a frame's caption needs above it. Zero in a flow, which draws no titles. */
  captionSpace: number,
  /** Where the group's first column starts: 0, except for a journey laid beside another one. */
  originX = 0,
): LaidOutNode[] {
  const sizes = new Map(
    flow.screens.map((screen) => [
      screen.id,
      frameSize(screen, declaration, captured),
    ]),
  );

  /* Columns are as wide as their widest frame and rows as tall as their tallest, so a phone frame among
     desktop ones neither overlaps its neighbor nor leaves a hole. */
  const columnWidth = new Map<number, number>();
  const rowHeight = new Map<number, number>();
  for (const screen of flow.screens) {
    const size = sizes.get(screen.id)!;
    const column = rank.get(screen.id) ?? 0;
    const line = row.get(screen.id) ?? 0;
    /* The chrome's width, not the picture's: a phone frame's name and controls are wider than its picture. */
    columnWidth.set(
      column,
      Math.max(columnWidth.get(column) ?? 0, chromeWidth(screen, declaration, captured)),
    );
    rowHeight.set(line, Math.max(rowHeight.get(line) ?? 0, size.h));
  }

  const columnX = new Map<number, number>();
  let x = originX;
  for (const column of [...columnWidth.keys()].sort((a, b) => a - b)) {
    columnX.set(column, x);
    x += columnWidth.get(column)! + COLUMN_GAP;
  }
  const rowY = new Map<number, number>();
  let y = originY + TITLE_SPACE + captionSpace;
  for (const line of [...rowHeight.keys()].sort((a, b) => a - b)) {
    rowY.set(line, y);
    y += rowHeight.get(line)! + FOOT_SPACE + captionSpace + EDGE_LANE;
  }

  return flow.screens.map((screen) => {
    const size = sizes.get(screen.id)!;
    const column = rank.get(screen.id) ?? 0;
    const line = row.get(screen.id) ?? 0;
    return {
      screen,
      group: { id: flow.id, title: flow.title },
      x: columnX.get(column)!,
      /* Centred in its row, so a shorter frame in a tall row still reads as being on that line. */
      y: rowY.get(line)! + (rowHeight.get(line)! - size.h) / 2,
      w: size.w,
      h: size.h,
      rank: column,
      ...(screen.explain ? { explain: true } : {}),
      ...(typeof screen.redesigns === "string" ? { today: screen.redesigns } : {}),
    };
  });
}

/* --------------------------------------------------------------------- edges */

/** How far apart two edges joining the same pair of frames are pulled, so both are visible. */
const PARALLEL_SPREAD = 46;
/** How far under the bottom row the first bypass lane runs. */
const LANE_OFFSET = 150;
/** And how far apart two lanes are. */
const LANE_PITCH = 90;

/**
 * No edge may cross a frame. An edge between neighboring columns goes straight across the gap; one that skips
 * columns (a trip list straight to a trip page) takes the long way: down out of its frame, along its own lane under
 * the columns it spans, and up into the target. `check-canvas.mjs` fails any path that enters a frame not its own.
 */
function routeEdges(
  flow: CanvasFlow,
  nodes: LaidOutNode[],
  problems: string[],
  captured?: CapturedSizes,
): { edges: LaidOutEdge[]; deepest: number } {
  const at = new Map(nodes.map((node) => [node.screen.id, node]));

  /**
   * The interaction-origin ring for one edge in world coordinates: the captured picture-pixel rectangle scaled by
   * `node.w / shot.w`. Matched on target and spec, so two controls opening the same target each find their own.
   */
  const originBoxOf = (edge: CanvasEdge): Box | undefined => {
    if (!edge.origin) return undefined;
    const node = at.get(edge.from);
    const shot = captured?.(edge.from);
    const measured = shot?.origins?.find(
      (one) => one.to === edge.to && one.origin === edge.origin,
    );
    if (!node || !shot || !measured || shot.w <= 0) return undefined;
    /**
     * Clamped into the frame, and dropped when it does not intersect it, so a ring never floats beside its frame
     * (an older manifest can still carry an out-of-picture rectangle). A dropped ring keeps the ordinary anchor.
     */
    const scale = node.w / shot.w;
    const box = {
      x: node.x + measured.x * scale,
      y: node.y + measured.y * scale,
      w: measured.w * scale,
      h: measured.h * scale,
    };
    if (
      box.x >= node.x + node.w ||
      box.y >= node.y + node.h ||
      box.x + box.w <= node.x ||
      box.y + box.h <= node.y
    )
      return undefined;
    box.x = Math.max(box.x, node.x);
    box.y = Math.max(box.y, node.y);
    box.w = Math.min(box.w, node.x + node.w - box.x);
    box.h = Math.min(box.h, node.y + node.h - box.y);
    return box;
  };
  /* Edges sharing a pair are spread apart, since drawn on top of each other one would hide the other. */
  const pairIndex = new Map<string, number>();
  const pairCount = new Map<string, number>();
  for (const edge of flow.edges) {
    const key = `${edge.from}->${edge.to}`;
    pairCount.set(key, (pairCount.get(key) ?? 0) + 1);
  }

  const out: LaidOutEdge[] = [];
  /* One candidate list per edge, in `out` order: every spot a label may sit, all of them on the edge's
     own path. First entry is the preferred midpoint; the rest walk outward either side of it. */
  const labelTracks: Array<{
    main: Array<[number, number]>;
    origin?: Array<[number, number]>;
  }> = [];
  /** A curve straight across the gap, and the spots on it where its label may sit (the middle first). */
  const curve = (x1: number, y1: number, x2: number, y2: number) => {
    const reach = Math.max(120, (x2 - x1) * 0.5);
    const [c1x, c2x] = [x1 + reach, x2 - reach];
    const at = (t: number): [number, number] => {
      const u = 1 - t;
      return [
        u * u * u * x1 + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * x2,
        u * u * u * y1 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y2,
      ];
    };
    return {
      d: `M ${x1} ${y1} C ${c1x} ${y1}, ${c2x} ${y2}, ${x2} ${y2}`,
      track: [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74, 0.18, 0.82].map(at),
    };
  };
  /** The long way: down, along the lane, up into the target; its label spots sit on the lane. */
  const BEND = 90;
  const lane = (x1: number, y1: number, x2: number, y2: number, laneY: number) => {
    const lo = Math.min(x1, x2) + BEND + 60;
    const hi = Math.max(x1, x2) - BEND - 60;
    const mid = (x1 + x2) / 2;
    return {
      d:
        `M ${x1} ${y1} C ${x1} ${y1 + BEND}, ${x1} ${laneY - BEND}, ${x1 + Math.sign(x2 - x1) * BEND} ${laneY} ` +
        `L ${x2 - Math.sign(x2 - x1) * BEND} ${laneY} ` +
        `C ${x2} ${laneY}, ${x2} ${laneY - BEND}, ${x2} ${y2}`,
      track: [0, 260, -260, 520, -520, 780, -780, 1040, -1040]
        .map((step) => Math.min(Math.max(mid + step, lo), hi))
        .filter((x, index, all) => all.indexOf(x) === index)
        .map((x) => [x, laneY] as [number, number]),
    };
  };
  /* How far the deepest bypass reaches, so the group's box ends under it rather than under a guess. */
  let deepest = 0;
  const laneAtDepth = new Map<number, number>();

  for (const edge of flow.edges) {
    const from = at.get(edge.from);
    const to = at.get(edge.to);
    if (!from || !to) {
      problems.push(
        `${flow.id}: edge ${edge.from} → ${edge.to} names a screen this flow does not have`,
      );
      continue;
    }
    const key = `${edge.from}->${edge.to}`;
    const index = pairIndex.get(key) ?? 0;
    pairIndex.set(key, index + 1);
    const count = pairCount.get(key) ?? 1;
    /* Centred spread: one edge sits on the line, two straddle it, three put one on it. */
    const offset = (index - (count - 1) / 2) * PARALLEL_SPREAD;

    const straight = to.rank - from.rank === 1;

    /* The highlight, when this edge declares an origin the capture measured. */
    const originBox = originBoxOf(edge);

    /* With a measured origin the path also gets a variant that starts at the ring's border (straight: its right
       edge; the long way: its bottom), drawn while the highlights mode is on. */
    let main;
    let fromOrigin;
    if (straight) {
      const x2 = to.x;
      const y2 = to.y + to.h / 2 + offset;
      main = curve(from.x + from.w, from.y + from.h / 2 + offset, x2, y2);
      if (originBox) fromOrigin = curve(originBox.x + originBox.w, originBox.y + originBox.h / 2, x2, y2);
    } else {
      /* A lane of its own, as shallow as the bypass allows: it only has to clear the columns it spans. One lane per
         bypass at the same depth, so two cannot sit on top of each other. */
      const lowRank = Math.min(from.rank, to.rank);
      const highRank = Math.max(from.rank, to.rank);
      const spanBottom = Math.max(
        ...nodes
          .filter((node) => node.rank >= lowRank && node.rank <= highRank)
          .map((node) => node.y + node.h),
      );
      const atDepth = laneAtDepth.get(spanBottom) ?? 0;
      laneAtDepth.set(spanBottom, atDepth + 1);
      const laneY = spanBottom + LANE_OFFSET + atDepth * LANE_PITCH;
      deepest = Math.max(deepest, laneY);
      const x2 = to.x + to.w / 2 + offset;
      const y2 = to.y + to.h;
      main = lane(from.x + from.w / 2 + offset, from.y + from.h, x2, y2, laneY);
      if (originBox) fromOrigin = lane(originBox.x + originBox.w / 2, originBox.y + originBox.h, x2, y2, laneY);
    }
    const [mx, my] = main.track[0];
    out.push({
      ...edge,
      d: main.d,
      mx,
      my,
      longWay: !straight,
      ...(originBox ? { originBox, dOrigin: fromOrigin?.d } : {}),
    });
    labelTracks.push({ main: main.track, origin: fromOrigin?.track });
  }
  /**
   * No two label pills overlap, and a pill never leaves its line: it slides along its own path to the first clear
   * spot. Resolved once for the resting canvas (mx, my) and once for the highlights mode (mxOrigin, myOrigin), whose
   * paths differ. Sizes are estimated, since nothing is drawn yet.
   */
  const LABEL_CHAR_W = 15;
  const LABEL_H = 46;
  const resolve = (
    positionOf: (index: number) => Array<[number, number]>,
    write: (edge: LaidOutEdge, x: number, y: number) => void,
  ) => {
    const placed: Box[] = [];
    out.forEach((edge, index) => {
      if (!edge.label) return;
      const w = edge.label.length * LABEL_CHAR_W + 28;
      const rectAt = (x: number, y: number): Box => ({
        x: x - w / 2,
        y: y - LABEL_H / 2,
        w,
        h: LABEL_H,
      });
      const collides = (rect: Box) =>
        placed.some(
          (other) =>
            rect.x < other.x + other.w &&
            rect.x + rect.w > other.x &&
            rect.y < other.y + other.h &&
            rect.y + rect.h > other.y,
        );
      const candidates = positionOf(index);
      let pick = candidates[0];
      for (const candidate of candidates) {
        if (!collides(rectAt(candidate[0], candidate[1]))) {
          pick = candidate;
          break;
        }
      }
      write(edge, pick[0], pick[1]);
      placed.push(rectAt(pick[0], pick[1]));
    });
  };
  resolve(
    (index) => labelTracks[index]?.main ?? [[out[index].mx, out[index].my]],
    (edge, x, y) => {
      edge.mx = x;
      edge.my = y;
    },
  );
  resolve(
    (index) => {
      const track = labelTracks[index];
      if (!track) return [[out[index].mx, out[index].my]];
      return track.origin ?? track.main;
    },
    (edge, x, y) => {
      edge.mxOrigin = x;
      edge.myOrigin = y;
    },
  );

  return { edges: out, deepest };
}

/* --------------------------------------------------------------------- views */

function boxOf(
  nodes: LaidOutNode[],
  originY: number,
  deepestLane = 0,
  title = "",
): Box {
  if (nodes.length === 0) return { x: 0, y: originY, w: 0, h: TITLE_SPACE };
  const left = Math.min(...nodes.map((node) => node.x));
  const right = Math.max(...nodes.map((node) => node.x + node.w));
  const bottom = Math.max(...nodes.map((node) => node.y + node.h));
  /* The foot line under the bottom row belongs to the group, and so does the deepest bypass lane below it. */
  const foot = Math.max(bottom + FOOT_SPACE, deepestLane + LANE_PITCH);
  return {
    x: left,
    y: originY,
    w: atLeastTitleWide(right - left, title),
    h: foot - originY,
  };
}

function totalBox(groups: LaidOutGroup[]): Box {
  if (groups.length === 0) return { x: 0, y: 0, w: 1000, h: 1000 };
  const x = Math.min(...groups.map((group) => group.box.x));
  const y = Math.min(...groups.map((group) => group.box.y));
  const right = Math.max(...groups.map((group) => group.box.x + group.box.w));
  const bottom = Math.max(...groups.map((group) => group.box.y + group.box.h));
  return { x, y, w: right - x, h: bottom - y };
}

/**
 * The flow view: every journey as its own diagram, stacked down the canvas with room between them, a page's journeys too.
 *
 * Only journeys are drawn (`isJourney`): a set to compare, a flow with no edges and today's frames kept as a before are not.
 * `declared` is the whole declaration when `declaration` is a part of it (one device's frames, the frames whose capture
 * passed): whether a flow is a journey is read from the whole, so a journey whose part on one device holds none of its
 * edges is still drawn there.
 */
export function layoutFlows(
  declaration: CanvasDeclaration,
  captured?: CapturedSizes,
  declared: CanvasDeclaration = declaration,
): Layout {
  const problems: string[] = [];
  const groups: LaidOutGroup[] = [];
  let originY = 0;
  const journeys = new Set(declared.flows.filter(isJourney).map((flow) => flow.id));

  for (const flow of declaration.flows) {
    if (!journeys.has(flow.id)) continue;
    const ids = new Set(flow.screens.map((screen) => screen.id));
    const forward = forwardEdges(flow, ids);
    const rank = rankNodes(flow, forward);
    const row = rowNodes(flow, forward, rank);
    /* No captions in a flow, so no room is kept for them: the arrows do the explaining. */
    const nodes = placeNodes(
      flow,
      declaration,
      captured,
      rank,
      row,
      originY,
      0,
    );
    const routed = routeEdges(flow, nodes, problems, captured);
    const edges = routed.edges;
    const box = boxOf(nodes, originY, routed.deepest, flow.title);
    groups.push({
      id: flow.id,
      title: flow.title,
      nodes,
      edges,
      box,
    });
    originY = box.y + box.h + FLOW_GAP;
  }

  return { groups, box: totalBox(groups), problems };
}

/**
 * The order Grouped Screens draws its sections in. `present` is the kinds that hold frames, in the order their first frame
 * is met; `declared` is the canvas's `kinds`.
 *
 * Declared kinds come in their declared order, then any undeclared kind in the order it is first met. A kind named
 * "<Page>: <part>" is a part of the section named "<Page>" (the longest such name among the present kinds), and is drawn
 * directly after it, after the page's earlier parts. Without this, the order would follow the order frames are declared in:
 * an explorer's flow first and hand-written parts after other pages pull a page's parts far from the page, and each device,
 * holding its own frames only, would draw another order.
 */
export function kindOrder(present: string[], declared?: { id: string }[]): string[] {
  const rank = new Map((declared ?? []).map((one, index) => [one.id, index]));
  const base = [...new Set(present)].sort((a, b) => (rank.get(a) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b) ?? Number.MAX_SAFE_INTEGER));
  const here = new Set(base);
  const pageOf = (kind: string): string | null => {
    for (let at = kind.lastIndexOf(": "); at > 0; at = kind.lastIndexOf(": ", at - 1)) {
      const page = kind.slice(0, at);
      if (here.has(page)) return page;
    }
    return null;
  };
  const parts = new Map<string, string[]>();
  for (const kind of base) {
    const page = pageOf(kind);
    if (page) parts.set(page, [...(parts.get(page) ?? []), kind]);
  }
  const out: string[] = [];
  const add = (kind: string) => {
    out.push(kind);
    for (const part of parts.get(kind) ?? []) add(part);
  };
  for (const kind of base) if (!pageOf(kind)) add(kind);
  return out;
}

/** A frame's place among the versions of one state: the device switch's order, and on a phone the regular, folded, unfolded. */
const SLOT_OF_DEVICE: Record<string, number> = { desktop: 0, tablet: 1, phone: 2 };
const SLOT_OF_FOLD: Record<string, number> = { folded: 1, unfolded: 2 };
const slotOf = (screen: CanvasScreen) => (SLOT_OF_DEVICE[screen.device ?? "desktop"] ?? 0) * 3 + (SLOT_OF_FOLD[screen.fold ?? ""] ?? 0);
/** An id without its device or fold ending (`home--phone`, `home-tablet`, `home-folded`), the explorer's and the usual hand-written way. */
const stemOf = (id: string) => id.replace(/(?:-{1,2}(?:desktop|tablet|phone|folded|unfolded))+$/, "");
/** A name without its fold ending ("Library, Unfolded"), as a fold frame says it. */
const nameOf = (screen: CanvasScreen) => {
  const name = String(screen.label ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  return screen.fold ? name.replace(/,\s*(un)?folded$/, "") : name;
};
const pathOf = (route?: string) => String(route ?? "").split(/[?#]/)[0].replace(/\/+$/, "") || "/";
/** A route with its query in any order. */
const routeOf = (route?: string) => {
  const [rest, hash = ""] = String(route ?? "").split("#");
  const [path, search = ""] = rest.split("?");
  return JSON.stringify([path.replace(/\/+$/, "") || "/", search.split("&").filter(Boolean).sort(), hash]);
};

/**
 * Two frames on different devices or folds that show one state, from what they declare: a `twin` (either side); the same id but
 * for its device or fold ending; the same name but for its fold ending on the same page path with the same pin (`state`); or the
 * same page (route, query in any order) and pin reached by the same steps.
 */
function versionsOfOneState(a: CanvasScreen, b: CanvasScreen): boolean {
  if (slotOf(a) === slotOf(b)) return false;
  if (a.twin === b.id || b.twin === a.id) return true;
  if (stemOf(a.id) === stemOf(b.id)) return true;
  if ((a.state ?? "") !== (b.state ?? "")) return false;
  if (nameOf(a) && nameOf(a) === nameOf(b) && pathOf(a.route) === pathOf(b.route)) return true;
  return Boolean(a.route) && routeOf(a.route) === routeOf(b.route) && JSON.stringify(a.steps ?? []) === JSON.stringify(b.steps ?? []);
}

/**
 * A section's frames with the versions of each state next to each other, in one fixed order (`slotOf`), whatever order the
 * declaration lists them in. A state takes the place of its first declared version; a frame that is no state's version stays
 * where it was declared. Without this a section reads folded then unfolded, the next one the other way, and a regular phone's
 * frame lands in the middle.
 */
export function versionOrder<T>(items: T[], screenOf: (item: T) => CanvasScreen): T[] {
  const parent = items.map((_, index) => index);
  const root = (index: number): number => (parent[index] === index ? index : (parent[index] = root(parent[index])));
  for (let a = 0; a < items.length; a += 1)
    for (let b = a + 1; b < items.length; b += 1)
      if (versionsOfOneState(screenOf(items[a]), screenOf(items[b]))) parent[root(b)] = root(a);
  const members = new Map<number, number[]>();
  items.forEach((_, index) => members.set(root(index), [...(members.get(root(index)) ?? []), index]));
  const out: T[] = [];
  const placed = new Set<number>();
  items.forEach((_, index) => {
    const group = root(index);
    if (placed.has(group)) return;
    placed.add(group);
    const ranked = [...(members.get(group) ?? [])].sort((x, y) => slotOf(screenOf(items[x])) - slotOf(screenOf(items[y])) || x - y);
    for (const at of ranked) out.push(items[at]);
  });
  return out;
}

/**
 * A section's frames in the order their `stateRank` declares, lower first; ties and frames without one keep their declared
 * order. A section where no frame declares one is returned as it is.
 */
export function stateOrder<T>(items: T[], screenOf: (item: T) => CanvasScreen): T[] {
  if (!items.some((item) => typeof screenOf(item).stateRank === "number")) return items;
  const rankOf = (item: T) => screenOf(item).stateRank ?? 0;
  return items.map((item, index) => ({ item, index })).sort((a, b) => rankOf(a.item) - rankOf(b.item) || a.index - b.index).map((one) => one.item);
}

/**
 * Where a section's screen leads to another canvas: the boundary card (`explainKind: "canvas:<slug>"`) its journey ends on in
 * User Flows, drawn again at the end of that section in Grouped Screens, once per section and canvas. A press from a frame
 * shown again (`repeats`) counts for the section it is drawn in. Each card keeps its own screen, so it looks and opens exactly
 * as in the flow; its group is told apart by section, since one card can end several sections.
 */
function boundaryEnds(declaration: CanvasDeclaration, sections: Set<string>): Map<string, Array<{ screen: CanvasScreen; flow: CanvasFlow }>> {
  const ends = new Map<string, Array<{ screen: CanvasScreen; flow: CanvasFlow }>>();
  const placed = new Set<string>();
  for (const flow of declaration.flows) {
    if (flow.reference) continue;
    const byId = new Map(flow.screens.map((screen) => [screen.id, screen]));
    for (const edge of flow.edges) {
      const card = byId.get(edge.to);
      const from = byId.get(edge.from);
      if (!card?.explain || !(card.explainKind ?? "").startsWith("canvas:") || !from || from.explain) continue;
      const kind = from.kind ?? "Other";
      const key = `${kind}\n${card.explainKind}`;
      if (!sections.has(kind) || placed.has(key)) continue;
      placed.add(key);
      ends.set(kind, [...(ends.get(kind) ?? []), { screen: card, flow: { ...flow, id: `${flow.id}|${kind}` } }]);
    }
  }
  return ends;
}

/**
 * The by-kind view: the same frames regrouped by what they are, one row per kind, no edges. Side by side,
 * near-identical states show the inconsistencies that flow order scatters.
 */
export function layoutKinds(
  declaration: CanvasDeclaration,
  captured?: CapturedSizes,
): Layout {
  const byKind = new Map<
    string,
    Array<{ screen: CanvasScreen; flow: CanvasFlow }>
  >();
  for (const flow of declaration.flows) {
    if (flow.reference) continue;
    for (const screen of flow.screens) {
      /* An edge case belongs to its journey, not to a shelf of peers. See `flowOnly` in types.ts. */
      if (screen.flowOnly) continue;
      /* An explanation panel narrates a step in a journey; there is nothing to compare it with. */
      if (screen.explain) continue;
      const kind = screen.kind ?? "Other";
      byKind.set(kind, [...(byKind.get(kind) ?? []), { screen, flow }]);
    }
  }

  /* The sections in `kindOrder`'s order, each in its declared state order (`stateOrder`), then the boundary cards of the
     canvases its screens lead to (`boundaryEnds`). A kind needs two screens: `check-canvas.mjs` fails a kind of one unless it
     is claimed `soloKind`. */
  const ends = boundaryEnds(declaration, new Set(byKind.keys()));
  const ordered = kindOrder([...byKind.keys()], declaration.kinds).map(
    (kind) => [kind, [...versionOrder(stateOrder(byKind.get(kind) ?? [], (item) => item.screen), (item) => item.screen), ...(ends.get(kind) ?? [])]] as const,
  );

  const groups: LaidOutGroup[] = [];
  let originY = 0;
  for (const [kind, items] of ordered) {
    let x = 0;
    const top = originY + TITLE_SPACE + CAPTION_SPACE;
    let tallest = 0;
    const nodes: LaidOutNode[] = items.map(({ screen, flow }, index) => {
      const size = frameSize(screen, declaration, captured);
      const node: LaidOutNode = {
        screen,
        group: { id: flow.id, title: flow.title },
        x,
        y: top,
        w: size.w,
        h: size.h,
        rank: index,
        ...(typeof screen.redesigns === "string" ? { today: screen.redesigns } : {}),
        ...(screen.explain ? { explain: true } : {}),
      };
      x += Math.max(size.w, chromeWidth(screen, declaration, captured)) + KIND_GAP;
      tallest = Math.max(tallest, size.h);
      return node;
    });
    groups.push({
      id: `kind-${kind}`,
      title: kind,
      nodes,
      edges: [],
      box: {
        x: 0,
        y: originY,
        w: atLeastTitleWide(Math.max(0, x - KIND_GAP), kind),
        h: top + tallest + FOOT_SPACE - originY,
      },
    });
    originY = top + tallest + FOOT_SPACE + FLOW_GAP;
  }

  return { groups, box: totalBox(groups), problems: [] };
}

/** The heading of the section that holds the real screens shown around options drawn by option. */
const CONTEXT_TITLE = "The app as it is";

/**
 * The questions drawn by option: those whose frames name their option (`CanvasScreen.byOption`) and share an option with
 * another question, each set in declaration order and keyed by its every panel. A question is a panel's `question`, else the
 * panel itself, so a question drawn in several panels (its states in groups) is one question here.
 */
function optionSets(explorations: CanvasExploration[]): Map<CanvasExploration, CanvasExploration[]> {
  const questionOf = (one: CanvasExploration) => one.question ?? one.id;
  const parent = new Map<string, string>();
  const root = (id: string): string => {
    let at = id;
    while (parent.get(at) !== at) at = parent.get(at) as string;
    return at;
  };
  const holder = new Map<string, string>();
  for (const one of explorations)
    for (const screen of one.screens) {
      if (!screen.byOption) continue;
      const question = questionOf(one);
      if (!parent.has(question)) parent.set(question, question);
      const other = holder.get(screen.byOption.id);
      if (other === undefined) holder.set(screen.byOption.id, question);
      else if (root(other) !== root(question)) parent.set(root(question), root(other));
    }
  const sets = new Map<string, CanvasExploration[]>();
  for (const one of explorations)
    if (parent.has(questionOf(one))) sets.set(root(questionOf(one)), [...(sets.get(root(questionOf(one))) ?? []), one]);
  const bySet = new Map<CanvasExploration, CanvasExploration[]>();
  for (const set of sets.values())
    if (new Set(set.map(questionOf)).size > 1) for (const one of set) bySet.set(one, set);
  return bySet;
}

/**
 * The exploration view: one titled panel per question, options at full size side by side, or one row per option
 * when an option is several screens. No edges: options are alternatives, and an arrow would say one leads to
 * another. Each round is its own entry, so panels stack in declaration order and earlier rounds stay visible.
 * Options that each span several key screens (`CanvasScreen.byOption`) are drawn by option instead: one section per
 * option, its screens in question order.
 */
export function layoutExplorations(
  declaration: CanvasDeclaration,
  captured?: CapturedSizes,
): Layout {
  const groups: LaidOutGroup[] = [];
  const problems: string[] = [];
  let originY = 0;
  const byOptionSets = optionSets(declaration.explorations ?? []);

  /**
   * Options that each span several key screens: one section per option, stacked, each holding that option's screens in
   * question order, left to right, so a reviewer sees the whole option at once. A new take of an option (`byOption.from`) is a
   * second row in that option's section, never a section of its own. The real screens shown around the options (`context`)
   * lead in a section of their own. Every frame keeps the first question's panel as its group, so the verdict buttons count
   * the rows across the sections, and only a row's first frame is numbered and carries the verdict.
   */
  const layoutByOption = (set: CanvasExploration[], startY: number) => {
    let y = startY;
    const home = { id: set[0].id, title: set[0].title };
    const screens = set.flatMap((one) => one.screens);
    const ids = [...new Set(screens.flatMap((screen) => (screen.byOption ? [screen.byOption.id] : [])))];
    const fromOf = new Map(screens.flatMap((screen) => (screen.byOption?.from ? [[screen.byOption.id, screen.byOption.from] as const] : [])));
    /* The option a row belongs under: its take's chain followed to an option still drawn, else itself. */
    const sectionOf = (id: string) => {
      let at = id;
      const seen = new Set([at]);
      for (let next = fromOf.get(at); next !== undefined && ids.includes(next) && !seen.has(next); next = fromOf.get(at)) {
        at = next;
        seen.add(at);
      }
      return at;
    };
    const heads = ids.filter((id) => sectionOf(id) === id);
    /* Rows are numbered only when there is a choice. With takes, a number names a row, so the headings carry none. */
    const numbered = ids.length > 1;
    const titledByNumber = numbered && heads.length === ids.length;
    let number = 0;
    const context = screens.filter((screen) => screen.context);
    /* Each frame's question and its state group: a question's panels are its state groups, in the map's order. */
    const questionOf = (one: CanvasExploration) => one.question ?? one.id;
    const placeOf = new Map<CanvasScreen, { question: string; group: number }>();
    for (const one of set) {
      const group = set.filter((other) => questionOf(other) === questionOf(one)).indexOf(one);
      for (const screen of one.screens) placeOf.set(screen, { question: questionOf(one), group });
    }
    const folds = screens.some((screen) => screen.fold);
    /**
     * An option's frames as the lines it is drawn in: one line per state group, in the map's group order. On a foldable (frames
     * with a `fold`), each state's frames of the questions sit side by side, in question order (the unfolded page, then the folded
     * one); otherwise a line keeps question order. Without groups or folds, one line exactly as declared.
     */
    const linesOf = (frames: CanvasScreen[]): CanvasScreen[][] => {
      const groups = [...new Set(frames.map((screen) => placeOf.get(screen)?.group ?? 0))].sort((a, b) => a - b);
      return groups.map((group) => {
        const line = frames.filter((screen) => (placeOf.get(screen)?.group ?? 0) === group);
        if (!folds) return line;
        const questions = [...new Set(line.map((screen) => placeOf.get(screen)?.question))];
        const byQuestion = questions.map((question) => line.filter((screen) => placeOf.get(screen)?.question === question));
        const longest = Math.max(...byQuestion.map((one) => one.length));
        return Array.from({ length: longest }, (_, at) => byQuestion.flatMap((one) => (one[at] ? [one[at]] : []))).flat();
      });
    };
    const sections = [
      ...(context.length > 0 ? [{ id: `${set[0].id}--context`, title: CONTEXT_TITLE, rows: [context] }] : []),
      ...heads.map((head, index) => {
        const label = screens.find((screen) => screen.byOption?.id === head)?.byOption?.label ?? head;
        const rows = ids.filter((id) => sectionOf(id) === head).map((id) => screens.filter((screen) => screen.byOption?.id === id));
        return { id: `${set[0].id}--${head}`, title: titledByNumber ? `${index + 1}. ${label}` : label, rows };
      }),
    ];
    const captionSpace = CAPTION_SPACE + (numbered && screens.some((screen) => screen.device === "phone") ? PHONE_VERDICT_LINE + PHONE_NAME_SECOND_LINE : 0);
    for (const section of sections) {
      const top = y + TITLE_SPACE + captionSpace;
      let rowY = top;
      let sectionW = 0;
      const nodes: LaidOutNode[] = [];
      for (const row of section.rows) {
        const rowNumber = numbered && !row[0].context ? ++number : undefined;
        /* One option (or take) is one number and one verdict, on its first frame, whatever lines its state groups take. */
        (row[0].context ? [row] : linesOf(row)).forEach((line, lineIndex) => {
          let x = 0;
          let rowH = 0;
          /* Each frame's reference pictures stand above its caption, so a line drops by its tallest block. */
          const blocks = line.map((screen) => referenceBlock(screen, declaration.frameScale, frameSize(screen, declaration, captured).w));
          const room = Math.max(0, ...blocks.map((block) => block.h));
          /* The line's frames follow at the frame gap, never pushed right by pictures above them; a frame's pictures start at the
             frame, or past the pictures before them, at the pictures' gap, where those reach further. */
          let picturesEnd = Number.NEGATIVE_INFINITY;
          line.forEach((screen, step) => {
            const size = frameSize(screen, declaration, captured);
            const first = lineIndex === 0 && step === 0;
            const block = blocks[step];
            const shift = block.tiles.length ? Math.max(0, picturesEnd + REFERENCE_GAP - x) : 0;
            const caption = screen.byOption ? withoutHeading(screen.label, screen.byOption.label) : screen.label;
            nodes.push({
              screen,
              group: home,
              x,
              y: rowY + room,
              w: size.w,
              h: size.h,
              rank: step,
              option: first && !screen.context ? rowNumber : undefined,
              supporting: !first || screen.context || undefined,
              today: screen.redesigns ?? undefined,
              ...(block.tiles.length ? { references: block.tiles.map((tile) => ({ ...tile, x: tile.x + shift, y: tile.y - captionSpace - room })) } : {}),
              ...(caption !== screen.label ? { caption } : {}),
            });
            if (block.tiles.length) picturesEnd = x + shift + block.w;
            x += Math.max(size.w, chromeWidth(screen, declaration, captured)) + remarkRoom(screen, size.w, size.h) + KIND_GAP;
            rowH = Math.max(rowH, size.h);
          });
          sectionW = Math.max(sectionW, x - KIND_GAP, picturesEnd);
          rowY += room + rowH + FOOT_SPACE + captionSpace;
        });
      }
      const bottom = rowY - captionSpace;
      groups.push({
        id: `explore-${section.id}`,
        title: section.title,
        nodes,
        edges: [],
        box: { x: 0, y, w: atLeastTitleWide(Math.max(0, sectionW), section.title), h: bottom - y },
      });
      y = bottom + FLOW_GAP;
    }
    return y;
  };

  for (const exploration of declaration.explorations ?? []) {
    /**
     * Two shapes, picked by the options' screen count. One screen each: one row, options side by side. More: one row
     * per option, its steps (`CanvasScreen.under`) left to right, so options compare down and a journey reads across.
     */
    const mains = exploration.screens.filter((screen) => !screen.under);
    /* The options themselves: the real screens shown around them (`context`) are rows too, with no number. */
    const options = mains.filter((screen) => !screen.context);
    const stepsOf = (id: string) => exploration.screens.filter((screen) => screen.under === id);
    for (const screen of exploration.screens)
      if (screen.under && !options.some((main) => main.id === screen.under))
        problems.push(
          `exploration ${exploration.id}: "${screen.id}" sits under "${screen.under}", which is not an option in it`,
        );

    /**
     * `original` names today's design, a screen the permanent views already draw: what every option's switch flips
     * to when the option declares nothing closer (`redesigns`), and what the oracle compares against. Only a question
     * that compares with today's design has one; the checks below hold only then.
     */
    const compares =
      Boolean(exploration.original) || exploration.screens.some((screen) => typeof screen.redesigns === "string");
    const originalScreen = exploration.original
      ? declaration.flows
          .flatMap((flow) => flow.screens)
          .find((screen) => screen.id === exploration.original)
      : undefined;
    if (exploration.original && !originalScreen)
      problems.push(
        `exploration ${exploration.id}: original "${exploration.original}" is not a screen the flows declare`,
      );
    /* A pages exploration walks several pages: each frame names its own original (`redesigns`) or none. */
    if (compares && !exploration.original && !exploration.pages)
      problems.push(
        `exploration ${exploration.id}: no original, and every option's switch shows the original design from it`,
      );
    /**
     * `redesigns` points an option's switch at the dialog or tab it redesigns rather than the whole page; like
     * `original`, it must be a screen the permanent views draw.
     */
    const permanentIds = new Set(
      declaration.flows.flatMap((flow) => flow.screens).map((screen) => screen.id),
    );
    for (const screen of compares ? exploration.screens.filter((one) => !one.context) : []) {
      if (screen.redesigns === undefined)
        problems.push(
          `exploration ${exploration.id}: "${screen.id}" does not say what it redesigns: name the original screen of the same state, or null when nothing like it exists in the original app`,
        );
      else if (screen.redesigns !== null && !permanentIds.has(screen.redesigns))
        problems.push(
          `exploration ${exploration.id}: "${screen.id}" redesigns "${screen.redesigns}", which is not a screen the flows declare`,
        );
    }
    /* No fallback to the panel's page, which would put the same picture under every frame. */
    const todayOf = (screen: CanvasScreen) => screen.redesigns ?? undefined;

    /* Questions that share their options are drawn together, by option, where the first of them stands. */
    const shared = byOptionSets.get(exploration);
    if (shared) {
      if (shared[0] === exploration) originY = layoutByOption(shared, originY);
      continue;
    }

    /* A phone frame's verdicts take a line of their own under its name, drawn when the panel has options to choose between. */
    const captionSpace =
      CAPTION_SPACE +
      (!exploration.pages && options.length > 1 && exploration.screens.some((screen) => screen.device === "phone")
        ? PHONE_VERDICT_LINE + PHONE_NAME_SECOND_LINE
        : 0);
    /* Today's design is never a frame of its own here: every option's switch already shows it. */
    const rows = mains.map((main) => [main, ...stepsOf(main.id)]);
    const multiScreen = rows.some((row) => row.length > 1);
    /* One row of options: each option's reference pictures stand above its caption, so the row drops by the tallest block. */
    const rowRoom = multiScreen ? 0 : Math.max(0, ...rows.map((row) => referenceBlock(row[0], declaration.frameScale, frameSize(row[0], declaration, captured).w).h));
    const top = originY + TITLE_SPACE + captionSpace + rowRoom;
    const nodes: LaidOutNode[] = [];
    let optionNumber = 0;
    /* Options are numbered only when there is a choice: a panel of pages, or of one option, numbers nothing. */
    const numbered = !exploration.pages && options.length > 1;
    let panelW = 0;
    let panelH = 0;

    if (!multiScreen) {
      let x = 0;
      rows.forEach((rowScreens, index) => {
        const screen = rowScreens[0];
        const size = frameSize(screen, declaration, captured);
        const block = referenceBlock(screen, declaration.frameScale, size.w);
        nodes.push({
          screen,
          group: { id: exploration.id, title: exploration.title },
          x,
          y: top,
          w: size.w,
          h: size.h,
          rank: index,
          option: numbered && !screen.context ? ++optionNumber : undefined,
          supporting: screen.context || undefined,
          today: todayOf(screen),
          ...(block.tiles.length ? { references: block.tiles.map((tile) => ({ ...tile, y: tile.y - captionSpace - rowRoom })) } : {}),
        });
        x += Math.max(Math.max(size.w, chromeWidth(screen, declaration, captured)) + remarkRoom(screen, size.w, size.h), block.w) + KIND_GAP;
        panelH = Math.max(panelH, size.h);
      });
      panelW = Math.max(0, x - KIND_GAP);
    } else {
      /* Rows shape: one row per option in step order. The real screens around the options (`context`) read in flow order on the
         first row: the ones before the options lead it, every option row starts after them, and the ones after end it. */
      const firstOption = rows.findIndex((row) => !row[0].context);
      const lastOption = rows.length - 1 - [...rows].reverse().findIndex((row) => !row[0].context);
      const lead = firstOption < 0 ? [] : rows.slice(0, firstOption).map((row) => row[0]);
      const tail = firstOption < 0 ? [] : rows.slice(lastOption + 1).map((row) => row[0]);
      const columnOf = (screen: CanvasScreen) => {
        const size = frameSize(screen, declaration, captured);
        return Math.max(size.w, chromeWidth(screen, declaration, captured)) + remarkRoom(screen, size.w, size.h) + KIND_GAP;
      };
      const indent = lead.reduce((sum, screen) => sum + columnOf(screen), 0);
      if (firstOption >= 0) {
        rows.splice(lastOption + 1);
        rows.splice(0, firstOption);
        rows[0] = [...lead, ...rows[0], ...tail];
      }
      let y = top;
      rows.forEach((rowScreens, rowIndex) => {
        let x = rowIndex === 0 ? 0 : indent;
        let rowH = 0;
        const number = numbered ? ++optionNumber : undefined;
        /* On the first row the option starts after the screens that lead it. */
        const start = rowIndex === 0 ? lead.length : 0;
        const placed: LaidOutNode[] = [];
        /* The option's reference pictures stand above its first frame's caption, so the row drops by their block. */
        const block =
          rowScreens[start] && !rowScreens[start].context
            ? referenceBlock(rowScreens[start], declaration.frameScale, frameSize(rowScreens[start], declaration, captured).w)
            : referenceBlock({}, 1);
        /* The pictures stand in a band of their own above the whole row, so they never move the option's later frames: those
           follow at the frame gap, and only the section's width makes room for pictures that reach past them. */
        let picturesEnd = 0;
        rowScreens.forEach((screen, step) => {
          const size = frameSize(screen, declaration, captured);
          if (step === start) picturesEnd = x + block.w;
          /* The frame, its chrome, and its remarks' room (remarks-layout.ts). */
          const columnW = Math.max(size.w, chromeWidth(screen, declaration, captured)) + remarkRoom(screen, size.w, size.h);
          placed.push({
            screen,
            group: { id: exploration.id, title: exploration.title },
            x,
            y: y + block.h,
            w: size.w,
            h: size.h,
            rank: rowIndex,
            /* The number and the verdict live on the option's first frame only: the frames after it are the option's steps. */
            option: step === start && !screen.context ? number : undefined,
            supporting: step !== start || screen.context || undefined,
            today: todayOf(screen),
            ...(step === start && block.tiles.length ? { references: block.tiles.map((tile) => ({ ...tile, y: tile.y - captionSpace - block.h })) } : {}),
          });
          x += columnW + KIND_GAP;
          rowH = Math.max(rowH, size.h);
        });
        nodes.push(...placed);
        const rowBottom = y + block.h + rowH;
        panelW = Math.max(panelW, x - KIND_GAP, picturesEnd);
        y = rowBottom + FOOT_SPACE + captionSpace;
      });
      panelH = y - FOOT_SPACE - captionSpace - top;
    }

    groups.push({
      id: `explore-${exploration.id}`,
      /* The heading names the surface the exploration is about. */
      title: exploration.surface,
      nodes,
      edges: [],
      box: {
        x: 0,
        y: originY,
        /* The wider of the two: the frames inside, or the heading over them. */
        w: atLeastTitleWide(panelW, exploration.surface),
        h: top + panelH + FOOT_SPACE - originY,
      },
    });
    originY = top + panelH + FOOT_SPACE + FLOW_GAP;
  }

  return { groups, box: totalBox(groups), problems };
}
