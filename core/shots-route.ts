/**
 * design-canvas core: serving the captured screens, and telling the capture script what to capture.
 *
 * Dev only, 404 in production, like every other seam this tool has.
 *
 * Three answers on one route, because they are three views of the same thing:
 *
 *   ?screens=1   the declaration, resolved to real addresses and claims. The capture script reads this
 *                rather than parsing the declaration file, so the pictures can never be of a different set
 *                of screens than the canvas draws.
 *   ?id=<screen> the picture, with a long cache. Safe because the canvas asks for it with the shot's own
 *                content hash in the query, so a recapture is a different address.
 *   (nothing)    the manifest: what was captured, when, and what was proved about each one.
 *
 * Every one of them takes `?canvas=<slug>` as well, because a project can hold several canvases. The slug
 * namespaces the pictures on disk (`design-canvas/shots/<slug>/`), so two canvases cannot photograph over
 * each other's frames.
 *
 * The pictures live in `design-canvas/shots/`, beside the tool, so the whole thing is still one folder to
 * delete. They are never served from `public/`, which would put build output in the app's own static tree.
 *
 * The canvas's own server (`tool/serve.mjs`) passes a function that returns the declarations it last loaded, and the
 * project's folder; called with neither, it reads `<cwd>/design-canvas/` (the core's unit tests).
 */

import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

import { commentPaths, readCommentFile } from "./comment-file.mjs";
import { systemSetOf } from "./system-id.mjs";

import {
  allScreens,
  canvasHidden,
  type CanvasCommentFile,
  type CanvasDeclaration,
  type CanvasRegistry,
  type CanvasShotManifest,
  DEFAULT_DEVICE,
  screenUrl,
  viewportFor,
} from "./types";
import { guard } from "./comments-route";
import { PART_USES, SYSTEM_ID, type SystemManifest, type SystemNotePicture, type SystemPartUse } from "./system";
import { expandVariants } from "./variants";

/**
 * The folders this route reads, under one `design-canvas/` folder: the shots, one folder per canvas; other systems'
 * screenshots a canvas shows beside its frames (`evidence/`, one folder per canvas like the shots); and the design system
 * tab's pictures and manifest (`shots/_system/`: `_system` cannot be a canvas slug, so it never collides with one).
 */
const foldersOf = (canvasDir: string) => ({
  SHOTS: path.join(canvasDir, "shots"),
  EVIDENCE: path.join(canvasDir, "evidence"),
  SYSTEM_SHOTS: path.join(canvasDir, "shots", "_system"),
  /* The setup cleanup's items (components.mjs audit) and the copies it cut out of the screens. */
  CLEANUP_FILE: path.join(canvasDir, "generated", "cleanup.json"),
  CLEANUP_SHOTS: path.join(canvasDir, "shots", "_cleanup"),
});

/** A PNG's size from its header, or null for bytes that are not one. */
const pngSize = (bytes: Uint8Array) => {
  if (bytes.length < 24 || String.fromCharCode(...bytes.subarray(12, 16)) !== "IHDR") return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { w: view.getUint32(16), h: view.getUint32(20) };
};

/**
 * A held set with no picture left is drawn on its note's own saved picture: by set id, the newest note on its card, with that
 * note's picture (`comments/<slug>/<id>.png`, the card as it was with the note's outline) and its bytes. So a set is never drawn
 * as an empty card, and the reviewer can still read and approve the note that holds it.
 */
async function heldNotes(
  canvasDir: string,
  slug: string,
  manifest: SystemManifest,
): Promise<Map<string, { note: SystemNotePicture; bytes: Uint8Array }>> {
  const out = new Map<string, { note: SystemNotePicture; bytes: Uint8Array }>();
  const bare = manifest.sets.filter((set) => set.held && set.blocks.every((block) => Object.keys(block.cells ?? {}).length === 0));
  if (bare.length === 0) return out;
  const paths = commentPaths(canvasDir, slug);
  const comments = await readCommentFile(paths)
    .then((file) => file.comments)
    .catch(() => []);
  for (const set of bare) {
    const notes = comments
      .filter((one) => (!one.kind || one.kind === "note") && systemSetOf(one.screenId) === set.id && /^c\d+$/.test(one.id))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    for (const one of notes) {
      const bytes = await fs.readFile(path.join(paths.images, `${one.id}.png`)).catch(() => null);
      const size = bytes ? pngSize(bytes) : null;
      if (!bytes || !size) continue;
      const hash = createHash("sha1").update(bytes).digest("hex").slice(0, 12);
      out.set(set.id, { note: { id: one.id, ...size, hash }, bytes });
      break;
    }
  }
  return out;
}

/**
 * Where the route reads (`CommentsRouteOptions` says the same for the comments). `at` maps each file the route reads from the
 * canvas's pictures and their records to the file to read instead: the canvas server serves a reviewer's page the copy its last
 * passed round left (`tool/passed-state.mjs`). Unset, every file is read where it is.
 */
export type ShotsRouteOptions = {
  canvasDir?: () => string;
  hidden?: () => boolean;
  at?: (file: string) => string;
  /**
   * A canvas's review file as a person's page is served it, for the home page's answer: the canvas server holds what a round
   * under way wrote into it (queued screens, notes marked worked) until that round passes, as it does for the comments route.
   * Unset, the file is read as it is.
   */
  review?: (slug: string, file: CanvasCommentFile) => CanvasCommentFile;
};

/** Reads a file as `at` maps it. */
type At = (file: string) => string;
const AS_IS: At = (file) => file;

/* The capture address lives in types.ts, beside the Open button's, so the browser side can import it. */
export { screenUrl };

/**
 * One canvas or several, from the same argument.
 *
 * A single declaration is read as the canvas `main`, the shape a project's screen list had before canvases were
 * named, so an older screen list still loads.
 */
function registryOf(
  declarations: CanvasDeclaration | CanvasRegistry,
): CanvasRegistry {
  return "flows" in declarations
    ? { main: declarations as CanvasDeclaration }
    : (declarations as CanvasRegistry);
}

/**
 * Which canvas is being asked about. Named explicitly, or inferred when a project has only one — which keeps
 * every single-canvas URL and every existing script call working untouched. With several, a missing slug is
 * an error that lists them rather than a guess: guessing would serve one canvas's pictures under another
 * canvas's name, and the pictures all look plausible.
 */
function resolve(
  registry: CanvasRegistry,
  slug: string | null,
): { slug: string; declaration: CanvasDeclaration } | { error: string } {
  const names = Object.keys(registry);
  let chosen: string;
  if (!slug) {
    if (names.length !== 1)
      return {
        error: `This project has several canvases (${names.join(", ")}). Name one with ?canvas=<slug>.`,
      };
    chosen = names[0];
  } else {
    if (!registry[slug])
      return {
        error: `No canvas called "${slug}". This project has: ${names.join(", ")}.`,
      };
    chosen = slug;
  }
  /* Every consumer reads the expanded declaration: a screen that declares `variants` is one frame per variant from here on, so
     the screens this route serves (which the capture and the oracle read) are the frames the canvas draws. A declaration
     whose variants cannot expand is an error that says so, not a 500. */
  try {
    return { slug: chosen, declaration: expandVariants(registry[chosen]) };
  } catch (error) {
    return { error: String((error as Error).message) };
  }
}

/** What `?screens=1` serves for an optional screen field the declaration leaves out. */
const SCREEN_DEFAULTS = {
  kind: null,
  soloKind: false,
  variantOf: null,
  variant: null,
  sticky: null,
  marks: [],
  evidence: [],
  explain: null,
  expectSelector: null,
  steps: [],
  brokenImages: false,
  sparse: false,
  animated: false,
  loading: false,
  oneViewport: false,
  frozen: false,
  viewport: null,
  twin: null,
  repeats: null,
  source: [],
};

/** A claim field as a list: the capture treats both claim fields as lists. */
const toList = (value: string | string[] | undefined): string[] =>
  value ? (Array.isArray(value) ? value : [value]) : [];

type BriefShot = { screenId: string; w: number; h: number; hash: string; small?: boolean };
/* A canvas's manifest carries every frame's full record (hundreds of KB); the home page needs only sizes and versions. The
   short form is kept per manifest file and read again only when the file changes. */
const briefCache = new Map<string, { mtimeMs: number; size: number; shots: BriefShot[] }>();

async function briefShots(SHOTS: string, slug: string, at: At = AS_IS): Promise<BriefShot[]> {
  const file = at(path.join(SHOTS, slug, "manifest.json"));
  const stat = await fs.stat(file).catch(() => null);
  if (!stat) return [];
  const kept = briefCache.get(file);
  if (kept && kept.mtimeMs === stat.mtimeMs && kept.size === stat.size) return kept.shots;
  const full = await manifest(SHOTS, slug, at);
  const shots = (full?.shots ?? []).map((shot) => ({ screenId: shot.screenId, w: shot.w, h: shot.h, hash: shot.hash, ...(shot.small ? { small: true } : {}) }));
  briefCache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, shots });
  return shots;
}

/** A Claude session's listening record on a canvas (`rounds/<slug>/listening-<pid>.json`), as the mod and the waiter keep it. */
const LISTENING_RECORD = /^listening-(\d+)\.json$/;
/** A listener refreshes its record every second; one older than this belongs to a listener that no longer runs. */
const LISTENING_FRESH_MS = 5000;

/**
 * Whether a Claude session listens on any canvas of the project: a listening record refreshed within `LISTENING_FRESH_MS`, naming
 * its own pid, of a live process of this user. Read only: records are never removed here (the comments route tidies them).
 */
async function anyListening(canvasDir: string): Promise<boolean> {
  const rounds = path.join(canvasDir, "rounds");
  const folders = await fs.readdir(rounds, { withFileTypes: true }).catch(() => []);
  for (const folder of folders) {
    if (!folder.isDirectory() || folder.name.startsWith("_")) continue;
    const names = await fs.readdir(path.join(rounds, folder.name)).catch(() => [] as string[]);
    for (const name of names) {
      const pid = Number(LISTENING_RECORD.exec(name)?.[1]);
      if (!Number.isSafeInteger(pid) || pid <= 1) continue;
      const file = path.join(rounds, folder.name, name);
      const stat = await fs.stat(file).catch(() => null);
      if (!stat || Date.now() - stat.mtimeMs >= LISTENING_FRESH_MS) continue;
      try {
        process.kill(pid, 0);
      } catch {
        continue;
      }
      const record = await fs.readFile(file, "utf8").then((text) => JSON.parse(text) as { pid?: unknown }).catch(() => null);
      if (record?.pid === pid) return true;
    }
  }
  return false;
}

/** A snap run in progress, in the words the mod's row shows: what it does, how far it is, when it began. */
export type RunProgress = { label: string; done?: number; total?: number; startedAt: string | null };

/**
 * The project's last snap run, from its progress record (`rounds/_passed/snap-run.json`, written by tool/passed-state.mjs):
 * `run`, the run under way, or null when none is recorded, it ended, or its process is gone; `stopped`, whether the last run ended
 * without being ready, and then `listening`, whether a Claude session listens on the project to fix it. Read as the mod reads it (`snapRunOf` in hooks/canvas-mod.tsx): `done` stays below `total` until the run
 * ends.
 */
async function lastRun(canvasDir: string): Promise<{ run: RunProgress | null; stopped: boolean; listening?: boolean }> {
  const none = { run: null, stopped: false };
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(await fs.readFile(path.join(canvasDir, "rounds", "_passed", "snap-run.json"), "utf8"));
  } catch {
    return none;
  }
  if (!raw || typeof raw !== "object") return none;
  if (raw.endedAt) return raw.ready === false ? { run: null, stopped: true, listening: await anyListening(canvasDir) } : none;
  const pid = raw.pid;
  if (typeof pid !== "number" || !Number.isSafeInteger(pid) || pid <= 1) return none;
  try {
    process.kill(pid, 0);
  } catch (error) {
    /* Another user's live process answers EPERM; anything else means the run is gone. */
    if ((error as { code?: unknown } | null)?.code !== "EPERM") return none;
  }
  const count = (value: unknown) => (Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : null);
  const done = count(raw.done);
  const total = count(raw.total);
  const label = typeof raw.label === "string" && raw.label.trim() ? raw.label.trim().slice(0, 120) : "Exploring the app";
  const startedAt = typeof raw.startedAt === "string" && !Number.isNaN(Date.parse(raw.startedAt)) ? raw.startedAt : null;
  return { run: { label, ...(done !== null && total !== null && total > 0 ? { done: Math.min(done, total - 1), total } : {}), startedAt }, stopped: false };
}

async function manifest(SHOTS: string, slug: string, at: At = AS_IS): Promise<CanvasShotManifest | null> {
  try {
    return JSON.parse(
      await fs.readFile(at(path.join(SHOTS, slug, "manifest.json")), "utf8"),
    );
  } catch {
    return null;
  }
}

/**
 * The picture each frame had before its last change, as the capture keeps it (`tool/previous-pictures.mjs`):
 * `shots/<slug>/previous/index.json` names each one by its hash and by the hash of the picture it came before (`current`).
 */
type PreviousRecord = { hash: string; current: string; w: number; h: number; scale?: number; at?: string; changedAt?: string };
const previousFolder = (canvasDir: string, slug: string) => path.join(canvasDir, "shots", slug, "previous");
async function previousRecord(canvasDir: string, slug: string, at: At = AS_IS): Promise<Record<string, PreviousRecord>> {
  try {
    const parsed = JSON.parse(await fs.readFile(at(path.join(previousFolder(canvasDir, slug), "index.json")), "utf8"));
    return parsed && typeof parsed.frames === "object" && parsed.frames !== null ? parsed.frames : {};
  } catch {
    return {};
  }
}

/**
 * The manifest with each shot's earlier picture (`previous: { hash, w, h, scale?, at? }`) where one is kept for the picture the shot
 * has now: a record left from an older picture is not offered, so the canvas never shows a "before" of something else. `at` is when
 * a capture last changed the frame's picture under this record, which tells the canvas the round the change belongs to.
 */
async function withPrevious(canvasDir: string, slug: string, file: CanvasShotManifest, at: At = AS_IS): Promise<CanvasShotManifest> {
  const records = await previousRecord(canvasDir, slug, at);
  if (Object.keys(records).length === 0) return file;
  return {
    ...file,
    shots: file.shots.map((shot) => {
      const one = records[shot.screenId];
      if (!one || one.current !== shot.hash || typeof one.hash !== "string" || !(one.w > 0) || !(one.h > 0)) return shot;
      const at = one.changedAt ?? one.at;
      return {
        ...shot,
        previous: { hash: one.hash, w: one.w, h: one.h, ...(one.scale && one.scale !== 1 ? { scale: one.scale } : {}), ...(typeof at === "string" ? { at } : {}) },
      };
    }),
  };
}

/**
 * A Design System card's cells before its last change (`keepSystemPrevious` in tool/previous-pictures.mjs): offered by set id while
 * the card's cells now are the ones they came before, with the earlier set's cell keys.
 */
type SystemPreviousRecord = { hash: string; current: string; cells: string[]; at?: string; changedAt?: string };
const systemPreviousFolder = (canvasDir: string) => path.join(canvasDir, "shots", "_system-previous");
async function systemPreviousRecord(canvasDir: string, at: At = AS_IS): Promise<Record<string, SystemPreviousRecord>> {
  try {
    const parsed = JSON.parse(await fs.readFile(at(path.join(systemPreviousFolder(canvasDir), "index.json")), "utf8"));
    return parsed && typeof parsed.sets === "object" && parsed.sets !== null ? parsed.sets : {};
  } catch {
    return {};
  }
}
/** The same signature of a set's cells the capture records (`cellsSignature`). */
const cellsSignature = (set: SystemManifest["sets"][number]) =>
  createHash("sha256")
    .update(
      (set.blocks ?? [])
        .flatMap((block) => Object.entries(block.cells ?? {}).map(([key, cell]) => `${key}:${(cell as { hash?: string } | undefined)?.hash ?? ""}`))
        .sort()
        .join(";"),
    )
    .digest("hex")
    .slice(0, 16);

type UseBox = { x: number; y: number; w: number; h: number; look?: string };
type UseCandidate = SystemPartUse & { page: string; looks: string[] };
type CapturedCanvas = { slug: string; title: string; labels: Map<string, string>; shots: CanvasShotManifest["shots"] };

/** Every feature canvas's pictures of the screens its declaration still has, with the screens' labels. */
async function capturedCanvases(SHOTS: string, registry: CanvasRegistry, at: At = AS_IS): Promise<CapturedCanvas[]> {
  const out: CapturedCanvas[] = [];
  for (const [slug, declared] of Object.entries(registry)) {
    if (declared.system) continue;
    const file = await manifest(SHOTS, slug, at);
    if (!file) continue;
    let labels = new Map<string, string>();
    try {
      labels = new Map(allScreens(expandVariants(declared)).map(({ screen }) => [screen.id, screen.label]));
    } catch {
      /* A declaration that cannot expand has no screens to show. */
    }
    out.push({ slug, title: declared.title, labels, shots: file.shots.filter((shot) => labels.has(shot.screenId)) });
  }
  return out;
}

/** One screen as a use: its picture's address and size, and the boxes outlined on it. A page is its address without its query. */
function useOf(canvas: CapturedCanvas, shot: CanvasShotManifest["shots"][number], boxes: UseBox[]): UseCandidate {
  const page = (() => {
    try {
      return new URL(shot.url, "http://x").pathname;
    } catch {
      return shot.url;
    }
  })();
  return {
    canvas: canvas.slug,
    canvasTitle: canvas.title,
    screenId: shot.screenId,
    label: canvas.labels.get(shot.screenId) ?? shot.screenId,
    hash: shot.hash,
    w: shot.w,
    h: shot.h,
    boxes: boxes.map(({ x, y, w, h }) => ({ x, y, w, h })),
    page: `${canvas.slug} ${page}`,
    looks: [...new Set(boxes.map((box) => box.look).filter((one): one is string => Boolean(one)))],
  };
}

/** At most `PART_USES` of them: one picture per page (the same page twice shows nearly the same thing), looks not shown yet first, then another canvas. */
function pickUses(all: UseCandidate[]): SystemPartUse[] {
  const picked: UseCandidate[] = [];
  while (picked.length < PART_USES) {
    const open = all.filter((one) => !picked.some((was) => was.page === one.page));
    if (open.length === 0) break;
    const score = (one: UseCandidate) =>
      one.looks.filter((look) => !picked.some((was) => was.looks.includes(look))).length * 10 + (picked.some((was) => was.canvas === one.canvas) ? 0 : 1);
    let best = open[0];
    for (const one of open) if (score(one) > score(best)) best = one;
    picked.push(best);
  }
  return picked.map(({ page: _page, looks: _looks, ...use }) => use);
}

/** A box at least this share of its picture's width and height is the size of the screen. */
const FULL_SCREEN = 0.85;
/**
 * Where each part is drawn, for "Where it's used": from every canvas's pictures and the parts each one measured
 * (`CanvasShot.parts`), a few screens per part, each one for a use of the part that is that page's own. The app's furniture is
 * left out: an instance at the same place with the same look on most of a canvas's pictures (a header's Edit, a toolbar's
 * Filter) is neither outlined nor a reason to show a page.
 */
function partUses(canvases: CapturedCanvas[]): Record<string, SystemPartUse[]> {
  const byPart = new Map<string, UseCandidate[]>();
  const onlyFurniture = new Map<string, UseCandidate[]>();
  const keyOf = (part: string, box: UseBox) => `${part}|${box.x},${box.y},${box.w},${box.h}|${box.look ?? ""}`;
  for (const canvas of canvases) {
    const shots = canvas.shots.filter((shot) => shot.parts);
    /* How many of this canvas's pictures hold each instance, at its place and with its look: on most of them, it is furniture. */
    const seen = new Map<string, number>();
    for (const shot of shots)
      for (const [part, boxes] of Object.entries(shot.parts ?? {})) for (const key of new Set(boxes.map((box) => keyOf(part, box)))) seen.set(key, (seen.get(key) ?? 0) + 1);
    const furniture = (part: string, box: UseBox) => shots.length >= 3 && (seen.get(keyOf(part, box)) ?? 0) > shots.length / 2;
    for (const shot of shots) {
      for (const [part, boxes] of Object.entries(shot.parts ?? {})) {
        const own = boxes.filter((box) => !furniture(part, box));
        if (own.length > 0) byPart.set(part, [...(byPart.get(part) ?? []), useOf(canvas, shot, own)]);
        else {
          /* A report as big as the screen is not trusted as furniture: content of a tab that is not shown is reported at the
             screen's size too, and a picture cannot tell the two apart. */
          const seenOn = boxes.filter((box) => !(box.w >= shot.w * FULL_SCREEN && box.h >= shot.h * FULL_SCREEN));
          if (seenOn.length > 0) onlyFurniture.set(part, [...(onlyFurniture.get(part) ?? []), useOf(canvas, shot, seenOn)]);
        }
      }
    }
  }
  /* A part that is only ever furniture (a phone app's tab bar, in the same place on every picture of its screen) is still drawn
     on those screens, so it is shown there rather than left without a "Where it's used". */
  for (const [part, all] of onlyFurniture) if (!byPart.has(part)) byPart.set(part, all);
  return Object.fromEntries([...byPart].map(([part, all]) => [part, pickUses(all)]));
}

/** On how many captured screens each part is drawn, every canvas together, a screen counted once however often it draws the part. */
function partScreenCounts(canvases: CapturedCanvas[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const canvas of canvases)
    for (const shot of canvas.shots)
      for (const [part, boxes] of Object.entries(shot.parts ?? {})) if (boxes.length > 0) counts[part] = (counts[part] ?? 0) + 1;
  return counts;
}

type CleanupItemScreens = {
  id: string;
  kind?: string;
  pictures?: Array<{ src?: string; set?: string }>;
  screens?: Array<{ canvas: string; screenId: string; boxes?: UseBox[]; points?: boolean }>;
};

/**
 * Where each cleanup item is seen, for its "Where it's used": hand-drawn copies on the screens they were cut from, the copies
 * outlined; an item about parts (two that look alike, one name) on its parts' screens, each part in turn so each one shows. A
 * part nothing uses has none. An item that names its screens and where on them (a plain app's parts, found by their class on the
 * screens) is shown there, as copies are.
 */
export function cleanupUses(items: CleanupItemScreens[], canvases: CapturedCanvas[], uses: Record<string, SystemPartUse[]>): Record<string, SystemPartUse[]> {
  const out: Record<string, SystemPartUse[]> = {};
  for (const item of items) {
    let picked: SystemPartUse[] = [];
    if (item.kind === "copies" || (item.screens ?? []).some((screen) => (screen.boxes?.length ?? 0) > 0)) {
      const all: UseCandidate[] = [];
      for (const screen of item.screens ?? []) {
        const canvas = canvases.find((one) => one.slug === screen.canvas);
        const shot = canvas?.shots.find((one) => one.screenId === screen.screenId);
        if (canvas && shot && (screen.boxes?.length ?? 0) > 0) all.push(useOf(canvas, shot, screen.boxes ?? []));
      }
      picked = pickUses(all);
    } else {
      const lists = [...new Set((item.pictures ?? []).map((one) => one.set).filter((one): one is string => Boolean(one)))].map((set) => [...(uses[set] ?? [])]);
      while (picked.length < PART_USES && lists.some((list) => list.length > 0))
        for (const list of lists) {
          const next = list.shift();
          if (next && picked.length < PART_USES && !picked.some((was) => was.canvas === next.canvas && was.screenId === next.screenId)) picked.push(next);
        }
    }
    if (picked.length > 0) out[item.id] = picked;
  }
  return out;
}

/** One copy of an item on one screen: that screen's picture (its address and size) and the copy's box on it, in the same pixels. */
export type CleanupInstance = {
  canvas: string;
  screenId: string;
  label: string;
  hash: string;
  w: number;
  h: number;
  box: { x: number; y: number; w: number; h: number };
  /** A device's copies are found in its picture's own pixels; a web page's in its CSS pixels, the unit of `w` and `h`. */
  pixels?: true;
}; 
/** The most copies an item shows as tiles: enough to see the pattern, never a wall. */
const INSTANCES_SHOWN = 12;
/**
 * Every copy an item names on a screen, each on its own: the Cleanup tab draws each one as a tile cut to its own box from its
 * screen's picture, so one item never reads as one big crop of a screen. Items without boxes (parts, names) have none.
 */
export function cleanupInstances(items: CleanupItemScreens[], canvases: CapturedCanvas[]): Record<string, CleanupInstance[]> {
  const out: Record<string, CleanupInstance[]> = {};
  for (const item of items) {
    const all: CleanupInstance[] = [];
    for (const screen of item.screens ?? []) {
      const canvas = canvases.find((one) => one.slug === screen.canvas);
      const shot = canvas?.shots.find((one) => one.screenId === screen.screenId);
      if (!canvas || !shot) continue;
      for (const box of screen.boxes ?? [])
        if (all.length < INSTANCES_SHOWN)
          all.push({
            canvas: canvas.slug,
            screenId: shot.screenId,
            label: canvas.labels.get(shot.screenId) ?? shot.screenId,
            hash: shot.hash,
            w: shot.w,
            h: shot.h,
            box: { x: box.x, y: box.y, w: box.w, h: box.h },
            /* An audit that wrote its boxes in the screen's points says so; an older one wrote a device's in its picture's pixels. */
            ...((shot as { backend?: string }).backend && !screen.points ? { pixels: true as const } : {}),
          });
    }
    if (all.length > 0) out[item.id] = all;
  }
  return out;
}

/**
 * The route handler, given this project's canvases. They are passed in rather than imported, so nothing in
 * `core/` knows which app it is looking at. A function is read on every request, so a server that reloads the
 * declaration serves the new one.
 */
export function shotsRoute(
  declarations: CanvasDeclaration | CanvasRegistry | (() => CanvasDeclaration | CanvasRegistry),
  options: ShotsRouteOptions = {},
) {
  const current = typeof declarations === "function" ? declarations : () => declarations;
  const canvasDir = options.canvasDir ?? (() => path.join(process.cwd(), "design-canvas"));
  const hidden = options.hidden ?? canvasHidden;
  const at = options.at ?? AS_IS;
  /* The home page's short manifests are prepared once in the background when the server starts, so its first visit is quick. */
  setTimeout(() => {
    try {
      if (hidden()) return;
      const { SHOTS } = foldersOf(canvasDir());
      for (const [slug, declaration] of Object.entries(registryOf(current()))) if (!declaration.system) void briefShots(SHOTS, slug, at).catch(() => undefined);
    } catch {
      /* Read on the first visit instead. */
    }
  }, 0);
  return {
    GET: async (request: Request) => {
      /* A production build has no canvas: see `canvasHidden`. */
      if (hidden()) return new Response("Not found", { status: 404 });
      const dir = canvasDir();
      const { SHOTS, EVIDENCE, SYSTEM_SHOTS, CLEANUP_FILE, CLEANUP_SHOTS } = foldersOf(dir);
      /* The pictures and the declaration are the review's too: only this machine's own address is answered. */
      const refused = guard(request, false, { canvasDir: dir });
      if (refused) return refused;
      const registry = registryOf(current());
      const params = new URL(request.url).searchParams;

      /**
       * `?home=1`: what the canvases' home page needs for every canvas in one answer (each captured screen's size and version,
       * and the comments with what waits), so the page makes one request instead of two per canvas.
       */
      if (params.get("home") === "1") {
        const canvases: Record<string, unknown> = {};
        await Promise.all(
          Object.entries(registry).map(async ([slug, declaration]) => {
            if (declaration.system) return;
            const [shots, read] = await Promise.all([
              briefShots(SHOTS, slug, at),
              readCommentFile(commentPaths(dir, slug)).catch(() => null),
            ]);
            const notes = read && options.review ? options.review(slug, read) : read;
            /* Each cover's version (its file time), so the home page asks for a new one only after a round has replaced it. */
            const cover: Record<string, number> = {};
            for (const theme of ["dark", "light"]) {
              const stat = await fs.stat(at(path.join(SHOTS, slug, `cover-${theme}.png`))).catch(() => null);
              if (stat) cover[theme] = Math.round(stat.mtimeMs);
            }
            canvases[slug] = { shots, cover, comments: notes?.comments ?? [], waiting: notes?.waiting ?? {} };
          }),
        );
        return Response.json({ canvases });
      }

      /**
       * `?run=1`: the snap run under way on this project, in the words the mod's row shows, or null when none runs; whether the
       * last run stopped without being ready, and then whether a Claude session listens to fix it. The canvas list reads it while
       * it has no canvas to show.
       */
      if (params.get("run") === "1") return Response.json(await lastRun(dir), { headers: { "cache-control": "no-store" } });

      const found = resolve(registry, params.get("canvas"));
      if ("error" in found)
        return Response.json({ error: found.error }, { status: 400 });
      const { slug, declaration } = found;

      /**
       * Whether the canvas's exploration was built from a question map (`design-canvas/project/explore/<slug>/map.json`, the file
       * `tool/explore-map.mjs` writes): the page's Copy prompt then names the map's commands, as the waiter's prompt does.
       */
      if (params.get("mapped") === "1") {
        const mapped = await fs
          .stat(path.join(dir, "project", "explore", slug, "map.json"))
          .then(() => true)
          .catch(() => false);
        return Response.json({ mapped });
      }

      /**
       * The Design System tab: the manifest `system-capture.mjs` wrote, and its pictures. Like every other file here, no
       * path is built from the query: a picture is served only when the manifest names its set and its cell.
       */
      const systemSet = params.get("system");
      if (systemSet) {
        let manifest: SystemManifest | null = null;
        try {
          manifest = JSON.parse(await fs.readFile(at(path.join(SYSTEM_SHOTS, "manifest.json")), "utf8"));
        } catch {
          manifest = null;
        }
        if (systemSet === "1") {
          if (!manifest) return Response.json({ missing: true });
          const held = await heldNotes(dir, slug, manifest);
          /* Each card's earlier cells, where the card's cells now are the ones they came before. */
          const records = await systemPreviousRecord(dir, at);
          const previous = Object.fromEntries(
            manifest.sets.flatMap((set) => {
              const one = records[set.id];
              if (!one || typeof one.hash !== "string" || !Array.isArray(one.cells) || one.current !== cellsSignature(set)) return [];
              /* When the card's cells last changed under this record: the round the change belongs to, as on a frame. */
              const at = one.changedAt ?? one.at;
              return [[set.id, { hash: one.hash, cells: one.cells, ...(typeof at === "string" ? { at } : {}) }]];
            }),
          );
          return Response.json({
            ...manifest,
            sets: manifest.sets.map((set) => (held.has(set.id) ? { ...set, note: held.get(set.id)!.note } : set)),
            ...(await (async () => {
              const canvases = await capturedCanvases(SHOTS, registry, at);
              return { uses: partUses(canvases), useCounts: partScreenCounts(canvases) };
            })()),
            ...(Object.keys(previous).length > 0 ? { previous } : {}),
          });
        }
        /* A held set's note picture: served only for the note `?system=1` names for that set. */
        const note = params.get("note");
        if (note) {
          const held = manifest && SYSTEM_ID.test(systemSet) ? (await heldNotes(dir, slug, manifest)).get(systemSet) : undefined;
          if (!held || held.note.id !== note) return new Response("Not found", { status: 404 });
          return new Response(new Uint8Array(held.bytes), {
            headers: { "content-type": "image/png", "cache-control": "public, max-age=31536000, immutable" },
          });
        }
        const cell = params.get("cell") ?? "";
        /* A cell of the card as it was before its last change, served only under that card's earlier signature. */
        const before = params.get("previous");
        if (before) {
          const one = (await systemPreviousRecord(dir, at))[systemSet];
          if (!one || one.hash !== before || !one.cells.includes(cell) || !SYSTEM_ID.test(systemSet)) return new Response("Not found", { status: 404 });
          try {
            const bytes = await fs.readFile(at(path.join(systemPreviousFolder(dir), systemSet, `${cell.replace(/\//g, "--")}.png`)));
            return new Response(new Uint8Array(bytes), { headers: { "content-type": "image/png", "cache-control": "public, max-age=31536000, immutable" } });
          } catch {
            return new Response("Not found", { status: 404 });
          }
        }
        const known = manifest?.sets
          .find((set) => set.id === systemSet)
          ?.blocks.some((block) => cell in block.cells);
        if (!known || !SYSTEM_ID.test(systemSet)) return new Response("Not found", { status: 404 });
        try {
          const bytes = await fs.readFile(at(path.join(SYSTEM_SHOTS, systemSet, `${cell.replace(/\//g, "--")}.png`)));
          return new Response(new Uint8Array(bytes), {
            headers: { "content-type": "image/png", "cache-control": "public, max-age=31536000, immutable" },
          });
        } catch {
          return new Response("Not captured", { status: 404 });
        }
      }

      /**
       * The Cleanup tab: the items the audit wrote, and the copies it cut out. A crop is served only when an item names it.
       */
      const cleanup = params.get("cleanup");
      if (cleanup) {
        let file: { items?: CleanupItemScreens[] } | null = null;
        try {
          file = JSON.parse(await fs.readFile(at(CLEANUP_FILE), "utf8"));
        } catch {
          file = null;
        }
        if (cleanup === "1") {
          if (!file || !Array.isArray(file.items)) return Response.json({ items: [] });
          const canvases = await capturedCanvases(SHOTS, registry, at);
          return Response.json({ ...file, uses: cleanupUses(file.items, canvases, partUses(canvases)), instances: cleanupInstances(file.items, canvases) });
        }
        const named = (file?.items ?? []).some((item) => (item.pictures ?? []).some((one) => one.src === `_cleanup/${cleanup}`));
        if (!named || !/^[\w.-]+\.png$/.test(cleanup)) return new Response("Not found", { status: 404 });
        try {
          const bytes = await fs.readFile(at(path.join(CLEANUP_SHOTS, cleanup)));
          return new Response(new Uint8Array(bytes), { headers: { "content-type": "image/png", "cache-control": "no-store" } });
        } catch {
          return new Response("Not captured", { status: 404 });
        }
      }

      if (params.get("screens") === "1") {
        return Response.json({
          canvas: slug,
          /* The canvas's own copy, so the copy checker can hold it to the same rules as everything else. */
          title: declaration.title,
          note: declaration.note,
          groups: declaration.flows.map((flow) => ({
            id: flow.id,
            title: flow.title,
            note: flow.note,
            /* Whether this flow is a comparison set (drawn in the grouped view only). Served so the
               oracle's user-flow rule knows which groups claim to be journeys at all. */
            groupedOnly: flow.groupedOnly ?? false,
            ...(flow.reference ? { reference: true } : {}),
            ...(flow.app ? { app: flow.app } : {}),
            /* The flow's own edges, so the oracle can judge each flow as a flow: one whose every edge is a
               condition is a state chain (see the action-edge rule). */
            edges: flow.edges.map((edge) => ({
              from: edge.from,
              to: edge.to,
              label: edge.label ?? null,
              /* Both halves of the origin-completeness rule travel to the oracle: which press edges
                 declared where their press lives, and which declared why they cannot. */
              origin: edge.origin ?? null,
              noOrigin: edge.noOrigin ?? null,
            })),
          })),
          viewport: declaration.viewport,
          /* A redesign's canvas: the oracle holds every frame to naming its original (`unsaidOriginalProblems`). */
          ...(declaration.redesign ? { redesign: true } : {}),
          /* The declared sections travel with the screens, because the oracle checks one against the other. */
          kinds: declaration.kinds ?? null,
          /* The open questions, each naming the screen it departs from. Served so the oracle can enforce
             the original-first rule: every panel opens with today's design. */
          explorations: (declaration.explorations ?? []).map((one) => ({
            id: one.id,
            original: one.original ?? null,
            ...(one.pages ? { pages: true } : {}),
            directions: one.screens.filter((screen) => !screen.under).length,
            /* Each screen's `under`, so the oracle can hold every step to an option in the same panel:
               the layout reports the orphan as a problem; the oracle makes it a failure. `marks` for the same
               reason: a highlight must sit inside its picture. */
            screens: one.screens.map((screen) => ({
              id: screen.id,
              under: screen.under ?? null,
              marks: screen.marks ?? [],
              stickyOn: screen.stickyOn ?? null,
              evidence: screen.evidence ?? [],
              /* What today's screen of the same state is, or null for nothing today. Left out of the JSON when
                 the declaration never said (undefined), which the oracle refuses. */
              ...(screen.redesigns === undefined ? {} : { redesigns: screen.redesigns }),
            })),
          })),
          /* Canvas-wide forbidden text (overlay tripwire): served, or the capture never hears of it. */
          forbid: declaration.forbid ?? [],
          /* What the person asked to leave out of the coverage, and copy the code never renders (`CanvasDeclaration.coverage`). */
          coverage: declaration.coverage ?? {},
          /* What the capture does to the page's data on every frame (`CanvasDeclaration.network`, where `writes: "abort"` lives).
             Served, or the oracle's Open pass photographs a page whose saves are not aborted. */
          network: declaration.network ?? [],
          /* Where a removed frame's comments go (`CanvasDeclaration.successors`). Served, or the capture cannot
             move them and the oracle cannot tell a homeless pin from one that has a place to land. */
          successors: declaration.successors ?? {},
          /**
           * Every declared field is served, because the capture and the oracle read their screens from here: a field copied
           * one by one is a field a new declaration option can be missing from, and then the capture never hears of it. Only
           * defaults (`SCREEN_DEFAULTS`) and what is computed or normalized are set here. Both views are served: an
           * exploration's directions are captured exactly like a flow's screens.
           */
          screens: allScreens(declaration).map(({ screen, view, groupId, app }) => ({
            ...SCREEN_DEFAULTS,
            ...Object.fromEntries(Object.entries(screen).filter(([, value]) => value !== undefined)),
            /* The app the frame is taken from (`app` on the screen or its flow), so the capture and the check open it there. */
            ...(app ? { app } : {}),
            view,
            /* The group the frame is drawn in, so a comment moved to a successor frame is filed under it. */
            flowId: groupId,
            /* Null for an explanation frame (nothing to capture). */
            /* A pinned frame with steps is photographed from its pinned address, then its steps; Open lands the same way. */
            url: screenUrl(screen.route, screen.state),
            openUrl: screenUrl(screen.route, screen.state),
            explainKind: screen.explain ? (screen.explainKind ?? "outside") : null,
            expect: toList(screen.expect),
            expectMissing: toList(screen.expectMissing),
            network: screen.network ?? [],
            device: screen.device ?? DEFAULT_DEVICE,
            /* What the screen's device is photographed at, resolved, so the capture needs no `devices` map. */
            deviceViewport: viewportFor(screen, declaration),
            /* The declared origins of this screen's outgoing edges, which the capture measures. */
            origins: declaration.flows.flatMap((flow) =>
              flow.edges
                .filter((edge) => edge.from === screen.id && edge.origin)
                .map((edge) => ({ to: edge.to, origin: edge.origin! })),
            ),
          })),
        });
      }

      /**
       * An evidence screenshot (`CanvasScreen.evidence`), from `design-canvas/evidence/<slug>/`. Like a shot, no
       * path is built from the query: the file has to be one a screen of this canvas names, so the route cannot be
       * walked out of its folder.
       */
      const evidenceFile = params.get("evidence");
      if (evidenceFile) {
        const named = allScreens(declaration).some(({ screen }) =>
          (screen.evidence ?? []).some((one) => one.file === evidenceFile),
        );
        if (!named || evidenceFile.includes("/") || evidenceFile.includes("\\"))
          return new Response("Not found", { status: 404 });
        try {
          const bytes = await fs.readFile(at(path.join(EVIDENCE, slug, evidenceFile)));
          const type = evidenceFile.endsWith(".png")
            ? "image/png"
            : evidenceFile.endsWith(".webp")
              ? "image/webp"
              : "image/jpeg";
          return new Response(new Uint8Array(bytes), {
            headers: { "content-type": type, "cache-control": "no-cache" },
          });
        } catch {
          return new Response("Not found", { status: 404 });
        }
      }

      /**
       * A reference picture an option was built from (`CanvasScreen.references`), from `design-canvas/evidence/<slug>/`. Only a
       * path a screen of this canvas names, relative and inside that folder, so the route cannot be walked out of it.
       */
      const referenceFile = params.get("reference");
      if (referenceFile) {
        const named = allScreens(declaration).some(({ screen }) => (screen.references ?? []).some((one) => one.file === referenceFile));
        const inside = path.normalize(referenceFile);
        if (!named || referenceFile.includes("\\") || path.isAbsolute(inside) || inside.split(path.sep).includes(".."))
          return new Response("Not found", { status: 404 });
        try {
          const bytes = await fs.readFile(at(path.join(EVIDENCE, slug, inside)));
          const type = /\.png$/i.test(inside) ? "image/png" : /\.webp$/i.test(inside) ? "image/webp" : "image/jpeg";
          return new Response(new Uint8Array(bytes), { headers: { "content-type": type, "cache-control": "no-cache" } });
        } catch {
          return new Response("Not found", { status: 404 });
        }
      }

      /* A canvas's cover for the home page (`tool/canvas-cover.mjs`): only the two names it writes, never a path from the query. */
      const coverTheme = params.get("cover");
      if (coverTheme === "dark" || coverTheme === "light") {
        try {
          const bytes = await fs.readFile(at(path.join(SHOTS, slug, `cover-${coverTheme}.png`)));
          return new Response(new Uint8Array(bytes), { headers: { "content-type": "image/png", "cache-control": "public, max-age=31536000, immutable" } });
        } catch {
          return new Response("Not found", { status: 404 });
        }
      }

      const id = params.get("id");
      if (!id) {
        const file = await manifest(SHOTS, slug, at);
        return file
          ? Response.json(await withPrevious(dir, slug, file, at))
          : Response.json(
              {
                error: `Nothing captured yet. Run: node <skill>/tool/capture.mjs --canvas ${slug}`,
              },
              { status: 404 },
            );
      }

      /* No path can be built from the query: the id has to be one this canvas actually names. */
      const known = allScreens(declaration).some(
        ({ screen }) => screen.id === id,
      );
      if (!known) return new Response("Not found", { status: 404 });

      /* The frame's picture from before its last change (`withPrevious`), served only under its own hash, so the address is
         as immutable as a shot's. */
      const before = params.get("previous");
      if (before) {
        const record = (await previousRecord(dir, slug, at))[id];
        if (!record || record.hash !== before) return new Response("Not found", { status: 404 });
        try {
          const bytes = await fs.readFile(at(path.join(previousFolder(dir, slug), `${id}.webp`)));
          return new Response(new Uint8Array(bytes), {
            headers: { "content-type": "image/webp", "cache-control": "public, max-age=31536000, immutable" },
          });
        } catch {
          return new Response("Not found", { status: 404 });
        }
      }

      /* `size=small` is the quarter-scale copy the capture writes beside the picture. A shot without one is
         served full size under the same address, which is still the right picture. */
      const shots = path.join(SHOTS, slug);
      const small =
        params.get("size") === "small"
          ? await fs.readFile(at(path.join(shots, "small", `${id}.webp`))).catch(() => null)
          : null;
      try {
        const bytes = small ?? (await fs.readFile(at(path.join(shots, `${id}.webp`))));
        return new Response(new Uint8Array(bytes), {
          headers: {
            "content-type": "image/webp",
            /* Immutable is honest here: the canvas asks with the shot's content hash in the query, so a
               recaptured screen is a different URL rather than the same one with new bytes. */
            "cache-control": "public, max-age=31536000, immutable",
          },
        });
      } catch {
        return new Response("Not captured", { status: 404 });
      }
    },
  };
}
