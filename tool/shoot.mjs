/**
 * design-canvas — the shutter: how a frame's picture is taken once its page shows the frame, and what a picture is stamped with.
 *
 * One module, used by the capture (capture.mjs, after it opened the page and pressed the frame's steps) and by the explorer
 * (explore.mjs, on a one-page app, the moment it stands on a state it has not seen), so a picture the explorer takes is the
 * picture the capture would take of that frame, and the capture adopts it instead of visiting the frame again:
 *
 *   shootFrame(page, own, screen, ctx)   the frame's picture, its claims, origins and parts, as `capture.mjs` records them
 *   frameStamp(screen, ctx)              what the picture is of: the files it is made of and its declaration (`stamp`)
 *   shotEntry(screen, shot, extra)       the manifest entry for a picture, as `shots/<slug>/manifest.json` keeps it
 *   shotProblems(screen, shot, ctx)      why a picture is refused or failed, against the one it would replace
 *
 * The rules a picture is taken by (capture.mjs explains each): loaded, finished, frozen, true, stable. `ctx.quick` holds the
 * explorer's waits where the page already proved it still (its own reads): the settle's quiet, the pause before the shutter and
 * the gap between the two identical shots. Everything else is the capture's.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

import { hideDevOverlay, stableShot } from "./browser-guards.mjs";
import { filesReachedFrom, resolveSpecifier } from "./closure.mjs";
import { drawnPartNames, drawnParts } from "./drawn-parts.mjs";
import { OPTION_REGISTRY } from "./explore-map.mjs";
import { unmetClaim } from "./network.mjs";
import { PINS_FILE, pinImports, pinKey, pinnedState, productStamp, sourceStamp } from "./pin-stamp.mjs";
import { declStamp, fromOtherApp, pictureStamp } from "./recapture.mjs";
import { storageFiles, STATES_FILE } from "./runtime-bundle.mjs";
import { optionOf } from "./runtime/canvas-runtime.js";
import { brokenImagesVerdict, brokenShot, textLength } from "./shot-guard.mjs";
import { contentBelow, cssLocator, isCssTarget, keepsPointer, LONG_PAGE_SLACK, markerClaim, markersIn, measurePage, PLACEHOLDERS, pointerAway, readClaims, unseenWhy, wholePageOf } from "./steps.mjs";
import { CONTROLS, motionBoxes, motionOnPage, WORDS } from "./visual-delta.mjs";
import { isWebKitPage, webkitShot } from "./webkit-shot.mjs";

/** Quality of the WebP: type and hairlines survive, and it loads instantly. */
export const QUALITY = 92;
/** The scale of the small copy in `small/`, drawn while a frame is small on screen: a second shutter on the same settled page. */
export const SMALL_SCALE = 0.25;
/** How long the loaded checks may take before the capture goes ahead and says it timed out. */
export const LOAD_TIMEOUT_MS = 45_000;
/** How long to wait for the animations that end. */
export const ANIMATION_TIMEOUT_MS = 9_000;
/**
 * The settle after a load, a press or a resize: no document has changed for `SETTLE_QUIET_MS` (`WATCH_CHANGES` stamps every
 * mutation), for at most `SETTLE_CAP_MS`. A page that keeps changing pays the cap; the waits after it still stand.
 */
export const SETTLE_QUIET_MS = 400;
export const SETTLE_CAP_MS = 1200;
/**
 * How long a positive claim may take to appear before it is called unproved. Large because a pinned state lands on hydration,
 * which a loaded dev server can delay; a passing claim ends the wait the moment it appears.
 */
export const CLAIM_BUDGET_MS = 25_000;
/** How long a frame that moves on its own (`animated`) waits for its placeholders to go. */
export const ANIMATED_PLACEHOLDER_MS = 6_000;
/** How long to wait for the pinned state to be in place: a whole hydration under load. The wait ends when the mark appears. */
export const PIN_TIMEOUT_MS = 45_000;
/** Below this, the image is blank or nearly so, whatever the DOM claimed. */
export const MIN_BYTES = 6_000;
/** However long a page is, it stops here. */
export const MAX_PAGE_H = 8_000;

/* ------------------------------------------------------------------ in the page */

/**
 * Step 0, as the page is built, planted in every document before the app's own scripts: EVERY CHANGE TO A DOCUMENT IS STAMPED
 * (`__canvasChangedAt`, for the settle), and every image is made eager the moment it is added. A headless page never scrolls,
 * so a lazy image would never load and the picture would pass every check with holes where the photographs belong.
 */
export const WATCH_CHANGES = () => {
  window.__canvasChangedAt = performance.now();
  const eager = (image) => {
    if (image.loading === "lazy") image.loading = "eager";
    if (image.getAttribute("decoding") === "async") image.setAttribute("decoding", "sync");
  };
  window.__canvasEager = eager;
  new MutationObserver((records) => {
    window.__canvasChangedAt = performance.now();
    for (const record of records) {
      if (record.type === "attributes" && record.target instanceof HTMLImageElement) eager(record.target);
      for (const node of record.addedNodes) {
        if (node instanceof HTMLImageElement) eager(node);
        else if (node.querySelectorAll) for (const image of node.querySelectorAll("img")) eager(image);
      }
    }
  }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
};

/** Step 0 again, on demand: every image already in the page and in the frames it mounts, made eager. */
export const EAGER = () => {
  for (const doc of [document, ...[...document.querySelectorAll("iframe")].map((frame) => frame.contentDocument)])
    for (const image of [...(doc?.images ?? [])]) window.__canvasEager?.(image);
};

/**
 * The settle: every document of the page unchanged for `quiet` (`SETTLE_QUIET_MS`), all within one `SETTLE_CAP_MS`. The quiet
 * counts from the start of the settle at the earliest, because a page reacts to a press or a resize a frame or two later.
 */
export async function settle(page, quiet = SETTLE_QUIET_MS) {
  const until = Date.now() + SETTLE_CAP_MS;
  const frames = page.frames();
  /* The page's time runs again while it settles (`FREEZE_TIME`), so what a press started can finish. */
  await freezeTime(page, false);
  for (const frame of frames) await frame.evaluate(() => (window.__canvasSettleFrom = performance.now())).catch(() => undefined);
  let quietAll = true;
  for (const frame of frames) {
    const left = until - Date.now();
    if (left <= 0) {
      await armHold(page);
      return;
    }
    const went = await frame
      .waitForFunction(
        (ms) => performance.now() - Math.max(window.__canvasChangedAt ?? 0, window.__canvasSettleFrom ?? 0) >= ms,
        quiet,
        { timeout: left, polling: 50 },
      )
      .then(
        () => true,
        () => false,
      );
    quietAll &&= went;
  }
  /* Settled for real: its time stands still until the next press. A page still changing at the cap keeps its time running, so
     motion is never stopped halfway and a frame that never holds still is still reported as moving. */
  if (quietAll) await freezeTime(page, true);
  await armHold(page);
}

/** From now on the page's slow timers are held (`HOLD_SLOW_TIMERS` given `fromSettle`): the page has loaded and settled. */
export async function armHold(page) {
  for (const frame of page.frames()) await frame.evaluate(() => window.__canvasArmHold?.()).catch(() => undefined);
}

/** Stops (`on`) or restarts the page's time in every document of the page that has `FREEZE_TIME`. */
/* Stopping the page's clock is off: while it stood still, a page's own waits (a timer it measures by the clock, work timed with
   performance.now) and the capture's measure of a still page went wrong, and slow timers held (`HOLD_SLOW_TIMERS`) already keep
   timer-driven motion where the presses left it. Letting time run again is always allowed. */
export const FREEZE_PAGE_TIME = false;
export async function freezeTime(page, on) {
  if (on && !FREEZE_PAGE_TIME) return;
  for (const frame of page.frames()) await frame.evaluate((stop) => window.__canvasFreezeTime?.(stop), on).catch(() => undefined);
}

/**
 * Step 1. Everything that has to have arrived: the document, its text, its fonts, and only the images that will be in the
 * picture (a whole-page picture: every image down the page), in the frames the page mounts too. A cross-origin frame cannot be
 * read and is not waited for.
 */
export const LOADED = ({ wholePage = false, textless = false } = {}) => {
  const inShot = (image) => {
    const box = image.getBoundingClientRect();
    return (
      box.width > 2 &&
      box.height > 2 &&
      (wholePage || (box.bottom > 0 && box.top < window.innerHeight)) &&
      box.right > 0 &&
      box.left < window.innerWidth
    );
  };
  const ready = (doc) =>
    Boolean(doc) &&
    doc.readyState === "complete" &&
    /* A state declared near-blank (`sparse`: a spinner, an empty panel) may print no text at all. */
    (textless || (doc.body?.innerText ?? "").trim().length > 0) &&
    [...doc.images].filter(inShot).every((image) => image.complete);
  if (!ready(document)) return false;
  if (document.fonts && document.fonts.status !== "loaded") return false;
  for (const frame of [...document.querySelectorAll("iframe")]) {
    if (!frame.src || frame.src === "about:blank") continue;
    let doc = null;
    try {
      doc = frame.contentDocument;
    } catch {
      continue;
    }
    if (!doc) continue;
    if (!ready(doc)) return false;
  }
  return true;
};

/**
 * Step 1b. A loading mark a person would see now, or null: a line that only says the page is loading ("Loading video…",
 * "Fetching products...", "Please wait…", read as the explorer reads one, `STILL_LOADING` in explore.mjs), or a placeholder
 * (`PLACEHOLDERS`, a progress bar that names no progress). It counts only when it is drawn: shown (not hidden, not transparent),
 * of real size (a line at least 4px by 4px, a placeholder at least 24px on one side), inside `area` (the picture, in document pixels;
 * the window when none), and on top at its middle (not under a surface the page put over it). Text kept for screen readers only
 * (clipped to a pixel, an aria label) is no mark. Returns the line, or "a loading placeholder", or null. Self-contained.
 *
 * A line is read per element, as a person reads it: a framework writes `Loading {what}…` as several text nodes, so one node alone
 * never holds the whole line. Marks inside a component's shadow root and inside a same-origin frame are read too. The on-top test
 * looks through the pointer rules: a layer that ignores the pointer (a loading overlay usually does) is still what is drawn, and a
 * clear layer over the mark (no paint of its own, as a drop zone laid over a player is) does not hide it.
 */
export const VISIBLE_LOADING = ({ selector, area = null }) => {
  const box = area ?? { x: window.scrollX, y: window.scrollY, w: window.innerWidth, h: window.innerHeight };
  const LINE = /^(loading|fetching|please wait)\b[^.!?]{0,40}(\.{2,3}|…)$|^loading$/i;
  /* A layer painted below half strength where the mark is lets it through (the same bar the claims' cover test uses). */
  const COVERS = 0.5;
  const up = (node) => (node.nodeType === 11 && node.host ? node.host : node.parentNode);
  /* Containment across shadow roots: a mark inside a component's shadow root is held by its host. */
  const holds = (outer, inner) => {
    for (let at = inner; at; at = up(at)) if (at === outer) return true;
    return false;
  };
  const alphaOf = (color) => {
    if (!color || color === "transparent") return 0;
    const rgb = /^rgba?\(([^)]*)\)$/.exec(color);
    const parts = rgb ? rgb[1].split(/[\s,/]+/).filter(Boolean) : null;
    const last = parts ? (parts.length > 3 ? parts[3] : null) : (/\/\s*([\d.]+%?)\s*\)$/.exec(color)?.[1] ?? null);
    if (last === null) return 1;
    return last.endsWith("%") ? parseFloat(last) / 100 : parseFloat(last);
  };
  /* A layer that leaves what is under it visible: faint (opacity), or with nothing painted of its own where the mark is. */
  const clear = (el, decorative) => {
    const view = el.ownerDocument.defaultView;
    let opacity = 1;
    for (let at = el; at && at.nodeType === 1; at = at.parentElement) opacity *= Number(view.getComputedStyle(at).opacity);
    if (opacity < COVERS) return true;
    const picture = el.closest?.("svg,canvas");
    if (picture) return decorative.has(picture);
    if (/^(IMG|VIDEO|IFRAME|OBJECT|EMBED|INPUT|TEXTAREA|SELECT|BUTTON)$/i.test(el.tagName)) return false;
    if ([...el.childNodes].some((node) => node.nodeType === 3 && node.nodeValue.trim())) return false;
    const style = view.getComputedStyle(el);
    if (style.backgroundImage !== "none" || (style.backdropFilter && style.backdropFilter !== "none")) return false;
    return alphaOf(style.backgroundColor) * opacity < COVERS;
  };
  const onTop = (el, doc, x, y) => {
    const first = doc.elementFromPoint(x, y);
    if (!first || holds(el, first) || holds(first, el)) return true;
    /* Something else answers the pointer there: every layer at the point is read, the ones that ignore the pointer included. A
       constructed sheet changes no node, so the page's own change watch (`WATCH_CHANGES`) does not see the look. */
    const decorative = new Set([...doc.querySelectorAll("canvas, svg")].filter((one) => doc.defaultView.getComputedStyle(one).pointerEvents === "none"));
    let sheet = null;
    try {
      sheet = new doc.defaultView.CSSStyleSheet();
      sheet.replaceSync("* { pointer-events: auto !important; }");
      doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
    } catch {
      sheet = null;
    }
    let stack = [];
    try {
      stack = doc.elementsFromPoint(x, y);
    } finally {
      if (sheet) doc.adoptedStyleSheets = doc.adoptedStyleSheets.filter((one) => one !== sheet);
    }
    for (const hit of stack) {
      if (holds(el, hit) || holds(hit, el)) return true;
      if (!clear(hit, decorative)) return false;
    }
    return true;
  };
  /* `dx`, `dy`: where this document's window starts in the top window (a same-origin frame's document). */
  const shown = (el, rect, min, doc, dx, dy) => {
    if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })) return false;
    if (rect.width < 4 || rect.height < 4 || (rect.width < min && rect.height < min)) return false;
    const left = rect.left + dx + window.scrollX;
    const top = rect.top + dy + window.scrollY;
    if (left + rect.width <= box.x || top + rect.height <= box.y || left >= box.x + box.w || top >= box.y + box.h) return false;
    /* On top at its middle, where that middle is inside its window (a point below it cannot be asked for). */
    const view = doc.defaultView;
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    if (cx >= 0 && cy >= 0 && cx < view.innerWidth && cy < view.innerHeight) return onTop(el, doc, cx, cy);
    return true;
  };
  /* Every document to read: the page, then each same-origin frame it holds, with the frame's place in the top window. */
  const documents = [{ doc: document, dx: 0, dy: 0 }];
  const placeholders = [];
  for (let k = 0; k < documents.length && k < 20; k += 1) {
    const { doc, dx, dy } = documents[k];
    const roots = [doc];
    const lines = new Set();
    for (let r = 0; r < roots.length; r += 1) {
      const start = roots[r] === doc ? (doc.body ?? doc.documentElement) : roots[r];
      if (!start) continue;
      const walker = doc.createTreeWalker(start, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
      for (let node = walker.currentNode; node; node = walker.nextNode()) {
        if (node.nodeType === 3) {
          /* The text's element and the one around it: a line split over sibling elements (`<span>Loading</span> <span>video…</span>`) is whole only there. */
          if (node.parentElement && node.nodeValue.trim()) {
            lines.add(node.parentElement);
            if (node.parentElement.parentElement) lines.add(node.parentElement.parentElement);
          }
          continue;
        }
        if (node.nodeType !== 1) continue;
        if (node.shadowRoot) roots.push(node.shadowRoot);
        if (node.tagName === "IFRAME") {
          let inner = null;
          try {
            inner = node.contentDocument;
          } catch {
            inner = null;
          }
          if (inner?.documentElement) {
            const at = node.getBoundingClientRect();
            documents.push({ doc: inner, dx: dx + at.left + node.clientLeft, dy: dy + at.top + node.clientTop });
          }
        }
      }
    }
    for (const el of lines) {
      if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TITLE)$/i.test(el.tagName) || el.childElementCount > 8) continue;
      const said = (typeof el.innerText === "string" ? el.innerText : el.textContent ?? "").split("\n").map((one) => one.replace(/\s+/g, " ").trim());
      const line = said.find((one) => one && LINE.test(one));
      if (!line) continue;
      /* The tightest element holding the whole line is the one measured: a wider one around it would be judged by another middle. */
      if ([...el.children].some((child) => String(child.innerText ?? child.textContent ?? "").replace(/\s+/g, " ").includes(line))) continue;
      const range = doc.createRange();
      range.selectNodeContents(el);
      if (shown(el, range.getBoundingClientRect(), 4, doc, dx, dy)) return line;
    }
    for (const root of roots) for (const el of root.querySelectorAll(selector)) placeholders.push({ el, doc, dx, dy });
  }
  for (const { el, doc, dx, dy } of placeholders) if (shown(el, el.getBoundingClientRect(), 24, doc, dx, dy)) return "a loading placeholder";
  return null;
};
/**
 * The hold for a page that still shows a loading mark: it goes on while the page makes progress (a request answered, the mark
 * changing) and ends once nothing has moved for `LOADING_IDLE_MS`, or at `LOADING_CEILING_MS` whatever happens (measured: ten pages
 * loading one slow shared resource at once took up to about 12 s; see tool/tests/capture-loading.test.mjs).
 */
export const LOADING_CEILING_MS = 20_000;
export const LOADING_IDLE_MS = 4_000;
/** What `VISIBLE_LOADING` counts as a placeholder: the capture's own, and a progress bar that names no progress. */
export const LOADING_MARKS = `${PLACEHOLDERS},[role=progressbar]:not([aria-valuenow])`;

/**
 * Whether a frame is a loading state on purpose: declared `loading: true`, or a frame whose network rule holds a request and was
 * hit (`control.holding()`, references/declaration.md). Such a frame IS its loading look: it is not held while it loads, carries no
 * loading reading, is not taken again for it and is not flagged for it. `heldInShot` reads the same from a recorded shot entry
 * (its `network` report), for the check, which has no live page.
 */
export const loadingState = (screen, control = null) => screen?.loading === true || Boolean(control?.holding?.());
export const heldInShot = (entry) => (Array.isArray(entry?.network) ? entry.network : []).some((one) => /^hold /.test(String(one?.rule ?? "")) && one.hits > 0);

/**
 * The last line of defense for a loading screen no words give away (a spinner drawn on a canvas, a line in words the reader does
 * not know): a picture that is nearly one flat color. `FLAT_SHARE` runs in a page and returns the share of a picture's pixels
 * within a small step of its most common color (0 to 1), or null when the picture cannot be read. What is drawn on that color, its
 * ink (`inkOf`), is measured in CSS pixels, so one rule holds for a phone and a wide desktop alike: a spinner with one short line
 * draws about 1,300 square pixels; a heading with one line under it about 3,000; a finished screen with a button or any page
 * chrome far more.
 */
export const FLAT_SHARE = async (base64) => {
  const bytes = Uint8Array.from(atob(base64), (one) => one.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/webp" }));
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(bitmap, 0, 0);
  const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
  const pixels = data.length / 4;
  if (pixels === 0) return null;
  const counts = new Map();
  for (let i = 0; i < data.length; i += 4) {
    const key = ((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let top = 0;
  let most = -1;
  for (const [key, count] of counts) if (count > most) [top, most] = [key, count];
  const [r, g, b] = [top >> 10, (top >> 5) & 31, top & 31];
  let near = 0;
  for (let i = 0; i < data.length; i += 4)
    if (Math.abs((data[i] >> 3) - r) <= 1 && Math.abs((data[i + 1] >> 3) - g) <= 1 && Math.abs((data[i + 2] >> 3) - b) <= 1) near += 1;
  return Math.round((near / pixels) * 1_000_000) / 1_000_000;
};
/** A picture drawing at most this much ink (CSS pixels, `inkOf`) on its one color is nearly empty. */
export const INK_MAX = 2_000;
/** A frame of the same page drawing at least this much ink shows what that page draws once it has arrived. */
export const FULL_INK = 20_000;
/** Words this long (characters, over every recorded line) describe more than a nearly empty picture can show. */
export const WORDY_CHARS = 300;
/** What a picture draws on its most common color, in CSS pixels (`flat` from `FLAT_SHARE`, `w` and `h` its CSS size), or null. */
export const inkOf = ({ flat, w, h } = {}) => (typeof flat === "number" && w > 0 && h > 0 ? Math.round((1 - flat) * w * h) : null);

/**
 * Which page a frame is of, for comparing a frame with its siblings: an exploration option page is its question (every option and
 * state of it), any other frame its route's path (the states of one screen differ in their query).
 */
export function pageOf(route) {
  const where = String(route ?? "").split("#")[0].split("?")[0];
  const option = /\/design-canvas\/explore\/([^/]+)\/([^/]+)\/[^/]+\/?$/.exec(where);
  return option ? `explore:${option[1]}/${option[2]}` : where;
}

/**
 * What state a frame draws, for comparing two frames' pictures: its route's path, its pinned state, and the exploration option
 * and state it draws (an option page `/design-canvas/explore/<slug>/<question>/<option>?state=<state>`, or a slotted
 * `?explore=<slug>/<question>/<option>&state=<state>`).
 */
export function frameState(screen) {
  const [where, query = ""] = String(screen?.route ?? screen?.url ?? "").split("#")[0].split("?");
  const params = new URLSearchParams(query);
  const page = /\/design-canvas\/explore\/([^/]+)\/([^/]+)\/([^/]+)\/?$/.exec(where);
  const named = /^([^/]+)\/([^/]+)\/([^/]+)$/.exec(params.get("explore") ?? "");
  const option = page ? page.slice(1, 4).join("/") : named ? named.slice(1, 4).join("/") : null;
  return { path: where, pin: screen?.state ?? null, option, state: option ? (params.getAll("state").at(-1) ?? "default") : null };
}

/**
 * Whether two frames' pictures must differ, so the same bytes mean a screen that had not loaded (a loading or error screen served to
 * both). Within the rules the check already holds pictures to: one option in two of its states (`optionStateRepeats`), two pages
 * of different paths, or two different pinned states of one page. Two options alike in one state, an option and today's screen,
 * a pinned frame and its unpinned page (`pin changed nothing`), and one path under queries it ignores are judged by the check's own
 * same-look rules, never refused here.
 */
export function otherStates(a, b) {
  const x = frameState(a);
  const y = frameState(b);
  if (x.option || y.option) return Boolean(x.option && x.option === y.option && x.state !== y.state);
  if (x.path !== y.path) return true;
  return Boolean(x.pin && y.pin && x.pin !== y.pin);
}

/**
 * Why a picture is a nearly empty one that should not be, or null: it draws almost nothing on one flat color (`inkOf` at most
 * `INK_MAX`) while its recorded `words` say more than such a picture shows, or while another frame of the same page (`siblings`,
 * `{ id, flat, w, h }`) draws a full screen. A picture with no measure, or a page whose every frame is this sparse, is not judged:
 * a screen that really is near-blank passes, and a frame declared `loading` or `sparse` is left out by the caller.
 */
export function nearlyEmpty({ flat, w, h, words = [], siblings = [] }) {
  const ink = inkOf({ flat, w, h });
  if (ink === null || ink > INK_MAX) return null;
  const chars = (Array.isArray(words) ? words : []).reduce((sum, one) => sum + textLength(one), 0);
  if (chars >= WORDY_CHARS) return `its words hold ${chars} characters of text`;
  const full = siblings.find((one) => (inkOf(one ?? {}) ?? 0) >= FULL_INK);
  return full ? `${full.id}, another frame of the same page, is not` : null;
}

/** Step 2. Pause what never ends, so that waiting for the rest can actually finish. */
export const PAUSE_ENDLESS = () => {
  for (const animation of document.getAnimations()) {
    const timing = animation.effect?.getTiming?.();
    if (timing && timing.iterations === Infinity) animation.pause();
  }
};

/**
 * Step 2's test: nothing is still playing. `getAnimations()` knows CSS animations and transitions only, so motion an app drives
 * itself (`requestAnimationFrame`, timers) says so with `data-canvas-busy` on an element while it moves or has beats still to
 * come (references/traps.md, trap 16). A scroll-driven animation never stops (nothing scrolls), so it is not waited for: the
 * freeze shows it revealed.
 */
export const NOTHING_RUNNING = () =>
  document
    .getAnimations()
    .filter((animation) => !animation.timeline || animation.timeline instanceof DocumentTimeline)
    .every((animation) => animation.playState !== "running") && !document.querySelector("[data-canvas-busy]");

/**
 * Before step 2: EVERY VIDEO SHOWS ITS FIRST FRAME. A paused video is still, but paused wherever it had got to, or still loading
 * behind the app's spinner, so two captures of an unchanged page drew different pictures and read as changed. A video meant to
 * show (playing, autoplay, or loading data) gets up to five seconds for its first frame, then is paused at the start.
 */
export const VIDEOS_AT_START = async () => {
  const videos = [...document.querySelectorAll("video")];
  /* The page's own timeout where the explorer holds the page's long timers (`__canvasRealTimeout`), else the page's. */
  const later = window.__canvasRealTimeout ?? setTimeout;
  const until = (video, event, ms) =>
    new Promise((resolve) => {
      const done = () => resolve();
      video.addEventListener(event, done, { once: true });
      later(done, ms);
    });
  const deadline = Date.now() + 5000;
  for (const video of videos) {
    try {
      const meant = video.autoplay || !video.paused || video.preload !== "none";
      if (meant && video.readyState < 2 && video.networkState !== 3) await until(video, "loadeddata", Math.max(0, deadline - Date.now()));
      video.pause();
      if (video.readyState >= 1 && video.currentTime !== 0) {
        const seeked = until(video, "seeked", 2000);
        video.currentTime = 0;
        await seeked;
      }
    } catch {
      /* A video that refuses is not worth failing a capture over: the two identical shots still judge the picture. */
    }
  }
};

/**
 * Step 3. The freeze, so nothing can move between the two captures that prove the page is still. `blur: false` leaves the focus
 * where it is, for a frame whose claims the blur took (`focusHeld`).
 */
export const FREEZE = ({ blur = true } = {}) => {
  const STYLE_ID = "design-canvas-hold";
  if (!document.getElementById(STYLE_ID)) {
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `*, *::before, *::after {
      animation-play-state: paused !important;
      animation-delay: 0s !important;
      transition: none !important;
      caret-color: transparent !important;
    }`;
    (document.head ?? document.documentElement).appendChild(style);
  }
  for (const animation of document.getAnimations()) {
    if (animation.playState === "running") animation.pause();
  }
  /**
   * Scroll-driven reveals are shown revealed. A band that fades in as it scrolls into view holds `opacity: 0` before its range,
   * and a whole-page shot never scrolls, so every band below the fold would be a white hole. Re-attaching the animation in
   * JavaScript does not survive the shot's own resize (the cascade rebuilds it), so the elements are stamped and a rule drops
   * the animation; `opacity: 1` covers an IntersectionObserver reveal of the same shape.
   */
  const REVEALED = "data-canvas-revealed";
  for (const animation of document.getAnimations()) {
    if (!animation.timeline || animation.timeline instanceof DocumentTimeline)
      continue;
    const target = animation.effect?.target;
    if (target instanceof Element) target.setAttribute(REVEALED, "");
  }
  const REVEAL_ID = "design-canvas-revealed";
  if (
    document.querySelector(`[${REVEALED}]`) &&
    !document.getElementById(REVEAL_ID)
  ) {
    const style = document.createElement("style");
    style.id = REVEAL_ID;
    style.textContent = `[${REVEALED}] { animation: none !important; opacity: 1 !important; }`;
    (document.head ?? document.documentElement).appendChild(style);
  }
  for (const video of [...document.querySelectorAll("video")]) {
    try {
      video.pause();
    } catch {
      /* a video that refuses to pause is not worth failing a capture over */
    }
  }
  /* Nothing is left focused, in any document: a caret blinks with no animation attached, and a focus ring (an `autoFocus` field)
     is not the resting design. Frames a surface mounts are blurred too. The live pass and the check never blur, so a state the
     blur takes away (a list open only while its field has the focus) is retaken with the focus kept, never failed for it. */
  if (!blur) return;
  const blurAll = (doc) => {
    if (doc?.activeElement instanceof doc.defaultView.HTMLElement)
      doc.activeElement.blur();
  };
  blurAll(document);
  for (const frame of [...document.querySelectorAll("iframe")]) {
    try {
      blurAll(frame.contentDocument);
    } catch {
      /* Cross-origin: nothing to blur and nothing to fail over. */
    }
  }
};

/**
 * The freeze taken off again, for a page that goes on being used after its picture (the explorer's): the hold and the reveal
 * rules removed and the animations they paused let run, so the next press meets the page as the app left it.
 */
export const THAW = () => {
  document.getElementById("design-canvas-hold")?.remove();
  document.getElementById("design-canvas-revealed")?.remove();
  for (const el of document.querySelectorAll("[data-canvas-revealed]")) el.removeAttribute("data-canvas-revealed");
  for (const animation of document.getAnimations()) if (animation.playState === "paused") animation.play();
};

/**
 * In the page, at a viewport `vh` tall: whether something visible is pinned to the lower half of the window (a fixed bottom bar, a
 * floating button, a sticky footer), which only a window as tall as the page draws at the page's bottom.
 */
export const PINNED_LOW = (vh) =>
  [...(document.body?.querySelectorAll("*") ?? [])].some((el) => {
    const style = getComputedStyle(el);
    const pinned = style.position === "fixed" || (style.position === "sticky" && style.bottom !== "auto");
    if (!pinned || style.display === "none" || style.visibility === "hidden") return false;
    const box = el.getBoundingClientRect();
    return box.width >= 2 && box.height >= 2 && box.top >= vh / 2 && box.top < vh;
  });

/**
 * Where each origin sits on the settled page, by its spec (`CanvasEdge.origin`): text, the innermost visible element whose whole
 * text is the spec; `css=`, the visible elements a selector finds. `{ count, x, y, w, h }` in document pixels, `count` 1 when the
 * spec names exactly one place.
 */
async function originOnPage(page, spec) {
  const css = isCssTarget(spec);
  return (css ? cssLocator(page, spec) : page.locator(":root"))
    .evaluateAll(
      (elements, { spec: wanted, css: byCss }) => {
        const visible = (el) => {
          const box = el.getBoundingClientRect();
          if (box.width < 3 || box.height < 3) return false;
          const style = window.getComputedStyle(el);
          return style.visibility !== "hidden" && style.display !== "none";
        };
        let matches = [];
        if (byCss) {
          matches = elements.filter(visible);
        } else {
          const text = wanted.trim();
          const all = [...document.querySelectorAll("*")].filter((el) => visible(el) && (el.innerText ?? "").trim() === text && el.children.length < 12);
          /* Innermost only: a pressed button matches along with every wrapper around it. */
          matches = all.filter((el) => !all.some((other) => other !== el && el.contains(other)));
        }
        if (matches.length !== 1) return { count: matches.length };
        const box = matches[0].getBoundingClientRect();
        return { count: 1, x: Math.round(box.x + window.scrollX), y: Math.round(box.y + window.scrollY), w: Math.round(box.width), h: Math.round(box.height) };
      },
      { spec, css },
    )
    .catch(() => ({ count: 0 }));
}

/** How long an origin that measured outside the picture is read again until two readings agree, and how often. */
export const ORIGIN_REST_CAP_MS = 2000;
export const ORIGIN_REST_GAP_MS = 200;

/**
 * Step 5b, the interaction origins, measured: each wanted origin (`{ to, origin }`) resolves on the settled page to exactly one
 * visible control, in picture pixels, inside the picture. Returns `{ origins, misses }`, a miss being the claim it fails.
 * Main frame only (an iframe has its own coordinates). A reading with a miss is taken again until two readings agree (at most
 * ORIGIN_REST_CAP_MS), so a control still sliding into place is judged where it comes to rest; one still moving at the cap says so.
 */
export async function measureOrigins(page, wanted, { view, width, height, wholePage }, { capMs = ORIGIN_REST_CAP_MS, gapMs = ORIGIN_REST_GAP_MS } = {}) {
  const read = async () => {
    const found = [];
    for (const one of wanted ?? []) found.push(await originOnPage(page, one.origin));
    return found;
  };
  let reading = await read();
  let judged = judgeOrigins(wanted, reading, { view, width, height, wholePage });
  if (judged.misses.length === 0) return judged;
  const start = Date.now();
  let resting = false;
  while (Date.now() - start < capMs) {
    await page.waitForTimeout(gapMs);
    const next = await read();
    resting = JSON.stringify(next) === JSON.stringify(reading);
    reading = next;
    if (resting) break;
  }
  judged = judgeOrigins(wanted, reading, { view, width, height, wholePage });
  if (!resting) {
    const moving = ` (its position was still changing after ${((Date.now() - start) / 1000).toFixed(1)} s)`;
    judged.misses = judged.misses.map((one) => ({ ...one, claim: `${one.claim}${moving}` }));
  }
  return judged;
}

/** One reading of the origins (`originOnPage` each, in `wanted`'s order) judged against the picture: `{ origins, misses }`. */
export function judgeOrigins(wanted, reading, { view, width, height, wholePage }) {
  const origins = [];
  const misses = [];
  (wanted ?? []).forEach((one, at) => {
    const found = { ...(reading[at] ?? { count: 0 }) };
    /* Measured on the page; recorded from where the window stands, which is where the picture starts when it is not full length. */
    if (found.count === 1 && (view.x !== 0 || view.y !== 0)) {
      found.x -= Math.round(view.x);
      found.y -= Math.round(view.y);
    }
    if (found.count !== 1) {
      misses.push({ claim: `origin "${one.origin}" (edge to ${one.to}) resolves to exactly one visible place, and it resolved to ${found.count}`, met: false });
      return;
    }
    /* A few pixels of overhang is rounding at the crop line and is clamped in; more is a control the picture does not show. */
    const SLACK = 8;
    const overX = Math.max(0, -found.x) + Math.max(0, found.x + found.w - width);
    const overY = Math.max(0, -found.y) + Math.max(0, found.y + found.h - height);
    if (overX > SLACK || overY > SLACK) {
      /* Below a first-screen picture: the remedy is the frame's, not the page's. */
      const below = !wholePage && overX <= SLACK && found.y + found.h - height > SLACK;
      misses.push({
        claim: below
          ? `origin "${one.origin}" (edge to ${one.to}) sits inside the captured picture, and it sits below the first screen of a first-screen picture (at y ${found.y} on a ${width}x${height} shot): make the frame fullPage or point the edge at a place on the first screen`
          : `origin "${one.origin}" (edge to ${one.to}) sits inside the captured picture, and it measured at ${found.x},${found.y} ${found.w}x${found.h} on a ${width}x${height} shot`,
        met: false,
      });
      return;
    }
    origins.push({ to: one.to, origin: one.origin, x: Math.min(Math.max(found.x, 0), width - found.w), y: Math.min(Math.max(found.y, 0), height - found.h), w: found.w, h: found.h });
  });
  return { origins, misses };
}

/* ------------------------------------------------------------------ the shutter */

/**
 * The picture of the frame the page shows now, taken as the capture takes it (steps 1 to 5 of capture.mjs), with everything the
 * manifest keeps about it. The page has been opened and the frame's steps pressed; `own` is its context. `ctx`:
 *   shotViewport  the frame's size ({ w, h }), the page already laid out at it
 *   scale         device pixels per CSS pixel (settings `pictureScale`)
 *   mobile        the frame is taken by touch (a phone's viewport rules under the shutter)
 *   stack         the web stack (its dev overlays are hidden)
 *   forbid        the canvas's forbidden text
 *   partNames, drawnOptions   what `drawnParts` reads the parts by; atSelectors, the map's DOM slots counted on the page
 *   control       the frame's network rules on this page (`applyNetwork`), or null
 *   dismiss       closes the declared overlays showing now
 *   notes         where a note about the frame goes (an array)
 *   lap           marks the end of a phase (its name), for the frame's time line
 *   keepFocus     leave the focus where the steps put it (a second pass after the blur took a claim)
 *   watchFocus    read the claims before the blur when something holds the focus, and stop before the shutter when it took one
 *   unknownState  () => true once the states file said the pinned state does not exist
 *   quick         the explorer's shorter waits ({ quietMs, pauseMs, gapMs, claimMs, probe }), or null for the capture's own: a page the
 *                 explorer already read as still shows its claims now or never, so they get a moment, not the capture's budget
 *   release       end the shutter's own session after the picture, for a page that goes on being used
 * Returns everything the capture judges and records (see the end of the function); `focusTaken` (the claims the blur took) set
 * means no picture was taken.
 */
export async function shootFrame(page, own, screen, ctx) {
  const { shotViewport, scale = 1, mobile = false, stack = null, forbid = [], partNames = null, drawnOptions = {}, atSelectors = [], control = null, notes = [], keepFocus = false, watchFocus = false, quick = null } = ctx;
  const lap = ctx.lap ?? (() => undefined);
  const dismiss = ctx.dismiss ?? (async () => undefined);
  const quiet = quick?.quietMs ?? SETTLE_QUIET_MS;
  let neverLoaded = false;
  let stillMoving = 0;
  let unknownState = Boolean(ctx.unknownState?.());
  /** Step 0 and 1: every image made eager, then everything in the shot arrived (`wholePage`: down the whole page). */
  const ready = async (wholePage, timeout) => {
    await page.evaluate(EAGER).catch(() => undefined);
    /* A near-blank state (`sparse`) and a loading state (`loading`) may print no text at all. */
    await page.waitForFunction(LOADED, { wholePage, textless: Boolean(screen.sparse || screen.loading) }, { timeout }).catch(() => {
      neverLoaded = true;
    });
  };
  /** The text of every document in the page, its frames included, read by `fn`. */
  const readFrames = async (fn) => {
    const texts = [];
    for (const frame of page.frames()) texts.push(await frame.evaluate(fn).catch(() => ""));
    return texts.join("\n");
  };

  /* No hover in the picture unless the frame asks for one: a press leaves the pointer on the control it pressed. */
  if (!keepsPointer(screen.steps)) await pointerAway(page);

  /* Measure the loaded design, not the skeleton: the height is decided below, and a list still fetching measures short. So
     the declared claims are waited for first, bounded; on a miss it measures what is there and the claim fails later. */
  if (screen.expect?.length) {
    await page
      .waitForFunction(
        (needles) => {
          const text = document.body?.innerText ?? "";
          return needles.every((needle) => text.includes(needle));
        },
        screen.expect,
        { timeout: 15_000 },
      )
      .catch(() => undefined);
  }

  /* The page must be laid out at the width its picture claims (a scrollbar may cost a few pixels; a device apart may not). */
  const laidOutAt = await page.evaluate(() => window.innerWidth);
  if (Math.abs(laidOutAt - shotViewport.w) > 24) {
    throw new Error(`laid out at ${laidOutAt}px but its picture is ${shotViewport.w}px wide, so the viewport moved under this screen`);
  }
  /**
   * How tall the picture is, decided by the page: the taller of what the window scrolls (`doc`) and what the page's main inner
   * scroller hides (`inner`), because an app may scroll a content column and never the window. Only a scroller at least half
   * the viewport tall counts, and one inside something `position: fixed` (a dialog, sized to the viewport by definition) does
   * not: growing the window for it would photograph a dialog nobody at this size sees.
   */
  const scrolls = (await measurePage(page, shotViewport.h)) ?? { doc: shotViewport.h, inner: 0, innerPinned: false, surfaceOpen: false, contentBottom: shotViewport.h };
  const surfaceOpen = scrolls.surfaceOpen;
  if (screen.fullPage && surfaceOpen) notes.push(`${screen.id}: asks for the whole page, but a dialog, sheet, menu or popover is open, so one viewport was captured`);
  const pageHeight = Math.max(scrolls.doc, shotViewport.h + scrolls.inner);
  let wholePage = wholePageOf(screen, scrolls, shotViewport.h);
  if (screen.fullPage && !surfaceOpen && !wholePage && pageHeight > shotViewport.h * LONG_PAGE_SLACK)
    notes.push(`${screen.id}: a long-page measure revealed no content below one screen, so one viewport was captured`);
  let shotH = wholePage ? Math.min(pageHeight, MAX_PAGE_H) : shotViewport.h;
  /* An inner scroller is opened by growing the window, as a tall monitor would, never by editing its overflow (which reflows
     the page into something the design never is). */
  /* A frame taken by touch is never shot beyond the viewport: Chromium's beyond-viewport shutter drops touch emulation for the
     rest of the page's life ((pointer: coarse) turns fine, (hover: none) turns hover, maxTouchPoints 0), and an app that answers
     those media queries (a phones-only notice) redraws as a desktop page under the shutter. Its window is grown instead. */
  let grown = wholePage && (Boolean(mobile) || (scrolls.inner > 0 && scrolls.doc <= shotViewport.h));
  /* A page that scrolls the window, shot beyond the viewport, keeps what is pinned to the window where the window's bottom was:
     a bottom bar would land mid-picture. Such a page is opened by growing the window too, so the bar sits at the page's true
     bottom. A page with nothing pinned low keeps the shot beyond the viewport, so its picture is what it always was. */
  if (wholePage && !grown && scrolls.doc > shotViewport.h && (await page.evaluate(PINNED_LOW, shotViewport.h).catch(() => false))) grown = true;
  if (grown) {
    await page.setViewportSize({ width: shotViewport.w, height: shotH });
    await settle(page, quiet);
    /* A window grown to the page may lengthen the page (a section sized to the window): grown once more to what it is now. */
    const now = await page.evaluate(() => document.documentElement.scrollHeight).catch(() => shotH);
    if (now > shotH && shotH < MAX_PAGE_H) {
      shotH = Math.min(now, MAX_PAGE_H);
      await page.setViewportSize({ width: shotViewport.w, height: shotH });
      await settle(page, quiet);
    }
  }
  /* Everything below the fold is in the shot now, so it has to have arrived. */
  if (wholePage) await ready(true, LOAD_TIMEOUT_MS);
  /* A long shot must have content in its length, checked on the result: when the deepest visible leaf (containers stretch
     with the window and prove nothing) sits within one viewport, the extension revealed nothing and the frame is one screen. */
  if (wholePage) {
    const contentBottom = await page
      .evaluate(() => {
        let bottom = 0;
        for (const el of document.body.querySelectorAll("*")) {
          const isMedia = /^(IMG|VIDEO|CANVAS|SVG)$/.test(el.tagName);
          if (el.children.length > 0 && !isMedia) continue;
          const box = el.getBoundingClientRect();
          if (box.width < 2 || box.height < 2) continue;
          const edge = box.bottom + window.scrollY;
          if (edge > bottom) bottom = edge;
        }
        return bottom;
      })
      .catch(() => shotH);
    if (!contentBelow(contentBottom, shotViewport.h)) {
      wholePage = false;
      grown = false;
      shotH = shotViewport.h;
      await page.setViewportSize({ width: shotViewport.w, height: shotViewport.h });
      await settle(page, quiet);
      notes.push(`${screen.id}: a long-page measure revealed no content below one screen, so one viewport was captured`);
    }
  }
  /* Once more before the shutter: the wait above gave the page time to render more of itself. */
  await ready(wholePage, 15_000);

  /* Every document in the page, its frames included: an animation inside a mounted frame can ruin a capture too. */
  const inEveryFrame = async (fn, arg) => {
    for (const frame of page.frames()) await frame.evaluate(fn, arg).catch(() => undefined);
  };
  lap("page height");
  await inEveryFrame(VIDEOS_AT_START);
  await inEveryFrame(PAUSE_ENDLESS);
  for (const frame of page.frames()) {
    await frame.waitForFunction(NOTHING_RUNNING, null, { timeout: ANIMATION_TIMEOUT_MS }).catch(async () => {
      /* Counted, not failed: the freeze pins what is left and the two identical shots prove the picture is still. */
      stillMoving += await frame.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length).catch(() => 1);
    });
  }
  /* The claims as they stand before the blur, read only when something holds the focus: a claim seen here and missing after the
     claim wait was taken by the blur, which the live pass and the check never do. */
  let beforeBlur = null;
  if (!keepFocus && watchFocus) {
    let focused = false;
    for (const frame of page.frames())
      if (await frame.evaluate(() => Boolean(document.activeElement && document.activeElement !== document.body && document.activeElement !== document.documentElement)).catch(() => false)) focused = true;
    if (focused) beforeBlur = await readClaims(page, { claims: screen.expect ?? [], selector: screen.expectSelector ?? null, wholePage }).catch(() => null);
  }
  await inEveryFrame(FREEZE, { blur: !keepFocus });
  /* Again after the freeze: a page that restarted its video meanwhile is put back on the first frame. */
  await inEveryFrame(VIDEOS_AT_START);
  await hideDevOverlay(page, stack);
  lap("motion");

  /**
   * `focus: "<selector>"` puts the focus back after the freeze blurred it, for a frame of someone typing, with the caret at the
   * end of the field (and invisible, so the two shots agree). It is a claim: a selector that stops matching fails the frame.
   */
  let focusClaim = null;
  if (screen.focus) {
    const target = await page.$(screen.focus).catch(() => null);
    if (target) {
      await target.focus().catch(() => undefined);
      await page
        .evaluate((selector) => {
          const node = document.querySelector(selector);
          if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) {
            const end = node.value.length;
            node.setSelectionRange(end, end);
          }
        }, screen.focus)
        .catch(() => undefined);
    }
    focusClaim = { claim: `focus on ${screen.focus}`, met: await page.evaluate((selector) => document.activeElement === document.querySelector(selector), screen.focus).catch(() => false) };
  }

  /* The visible controls and labels of every document, kept on the shot: an option is compared with today's screen by them. */
  const readControls = async () => {
    const all = [];
    for (const frame of page.frames()) all.push(...(await frame.evaluate(CONTROLS).catch(() => [])));
    return [...new Set(all)];
  };
  /* Every short line it prints: an option's own words, which today's labels are looked for in. */
  const readWords = async () => {
    const all = [];
    for (const frame of page.frames()) all.push(...(await frame.evaluate(WORDS).catch(() => [])));
    return [...new Set(all)].slice(0, 2000);
  };
  const readWholeDocument = () => readFrames(() => document.body?.innerText ?? "");

  /* A skeleton is not a screen: the placeholders still on screen, in the page and in every frame it mounts. */
  const countSkeletons = async () => {
    let count = 0;
    for (const frame of page.frames()) count += await frame.evaluate((selector) => document.querySelectorAll(selector).length, PLACEHOLDERS).catch(() => 0);
    return count;
  };
  /**
   * First, the pin itself: `CanvasStatePin` sets `data-canvas-pinned` on `<html>` once the store holds the pinned state and the
   * page has rendered with it; everything else is satisfiable by the default rendering (trap 19). A pin that never arrives is
   * one claim that names the cause, not every claim missing (the pinned body is hidden, so its text reads empty).
   */
  let pinned = true;
  if (screen.state) {
    pinned = await page
      .waitForFunction(() => document.documentElement.hasAttribute("data-canvas-pinned"), { timeout: PIN_TIMEOUT_MS })
      .then(() => true)
      .catch(() => false);
    /* A state the states file does not have: the page is the default rendering, so nothing on it is evidence for this frame. */
    const mark = await page.evaluate(() => document.documentElement.getAttribute("data-canvas-pinned")).catch(() => null);
    if (mark === "unknown") unknownState = true;
    if (ctx.unknownState?.()) unknownState = true;
    if (unknownState) pinned = false;
  }

  /* A second pass: an overlay that opened late (a promo on a timer) is gone before the claims are read. */
  await dismiss(page);
  const wanted = pinned ? (screen.expect ?? []) : [];
  /* Every frame waits for its placeholders, except one that is a loading state (`loading: true`, or a hold rule that was hit):
     its placeholders are its picture. A frame that moves on its own (`animated`) waits a shorter while and is never failed for
     what is left. */
  const loadingOnPurpose = loadingState(screen, control);
  let skeletons = loadingOnPurpose ? 0 : await countSkeletons();
  if (skeletons > 0) {
    const settleBy = Date.now() + (screen.animated ? ANIMATED_PLACEHOLDER_MS : (quick?.claimMs ?? CLAIM_BUDGET_MS));
    while (Date.now() < settleBy && skeletons > 0) {
      await page.waitForTimeout(250);
      skeletons = await countSkeletons();
    }
    if (screen.animated && skeletons > 0) {
      console.log(`  ${screen.id}: ${skeletons} placeholder(s) still on screen after ${ANIMATED_PLACEHOLDER_MS / 1000}s; if this frame is a loading state, declare it \`loading: true\``);
      skeletons = 0;
    }
  }
  /* The claims as every tool reads them (`readClaims` in steps.mjs): words and an `expectSelector` count where they are seen
     on top, never under another surface; the selector in the frame's own document or any nested one. */
  const readAll = () => readClaims(page, { claims: wanted, selector: screen.expectSelector ?? null, wholePage });
  let seen = await readAll();
  let pageText = seen.text;
  lap("placeholders");
  let selectorMet = seen.selector !== false;
  /* A rule of this frame's own is a claim too: the page has to have ASKED for what the capture holds, fails or answers. */
  const unmet = () => control?.unmet() ?? [];
  const allMet = () => seen.met && unmet().length === 0;
  if (!allMet()) {
    const until = Date.now() + (quick?.claimMs ?? CLAIM_BUDGET_MS);
    while (Date.now() < until && !allMet()) {
      await page.waitForTimeout(250);
      seen = await readAll();
      pageText = seen.text;
      selectorMet = seen.selector !== false;
    }
  }
  lap("claims");
  /* What the blur took: shown before it and still missing after the claim wait. No picture is taken from this try. */
  if (beforeBlur) {
    const taken = wanted.filter((claim) => beforeBlur.seen.has(claim) && !seen.seen.has(claim));
    if (pinned && screen.expectSelector && beforeBlur.selector === true && seen.selector === false) taken.push(screen.expectSelector);
    if (taken.length > 0) return { focusTaken: taken };
  }
  const claims = wanted.map((claim) => ({ claim: unseenWhy(seen, claim) ? `${claim} (on the page, but ${unseenWhy(seen, claim)})` : claim, met: seen.seen.has(claim) }));
  for (const rule of unmet()) claims.push({ claim: unmetClaim(rule), met: false });
  if (skeletons > 0) claims.push({ claim: `the surface finished loading within ${CLAIM_BUDGET_MS / 1000}s (${skeletons} placeholder(s) still on screen)`, met: false });
  if (!unknownState && !pinned) claims.push({ claim: `the pinned state "${screen.state}" was applied within ${PIN_TIMEOUT_MS / 1000}s`, met: false });
  /* `expectMissing` is the positive claim inverted, so it reads the frame's own surface; the page behind a dialog is full of
     other states' words. */
  const wholeText = await readWholeDocument();
  let controls = await readControls();
  let words = await readWords();
  /* What the picture shows, in document pixels: a full-length picture is the page from its top; any other is the window where it
     stands, scrolled or not (a press on a control below the fold scrolls the window to it, and a sheet it opens is drawn there). */
  const scroll = wholePage ? { x: 0, y: 0 } : await page.evaluate(() => ({ x: window.scrollX, y: window.scrollY })).catch(() => ({ x: 0, y: 0 }));
  const view = { x: scroll.x, y: scroll.y, w: shotViewport.w, h: shotH };
  /* A frame scoped to one surface (`scopeWords`) is that surface: the smallest part of the page holding all its words, with the
     room an option page gives a part around it. Its picture is cropped to that box and it keeps only what that box prints. */
  let crop = null;
  if (screen.scopeWords?.length) {
    const scope = await page
      .evaluate((scopeWords) => {
        let best = null;
        for (const el of document.body.querySelectorAll("*")) {
          const text = el.innerText ?? "";
          if (!scopeWords.every((one) => text.includes(one))) continue;
          if (!best || text.length < best.text.length) {
            const box = el.getBoundingClientRect();
            best = { text, box: { x: box.x + window.scrollX, y: box.y + window.scrollY, w: box.width, h: box.height } };
          }
        }
        return best;
      }, screen.scopeWords)
      .catch(() => null);
    if (scope === null) notes.push(`${screen.id}: no part of the page holds all of ${JSON.stringify(screen.scopeWords)}, so the whole page is compared`);
    else {
      controls = controls.filter((one) => scope.text.includes(one));
      words = words.filter((one) => scope.text.includes(one));
      const room = 32;
      const x = Math.max(view.x, Math.floor(scope.box.x - room));
      const y = Math.max(view.y, Math.floor(scope.box.y - room));
      crop = { x, y, w: Math.min(view.x + view.w - x, Math.ceil(scope.box.w + room * 2)), h: Math.min(view.y + view.h - y, Math.ceil(scope.box.h + room * 2)) };
    }
  }
  /* Where an exploration option sits in the picture (`[data-explore-state]`), so the options of a panel are compared by their own
     layout and not by the page around them: the element's box, or its children's when it lays out nothing itself. */
  let optionBox = await page
    .evaluate(() => {
      const element = document.querySelector("[data-explore-state]");
      if (!element) return null;
      const own = element.getBoundingClientRect();
      const boxes = own.width > 0 && own.height > 0 ? [own] : [...element.children].map((child) => child.getBoundingClientRect()).filter((box) => box.width > 0 && box.height > 0);
      if (boxes.length === 0) return null;
      const left = Math.min(...boxes.map((box) => box.left));
      const top = Math.min(...boxes.map((box) => box.top));
      return { x: left + window.scrollX, y: top + window.scrollY, w: Math.max(...boxes.map((box) => box.right)) - left, h: Math.max(...boxes.map((box) => box.bottom)) - top };
    })
    .catch(() => null);
  /* Where the picture starts on the page, and its size: every box recorded on the shot is measured from here. */
  const pictureAt = crop ? { x: crop.x, y: crop.y } : { x: view.x, y: view.y };
  const pictureSize = { w: crop ? crop.w : view.w, h: crop ? crop.h : view.h };
  if (optionBox && (pictureAt.x !== 0 || pictureAt.y !== 0)) optionBox = { ...optionBox, x: optionBox.x - pictureAt.x, y: optionBox.y - pictureAt.y };
  for (const absent of screen.expectMissing ?? []) claims.push({ claim: `nothing saying "${absent}"`, met: !pageText.includes(absent) });
  /* Canvas-wide forbidden text, checked on every frame against the whole document: the tripwire for an overlay. */
  for (const banned of forbid ?? []) claims.push({ claim: `nothing saying "${banned}" , text this canvas forbids on every frame`, met: !wholeText.includes(banned) });
  /* The canvas's own markup printed as text (a marker comment where JSX reads it as text): a broken frame, on every canvas. */
  const markers = markersIn(wholeText, screen.expect);
  if (markers.length > 0) claims.push({ claim: markerClaim(markers), met: false });
  if (focusClaim) claims.push(focusClaim);
  if (screen.expectSelector)
    claims.push({ claim: !selectorMet && seen.selectorCover ? `${screen.expectSelector} (on the page, but under another surface (${seen.selectorCover}))` : screen.expectSelector, met: selectorMet });

  /* Late arrivals finish their entrance: a surface that mounted after the freeze would be pinned at frame zero of its entry
     animation, invisible in both proof shots. So every animation is driven to its end right before the shutter (trap 49). */
  const finishAll = async () => {
    for (const frame of page.frames()) {
      await frame
        .evaluate(() => {
          for (const animation of document.getAnimations()) {
            try {
              animation.finish();
            } catch {
              animation.cancel();
            }
          }
        })
        .catch(() => undefined);
    }
  };
  await finishAll();
  await page.waitForTimeout(quick?.pauseMs ?? 150);

  /* Step 4b, the photography arrived, counted in every document. TWO KINDS OF HOLE: an image not yet `complete` is on its way
     (a second pass can catch it), one that is complete with no natural size has finished FAILING (`broken`, a dead file). */
  let media = { shown: 0, empty: 0, broken: 0 };
  const brokenSources = [];
  for (const frame of page.frames()) {
    const counted = await frame
      .evaluate((all) => {
        let shown = 0;
        let empty = 0;
        let broken = 0;
        const sources = [];
        for (const image of [...document.images]) {
          const box = image.getBoundingClientRect();
          const onScreen = box.width > 2 && box.height > 2 && (all || (box.bottom > 0 && box.top < window.innerHeight)) && box.right > 0 && box.left < window.innerWidth;
          if (!onScreen) continue;
          shown += 1;
          if (image.naturalWidth !== 0) continue;
          empty += 1;
          if (image.complete) {
            broken += 1;
            if (sources.length < 3) sources.push(image.currentSrc || image.getAttribute("src") || "(no src)");
          }
        }
        return { shown, empty, broken, sources };
      }, wholePage)
      .catch(() => ({ shown: 0, empty: 0, broken: 0, sources: [] }));
    media = { shown: media.shown + counted.shown, empty: media.empty + counted.empty, broken: media.broken + counted.broken };
    brokenSources.push(...counted.sources);
  }

  /* Step 5, identical twice over. */
  lap("measure");
  /* Safari's engine (a Tauri app's pages) has no DevTools shutter: its pictures are PNG screenshots encoded to WebP (webkit-shot.mjs),
     at the context's own scale, which the capture and the explorer open it with. */
  const webkit = isWebKitPage(page);
  const cdp = webkit ? null : await own.newCDPSession(page);
  /* The shutter's own session carries the viewport: a clipped `Page.captureScreenshot` from a second session makes installed
     Chrome drop Playwright's emulation and lay the page out at its window's height (trap 45). */
  let laidOut, probed, image, stable, tries, takes, loading, motion, small, flat, shotAt, declaredLoading;
  for (let attempt = 0; ; attempt += 1) {
    laidOut = page.viewportSize() ?? { width: shotViewport.w, height: shotViewport.h };
    if (cdp)
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width: laidOut.width,
        height: laidOut.height,
        deviceScaleFactor: scale,
        /* A frame taken by touch keeps its phone's viewport rules under the shutter. */
        mobile: Boolean(mobile),
      });
    const shoot = async (at = 1) => {
      const clip = { x: pictureAt.x, y: pictureAt.y, width: pictureSize.w, height: pictureSize.h };
      if (webkit) return webkitShot(page, { clip, fullPage: wholePage && !grown, at, quality: QUALITY });
      const { data } = await cdp.send("Page.captureScreenshot", {
        format: "webp",
        quality: QUALITY,
        /* Beyond the viewport only when the WINDOW is what scrolls; a grown window already shows the whole page. The clip is
           this screen's width and the recorded height, so the manifest and the file cannot disagree. */
        captureBeyondViewport: wholePage && !grown,
        clip: { ...clip, scale: at },
      });
      return Buffer.from(data, "base64");
    };
    /* An `animated` surface cannot produce the same bytes twice, so its last shot is accepted as one instant of it; the loop
       still runs in full, because the retries are also the page's settling time. */
    /* The explorer's page has already held still for its reads: one full picture between two small copies, which must come out
       identical (`quick.probe`), proves the same as two identical full pictures at a third of the encoding. */
    probed = null;
    if (quick?.probe) {
      /* The first picture after the shutter's viewport is set can still differ (the page answers the new metrics): one small copy
         is taken and dropped first. A probe that differs falls back to the capture's own two full pictures. */
      await shoot(SMALL_SCALE).catch(() => null);
      const first = await shoot(SMALL_SCALE).catch(() => null);
      const full = await shoot();
      await page.waitForTimeout(quick.gapMs ?? 120);
      const last = await shoot(SMALL_SCALE).catch(() => null);
      if (first && last && first.equals(last)) probed = { image: full, stable: true, tries: 2, takes: null, small: last };
    }
    /* Without a probe that held, the capture's own proof, at the capture's own pace: what moves for a while (a chart drawing itself)
       gets the capture's time to stop. */
    ({ image, stable, tries, takes } = probed ?? (await stableShot(page, () => shoot(), { before: finishAll })));
    /* Still different after the capture's own pace: a page that redraws itself on every animation frame (a canvas turntable, a
       transform loop) never holds still by itself. Its animation-frame callbacks are held for one more run of shots and let go
       after the small copy, so the loop shows one frame; its clock runs on, and a page whose content changes by a timer or by
       CSS is still caught as moving. Motion that ends had the first run to end in, so it is never held halfway. An `animated`
       frame keeps its moving shots, which measure what moves. */
    let heldFrames = false;
    try {
      if (!stable && !screen.animated) {
        heldFrames = true;
        await inEveryFrame((on) => window.__canvasHoldFrames?.(on), true);
        const again = await stableShot(page, () => shoot(), { before: finishAll });
        if (again.stable) {
          ({ image, stable, takes } = again);
          tries += again.tries;
        }
      }
      /* A loading mark drawn in the picture, read the moment it was taken: the words alone can hold a line the picture does not show. */
      declaredLoading = loadingState(screen, control);
      loading = declaredLoading || screen.sparse ? null : await page.evaluate(VISIBLE_LOADING, { selector: LOADING_MARKS, area: { x: pictureAt.x, y: pictureAt.y, w: pictureSize.w, h: pictureSize.h } }).catch(() => null);
      /* What moves on its own, measured while the page is still open: where an `animated` frame's shots differ. */
      motion = null;
      if (screen.animated && !stable && takes?.length > 1) {
        try {
          motion = await motionOnPage(page, await motionBoxes(own, takes, scale), { origin: pictureAt, picture: pictureSize });
        } catch {
          motion = null;
        }
      }
      /* Optional: a frame without its small copy is drawn from the full picture. */
      small = probed ? probed.small : await shoot(SMALL_SCALE).catch(() => null);
    } finally {
      if (heldFrames) await inEveryFrame((on) => window.__canvasHoldFrames?.(on), false);
    }
    /* How flat the picture is (`FLAT_SHARE`), read from the full picture (a small copy blurs a short line into a wider patch): the
       capture and the check compare it with the frame's words and the other frames of its page (`nearlyEmpty`). */
    flat = await page.evaluate(FLAT_SHARE, image.toString("base64")).catch(() => null);
    lap("shots");
    /* The page was still the height its picture claims when the shutter closed. */
    const windowNow = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight, content: document.documentElement.scrollWidth })).catch(() => ({ w: laidOut.width, h: laidOut.height, content: laidOut.width }));
    shotAt = windowNow.h;
    if (shotAt === laidOut.height) break;
    /* A phone page wider than its screen: the phone browser widens its window to the page and every side grows by the same
       factor, with the emulation in place. The picture is drawn at the page's own scale, so it stands; the overflow is said. */
    const zoom = windowNow.w / laidOut.width;
    if (mobile && windowNow.w > laidOut.width && windowNow.content >= windowNow.w && Math.abs(shotAt - laidOut.height * zoom) <= 2) {
      notes.push(`${screen.id}: the page is ${windowNow.w - laidOut.width}px wider than its ${laidOut.width}px screen, so a phone shows it zoomed out; the picture shows its first ${laidOut.width}px`);
      break;
    }
    /* Otherwise the window's height moved under the shutter: taken again once in the same run, a grown window sized to the
       height the page now measures, so a frame that holds still at its new size is kept. */
    if (attempt > 0 || !grown || crop) throw new Error(`laid out ${shotAt}px tall during the shots but its viewport is ${laidOut.height}px, so the browser dropped the viewport under the shutter`);
    shotH = Math.min(shotAt, MAX_PAGE_H);
    view.h = shotH;
    pictureSize.h = shotH;
    await page.setViewportSize({ width: shotViewport.w, height: shotH });
    await settle(page, quiet);
    await ready(wholePage, 15_000);
    notes.push(`${screen.id}: its window measured ${shotAt}px tall during the shots instead of ${laidOut.height}px, so it was taken again at that height in this run`);
  }

  const measured = await measureOrigins(page, screen.origins, { view, width: shotViewport.w, height: shotH, wholePage });
  claims.push(...measured.misses);

  /* Step 5c, the parts it draws, on the settled page: its Design System parts and the controls screen code drew by hand. */
  const drawn = await drawnParts(page, partNames, { origin: pictureAt, picture: pictureSize, ...drawnOptions });
  /* The map's `at` selectors, counted on this frame's page: the option a frame draws is left out of its own count. */
  const atCounts =
    atSelectors.length > 0
      ? await page
          .evaluate(
            (selectors) =>
              Object.fromEntries(
                selectors.map((at) => {
                  try {
                    return [at, [...document.querySelectorAll(at.replace(/^css=/, ""))].filter((one) => !one.closest("[data-explore-state]")).length];
                  } catch {
                    return [at, 0];
                  }
                }),
              ),
            atSelectors,
          )
          .catch(() => null)
      : null;
  lap("parts");
  /* Step 5d, a video is not the design while it streams: its box is left out of what changed, like what an animated frame moves. */
  const unsettled = await page
    .evaluate(
      ({ origin, picture }) =>
        [...document.querySelectorAll("video")]
          .filter((video) => video.readyState < 2 || !video.paused)
          .map((video) => {
            const rect = video.getBoundingClientRect();
            const x = Math.max(0, rect.x + window.scrollX - origin.x);
            const y = Math.max(0, rect.y + window.scrollY - origin.y);
            const w = Math.min(picture.w, rect.x + window.scrollX - origin.x + rect.width) - x;
            const h = Math.min(picture.h, rect.y + window.scrollY - origin.y + rect.height) - y;
            return w >= 2 && h >= 2 ? { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) } : null;
          })
          .filter(Boolean),
      { origin: pictureAt, picture: pictureSize },
    )
    .catch(() => []);
  /* The shutter's session goes with its viewport rules: the page is laid out by the context's own from here on. */
  if (ctx.release && cdp) await cdp.detach().catch(() => undefined);

  return {
    focusTaken: null,
    wanted,
    seen,
    pinned,
    unknownState,
    neverLoaded,
    stillMoving,
    wholePage,
    grown,
    scrolls,
    view,
    shotH,
    w: crop ? crop.w : shotViewport.w,
    h: crop ? crop.h : shotH,
    claims,
    originMisses: new Set(measured.misses),
    origins: measured.origins,
    wholeText,
    controls,
    words,
    loading,
    declaredLoading,
    flat,
    optionBox,
    media,
    brokenSources,
    image,
    stable,
    tries,
    takes,
    motion,
    small,
    drawn,
    atCounts,
    unsettled,
  };
}

/* ------------------------------------------------------------------ what a picture is recorded as */

/**
 * The manifest entry of a picture (`shots/<slug>/manifest.json`): `shot` is what `shootFrame` returned, `extra` holds what only
 * the caller knows (`stamp`, `capturedAt`, `scale`, `network`).
 */
export function shotEntry(screen, shot, { stamp, capturedAt = new Date().toISOString(), scale = 1, network = null } = {}) {
  const file = `${screen.id}.webp`;
  return {
    screenId: screen.id,
    url: screen.url,
    file,
    /* THIS screen's size, which the canvas lays the frame out by. */
    w: shot.w,
    h: shot.h,
    /* Device pixels per CSS pixel, present only when not 1: `w`, `h`, `small` and every box here stay CSS pixels. */
    ...(scale !== 1 ? { scale } : {}),
    wholePage: shot.wholePage,
    bytes: shot.image.byteLength,
    /* The size of the copy in `small/`. */
    ...(shot.small ? { small: { w: Math.round(shot.w * SMALL_SCALE), h: Math.round(shot.h * SMALL_SCALE) } } : {}),
    capturedAt,
    claims: shot.claims,
    stable: shot.stable,
    /* Declared perpetual motion: the oracle reads this to skip its own stability verdict. */
    animated: Boolean(screen.animated),
    tries: shot.tries,
    hash: createHash("sha256").update(shot.image).digest("hex").slice(0, 16),
    /* The counts, and the addresses of up to three images that finished failing, so the check can name them. */
    images: shot.brokenSources?.length > 0 ? { ...shot.media, sources: shot.brokenSources } : shot.media,
    /* Animations that never ended and were pinned mid-flight. Zero is the normal answer. */
    pausedMidFlight: shot.stillMoving,
    /* What this picture is OF: the next capture's selection reads it. */
    stamp,
    /* What an option is compared with today's screen by (`removedControls` in visual-delta.mjs). */
    controls: shot.controls,
    words: shot.words,
    /* A loading mark drawn in the picture when it was taken (`VISIBLE_LOADING`), present only then. */
    ...(shot.loading ? { loading: shot.loading } : {}),
    /* How flat the picture is (`FLAT_SHARE`), present when it could be read: a nearly empty picture is judged by it (`nearlyEmpty`). */
    ...(typeof shot.flat === "number" ? { flat: shot.flat } : {}),
    /* Present only when declared: an empty field would say "measured, found none". */
    ...(screen.origins?.length ? { origins: shot.origins } : {}),
    ...(shot.optionBox ? { option: { x: Math.round(shot.optionBox.x), y: Math.round(shot.optionBox.y), w: Math.round(shot.optionBox.w), h: Math.round(shot.optionBox.h) } } : {}),
    /* Measured only where the page keeps React's records; absent otherwise, never an empty "found none". */
    /* A plain page's raw controls are kept before any Design System exists (`drawnParts`), for the Cleanup audit. */
    ...(shot.drawn?.parts ? { parts: shot.drawn.parts, copies: shot.drawn.copies } : shot.drawn?.copies ? { copies: shot.drawn.copies } : {}),
    /* Every component that drew what, with boxes: what the Design System is selected from (system-generate.mjs). */
    ...(shot.drawn?.drew ? { drew: shot.drawn.drew } : {}),
    /* A plain page's: which classes its reader knew as parts (`knownOf` in drawn-parts.mjs). */
    ...(shot.drawn?.known ? { known: shot.drawn.known } : {}),
    /* Present only on a canvas whose map names a DOM slot (`at`). */
    ...(shot.atCounts ? { atCounts: shot.atCounts } : {}),
    ...(network ? { network } : {}),
  };
}

/**
 * Why a picture is refused or failed, each problem once: `reason` says why a picture is refused, `line` is its failure when the
 * picture is written anyway. `shot` holds `image` (or `bytes`), `wholeText` (or `chars`), `claims`, `neverLoaded`, `stable`,
 * `media`; `kept` is the manifest entry it would replace (and `keptExists`, `keptShown`), `scale` this run's picture scale.
 */
export function shotProblems(screen, shot, { kept = null, keptExists = false, keptShown = false, scale = 1 } = {}) {
  const bytes = shot.image ? shot.image.byteLength : shot.bytes;
  const media = shot.media ?? { shown: 0, empty: 0, broken: 0 };
  const unarrived = media.empty - media.broken;
  /* A picture far smaller than the one it replaces, from a page with almost no text, is a page that did not arrive. */
  const broken = brokenShot({
    bytes,
    /* Sizes in bytes compare only between pictures of one scale: a 1x picture after a 2x one is smaller by nature. */
    previousBytes: keptExists && (kept.scale ?? 1) === scale ? kept.bytes : undefined,
    chars: shot.chars ?? textLength(shot.wholeText ?? ""),
    sparse: Boolean(screen.sparse),
  });
  /* A broken image refuses the picture only when the old one had fewer holes, and never goes to the second pass. */
  const worseImages = brokenImagesVerdict({ broken: media.broken, previousHoles: keptExists ? (kept.images?.broken ?? kept.images?.empty ?? 0) : undefined, declared: Boolean(screen.brokenImages) });
  const missed = shot.claims.filter((one) => !one.met);
  const problems = [
    missed.length > 0 && { reason: "a claim it does not prove", line: `captured a page that does not have ${missed.map((one) => `"${one.claim}"`).join(", ")}` },
    shot.neverLoaded && { reason: "a page that never finished arriving", line: "gave up waiting for the page to finish arriving" },
    bytes < MIN_BYTES && !screen.sparse && { reason: "a blank page", line: `the picture is ${bytes} bytes, which is a blank page` },
    broken && { reason: broken },
    !screen.brokenImages && unarrived > 0 && { reason: `images that never loaded (${unarrived} of ${media.shown})`, line: `${unarrived} of ${media.shown} images on screen never loaded, so the picture has holes in it` },
    worseImages && { reason: worseImages },
    /* A picture that never held still is hidden on the canvas: written over one the canvas shows, it would take the frame away. */
    !shot.stable && !screen.animated && keptShown && { reason: "a picture that never held still" },
    Boolean(screen.brokenImages) && media.shown > 0 && media.empty === 0 && { reason: "no broken image on a screen declared broken: the bug healed", line: "declared broken images and every image loaded: the bug healed, so update the declaration" },
  ].filter(Boolean);
  return { problems, missed, worseImages, unarrived };
}

/* ------------------------------------------------------------------ what a picture is of */

/**
 * The project files a frame's runtime inputs come from: its storage files, the states file of a pinned frame, its DOM option.
 * `runtimeParts` is what `runtimeParts` in runtime-bundle.mjs found for the canvas.
 */
export function runtimeSources(screen, { root, settings, runtimeParts = { states: null, options: [] } }) {
  const files = [];
  try {
    files.push(...storageFiles(screen, settings, root));
  } catch {
    /* Refused before anything opens (the capture's declaration check). */
  }
  if (runtimeParts.states && pinnedState(screen.url)) files.push(STATES_FILE);
  const asked = optionOf(`http://canvas.invalid${String(screen.url ?? "")}`);
  const option = asked ? (runtimeParts.options ?? []).find((one) => one.name === asked.name) : null;
  if (option) files.push(path.relative(root, option.file).split(path.sep).join("/"));
  return files;
}

/**
 * What a screen is made of, hashed: everything it imports, the file that implements its pinned state, and the declaration
 * itself (capture.mjs, "Changed frames only"). `ctx`: `root`, `declaration` (the canvas's, for its network rules), `settings`,
 * `runtimeParts`, `globalInputs` (the inputs no import graph reaches).
 */
export function frameStamp(screen, ctx) {
  const { root, declaration, settings } = ctx;
  if (fromOtherApp(screen)) return { product: {}, decl: declStamp(screen, declaration, settings), sources: {}, slotless: {} };
  const sources = {};
  const slotless = {};
  const entries = [...(screen.source ?? []), ...(ctx.globalInputs ?? []), ...runtimeSources(screen, ctx)];
  /* A pinned screen depends on its own pin, not on every canvas's pins in the same file. An unpinned screen depends on no pin. */
  const product = {};
  const pin = pinnedState(screen.url);
  if (pin) {
    sources[pinKey(pin)] = product[pinKey(pin)] = sourceStamp(root, pinKey(pin));
    for (const spec of pinImports(root, pin)) {
      const file = resolveSpecifier(spec, path.join(root, PINS_FILE), root);
      if (file) entries.push(path.relative(root, file));
    }
  }
  for (const file of filesReachedFrom(entries, root, { stopAt: [PINS_FILE, OPTION_REGISTRY] })) {
    /* The viewer is in no picture: a core change that could affect captures goes through `--all`. */
    if (file.startsWith("design-canvas/core/")) continue;
    const at = path.join(root, file);
    sources[file] = existsSync(at) ? createHash("sha256").update(readFileSync(at)).digest("hex").slice(0, 16) : "missing";
    /* The file as a frame that asks for no option draws it: no local line, so no slot line (`pictureStamp` in recapture.mjs). */
    if (existsSync(at) && /\.(tsx?|jsx?)$/.test(file)) slotless[file] = pictureStamp(readFileSync(at, "utf8"));
    product[file] = existsSync(at) ? productStamp(readFileSync(at, "utf8")) : "missing";
  }
  return { product, decl: declStamp(screen, declaration, settings), sources, slotless };
}

/* ------------------------------------------------------------------ the explorer's pictures, handed to the capture */

/**
 * Where an explorer run keeps the pictures it took (`design-canvas/rounds/explored/<slug>/`): `index.json` (the address and scale
 * they were taken at, and per frame its manifest entry, stamp included, and the length of its text), `pictures/<id>.webp` and
 * `small/<id>.webp`. The capture adopts a picture whose frame it would photograph with the same stamp (`readHandOver`).
 */
export const handOverDir = (canvasDir, slug) => path.join(canvasDir, "rounds", "explored", slug);

/** Write one picture the explorer took, before its index (the index names only pictures on disk). */
export function writeHandOverPicture(canvasDir, slug, id, { image, small }) {
  const dir = handOverDir(canvasDir, slug);
  mkdirSync(path.join(dir, "pictures"), { recursive: true });
  writeFileSync(path.join(dir, "pictures", `${id}.webp`), image);
  if (small) {
    mkdirSync(path.join(dir, "small"), { recursive: true });
    writeFileSync(path.join(dir, "small", `${id}.webp`), small);
  } else rmSync(path.join(dir, "small", `${id}.webp`), { force: true });
}

/** The index of an explorer run's pictures: `{ base, scale, shots: { <id>: { entry, chars } } }`. */
export function writeHandOverIndex(canvasDir, slug, index) {
  const dir = handOverDir(canvasDir, slug);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "index.json"), `${JSON.stringify(index)}\n`);
}

/**
 * A page's timers of `minMs` or more are held: they never fire, so content that turns on its own (a story's next card, a
 * carousel) stays as it first shows, and the count of held timers (`__canvasSlowHeld`) tells a press that started one. Shorter
 * timers (an animation's end, a sheet's closing) run as usual. Given a number, every slow timer is held (a one-page app). Given
 * `{ minMs, fromSettle: true }`, the slow timers the page sets while it loads still fire (a splash that shows the content after
 * a few seconds), and only those set once the page has settled (`armHold`) or a person pressed are held. Self-contained.
 */
export const HOLD_SLOW_TIMERS = (options) => {
  if (window.__canvasSlowHeld !== undefined) return;
  const minMs = typeof options === "number" ? options : options.minMs;
  const fromSettle = typeof options === "object" && options !== null && Boolean(options.fromSettle);
  let armed = !fromSettle;
  window.__canvasArmHold = () => {
    armed = true;
  };
  if (fromSettle)
    for (const type of ["pointerdown", "mousedown", "touchstart", "keydown"])
      window.addEventListener(type, (event) => event.isTrusted && (armed = true), { capture: true });
  window.__canvasSlowHeld = 0;
  /* The page's own timeout, kept for the canvas's own waits in the page (the shutter's wait for a video's first frame). */
  window.__canvasRealTimeout = window.setTimeout.bind(window);
  /* The short timeouts still to fire (a sheet's hiding after it closed): the page is idle once none is left (`__canvasPending`). */
  const pending = new Set();
  window.__canvasPending = () => pending.size;
  const realClear = window.clearTimeout.bind(window);
  window.clearTimeout = (id) => {
    pending.delete(id);
    return realClear(id);
  };
  for (const name of ["setTimeout", "setInterval"]) {
    const real = window[name].bind(window);
    window[name] = (handler, ms, ...rest) => {
      if (typeof handler !== "function") return real(handler, ms, ...rest);
      if (!(Number(ms) >= minMs)) {
        if (name === "setInterval") return real(handler, ms, ...rest);
        const id = real((...args) => {
          pending.delete(id);
          handler(...args);
        }, ms, ...rest);
        pending.add(id);
        return id;
      }
      /* Set while the page was still loading: it fires, as it would for a visitor. */
      if (!armed) return real(handler, ms, ...rest);
      window.__canvasSlowHeld += 1;
      return real(() => undefined, 2_147_483_647);
    };
  }
};
/* A toast's own timer (two and a half seconds is common) is held too, so a toast is photographed as it shows. */
export const SLOW_TIMER_MS = 2000;
/**
 * The page's time, made stoppable: `__canvasFreezeTime(true)` stops `Date` (a new date, `Date.now()`), `performance.now()` and
 * the time an animation frame is given, and `__canvasFreezeTime(false)` lets them run on. A person's input (a press, a key, a
 * scroll) starts them again, and so does every new document. Content that moves on by the time that has passed (a story's
 * progress read from the clock, a countdown) stays where it was while it is read and photographed. Installed after
 * Playwright's clock, so it stops that clock's time too. Self-contained.
 */
export const FREEZE_TIME = () => {
  if (window.__canvasFreezeTime) return;
  const RealDate = window.Date;
  const realNow = performance.now.bind(performance);
  /* The canvas's own waits (how long the page has been still) keep reading the real clock while the page's stands still. */
  window.__canvasRealDateNow = RealDate.now.bind(RealDate);
  const realFrame = window.requestAnimationFrame?.bind(window);
  /* While stopped, `at` holds the moment it stopped; the time spent stopped is left out once it runs again (`lost`), so the
     page's time goes on from where it stood, never with a jump that would move a story card on at the next press. */
  let at = null;
  let lost = 0;
  const now = () => (at ? at.perf : realNow() - lost);
  const run = () => {
    if (at) lost += realNow() - at.real;
    at = null;
  };
  window.__canvasFreezeTime = (on) => {
    if (!on) return run();
    if (!at) at = { perf: realNow() - lost, real: realNow() };
  };
  for (const type of ["pointerdown", "mousedown", "touchstart", "keydown", "wheel"])
    window.addEventListener(type, (event) => event.isTrusted && run(), { capture: true });
  const dateNow = () => RealDate.now() - (realNow() - lost - now()) - lost;
  function StoppedDate(...args) {
    if (!new.target) return new RealDate(dateNow()).toString();
    return Reflect.construct(RealDate, args.length === 0 ? [dateNow()] : args, new.target);
  }
  Object.setPrototypeOf(StoppedDate, RealDate);
  StoppedDate.prototype = RealDate.prototype;
  StoppedDate.now = dateNow;
  window.Date = StoppedDate;
  performance.now = now;
  if (!realFrame) return;
  /* The page's animation frames, made holdable apart from its clock: while `__canvasHoldFrames(true)` holds them, a callback that
     comes due is parked instead of run, so a loop that redraws on every frame (a canvas, a transform) shows one frame; let go,
     the parked callbacks run on the next frame, handed the page's time as usual. `Date` and `performance.now()` run on. */
  let holding = false;
  const parked = new Map();
  const flush = () => {
    if (holding) return;
    const due = [...parked.values()];
    parked.clear();
    const time = now();
    for (const callback of due) {
      try {
        callback(time);
      } catch (error) {
        window.reportError?.(error);
      }
    }
  };
  window.__canvasHoldFrames = (on) => {
    holding = Boolean(on);
    if (!holding && parked.size > 0) realFrame(flush);
  };
  window.requestAnimationFrame = (callback) => {
    const id = realFrame(() => (holding ? parked.set(id, callback) : callback(now())));
    return id;
  };
  const realCancel = window.cancelAnimationFrame.bind(window);
  window.cancelAnimationFrame = (id) => {
    parked.delete(id);
    return realCancel(id);
  };
};
/**
 * A one-page app's motion, done at once: transitions and animations take a millisecond and run once, so a sheet is open the
 * moment it is pressed and nothing waits for a slide; their events still fire and every look ends where the app put it. The
 * explorer reads looks, never motion; the capture draws the pictures.
 */
export const QUICK_MOTION = () => {
  const add = () => {
    const style = document.createElement("style");
    style.textContent =
      "*,*::before,*::after{transition-duration:1ms!important;transition-delay:0s!important;animation-duration:1ms!important;animation-delay:0s!important;animation-iteration-count:1!important;scroll-behavior:auto!important}";
    (document.head ?? document.documentElement).append(style);
  };
  if (document.documentElement) add();
  else document.addEventListener("DOMContentLoaded", add, { once: true });
};
/**
 * The frames a one-page app's explorer explored with long timers held and motion done at once (`held` in its hand-over index): the
 * capture takes those it photographs itself the same way (`HOLD_SLOW_TIMERS`, `QUICK_MOTION`), so a toast, a video or a chart's
 * entrance holds still for it as it did for the explorer.
 */
export function exploredHolds(canvasDir) {
  const held = new Set();
  const root = path.join(canvasDir, "rounds", "explored");
  if (!existsSync(root)) return held;
  for (const slug of readdirSync(root)) {
    try {
      for (const id of JSON.parse(readFileSync(path.join(root, slug, "index.json"), "utf8")).held ?? []) held.add(id);
    } catch {
      /* No index: nothing was explored that way. */
    }
  }
  return held;
}

/**
 * Every picture the explorer runs of this project handed over, by frame id: `{ base, scale, entry, chars, picture, small }`, the
 * newest run's where two name one frame.
 */
export function readHandOver(canvasDir) {
  const found = new Map();
  const root = path.join(canvasDir, "rounds", "explored");
  if (!existsSync(root)) return found;
  const runs = [];
  for (const slug of readdirSync(root)) {
    try {
      const index = JSON.parse(readFileSync(path.join(root, slug, "index.json"), "utf8"));
      runs.push({ slug, index, at: statSync(path.join(root, slug, "index.json")).mtimeMs });
    } catch {
      /* No index (a run still going, or stopped): nothing of it is handed over. */
    }
  }
  for (const { slug, index } of runs.sort((a, b) => a.at - b.at))
    for (const [id, one] of Object.entries(index.shots ?? {}))
      found.set(id, { base: index.base, scale: index.scale ?? 1, entry: one.entry, chars: one.chars, boxes: one.boxes ?? [], picture: path.join(root, slug, "pictures", `${id}.webp`), small: path.join(root, slug, "small", `${id}.webp`) });
  return found;
}

/**
 * What each picture records it draws (`drawnParts`): the project's component index, read against its photographed Design System
 * once a run. Null, with `say` told why, when the components cannot be read.
 */
export async function pictureParts({ root, canvasDir, settings, say = () => {} }) {
  const manifestFile = path.join(canvasDir, "shots", "_system", "manifest.json");
  try {
    const { loadIndex } = await import("./components.mjs");
    return drawnPartNames(await loadIndex({ root, canvasDir, settings }), existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, "utf8")) : null);
  } catch (error) {
    say(`  the components could not be read (${String(error?.message ?? error).split("\n")[0]}), so no shot records what it draws`);
    return null;
  }
}

/**
 * How tall the whole page is, as a full-length picture of it would be (`pageH`), recorded beside the picture's own height so a
 * picture that cuts its page can be told from one that shows it all (`cutPageLines` in explore-map.mjs). Measured on the page the
 * shutter already had; nothing when it could not be read or the picture is a crop.
 */
export function pageLength(screen, shot, vh) {
  const scrolls = shot?.scrolls;
  /* A frame scoped to one surface (`scopeWords`) is cropped to it on purpose. */
  if (!scrolls || !Number.isFinite(vh) || screen?.scopeWords?.length) return {};
  if (!wholePageOf({ fullPage: true }, scrolls, vh)) return { pageH: vh };
  return { pageH: Math.min(Math.max(scrolls.doc, vh + scrolls.inner), MAX_PAGE_H) };
}

