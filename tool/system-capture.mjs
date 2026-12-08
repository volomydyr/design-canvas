#!/usr/bin/env node
/**
 * design-canvas — photograph the design system.
 *
 *   node <skill>/tool/system-capture.mjs [--only button,input] [--url <address>] [--lanes 4]   sets four at a time by default
 *   node <skill>/tool/system-capture.mjs --skip-unchanged          only the sets whose code changed since their pictures
 *   node <skill>/tool/system-capture.mjs --audit [--canvas <slug>]  then the setup cleanup, after that canvas's frames are shot
 *                                                                   again with the parts in place (a first build only)
 *   node <skill>/tool/system-capture.mjs --check                   then the Design System canvas's check, its verdict kept
 *   node <skill>/tool/system-capture.mjs --only <core> --pending <n>   the core first; the manifest says n parts are still coming
 *
 * The address, the saved session and the browser come from design-canvas/settings.json, like every other tool (no default port).
 *
 * Every cell of every component set `design-canvas/project/system.tsx` declares, rendered on the specimen page and shot at 2x
 * into `design-canvas/shots/_system/<set>/`, each tight to the part's own box (`ROOM` around it for a focus ring). A
 * `manifest.json` beside the pictures is what the Design System tab draws from: the sets, their rows (variants, each with its
 * screen count) and columns (states), and each picture's size.
 *
 * The generated plan (`design-canvas/generated/system-plan.json`, system-generate.mjs) says, per part, each variant's screens,
 * its size on them and the screen picture it is cut from. A variant the app draws again is drawn at its recorded width; one it
 * does not (a dialog, a card, any part whose content is what its caller hands it), or one whose cell does not render alone, is
 * its picture cut exactly to its box from that screen, Default only. A state cell drawn the same as its variant's Default is
 * dropped: the state does not change that variant, and the tab says "None" there. Two variants drawn the same are one, their
 * screens counted together.
 *
 * One page load serves a batch of sets (`/design-canvas/system/a,b,c`, or `/?design-canvas-system=a,b,c` on a stack whose specimen
 * is drawn in the app's page slot: `specimenAddress` in tool/platforms/index.mjs, by the adapter's `address`; `--batch`,
 * 24 by default), each cell shot alone from it; an overlay is opened in place on that same page, one at a time, and gets a
 * page of its own (`?cell=`) only from a specimen page too old to open it in place. The pictures are written once, at the
 * end, because a dev server rebuilds the app whenever a folder inside it changes.
 *
 * Each picture is taken when two shots agree (`stableShot`, as in the screen capture), so a part that animates in is shot at rest.
 *
 * Hover, focus and press are forced, not performed. The browser's devtools protocol sets the pseudo-class on the part's
 * first element (`CSS.forcePseudoState`), so no pointer moves, no cell disturbs another, and the picture is the CSS the
 * product ships. A part whose hover lives on a child rather than its root is a specimen to write differently, not a
 * reason to move a mouse.
 *
 * `--only` reshoots the named sets and keeps the others' pictures. Read only: every write request is refused, as in
 * every other browser this tool opens.
 *
 * An app whose parts are cut from its screens (`specimen: "cuts"`, `specimenOf` in system-generate.mjs: a plain HTML app, Svelte)
 * has no specimen page. Each part of the plan is its pictures cut from the screens, and a control's states are taken in place
 * (`shootInPlace`): its screen is opened as the capture opens it (its address, storage, clock, touch, network rules and steps),
 * the part is found on the page by what the screen recorded of it (its class and switches, its words, its box), and each cell is
 * shot tight to it there, Default at rest, Hover, Focus and Active forced on it, Disabled set on it. Its row then has every
 * state, so a state drawn the same as its Default reads "None"; a part not found on its open screen keeps its cut picture,
 * Default only, and its line says why.
 *
 * A specimen drawn in the app's page slot (`?design-canvas-system=`) that never appears is said within `SLOT_WAIT_MS`, naming
 * the page slot, rather than waited out like a page still compiling.
 *
 * A set none of whose cells gives a picture with anything on it (a context, a provider, a stub, a part that needs data) and
 * that has no screen to cut one from is left out of the tab, named in the output and listed under `left` in the manifest; a
 * picture of one color is never kept (`blank`). A part of a hand-written set with no width of its own (a `w-full` bar) is first
 * drawn `FILL_WIDTH` wide, and one with no height either `FILL_HEIGHT` tall. A set a review note sits on stays on
 * the tab until the note is approved (`holdsFrom`), whatever this run decides about it. The folders of sets no longer on the tab
 * are removed when the manifest is written.
 *
 * Exit code: 0 when the run wrote its manifest, parts left out and empty cells included (each is named in the output, for the
 * agent to give it what it needs); 1 when it could not do its job (the declaration has problems, `--only` names no set, a set's
 * page died and it was not photographed); 2 (`SETUP_EXIT`) for a setup refusal (no session, a review file changed outside the
 * canvas).
 *
 * New and changed parts wait for review the way new and changed screens do: after writing the manifest, the run puts the
 * sets through the same queue (`new-frames.mjs`) in the Design System canvas's review file.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { filesReachedFrom } from "./closure.mjs";
import { CUT_OUT } from "./copy-crops.mjs";
import { closeBrowser, hideDevOverlay, launchBrowser, onSignInRoute, openContext, requireStorageState, SETUP_EXIT, stableShot } from "./browser-guards.mjs";
import { appAddress, loadSettings, requireAppUrl } from "./project-settings.mjs";
import { coreFile, projectFrom } from "./project-root.mjs";
import { elementLook } from "./drawn-parts.mjs";
import { classifyFrames, nextWaiting, sayShared, systemFrames } from "./new-frames.mjs";
import { keepSystemPrevious, steadyCells, toolFingerprint } from "./previous-pictures.mjs";
import { adapterFor, pageAddressOf, specimenAddress } from "./platforms/index.mjs";
import { blankStateCell } from "./code-system.mjs";
import { decodePng, emptyPictureReason } from "./device-look.mjs";
import { keptWithPlan, planFile, recordSystemCheck, specimenOf, stateLabel, systemBuiltAt } from "./system-generate.mjs";
import { openScreen } from "./system-open.mjs";
import { systemSetOf } from "../core/system-id.mjs";

/** Why a cell has no picture when the part rendered without error and nothing of it is visible. */
const NOTHING = "the part draws nothing alone";
/** The width a part with none of its own (it fills its parent) is drawn at in its cell. */
const FILL_WIDTH = 320;
/** The height a part with none of its own either is drawn at. */
const FILL_HEIGHT = 240;
/** Room around a part in its picture, so a focus ring or a shadow drawn outside its box is kept. */
const ROOM = 6;

/* The project this run works on (`--project`, else the git top of the working directory) and its canvas folder. */
const { root: ROOT, canvasDir: CANVAS_DIR } = projectFrom();
await (await import("../scripts/catch-up.mjs")).startOfRun({ who: "system-capture", root: ROOT });
const OUT = path.join(CANVAS_DIR, "shots", "_system");

/**
 * Device pixels per CSS pixel in a screen's picture (`scale` on its manifest entry, 1 when absent or unreadable): a cell is cut
 * from it by a box in CSS pixels.
 */
const scales = new Map();
function shotScale(canvas, file) {
  if (!scales.has(canvas)) {
    let byFile = new Map();
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(CANVAS_DIR, "shots", canvas, "manifest.json"), "utf8"));
      const shots = Array.isArray(manifest.shots) ? manifest.shots : Object.values(manifest.shots ?? {});
      byFile = new Map(shots.map((one) => [one.file, one.scale]));
    } catch {
      /* No manifest: the picture is read at 1x. */
    }
    scales.set(canvas, byFile);
  }
  const scale = scales.get(canvas).get(file);
  return scale > 0 ? scale : 1;
}

const argOf = (name) => {
  const at = process.argv.indexOf(`--${name}`);
  if (at > -1) return process.argv[at + 1];
  const eq = process.argv.find((one) => one.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : undefined;
};

const settings = loadSettings(CANVAS_DIR, "system-capture");
/* A phone or tablet app's parts are photographed on its device, through its app driver, never in a browser. */
if (await (await import("./system-capture-device.mjs")).dispatch({ root: ROOT, canvasDir: CANVAS_DIR, settings })) process.exit();
const base = appAddress(argOf("url"), settings) ?? requireAppUrl(settings, "system-capture").replace(/\/+$/, "");
/* Where the specimen is reached: the platform adapter's address (today's route for Next). */
const ADAPTER = await adapterFor(ROOT, { settings });
/* No specimen page at all: every part is cut from the screens, a control's states taken on its screen (see the header). */
const CUTS = specimenOf(ADAPTER) === "cuts";
/** How long a specimen drawn in the app's page slot may take to appear once the page has loaded: past it, the slot is not there. */
const SLOT_WAIT_MS = 30000;
const only = (argOf("only") ?? "").split(",").map((one) => one.trim()).filter(Boolean);
/**
 * `--skip-unchanged`: only the sets whose code changed since their pictures (the part's file and what it imports, and the system
 * files that render it) are shot; the others keep their pictures. What `snap.mjs` runs after its first time.
 */
const changedOnly = process.argv.includes("--skip-unchanged");
/**
 * `--pending <n>`: the core went first and n more parts are being photographed after it, in the background; the manifest says so
 * (`pending: { parts, since }`) for the tab to show, and the run that photographs them writes a manifest without it.
 */
const PENDING = Number(argOf("pending")) > 0 ? { parts: Number(argOf("pending")), since: new Date().toISOString() } : null;
/** The gap between a cell's two shots. */
const SPECIMEN_GAP_MS = 80;
/** How long an overlay may take to show once its cell is asked for, in place or on a page of its own. */
const OPEN_MS = 6000;
/** An overlay that has drawn no element at all by now never will (a dialog root with no content, say): it is not waited for. */
const DRAWS_NOTHING_MS = 800;

/* In the page: before an overlay opens in place, what already matches its selector (never the overlay) and every element
   added from now on (what the overlay drew). */
const armOverlay = (selector) => {
  const shows = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
  };
  const added = [];
  const observer = new MutationObserver((records) => {
    for (const record of records) for (const node of record.addedNodes) if (node.nodeType === 1) added.push(node);
  });
  observer.observe(document.body, { childList: true, subtree: true });
  window.__systemArm = { before: new Set([...document.querySelectorAll(selector)].filter(shows)), added, observer };
};
/* In the page: "open" once the overlay shows, "nothing" when it drew no element at all, "other" when it drew something its
   selector does not find. */
const waitOverlay = ({ selector, openMs, nothingMs }) =>
  new Promise((resolve) => {
    const arm = window.__systemArm;
    const shows = (el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
    };
    const started = performance.now();
    const tick = () => {
      if ([...document.querySelectorAll(selector)].some((el) => !arm.before.has(el) && shows(el))) return resolve("open");
      const spent = performance.now() - started;
      if (spent > nothingMs) {
        /* The cell's own wrappers are the specimen's, not the overlay's. */
        const drawn = arm.added.flatMap((el) => [el, ...el.querySelectorAll("*")]).filter((el) => el.isConnected && !el.matches("[data-system-cell], [data-system-target]"));
        if (!drawn.some(shows)) return resolve("nothing");
      }
      if (spent > openMs) return resolve("other");
      setTimeout(tick, 50);
    };
    tick();
  });
/* In the page: the overlay's box with room around it, everything else hidden (the mask, other cells). What it hid is kept
   in `window.__systemHidden` so a batch page can show it again for the next overlay. */
const overlayClip = (selector) => {
  const before = window.__systemArm?.before ?? new Set();
  const found = [...document.querySelectorAll(selector)].filter((el) => {
    if (before.has(el)) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
  });
  let target = found[found.length - 1];
  if (!target) return null;
  /* A role carried by a visually hidden copy (a tooltip's text for screen readers, one pixel wide) is shot as the box around it. */
  while (target.parentElement && target.parentElement !== document.body) {
    const r = target.getBoundingClientRect();
    if (r.width > 1 && r.height > 1) break;
    target = target.parentElement;
  }
  /* A bar drawn in its cell (not portalled) may sit below the fold of a batch page. */
  const at = target.getBoundingClientRect();
  if (at.top < 0 || at.bottom > innerHeight) target.scrollIntoView({ block: "center" });
  const hidden = [];
  const hide = (el) => {
    hidden.push([el, el.style.visibility]);
    el.style.visibility = "hidden";
  };
  for (const el of document.body.querySelectorAll("*")) {
    if (el.contains(target) || target.contains(el)) continue;
    const st = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    if (st.position === "fixed" && r.width >= innerWidth * 0.9 && r.height >= innerHeight * 0.9) hide(el);
  }
  /* Nothing of the specimen page shows behind the overlay, except the cell that holds it: a bar drawn in place lives inside it. */
  for (const cell of document.querySelectorAll("[data-system-cell]")) if (!cell.contains(target)) hide(cell);
  window.__systemHidden = hidden;
  const r = target.getBoundingClientRect();
  const pad = 24;
  const x = Math.max(0, Math.ceil(r.left - pad));
  const y = Math.max(0, Math.ceil(r.top - pad));
  return { x, y, width: Math.min(innerWidth, Math.floor(r.right + pad)) - x, height: Math.min(innerHeight, Math.floor(r.bottom + pad)) - y };
};
/* In the page: a batch page holds other sets' parts, and one of them may draw something over the page (a fixed bar, a portalled
   panel, a screen placed `absolute inset-0` with no positioned parent) that covers the cell about to be shot. Anything outside
   this cell placed like that and overlapping it is hidden for the shot, as it would be absent from the cell's own page. */
const isolateCell = (selector) => {
  const cell = document.querySelector(selector);
  if (!cell) return 0;
  const box = cell.getBoundingClientRect();
  const hidden = [];
  /* The placed elements are read once per page state, not once per cell: reading every element's style for each cell cost most of
     a cell's time on a batch page drawn inside the app's own layout. Read again whenever the page's element count changes. */
  const all = document.body.getElementsByTagName("*");
  if (!window.__systemPlaced || window.__systemPlaced.count !== all.length) {
    const list = [];
    for (const el of all) {
      const st = getComputedStyle(el);
      /* Absolute counts when it is placed against something outside every cell: the page itself, as a part with no positioned
         parent of its own does. */
      if (st.position === "fixed" || st.position === "sticky" || (st.position === "absolute" && !el.offsetParent?.closest("[data-system-cell]"))) list.push(el);
    }
    window.__systemPlaced = { count: all.length, list };
  }
  for (const el of window.__systemPlaced.list) {
    if (!el.isConnected || el.contains(cell) || cell.contains(el)) continue;
    const st = getComputedStyle(el);
    if (st.visibility === "hidden" || st.display === "none") continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0 || r.left >= box.right || r.right <= box.left || r.top >= box.bottom || r.bottom <= box.top) continue;
    hidden.push([el, el.getAttribute("style")]);
    el.style.setProperty("visibility", "hidden", "important");
    el.style.setProperty("opacity", "0", "important");
  }
  window.__systemIsolated = hidden;
  return hidden.length;
};
/* In the page: what `isolateCell` hid shown again. */
const rejoinCell = () => {
  for (const [el, style] of window.__systemIsolated ?? []) {
    if (style === null) el.removeAttribute("style");
    else el.setAttribute("style", style);
  }
  window.__systemIsolated = [];
};
/* In the page: an overlay at rest. A dialog moves focus into itself as it opens (its close button, its first action), which
   would draw a focus ring in a picture of its default state. */
const restFocus = () => document.activeElement?.blur?.();
/* In the page: what the clip hid shown again, the observer stopped. */
const disarmOverlay = () => {
  for (const [el, was] of window.__systemHidden ?? []) el.style.visibility = was;
  window.__systemHidden = [];
  window.__systemArm?.observer.disconnect();
  window.__systemArm = undefined;
};
/* In the page: whether a picture (a PNG, base64) is one color from edge to edge, the cell's ground and nothing on it. Judged on
   the pixels, because a part can lay out a box that paints nothing (padding, a fill from a variable the page does not set). */
const blank = async (png) => {
  const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(png), (char) => char.charCodeAt(0))], { type: "image/png" }));
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(bitmap, 0, 0);
  const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
  for (let at = 4; at < data.length; at += 4) if (data[at] !== data[0] || data[at + 1] !== data[1] || data[at + 2] !== data[2]) return false;
  return true;
};
/** Why a cell's picture (PNG bytes) shows no content, in plain words, or null when it shows some (`emptyPictureReason`). */
const EMPTY_WHY = { nothing: NOTHING, lines: "it shows no content: only empty axes or lines", marks: "it shows no content: only one faint mark repeated" };
const noContent = (bytes) => {
  try {
    return EMPTY_WHY[emptyPictureReason(decodePng(bytes))] ?? null;
  } catch {
    return null;
  }
};
/* ------------------------------------------------------------------ a part's states taken on its screen (`shootInPlace`) */

/** Screens open at once while a part's states are taken in place, each in a context of its own. */
const IN_PLACE_LANES = 3;
const sameBox = (a, b) => Boolean(a && b) && ["x", "y", "w", "h"].every((key) => Math.abs((a[key] ?? 0) - (b[key] ?? 0)) < 0.5);
/**
 * What a screen's picture recorded of the part at `box` (`drew` on its manifest entry, drawn-parts.mjs): the part's name, the
 * switches it was handed (a plain app's modifier classes, `.btn.primary`) and its words. Nothing known is all null: the part is
 * then found by its size and place alone.
 */
function recordOf(shot, box) {
  const entries = Object.entries(shot?.drew ?? {});
  for (const [name, entry] of entries) {
    const handed = (entry.v ?? []).find((one) => sameBox(one.b, box));
    if (!handed) continue;
    const switches = Object.entries(handed.p ?? {})
      .filter(([key, value]) => value === true && key !== "disabled" && key !== "pressed")
      .map(([key]) => key);
    return { name, switches, words: typeof handed.c?.[0] === "string" ? handed.c[0] : null };
  }
  for (const [name, entry] of entries) {
    const boxes = [...(entry.boxes ?? []), ...(entry.writers ?? []).flatMap((one) => one.boxes ?? [])];
    if (boxes.some((one) => sameBox(one, box))) return { name, switches: [], words: null };
  }
  return { name: null, switches: [], words: null };
}
/*
 * In the page: the part a screen recorded at `box`, marked `data-canvas-system-here=<mark>` (and the element its focus lands on,
 * when that is one inside it, `data-canvas-system-focus`). Candidates are the elements of its name when the name is a selector (a
 * plain app's class, a custom element's tag), each carrying the switches it was handed, else every element; those with its words
 * when any has them; then the one closest to its recorded size and place. A part drawn at another size is not taken for it.
 */
const FIND_PART = ({ name, switches, words, box, mark }) => {
  const selector = name && (name.startsWith(".") || name.includes("-")) ? name : null;
  const own = selector?.startsWith(".") ? selector.slice(1) : null;
  const shows = (el) => {
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none";
  };
  const placed = (list) =>
    list.filter(shows).map((el) => {
      const r = el.getBoundingClientRect();
      return { el, x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height };
    });
  let named = [];
  try {
    named = selector ? [...document.querySelectorAll(selector)] : [];
  } catch {
    named = [];
  }
  named = named.filter((el) => switches.every((one) => el.classList.contains(one) || (own && el.classList.contains(`${own}--${one}`))));
  let found = placed(named.length > 0 ? named : [...document.body.querySelectorAll("*")]);
  const textOf = (el) => (el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  if (words) {
    const same = found.filter((one) => textOf(one.el) === words);
    if (same.length > 0) found = same;
  }
  const off = (one) => Math.abs(one.w - box.w) + Math.abs(one.h - box.h);
  const near = found.filter((one) => off(one) <= 4 + 0.08 * (box.w + box.h));
  if (near.length === 0) return { ok: false, why: `nothing on the open screen is ${selector ? `a ${selector} ` : ""}${Math.round(box.w)} by ${Math.round(box.h)}${words ? ` saying "${words}"` : ""}` };
  const score = (one) => off(one) * 2 + Math.hypot(one.x - box.x, one.y - box.y) * 0.02;
  near.sort((a, b) => score(a) - score(b));
  const el = near[0].el;
  el.setAttribute("data-canvas-system-here", mark);
  const FOCUSABLE = "button, a[href], input, textarea, select, [tabindex]:not([tabindex='-1']), [contenteditable='true']";
  const focus = el.matches(FOCUSABLE) ? null : el.querySelector(FOCUSABLE);
  if (focus) focus.setAttribute("data-canvas-system-focus", mark);
  return { ok: true };
};
/* In the page: the marked part turned off (`on` true: `disabled` where the element takes it, and `aria-disabled`), at rest (false:
   neither, whatever the screen drew), or as the screen drew it again (null). */
const SET_DISABLED = ({ mark, on }) => {
  const el = document.querySelector(`[data-canvas-system-here="${mark}"]`);
  if (!el) return;
  const was = (el.__canvasDisabledWas ??= { disabled: typeof el.disabled === "boolean" ? el.disabled : null, aria: el.getAttribute("aria-disabled") });
  if (on === null) {
    if (was.disabled !== null) el.disabled = was.disabled;
    if (was.aria === null) el.removeAttribute("aria-disabled");
    else el.setAttribute("aria-disabled", was.aria);
    return;
  }
  if (was.disabled !== null) el.disabled = on;
  if (on) el.setAttribute("aria-disabled", "true");
  else el.removeAttribute("aria-disabled");
};
/*
 * In the page: the marked part brought into the window, and its box with `room` around it in whole pixels inside the window. What
 * is pinned over it (a fixed or sticky bar, a floating button: anything placed against the window that overlaps it and is not
 * the part or around it) is hidden for the shot, a backdrop as big as the window excepted; `UNCOVER` shows it again.
 */
const IN_PLACE_CLIP = ({ mark, room }) => {
  const el = document.querySelector(`[data-canvas-system-here="${mark}"]`);
  if (!el) return null;
  let r = el.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return null;
  if (r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth) {
    el.scrollIntoView({ block: "center", inline: "center" });
    r = el.getBoundingClientRect();
  }
  if (!window.__systemCovered) {
    const hidden = [];
    for (const other of document.body.querySelectorAll("*")) {
      if (other.contains(el) || el.contains(other)) continue;
      const st = getComputedStyle(other);
      if ((st.position !== "fixed" && st.position !== "sticky") || st.visibility === "hidden" || st.display === "none") continue;
      const b = other.getBoundingClientRect();
      if (b.width >= innerWidth * 0.9 && b.height >= innerHeight * 0.9) continue;
      if (b.width <= 0 || b.height <= 0 || b.left >= r.right + room || b.right <= r.left - room || b.top >= r.bottom + room || b.bottom <= r.top - room) continue;
      hidden.push([other, other.getAttribute("style")]);
      other.style.setProperty("visibility", "hidden", "important");
    }
    window.__systemCovered = hidden;
  }
  const x = Math.max(0, Math.ceil(r.left - room));
  const y = Math.max(0, Math.ceil(r.top - room));
  const width = Math.min(innerWidth, Math.floor(r.right + room)) - x;
  const height = Math.min(innerHeight, Math.floor(r.bottom + room)) - y;
  return width >= 1 && height >= 1 ? { x, y, width, height } : null;
};
const UNCOVER = () => {
  for (const [el, style] of window.__systemCovered ?? []) {
    if (style === null) el.removeAttribute("style");
    else el.setAttribute("style", style);
  }
  window.__systemCovered = undefined;
};

/**
 * The Design System canvas, whose review file holds the parts' queue and the notes on their cards: `DESIGN_SYSTEM_SLUG` in
 * core/types.ts, which a tool cannot import (tool/tests/system-generate.test.mjs holds the two equal).
 */
const DESIGN_SYSTEM_SLUG = "design-system";
const SYSTEM_FILES = ["design-canvas/project/system.tsx", "design-canvas/generated/system.tsx", "design-canvas/generated/system-plan.json"];
/** The plan, by set id: each part's variants, their screens, sizes and the screen pictures they are cut from. Empty with none. */
const PLAN = (() => {
  try {
    return new Map((JSON.parse(fs.readFileSync(planFile(CANVAS_DIR), "utf8")).sets ?? []).map((one) => [one.id, one]));
  } catch {
    return new Map();
  }
})();
/** Why a set was left out, in one line: the first failing cell's own reason (its error, or that it drew nothing), else `fallback`. */
const leftReason = (failedCells, fallback) => {
  const first = (failedCells ?? []).find((one) => one?.why);
  return first ? String(first.why).replace(/^the part /, "") : fallback;
};
/**
 * What the Design System tab reads of a part of the code (code-system.mjs), copied from the plan onto its manifest set: `chip`, the
 * readable name a screen's chip shows; `does`, what its code does when its name says otherwise ("opens a menu"); `job`;
 * `component`, its name in the code; `needs`, the props no sample could give; `more`, the variants past the sheet's rows; `codeNote`,
 * a line about the sheet (the tokens' stock palette), apart from a held set's `note`.
 */
const withCodeFields = (set) => {
  const planned = PLAN.get(set.id);
  if (!planned?.fromCode) return set;
  return {
    ...set,
    chip: planned.name,
    fromCode: true,
    ...(planned.component ? { component: planned.component } : {}),
    ...(planned.job ? { job: planned.job } : {}),
    ...(planned.does ? { does: planned.does } : {}),
    ...(planned.needs ? { needs: planned.needs } : {}),
    ...(planned.more ? { more: planned.more } : {}),
    ...(planned.codeNote ? { codeNote: planned.codeNote } : {}),
    /* A set of design tokens: the page draws it as Foundations from its rows' values and notes. */
    ...(planned.kind === "tokens" ? { kind: "tokens" } : {}),
  };
};
/**
 * What the code defines, for the tab (`code` in the manifest): how many components it found, how many are on the tab, and every
 * one left out with its exact reason, the generator's (a provider, a piece of one page) and this run's (did not render alone).
 */
const codeManifest = (left) => {
  let plan = null;
  try {
    plan = JSON.parse(fs.readFileSync(planFile(CANVAS_DIR), "utf8"));
  } catch {
    return {};
  }
  if (!plan?.code) return {};
  const fromRun = Object.entries(left).map(([id, one]) => ({ id, name: PLAN.get(id)?.name ?? id, source: one.source, why: one.why ?? "drew nothing alone" }));
  return { code: { ...plan.code.counts, frame: plan.code.frame, samples: plan.code.samples, left: [...(plan.code.left ?? []).map((one) => ({ name: one.part, source: one.file, why: one.why })), ...fromRun] } };
};
/** A hash of the files given. */
const hashOf = (files) => {
  const hash = createHash("sha256");
  for (const file of files) {
    try {
      hash.update(file).update(fs.readFileSync(path.join(ROOT, file)));
    } catch {
      hash.update(`${file}:missing`);
    }
  }
  return hash.digest("hex").slice(0, 16);
};
/** What a set is made of: the part's file, what it imports, and the system files that render it. */
const setStamp = (source, id = null) => {
  /* A part of the code (code-system.mjs) is made of its own files and what it is drawn with (`drawn`, its rows, props and states,
     in the plan), so a change to one part's sample or code reshoots that part alone, never every set. */
  const planned = id ? PLAN.get(id) : null;
  if (planned?.drawn) {
    const files = [...new Set([...(planned.reaches ?? filesReachedFrom([source], ROOT)), "design-canvas/project/system.tsx", "design-canvas/generated/system-frame.tsx"])].filter((one) => !one.startsWith("design-canvas/core/")).sort();
    return createHash("sha256").update(hashOf(files)).update(`\n${planned.drawn}`).digest("hex").slice(0, 16);
  }
  return hashOf([...new Set([...filesReachedFrom([source], ROOT), ...SYSTEM_FILES])].filter((one) => !one.startsWith("design-canvas/core/")).sort());
};
/** The part's own code without the system files: what moves when the product changes, for the changed-parts queue. */
const codeStamp = (source) => hashOf(filesReachedFrom([source], ROOT).filter((one) => !one.startsWith("design-canvas/")).sort());
const { commentPaths, integrityProblem, readCommentFile, writeCommentFile } = await import(pathToFileURL(coreFile("comment-file.mjs")).href);
const REVIEW = commentPaths(CANVAS_DIR, DESIGN_SYSTEM_SLUG);
/**
 * The review file as it is now (null when it does not parse, said with what that costs), and why it cannot be acted on when it
 * was changed outside the canvas: nothing this run writes may build on such a file and sign it again.
 */
const readReview = async (cost) => {
  const file = await readCommentFile(REVIEW).catch((error) => {
    console.error(`  the Design System's review file could not be read (${String(error?.message ?? error).split("\n")[0]}), so ${cost}`);
    return null;
  });
  return { file, changedOutside: integrityProblem(file, DESIGN_SYSTEM_SLUG) };
};
/**
 * A note keeps its card until it is approved, as a note keeps its frame (comment-integrity.mjs): approving a note is what deletes
 * it, so a set a note sits on stays on the tab with its last pictures after it stops being shared, grows past a panel or draws
 * nothing (`held` in the manifest). Returns whether a set is held; with no review file that can be trusted, every set is.
 */
const holdsFrom = (file) => {
  if (!file) return () => true;
  const noted = new Set(file.comments.filter((one) => !one.kind || one.kind === "note").map((one) => systemSetOf(one.screenId)).filter(Boolean));
  return (id) => noted.has(id);
};
const atStart = await readReview("every set on the tab is kept this run");
if (atStart.changedOutside) {
  console.error(`system-capture: REFUSED. ${atStart.changedOutside}`);
  process.exit(SETUP_EXIT);
}
let holds = holdsFrom(atStart.file);
/* Nothing changed, nothing opened: with `--skip-unchanged`, when every photographed set's code is what its pictures were made
   from, the run ends before a browser starts, so a round can ask on every capture at no cost. A set added or removed edits a
   system file, which every set's stamp holds. A held set whose note was approved is a change: it leaves the tab. */
/* The tool this run is made with (`toolFingerprint`): earlier pictures are kept across runs of the same tool only, unless the
   part's own code changed. */
const TOOL_PRINT = toolFingerprint(decodeURIComponent(new URL("..", import.meta.url).pathname), CANVAS_DIR);
/* Earlier pictures kept for a part whose own code did not change (a new tool, new sample data, another drawing) are dropped on
   every run, before anything else: the hold to see before is offered only for a real change. */
try {
  const manifest = JSON.parse(fs.readFileSync(path.join(OUT, "manifest.json"), "utf8"));
  const dropped = keepSystemPrevious({ canvasDir: CANVAS_DIR, before: manifest.sets ?? [], after: manifest.sets ?? [], replacing: new Set(), dropUntooled: true }).removed;
  if (dropped.length > 0) console.log(`design system: ${dropped.length} earlier picture(s) kept although their part did not change were dropped`);
} catch {
  /* No pictures yet, or no record: nothing to drop. */
}
if (changedOnly && !only.length) {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(OUT, "manifest.json"), "utf8"));
    const kept = [...(manifest.sets ?? []), ...Object.entries(manifest.left ?? {}).map(([id, one]) => ({ ...one, id }))];
    /* A part of the code is stamped alone, so a part added or removed is read from the plan: every planned part has its pictures or
       its reason, and no part of the code is on the tab that the plan no longer holds. The core of a first build is not whole. */
    const ids = new Set(kept.map((set) => set.id));
    const planWhole = [...PLAN.values()].every((one) => !one.fromCode || ids.has(one.id)) && (manifest.sets ?? []).every((set) => !set.fromCode || PLAN.has(set.id)) && !manifest.pending;
    if (planWhole && kept.length > 0 && kept.every((set) => set.stamp && set.source && set.stamp === setStamp(set.source, set.id) && (!set.held || holds(set.id)))) {
      console.log("design system: no part changed since its pictures");
      process.exit(0);
    }
  } catch {
    /* No pictures yet: the run below shoots them. */
  }
}
/* A named session file that is missing stops the run with the fix, as in the capture. */
const storageState = settings.storageState ?? undefined;
requireStorageState("system-capture", storageState, base);

const { chromium } = await import("playwright");
const browser = await launchBrowser(chromium, { who: "system-capture", channel: settings.browserChannel, storageState, cameraFeed: settings.cameraFeed });
let failed = false;
try {
  const context = await openContext(
    browser,
    { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, storageState },
    { who: "system-capture", storageState, origin: base },
  );
  /**
   * One lane: a page of its own, its own devtools session (the forced hover and focus states), and the helpers bound to it.
   * Sets are shot in lanes, as frames are: a set's cells share a page, and sets share nothing.
   */
  const makeLane = async () => {
    const page = await context.newPage();
    /* No live reload: a dev server's hot-reload socket makes the page reload itself, and the server compile again, every time a
       part throws, which slows every lane. A photo run never wants it. */
    await page.routeWebSocket(/_next\/webpack-hmr|turbopack-hmr|__nextjs_hmr/, (socket) => socket.close()).catch(() => null);
    /* A specimen that throws never says it is ready; the error is the useful half of that timeout, so keep the last few. */
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(String(error.message).split("\n")[0]));
    /* A dev server under load sometimes fails to serve a chunk ("Loading chunk app/layout failed"), and that page never
       starts. Reload it, up to three times, rather than wait four minutes on a page that is already dead. */
    const waitReady = async (what) => {
      for (let attempt = 1; ; attempt += 1) {
        const before = pageErrors.length;
        /* A healthy page is ready in a few seconds; a dead one never is, so the first wait is short and a reload follows. */
        const ready = await page.waitForSelector("[data-system-ready]", { state: "attached", timeout: attempt === 1 ? 8000 : 30000 }).then(() => true, () => false);
        if (ready) return hideDevOverlay(page);
        const fresh = pageErrors.slice(before);
        if (attempt >= 3)
          throw new Error(`${what} never became ready${pageErrors.length ? `: ${pageErrors.slice(-3).join(" | ")}` : ""}`);
        console.log(`  ${what}: not ready${fresh.length ? ` (${fresh[0]})` : ""}, reloading`);
        /* A reload a busy dev server aborts is one more attempt, not the end of the run. */
        await page.reload({ waitUntil: "load", timeout: 240000 }).catch((error) => console.log(`  ${what}: the reload failed (${String(error?.message ?? error).split("\n")[0]}), trying again`));
      }
    };

    /* A part that moves (a number counting up, a spring) is shot when two shots agree, as the screen capture does: one shot would
       catch it mid-flight. A part that never stops is noted and kept as its last shot. */
    /* `clip` is a box, or a function that measures it before each shot. */
    const still = async (what, clip) => {
      /* The specimen page turns every animation and transition off, so a short gap between the two shots is enough: a part
         that still moves by script draws another picture and is shot again. */
      const { image, stable } = await stableShot(page, async () => page.screenshot({ clip: typeof clip === "function" ? await clip() : clip }), { gap: SPECIMEN_GAP_MS });
      if (!stable) console.log(`  ${what}: never the same picture twice, still moving; its last shot is kept`);
      return image;
    };

    /**
     * Wait up to `timeout` for the specimen's declaration (`#canvas-system`) on the page `response` opened: true once it is there,
     * false at the timeout. A page that went to the app's sign-in page, or answered with an error, never draws it, so either ends
     * the wait at once with an error that says which.
     */
    const specimenAppears = async (response, at, timeout) => {
      let status = response?.status() ?? 0;
      const onResponse = (one) => {
        try {
          if (one.request().isNavigationRequest() && one.frame() === page.mainFrame()) status = one.status();
        } catch {
          /* A response of a page already gone: nothing to read. */
        }
      };
      page.on("response", onResponse);
      const appeared = page.waitForSelector("#canvas-system", { state: "attached", timeout }).then(() => true, () => false);
      try {
        for (;;) {
          const done = await Promise.race([appeared, new Promise((resolve) => setTimeout(() => resolve(null), 250))]);
          if (done !== null) return done;
          const landed = new URL(page.url());
          if (onSignInRoute(landed.href, settings.loginRoute))
            throw new Error(
              `the Design System page went to the app's sign-in page (${landed.pathname}) instead of drawing its parts: the browser is signed out` +
                (storageState ? ", although a saved session is set" : ", and no saved session is set (\"storageState\" in design-canvas/settings.json)"),
            );
          if (status >= 400) throw new Error(`the Design System page ${decodeURIComponent(at)} answered with an error (${status}) instead of drawing its parts: open ${base}${at} to see it`);
        }
      } finally {
        page.off("response", onResponse);
      }
    };

    /* One part, or a batch of them on one page (`a,b,c`): a batch is loaded once and every cell on it photographed from it. */
    const describe = async (set, { timeout = 240000 } = {}) => {
      const at = specimenAddress(ADAPTER, set);
      /* Its document, not every resource: drawn inside the app's own layout, a batch page also loads what that layout loads (a
         site's favicon from another host, a script), which held the load event past the batch's time on a busy machine. The page
         says itself when its cells are there (`waitReady`). */
      const response = await page.goto(`${base}${at}`, { waitUntil: "domcontentloaded", timeout });
      /* No specimen page in the app is a missing install, said at once rather than waited out. */
      if (response?.status() === 404)
        throw new Error(`the app has no Design System specimen page (${decodeURIComponent(at)} answered 404): run install-canvas.mjs, which writes it once project/system.tsx has sets`);
      /* A dev server compiling the page under load has taken longer than a minute. A specimen drawn in the app's page slot is on the
         app's own page, which has loaded by now: one that does not appear soon is a page slot that is not there. */
      if (pageAddressOf(ADAPTER) === "query") {
        const drawn = await specimenAppears(response, at, Math.min(timeout, SLOT_WAIT_MS));
        if (!drawn)
          throw new Error(
            `the app drew no Design System specimen at ${decodeURIComponent(at)}: its page slot is not mounted (the two design-canvas:local lines around the router outlet that install-canvas.mjs names), or the app's canvas pins are off in this build`,
          );
      } else if (!(await specimenAppears(response, at, timeout))) throw new Error(`the Design System page ${decodeURIComponent(at)} drew nothing in ${timeout / 1000} s`);
      await waitReady(decodeURIComponent(at));
      return JSON.parse(await page.$eval("#canvas-system", (node) => node.textContent ?? "{}"));
    };
    const client = await context.newCDPSession(page);
    await client.send("DOM.enable");
    await client.send("CSS.enable");
    return { page, waitReady, still, describe, client };
  };
  /* An app whose parts are cut from its screens has no specimen page to load or list: the plan alone says its parts. */
  const first = CUTS ? null : await makeLane();
  let listed = { problems: [], sets: [] };
  if (!CUTS)
    try {
      listed = await first.describe("_");
    } catch (error) {
      listed = null;
      console.error(`system-capture: nothing was shot: ${String(error?.message ?? error).split("\n")[0]}`);
      process.exitCode = 1;
      failed = true;
    }
  if (!listed) {
    /* Said above: the specimen page could not be listed. */
  } else if (listed.problems?.length) {
    console.error(`The design system declaration has problems, so nothing was shot:\n  ${listed.problems.join("\n  ")}`);
    process.exitCode = 1;
    failed = true;
  } else {
    const previous = (() => {
      try {
        return JSON.parse(fs.readFileSync(path.join(OUT, "manifest.json"), "utf8"));
      } catch {
        return { sets: [] };
      }
    })();
    /* The sets left out as bigger than a panel or drawing nothing, by id, as this run decides or carries them. */
    const left = {};
    const unknown = only.filter((id) => !listed.sets.some((set) => set.id === id));
    if (unknown.length) {
      console.error(`No set called ${unknown.join(", ")}. Declared: ${listed.sets.map((set) => set.id).join(", ")}`);
      process.exitCode = 1;
      failed = true;
    }
    /* Each set's result at its declared place, whichever lane finished it first. */
    const results = new Array(listed.sets.length).fill(null);
    /**
     * One set in passes on the batch page already loaded: `page` shoots its in-page cells, `overlays` opens each overlay cell in
     * place, one at a time (an open dialog covers everything else), and `alone` shoots on a page of its own only the overlays
     * that drew something in place their selector did not find. `finish` writes the set's result once its passes have run.
     */
    const partial = new Map();
    /* Pictures are written once, at the end. The pictures live inside the app's folder, and a dev server rebuilds the whole app
       when a folder there is made or cleared: one rebuild per part, while the other lanes wait on their pages. Each set's
       pictures are held here (set id to file to bytes) until the run is done; a set that is lost keeps its old pictures. */
    const staged = new Map();
    const shootSet = async (lane, declared, at, described, pass) => {
      const { page, client, still, waitReady } = lane;
      if (!partial.has(at)) {
        staged.set(declared.id, new Map());
        /* The cells that did not render, kept with the set so a run that does not reshoot it still names them. */
        partial.set(at, { failedCells: [], blocks: new Map(), shot: 0, alone: [] });
      }
      const state = partial.get(at);
      const { failedCells } = state;
      /* Its cells on a page that may hold other sets too. */
      const scope = `[data-system-set="${declared.id}"] `;
      const { root } = pass === "page" ? await client.send("DOM.getDocument", { depth: 0 }) : {};
      for (const block of described.blocks) {
        if (Boolean(block.overlay) !== (pass !== "page")) continue;
        const cells = state.blocks.get(block.id)?.cells ?? {};
        for (const [key, force] of Object.entries(block.cells)) {
          if (pass === "alone" && !state.alone.includes(key)) continue;
          const file = `${key.replace(/\//g, "--")}.png`;
          let bytes;
          let size;
          let look = null;
          if (block.overlay) {
            const nothing = () => {
              failedCells.push({ key, why: `nothing matched ${block.overlay.shoot}` });
              console.error(`  ${declared.id} ${key}: nothing matched ${block.overlay.shoot}`);
            };
            let clip = null;
            if (pass === "overlays") {
              /* In place: the cell asked for, what it draws watched, and shot alone once it shows. */
              await page.evaluate(armOverlay, block.overlay.shoot);
              await page.evaluate((detail) => window.dispatchEvent(new CustomEvent("canvas-system-cell", { detail })), { set: declared.id, cell: key });
              const opened = await page.waitForSelector(`[data-system-showing="${declared.id}:${key}"]`, { state: "attached", timeout: 3000 }).then(() => true, () => false);
              const close = async () => {
                await page.evaluate(disarmOverlay);
                await page.evaluate(() => window.dispatchEvent(new CustomEvent("canvas-system-cell", { detail: null })));
                await page.waitForSelector("[data-system-showing]", { state: "detached", timeout: 3000 }).catch(() => null);
              };
              if (!opened) {
                /* A specimen page that does not open overlays in place (an older install): its own page shoots it. */
                await close();
                state.alone.push(key);
                continue;
              }
              const holder = await page.$(`${scope}[data-system-cell="${key}"]`);
              if (!holder) {
                await close();
                continue; /* render returned null: the combination does not exist */
              }
              /* A popup opens beside its trigger: a cell below the fold of a batch page would place it outside the window. */
              await holder.evaluate((el) => el.scrollIntoView({ block: "center" })).catch(() => null);
              /* An overlay that drew something but has not shown yet (its code still loading, say) is waited for here, as long as
                 its own page would wait: a page of its own was measured to add a load and never a picture. */
              const shown = await page.evaluate(waitOverlay, { selector: block.overlay.shoot, openMs: OPEN_MS, nothingMs: DRAWS_NOTHING_MS });
              if (shown === "open") {
                await page.waitForTimeout(150);
                clip = await page.evaluate(overlayClip, block.overlay.shoot);
              }
              if (shown !== "open" || !clip || clip.width < 1 || clip.height < 1) {
                await close();
                if (shown !== "open" || !clip) nothing();
                else {
                  failedCells.push({ key, why: "the overlay draws nothing alone" });
                  console.error(`  ${declared.id} ${key}: the overlay draws nothing alone`);
                }
                continue;
              }
              await page.evaluate(restFocus);
              await page.waitForTimeout(150);
              bytes = await still(`${declared.id} ${key}`, clip);
              size = clip;
              await close();
            } else {
              /* Alone: its cell on a page of its own, the mask and anything else covering the window hidden. */
              await page.goto(`${base}${specimenAddress(ADAPTER, declared.id, { cell: key })}`, { waitUntil: "load", timeout: 120000 });
              await waitReady(`${declared.id} ${key}`);
              if (!(await page.$(`${scope}[data-system-cell="${key}"]`))) continue; /* render returned null: the combination does not exist */
              /* An overlay mounts through a portal a beat after its cell: wait for it rather than for a fixed time. */
              await page.waitForSelector(block.overlay.shoot, { state: "visible", timeout: OPEN_MS }).catch(() => null);
              await page.waitForTimeout(400);
              clip = await page.evaluate(overlayClip, block.overlay.shoot);
              if (!clip || clip.width < 1 || clip.height < 1) {
                failedCells.push({ key, why: clip ? "the overlay draws nothing alone" : `nothing matched ${block.overlay.shoot}` });
                console.error(`  ${declared.id} ${key}: ${clip ? "the overlay draws nothing alone" : `nothing matched ${block.overlay.shoot}`}`);
                continue;
              }
              await page.evaluate(restFocus);
              await page.waitForTimeout(150);
              bytes = await still(`${declared.id} ${key}`, clip);
              size = clip;
            }
          } else {
            const cell = await page.$(`${scope}[data-system-cell="${key}"]`);
            if (!cell) continue; /* render returned null: the combination does not exist */
            /* A part that threw while rendering alone (it needs data, a provider, a prop): named, and no picture of nothing. */
            const broke = await cell.$eval("[data-system-failed]", (el) => el.getAttribute("data-system-failed")).catch(() => null);
            if (broke !== null) {
              failedCells.push({ key, why: `the part does not render alone (${broke})` });
              console.error(`  ${declared.id} ${key}: the part does not render alone (${broke}): give it what it needs in design-canvas/project/system.tsx, or leave the set out there`);
              continue;
            }
            let forcedOn = null;
            if (force) {
              /* Where a forced state lands: the element a specimen marks with `data-system-state`, else the first focusable
                 element inside the part (a search field's input, not its wrapper), else the part's first element. */
              const tryOne = async (selector) => (await client.send("DOM.querySelector", { nodeId: root.nodeId, selector })).nodeId;
              const inside = `${scope}[data-system-cell="${key}"] [data-system-target]`;
              const nodeId =
                (await tryOne(`${inside} [data-system-state]`)) ||
                (await tryOne(`${inside} :is(button, a[href], input, textarea, select, [tabindex]:not([tabindex="-1"]))`)) ||
                (await tryOne(`${inside} > *`));
              if (nodeId) {
                const classes = force === "focus" ? ["focus", "focus-visible"] : [force];
                await client.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: classes });
                forcedOn = nodeId;
              }
            }
            const target = `${scope}[data-system-cell="${key}"] [data-system-target]`;
            /* A variant the screens recorded is drawn as wide as they drew it: a field that fills its row is that row's width. Never
               narrower than its own content, which would spill past its cell. */
            const planned = PLAN.get(declared.id)?.variants?.find((one) => one.id === key.split("/")[1]);
            if (planned?.size?.w)
              await page
                .$eval(target, (el, width) => {
                  el.style.setProperty("width", `${width}px`);
                  el.style.setProperty("min-width", "max-content");
                }, planned.size.w)
                .catch(() => null);
            /* Whole pixels around the part's own box, `ROOM` beyond it, never the cell around it. A part's width is often
               fractional, and an element shot rounds outward, so its edge carried a one-pixel sliver of the page behind it. */
            /* Measured again for every shot: on a batch page, a part above that finishes loading moves this cell down, and a box
               measured once would shoot the page where the cell used to be. */
            const ownBox = (el, room) => {
              /* A child placed out of the flow away from the part (a field's hidden list anchored to the page's corner, a popup's
                 layer) is not the part: taken in, it made the picture a stretch of the page from that corner to the cell. */
              const own = el.getBoundingClientRect();
              const away = (one, r) => {
                const position = getComputedStyle(one).position;
                if (position !== "absolute" && position !== "fixed") return false;
                const apart = r.right < own.left - 1 || r.left > own.right + 1 || r.bottom < own.top - 1 || r.top > own.bottom + 1;
                return apart || (own.width > 0 && own.height > 0 && r.width * r.height > 4 * own.width * own.height);
              };
              const rects = [...el.children]
                .map((one) => [one, one.getBoundingClientRect()])
                .filter(([one, r]) => r.width > 0 && r.height > 0 && !away(one, r))
                .map(([, r]) => r);
              const all = rects.length > 0 ? rects : [el.getBoundingClientRect()];
              /* Never past the part's own cell, except where the part itself is wider than its cell (a wide sheet of tokens
                 overflows it on both sides): then its own box. */
              const fits = (box) => box && all.every((one) => one.left >= box.left - 1 && one.right <= box.right + 1);
              const cellRect = el.closest("[data-system-cell]")?.getBoundingClientRect() ?? null;
              const inFlow = [...el.children].filter((one) => !["absolute", "fixed"].includes(getComputedStyle(one).position)).map((one) => one.getBoundingClientRect());
              const cellBox = cellRect && (fits(cellRect) || !inFlow.every((one) => one.left >= cellRect.left - 1 && one.right <= cellRect.right + 1)) ? null : cellRect;
              const clamp = (value, low, high) => (cellBox ? Math.min(Math.max(value, low), high) : value);
              const left = clamp(Math.min(...all.map((one) => one.left)) - room, cellBox?.left, cellBox?.right);
              const top = clamp(Math.min(...all.map((one) => one.top)) - room, cellBox?.top, cellBox?.bottom);
              const right = clamp(Math.max(...all.map((one) => one.right)) + room, cellBox?.left, cellBox?.right);
              const bottom = clamp(Math.max(...all.map((one) => one.bottom)) + room, cellBox?.top, cellBox?.bottom);
              return { x: left, y: top, width: right - left, height: bottom - top };
            };
            const measure = async () => {
              await cell.scrollIntoViewIfNeeded();
              const raw = (await page.$eval(target, ownBox, ROOM).catch(() => null)) ?? (await cell.boundingBox());
              const left = Math.ceil(raw.x);
              const top = Math.ceil(raw.y);
              const next = { x: left, y: top, width: Math.floor(raw.x + raw.width) - left, height: Math.floor(raw.y + raw.height) - top };
              /* A cell that has just emptied keeps its last box: the shots disagree and the part is reported still moving. */
              if (!size || (next.width >= 1 && next.height >= 1)) size = next;
              return size;
            };
            await measure();
            const unforce = async () => {
              if (forcedOn) await client.send("CSS.forcePseudoState", { nodeId: forcedOn, forcedPseudoClasses: [] });
            };
            if (size.width < 1 || size.height < 1) {
              failedCells.push({ key, why: NOTHING });
              await unforce();
              continue;
            }
            await page.evaluate(isolateCell, `${scope}[data-system-cell="${key}"]`);
            /* A part that empties itself between two measures (a tooltip with nothing to point at) has no box to shoot: that cell
               draws nothing alone, and the set's other cells are still taken. */
            try {
              bytes = await still(`${declared.id} ${key}`, measure);
            } catch (error) {
              if (!/Clipped area is either empty|outside the resulting image/.test(String(error?.message ?? error))) throw error;
              await page.evaluate(rejoinCell);
              await unforce();
              failedCells.push({ key, why: NOTHING });
              continue;
            }
            /* No width of its own: a part that fills its parent (a `w-full` bar) is 0 wide in the specimen's shrink-to-fit target,
               so the target is given `FILL_WIDTH` and the part shot again. Judged after the stable shot, so a part that animates
               in is judged at rest. */
            if (await page.$eval(target, (el) => el.getBoundingClientRect().width < 1).catch(() => false)) {
              await page.$eval(target, (el, width) => el.style.setProperty("width", `${width}px`), FILL_WIDTH);
              bytes = await still(`${declared.id} ${key}`, measure);
            }
            /* Nor a height: a part that fills its parent both ways (an image frame, an animation) is given `FILL_HEIGHT` too. */
            if (await page.$eval(target, (el) => el.getBoundingClientRect().height < 1).catch(() => false)) {
              await page.$eval(target, (el, height) => el.style.setProperty("height", `${height}px`), FILL_HEIGHT);
              bytes = await still(`${declared.id} ${key}`, measure);
            }
            await page.evaluate(rejoinCell);
            await unforce();
            /* How this variant looks at rest (`elementLook` in drawn-parts.mjs), so a screen's capture can tell this exact part
               from anything else sharing its name: a forced state is not a look a screen rests in. */
            if (!force) look = await page.$eval(`${scope}[data-system-cell="${key}"] [data-system-target] > *`, elementLook).catch(() => null);
          }
          /* Never a blank picture, on every cell and overlay: one color edge to edge is a part that drew nothing alone. */
          /* Nor a picture with no content on any cell: only ruled lines (empty axes, a divider) or one faint mark repeated. */
          const emptyWhy = block.overlay ? null : noContent(bytes);
          if ((await page.evaluate(blank, bytes.toString("base64"))) || (!block.overlay && blankStateCell(key, bytes)) || emptyWhy) {
            const why = block.overlay ? "the overlay draws nothing alone" : (emptyWhy ?? NOTHING);
            failedCells.push({ key, why });
            if (block.overlay) console.error(`  ${declared.id} ${key}: ${why}`);
            continue;
          }
          staged.get(declared.id).set(file, bytes);
          /* The cell's size is the picture's own (the specimen page shoots at 2 device pixels per CSS pixel): a box measured
             before a reshoot can differ from what the shot holds, and a size that disagrees with the file draws it stretched. */
          cells[key] = {
            w: Math.round(bytes.readUInt32BE(16) / 2),
            h: Math.round(bytes.readUInt32BE(20) / 2),
            hash: createHash("sha1").update(bytes).digest("hex").slice(0, 12),
            ...(look ? { look } : {}),
          };
          state.shot += 1;
        }
        state.blocks.set(block.id, { id: block.id, title: block.title, ...(block.overlay ? { overlay: block.overlay } : {}), rows: block.rows, columns: block.columns.map(({ id, label }) => ({ id, label })), cells });
      }
    };
    /* The set's result at its declared place, its blocks in their declared order. */
    const finish = (declared, at, described) => {
      const state = partial.get(at);
      if (!state) return;
      const blocks = described.blocks.map((block) => state.blocks.get(block.id)).filter(Boolean);
      const result = { id: declared.id, name: declared.name, group: declared.group, source: declared.source, stamp: setStamp(declared.source, declared.id), code: codeStamp(declared.source), ...(state.failedCells.length ? { failed: state.failedCells } : {}), blocks };
      partial.delete(at);
      /* Nothing to see: a set none of whose cells gave a picture (it drew nothing, did not render alone, or its overlay never
         opened) gets no set. It is left out like a panel, measured at no size, until its code or the system files change; a part
         that does not render alone is still named, so the agent can give it what it needs. A set that draws in some cells names
         the empty ones. */
      const nothing = state.failedCells.filter((one) => one.why === NOTHING);
      /* A planned part with a screen to cut a picture from is never left out here: the cutting pass (`fromScreens`) fills it. */
      const cuttable = (PLAN.get(declared.id)?.variants ?? []).some((one) => one.from);
      if (!cuttable && state.failedCells.length > 0 && blocks.every((block) => Object.keys(block.cells).length === 0)) {
        const why = nothing.length === state.failedCells.length ? `draws nothing alone (${declared.source}), even ${FILL_WIDTH} by ${FILL_HEIGHT}px` : `no cell rendered alone (${declared.source})`;
        /* The exact reason, for the tab's list of what is left out: the first cell's own failure (the error it threw). */
        left[declared.id] = { source: declared.source, stamp: result.stamp, w: 0, h: 0, why: leftReason(state.failedCells, why) };
        staged.delete(declared.id);
        console.log(`  ${declared.id}: left out, ${why}`);
        return;
      }
      for (const one of nothing) {
        if (cuttable) continue;
        console.error(`  ${declared.id} ${one.key}: the part draws nothing alone: give it what it needs in design-canvas/project/system.tsx, or leave the set out there`);
      }
      results[at] = result;
      console.log(`  ${declared.id}: ${state.shot} picture(s)`);
    };
    /**
     * A control's states taken on its own screen (an app with no specimen page, `CUTS`): for each planned variant of the sets
     * given, the screen its picture is cut from is opened as the capture opens it, the part found there, and each of the set's
     * columns shot tight to it (`ROOM` around), Default first. A variant's cells are kept only with its Default, so a row is all
     * in place or all cut; one not found keeps its cut picture (`fromScreens`) and its line says why. Frames load `IN_PLACE_LANES`
     * at a time, each in a context of its own, as the capture's frames do.
     */
    async function shootInPlace(sets) {
      /* What each screen is asked for: by `<canvas>/<file>`, the variants cut from it. */
      const byFrame = new Map();
      for (const result of sets) {
        const plan = PLAN.get(result.id);
        const block = result.blocks.find((one) => one.id === "variants");
        if (!plan || !block || block.columns.length < 2) continue;
        for (const variant of plan.variants) {
          if (!variant.from?.canvas || !variant.from?.file || !variant.from?.box) continue;
          const at = `${variant.from.canvas}/${variant.from.file}`;
          const frame = byFrame.get(at) ?? byFrame.set(at, { canvas: variant.from.canvas, file: variant.from.file, items: [] }).get(at);
          frame.items.push({ result, block, variant });
        }
      }
      if (byFrame.size === 0) return;
      const started = Date.now();
      const frames = await takeInPlace([...byFrame.values()]);
      let cells = 0;
      let shown = 0;
      /* By reason, the variants whose states were not taken: one reason is said once, however many parts it held. */
      const missed = new Map();
      for (const frame of frames) {
        for (const item of frame.items) {
          const { result, block, variant, taken, why } = item;
          if (!taken?.default) {
            (result.failed ??= []).push({ key: `variants/${variant.id}/default`, why: `its states were not taken on its screen (${why ?? "not found there"}): shown as cut from it, Default only` });
            const reason = why ?? "not found there";
            if (!missed.has(reason)) missed.set(reason, []);
            missed.get(reason).push({ part: `${result.id} ${variant.id}`, screen: `${frame.canvas}/${frame.screenId ?? frame.file}` });
            continue;
          }
          for (const column of block.columns) {
            const shot = taken[column.id];
            if (!shot) continue;
            const key = `variants/${variant.id}/${column.id}`;
            staged.get(result.id).set(`${key.replace(/\//g, "--")}.png`, shot.bytes);
            block.cells[key] = { w: shot.w, h: shot.h, hash: createHash("sha1").update(shot.bytes).digest("hex").slice(0, 12), from: `${frame.canvas}/${frame.file}`, inPlace: true, ...(shot.look ? { look: shot.look } : {}) };
            cells += 1;
          }
          shown += 1;
        }
      }
      for (const [reason, misses] of missed) {
        if (misses.length === 1) {
          console.log(`  ${misses[0].part}: its states were not taken on its screen ${misses[0].screen} (${reason}): shown as cut from it, Default only`);
          continue;
        }
        const screens = [...new Set(misses.map((one) => one.screen))];
        console.log(
          `  ${misses.length} variant(s) on ${screens.length} screen(s) had their states not taken (${reason}): shown as cut from their screens, Default only: ` +
            `${misses.map((one) => one.part).join(", ")} (screens ${screens.join(", ")})`,
        );
      }
      console.log(`  ${cells} picture(s) of ${shown} variant(s) taken in place on ${frames.filter((one) => one.opened).length} screen(s) in ${Math.round((Date.now() - started) / 100) / 10}s`);
    }
    /**
     * Each frame opened as the capture opens it, and each of its variants found and shot in its set's columns. Sets on every item
     * `taken` (column id to `{ bytes, w, h, look }`) or `why` it has none, and on the frame whether it `opened` and its `screenId`.
     */
    async function takeInPlace(frames) {
      const { screensFor } = await import("./dump-screens.mjs");
      const { applyNetwork, hasNetwork, mergeNetwork } = await import("./network.mjs");
      const { runSteps } = await import("./steps.mjs");
      const { bundleRuntime, frameClock, frameStorage, runtimeParts, runtimeScript, touchContext, touchOf } = await import("./runtime-bundle.mjs");
      const { parseClock } = await import("./runtime/canvas-runtime.js");
      const { pinnedState } = await import("./pin-stamp.mjs");
      const { clickDismissals, hmrSocketPattern, loadDismissals, seedDismissals } = await import("./browser-guards.mjs");
      const { frameBase } = await import("./project-settings.mjs");
      const hmr = hmrSocketPattern(ADAPTER?.stack ?? null);
      /* Per canvas, read once: its declaration, its pictures' records by file, its dismissals, what its runtime is made of. */
      const canvases = new Map();
      const canvasOf = (slug) => {
        if (canvases.has(slug)) return canvases.get(slug);
        const made = (async () => {
          const one = { declaration: null, error: null, shots: new Map(), dismissals: loadDismissals(CANVAS_DIR, slug, "system-capture"), parts: runtimeParts({ root: ROOT, canvasDir: CANVAS_DIR, slug, adapter: ADAPTER }), runtime: null };
          try {
            one.declaration = await screensFor(CANVAS_DIR, slug);
          } catch (error) {
            one.error = String(error?.message ?? error).split("\n")[0];
          }
          try {
            const manifest = JSON.parse(fs.readFileSync(path.join(CANVAS_DIR, "shots", slug, "manifest.json"), "utf8"));
            const shots = Array.isArray(manifest.shots) ? manifest.shots : Object.entries(manifest.shots ?? {}).map(([screenId, shot]) => ({ screenId, ...shot }));
            for (const shot of shots) if (shot?.file) one.shots.set(shot.file, shot);
          } catch {
            /* No pictures' records: the part is found by its box alone. */
          }
          return one;
        })();
        canvases.set(slug, made);
        return made;
      };
      const runtimeOf = (canvas) => (canvas.runtime ??= bundleRuntime(canvas.parts));
      /* The files from other servers that held a screen past its wait, shared by the lanes (`openScreen`). */
      const stalled = new Set();

      const openOne = async (frame) => {
        const canvas = await canvasOf(frame.canvas);
        const shot = canvas.shots.get(frame.file) ?? null;
        frame.screenId = shot?.screenId ?? null;
        const none = (why) => {
          for (const item of frame.items) item.why = why;
        };
        if (!canvas.declaration) return none(`its canvas's screen list could not be read: ${canvas.error}`);
        const screen = canvas.declaration.screens.find((one) => one.id === frame.screenId);
        if (!screen?.url) return none(`the frame ${frame.screenId ?? frame.file} is no longer declared`);
        const at = frameBase(screen, { base, settings });
        if (!at) return none(`the frame is taken from the app "${screen.app}", which design-canvas/settings.json does not name`);
        let storage;
        try {
          storage = frameStorage(screen, settings, ROOT);
        } catch (error) {
          return none(String(error?.message ?? error).split("\n")[0]);
        }
        const view = screen.viewport?.w && screen.viewport?.h ? screen.viewport : screen.deviceViewport?.w && screen.deviceViewport?.h ? screen.deviceViewport : canvas.declaration.viewport;
        const touch = touchOf(screen, settings);
        const local = storage && Object.keys(storage.local).length > 0 ? { origin: at, local: storage.local } : null;
        const own = await openContext(
          browser,
          {
            viewport: { width: view.w, height: view.h },
            deviceScaleFactor: 2,
            ...(touch ? touchContext(touch) : {}),
            ...(hasNetwork(canvas.declaration.network, screen.network) ? { serviceWorkers: "block" } : {}),
          },
          { who: "system-capture", storageState, origin: [...new Set([base, at])], plant: local },
        );
        try {
          /* The page reads the browser as the capture's pages do: marked as the canvas's own, `navigator.webdriver` false. */
          await own.addInitScript(() => {
            window.__designCanvasCapture = true;
          });
          await own.addInitScript(() => {
            Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false, configurable: true });
          });
          const clock = frameClock(screen, settings);
          if (clock !== null) await own.clock.install({ time: parseClock(clock) });
          await seedDismissals(own, canvas.dismissals.seeds);
          const session = storage?.session ?? {};
          const pinned = canvas.parts.states ? pinnedState(screen.url) : null;
          if (canvas.parts.hostBridge || Object.keys(session).length > 0 || pinned)
            await own.addInitScript({ content: runtimeScript((await runtimeOf(canvas)).code, { storage: { session } }) });
          if (hmr) await own.routeWebSocket(hmr, (socket) => socket.close()).catch(() => null);
          const page = await own.newPage();
          const net = mergeNetwork(canvas.declaration.network, screen.network);
          if (net.rules.length > 0) await applyNetwork(page, net);
          await openScreen(page, `${at}${screen.url}`, { own: [...new Set([base, at])], stalled });
          if (pinned) await page.waitForSelector("html[data-canvas-pinned]", { state: "attached", timeout: 15000 }).catch(() => null);
          await clickDismissals(page, canvas.dismissals.clicks);
          if (screen.steps?.length) await runSteps(page, screen.steps, { dismissals: canvas.dismissals });
          await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => null);
          await page.evaluate(() => document.fonts?.ready).catch(() => null);
          await hideDevOverlay(page, ADAPTER?.stack ?? null);
          /* A state drawn at once, not half way through its transition; no caret blinking in a focused field. */
          await page.addStyleTag({ content: "*,*::before,*::after{transition:none!important;caret-color:transparent!important}" }).catch(() => null);
          await page.mouse.move(-1, -1).catch(() => null);
          await page.waitForTimeout(250);
          frame.opened = true;
          const client = await own.newCDPSession(page);
          await client.send("DOM.enable");
          await client.send("CSS.enable");
          for (const [n, item] of frame.items.entries()) {
            const mark = String(n + 1);
            const recorded = recordOf(shot, item.variant.from.box);
            const found = await page.evaluate(FIND_PART, { ...recorded, box: item.variant.from.box, mark }).catch((error) => ({ why: String(error?.message ?? error).split("\n")[0] }));
            if (!found?.ok) {
              item.why = found?.why ?? "not found on its screen";
              continue;
            }
            const { root } = await client.send("DOM.getDocument", { depth: 0 });
            const nodeOf = async (selector) => (await client.send("DOM.querySelector", { nodeId: root.nodeId, selector })).nodeId;
            const part = await nodeOf(`[data-canvas-system-here="${mark}"]`);
            const focusable = (await nodeOf(`[data-canvas-system-focus="${mark}"]`)) || part;
            const taken = {};
            for (const column of item.block.columns) {
              const force = column.id === "hover" || column.id === "active" ? [column.id] : column.id === "focus" ? ["focus", "focus-visible"] : null;
              await page.evaluate(SET_DISABLED, { mark, on: column.id === "disabled" });
              const on = force ? (column.id === "focus" ? focusable : part) : null;
              if (on) await client.send("CSS.forcePseudoState", { nodeId: on, forcedPseudoClasses: force });
              try {
                const clip = await page.evaluate(IN_PLACE_CLIP, { mark, room: ROOM });
                if (!clip) continue;
                const { image, stable } = await stableShot(page, async () => page.screenshot({ clip: (await page.evaluate(IN_PLACE_CLIP, { mark, room: ROOM })) ?? clip }), { gap: SPECIMEN_GAP_MS });
                if (!stable) console.log(`  ${item.result.id} ${item.variant.id} ${column.id}: never the same picture twice on its screen, still moving; its last shot is kept`);
                if (await page.evaluate(blank, image.toString("base64"))) continue;
                const look = column.id === "default" ? await page.$eval(`[data-canvas-system-here="${mark}"]`, elementLook).catch(() => null) : null;
                taken[column.id] = { bytes: image, w: clip.width, h: clip.height, look };
              } finally {
                if (on) await client.send("CSS.forcePseudoState", { nodeId: on, forcedPseudoClasses: [] });
                await page.evaluate(SET_DISABLED, { mark, on: null });
                await page.evaluate(UNCOVER).catch(() => null);
              }
            }
            item.taken = taken;
            if (!taken.default) item.why = "it draws nothing there";
          }
        } catch (error) {
          for (const item of frame.items) if (!item.taken) item.why ??= `its screen could not be opened: ${String(error?.message ?? error).split("\n")[0]}`;
        } finally {
          await own.close().catch(() => null);
        }
      };
      const queue = [...frames];
      await Promise.all(
        Array.from({ length: Math.min(IN_PLACE_LANES, queue.length) }, async () => {
          while (queue.length > 0) await openOne(queue.shift());
        }),
      );
      return frames;
    }
    /**
     * After the app has drawn what it draws: every planned variant with no Default picture (a part whose content is what its
     * caller hands it, or a cell that did not render alone) gets its picture cut exactly to its box from the screen it was
     * recorded on, and a planned part the declaration does not draw is made from those pictures alone. Then each sheet is told
     * apart: a state drawn the same as its variant's Default is dropped (the tab says "None" there), and two variants drawn the
     * same are one, their screens counted together. A set with no picture left is left out.
     */
    async function fromScreens() {
      const declaredIds = new Set(listed.sets.map((one) => one.id));
      const order = [...PLAN.keys()];
      for (const [id, plan] of PLAN) {
        if (declaredIds.has(id)) continue;
        const kept = previous.sets.find((set) => set.id === id);
        if (only.length && !only.includes(id)) {
          if (kept) results.push(kept);
          continue;
        }
        /* Taken in place, a part costs its screens' loads: with `--skip-unchanged`, one whose code and plan are what its pictures
           were made from keeps them. */
        /* Kept only with the same states: a plan that drops a column (no Hover on a touch-only app) is shot again. */
        const sameColumns = JSON.stringify((kept?.blocks?.[0]?.columns ?? []).map((one) => one.id)) === JSON.stringify((plan.columns ?? []).length > 1 ? plan.columns : ["default"]);
        if (CUTS && changedOnly && kept?.stamp && kept.stamp === setStamp(plan.source, id) && sameColumns && (!kept.held || holds(id))) {
          /* Kept as photographed, under the name the plan gives it now. */
          results.push(keptWithPlan(kept, plan));
          continue;
        }
        staged.set(id, new Map());
        /* Cut from its screens, a part's states are its plan's columns, taken in place (`shootInPlace`); else Default only. */
        const columns = CUTS && (plan.columns ?? []).length > 1 ? plan.columns.map((column) => ({ id: column, label: stateLabel(column) })) : [{ id: "default", label: "Default" }];
        results.push({
          id,
          name: plan.name,
          group: plan.group,
          source: plan.source,
          /* A plain app's part's class, its chip under a screen (`systemChipName` in core/system.ts). */
          ...(plan.part ? { part: plan.part } : {}),
          /* A plain app's part's job, which the capture finds its look by (`drawnPartNames`). */
          ...(plan.job ? { job: plan.job } : {}),
          /* And the classes it is made of, which the screens record instead of its own (a base class's variants, a bar's segments). */
          ...(plan.classes ? { classes: plan.classes } : {}),
          stamp: setStamp(plan.source, id),
          code: codeStamp(plan.source),
          blocks: [{ id: "variants", title: "Variants", rows: plan.variants.map((one) => ({ id: one.id, label: one.label, screens: one.screens.length })), columns, cells: {} }],
        });
      }
      if (CUTS) await shootInPlace(results.filter((one) => one && staged.has(one.id)));
      /* What to cut: each planned variant shot this run with no Default picture. */
      const cuts = [];
      for (const result of results) {
        if (!result || !staged.has(result.id)) continue;
        const plan = PLAN.get(result.id);
        const block = result.blocks.find((one) => one.id === "variants");
        if (!plan || !block) continue;
        for (const variant of plan.variants) {
          const key = `variants/${variant.id}/default`;
          if (block.cells[key] || !variant.from) continue;
          if (!block.rows.some((row) => row.id === variant.id)) block.rows.push({ id: variant.id, label: variant.label, screens: variant.screens.length });
          cuts.push({ result, block, key, from: variant.from });
        }
      }
      if (cuts.length > 0) {
        const page = await context.newPage();
        try {
          await page.goto("about:blank");
          for (const cut of cuts) {
            let bytes;
            try {
              bytes = fs.readFileSync(path.join(CANVAS_DIR, "shots", cut.from.canvas, cut.from.file));
            } catch {
              continue;
            }
            const png = await page.evaluate(CUT_OUT, { b64: bytes.toString("base64"), box: cut.from.box, scale: shotScale(cut.from.canvas, cut.from.file) }).catch(() => null);
            if (!png) continue;
            const picture = Buffer.from(png.b64, "base64");
            staged.get(cut.result.id).set(`${cut.key.replace(/\//g, "--")}.png`, picture);
            /* With the look its instance was measured with on its screen (`from.look`, system-generate.mjs), for the Cleanup's look-alikes. */
            cut.block.cells[cut.key] = { w: png.w, h: png.h, hash: createHash("sha1").update(picture).digest("hex").slice(0, 12), from: `${cut.from.canvas}/${cut.from.file}`, ...(cut.from.look ? { look: cut.from.look } : {}) };
          }
        } finally {
          await page.close();
        }
      }
      for (const result of results) {
        if (!result || !staged.has(result.id)) continue;
        const files = staged.get(result.id);
        const drop = (block, key) => {
          delete block.cells[key];
          files.delete(`${key.replace(/\//g, "--")}.png`);
        };
        const plan = PLAN.get(result.id);
        for (const block of result.blocks) {
          const defaultOf = (row) => block.cells[`${block.id}/${row}/default`];
          for (const row of block.rows)
            for (const column of block.columns) {
              const key = `${block.id}/${row.id}/${column.id}`;
              if (column.id !== "default" && block.cells[key] && block.cells[key].hash === defaultOf(row.id)?.hash) drop(block, key);
            }
          /* Two variants drawn the same, both by the app (on the specimen page, or on their screens in place): one row, the one more
             screens use, with both rows' screens. */
          const screensOf = (row) => new Set(plan?.variants.find((one) => one.id === row.id)?.screens ?? []);
          const drawn = (cell) => Boolean(cell) && (!cell.from || cell.inPlace);
          const kept = [];
          for (const row of block.rows) {
            const same = kept.find((one) => drawn(defaultOf(one.id)) && defaultOf(one.id).hash === defaultOf(row.id)?.hash && drawn(defaultOf(row.id)));
            if (!same) {
              kept.push(row);
              continue;
            }
            const both = new Set([...screensOf(same), ...screensOf(row)]);
            if (plan) same.screens = both.size;
            for (const column of block.columns) drop(block, `${block.id}/${row.id}/${column.id}`);
          }
          block.rows = kept;
        }
        if (result.blocks.every((block) => Object.keys(block.cells).length === 0)) {
          left[result.id] = { source: result.source, stamp: result.stamp, w: 0, h: 0, why: leftReason(result.failed ?? [], "nothing drawn alone and no screen to cut it from") };
          staged.delete(result.id);
          results[results.indexOf(result)] = null;
          console.log(`  ${result.id}: left out, nothing drawn alone and no screen to cut it from`);
        }
      }
      /* The planned parts in the plan's order (most used first), after any the project declares itself. */
      const rank = (one) => (one ? order.indexOf(one.id) : -1);
      const ranked = results.filter(Boolean).sort((a, b) => rank(a) - rank(b));
      results.length = 0;
      results.push(...ranked);
      console.log(`  ${cuts.length} picture(s) cut from the screens`);
    }
    const queue = listed.sets.map((declared, at) => ({ declared, at }));
    const toShoot = queue.filter(({ declared }) => !only.length || only.includes(declared.id)).length;
    if (changedOnly) console.log("design system: only the sets whose code changed since their pictures (--skip-unchanged)");
    const LANES = Math.max(1, Math.min(8, Number(argOf("lanes")) || 4, toShoot || 1));
    const lanes = CUTS ? [] : [first, ...(await Promise.all(Array.from({ length: LANES - 1 }, makeLane)))];
    /* Parts per page load: one load of the specimen page serves this many sets, so a first build loads the app a few dozen
       times rather than once per part. */
    /* Never fewer batches than lanes: one batch of every set would keep the other lanes idle (20 sets took 92 s on one lane and
       18 s on four). */
    const BATCH = Math.max(1, Number(argOf("batch")) || Math.min(24, Math.ceil(Math.max(1, toShoot) / LANES)));
    /** How long a batch page may take once the app is compiled. */
    const BATCH_WAIT_MS = 45000;
    const keep = (declared, at, kept) => {
      if (kept) results[at] = { ...kept, name: declared.name, group: declared.group, source: declared.source };
    };
    await Promise.all(
      lanes.map(async (lane) => {
        while (queue.length > 0 && !failed) {
          const batch = [];
          while (queue.length > 0 && batch.length < BATCH) {
            const { declared, at } = queue.shift();
            /* Left out before and not to be shot now: it stays left out, measured once. */
            const wasLeft = previous.left?.[declared.id];
            if (wasLeft && ((only.length && !only.includes(declared.id)) || (changedOnly && wasLeft.stamp === setStamp(declared.source, declared.id)))) {
              left[declared.id] = wasLeft;
              continue;
            }
            const kept = previous.sets.find((set) => set.id === declared.id);
            const unchanged = changedOnly && kept?.stamp && kept.stamp === setStamp(declared.source, declared.id) && (!kept.held || holds(declared.id));
            if ((only.length && !only.includes(declared.id)) || unchanged) {
              /* Not reshot: its pictures and sizes carry over, under the declaration as it stands now; its failed cells are said again.
                 One an older run kept with no picture at all is left out now, as this run would have left it. */
              if (unchanged && kept.failed?.length && kept.blocks.every((block) => Object.keys(block.cells ?? {}).length === 0))
                left[declared.id] = { source: declared.source, stamp: kept.stamp, w: 0, h: 0 };
              else keep(declared, at, kept);
              for (const one of unchanged ? (kept?.failed ?? []) : []) {
                console.error(`  ${declared.id} ${one.key}: ${one.why}, unchanged since the last run: give it what it needs in design-canvas/project/system.tsx, or leave the set out there`);
              }
              continue;
            }
            batch.push({ declared, at, kept });
          }
          if (batch.length === 0) continue;
          /* One part's page that dies never costs the others their pictures: it is named, keeps the pictures it had, and the run
             goes on, so a long first build is never lost to one bad page. */
          const lost = (one, error) => {
            keep(one.declared, one.at, one.kept);
            staged.delete(one.declared.id);
            partial.delete(one.at);
            console.error(`  ${one.declared.id}: not photographed (${String(error?.message ?? error).split("\n")[0]})${one.kept ? ", its earlier pictures kept" : ""}: run this again with --only ${one.declared.id}`);
            process.exitCode = 1;
          };
          /* A batch whose page fails is split, down to the one part that breaks it: a part that crashes its page never costs the
             others on it their pictures. The app is compiled by now (the first page did it), so a page gets a short wait. */
          const runBatch = async (sets) => {
            let described;
            const batchAt = Date.now();
            try {
              described = await lane.describe(sets.map((one) => one.declared.id).join(","), { timeout: BATCH_WAIT_MS });
              await lane.page.waitForTimeout(300);
              if (process.env.DESIGN_CANVAS_TIMES) console.log(`  [times] batch of ${sets.length} loaded in ${Date.now() - batchAt} ms`);
            } catch (error) {
              if (lane.page.isClosed()) Object.assign(lane, await makeLane());
              if (sets.length > 1) {
                const half = Math.ceil(sets.length / 2);
                await runBatch(sets.slice(0, half));
                await runBatch(sets.slice(half));
              } else lost(sets[0], error);
              return;
            }
            const ofSet = (id) => described.sets.find((set) => set.id === id);
            const overlaid = [];
            for (const one of sets) {
              const setAt = Date.now();
              try {
                await shootSet(lane, one.declared, one.at, ofSet(one.declared.id), "page");
                if (process.env.DESIGN_CANVAS_TIMES) console.log(`  [times] ${one.declared.id}: ${partial.get(one.at)?.shot ?? 0} cell(s) in ${Date.now() - setAt} ms`);
                if (ofSet(one.declared.id).blocks.some((block) => block.overlay)) overlaid.push(one);
              } catch (error) {
                lost(one, error);
                if (lane.page.isClosed()) Object.assign(lane, await makeLane());
              }
            }
            /* Overlays in place on this same page, then the few that need a page of their own (which leaves the batch page). */
            for (const pass of ["overlays", "alone"])
              for (const one of overlaid) {
                if (pass === "alone" && !partial.get(one.at)?.alone.length) continue;
                try {
                  await shootSet(lane, one.declared, one.at, ofSet(one.declared.id), pass);
                } catch (error) {
                  lost(one, error);
                  if (lane.page.isClosed()) Object.assign(lane, await makeLane());
                  /* An overlay left open would cover the next one. */
                  else await lane.page.evaluate(() => window.dispatchEvent(new CustomEvent("canvas-system-cell", { detail: null }))).catch(() => null);
                }
              }
            for (const one of sets) finish(one.declared, one.at, ofSet(one.declared.id));
          };
          await runBatch(batch);
        }
      }),
    );
    if (!failed) await fromScreens();
    const sets = results.filter(Boolean);
    /* An app with no specimen page and a plan that holds no part yet (no captured screen records what it draws) has nothing to
       photograph: no manifest is written, so the Design System's first build is still to come when the screens record their parts
       (the build that photographs every frame again with the parts in place and finds what to clean up). */
    const nothingYet = CUTS && !failed && PLAN.size === 0 && sets.length === 0 && Object.keys(left).length === 0 && (previous.sets ?? []).length === 0;
    if (nothingYet) console.log("design system: nothing to photograph yet: the plan holds no part (system-generate.mjs says why), so no manifest was written");
    if (!failed && !nothingYet) {
      /* Read again at the end: a note added or approved during the run counts. */
      const atEnd = await readReview("no part was queued for review");
      holds = atEnd.changedOutside ? () => true : holdsFrom(atEnd.file);
      /* Cards only: the Design System carries no problem marks. Fields an older version wrote on a kept set are dropped. */
      const written = sets.map(({ alike: _old, copies: _was, level: _level, ...set }) => set);
      /* A set this run left off the tab that a note still sits on stays, with its last pictures (`holdsFrom`). */
      for (const { alike: _old, copies: _was, level: _level, ...set } of previous.sets ?? []) {
        if (written.some((one) => one.id === set.id) || !holds(set.id)) continue;
        written.push({ ...set, stamp: setStamp(set.source, set.id), held: true });
        delete left[set.id];
        console.log(`  ${set.id}: kept on the tab with its last pictures while a note on it waits for approval`);
      }
      /* A cell that differs from its picture on disk only by rendering noise keeps that picture and its hash (`steadyCells`): the
         card is unchanged everywhere it is compared. A failure costs only that, never the run. */
      try {
        const steadied = steadyCells({ dir: OUT, sets: written, staged, fileOf: (key) => `${key.replace(/\//g, "--")}.png`, hashOf: (bytes) => createHash("sha1").update(bytes).digest("hex").slice(0, 12) });
        if (steadied.length > 0) console.log(`design system: ${steadied.length} picture(s) differ from their last only by rendering noise, kept as they were`);
      } catch (error) {
        console.log(`design system: pictures could not be checked for rendering noise (${String(error?.message ?? error).split("\n")[0]})`);
      }
      /* The cells each changed card had, kept before its folder is written again, for the canvas's hold to see before
         (`keepSystemPrevious`). A failure costs only that action. */
      try {
        keepSystemPrevious({ canvasDir: CANVAS_DIR, before: previous.sets ?? [], after: written, replacing: new Set(staged.keys()), waiting: atEnd.file?.waiting ?? {}, comments: atEnd.file?.comments ?? [], tool: TOOL_PRINT, toolChanged: previous.tool !== TOOL_PRINT });
      } catch (error) {
        console.log(`design system: the earlier pictures for hold to see before could not be kept (${String(error?.message ?? error).split("\n")[0]})`);
      }
      for (const [id, files] of staged) {
        const dir = path.join(OUT, id);
        fs.rmSync(dir, { recursive: true, force: true });
        fs.mkdirSync(dir, { recursive: true });
        for (const [file, bytes] of files) fs.writeFileSync(path.join(dir, file), bytes);
      }
      fs.mkdirSync(OUT, { recursive: true });
      /* The folder of a set that is no longer on the tab (left out, renamed, no longer declared) goes with it. */
      for (const entry of fs.readdirSync(OUT, { withFileTypes: true }))
        if (entry.isDirectory() && !written.some((one) => one.id === entry.name)) fs.rmSync(path.join(OUT, entry.name), { recursive: true, force: true });
      fs.writeFileSync(
        path.join(OUT, "manifest.json"),
        `${JSON.stringify({ builtAt: new Date().toISOString(), tool: TOOL_PRINT, sets: written.map(withCodeFields), ...(Object.keys(left).length > 0 ? { left } : {}), ...codeManifest(left), ...(PENDING ? { pending: PENDING } : {}) }, null, 2)}\n`,
      );
      console.log(`design system: ${written.length} set(s) in design-canvas/shots/_system/manifest.json${Object.keys(left).length > 0 ? `, ${Object.keys(left).length} left out as drawing nothing alone: ${Object.keys(left).join(", ")}` : ""}`);
      /* New and changed parts, queued as screens are (`nextWaiting`), in the Design System canvas's review file. A part with
         comments of its own is reviewed through them, as a screen is. */
      /* A review file that does not parse is left as it is: the pictures are written, and the queue waits for the next run. One
         changed outside the canvas is refused, as at the start. */
      const { file } = atEnd;
      if (atEnd.changedOutside) {
        console.error(`system-capture: REFUSED to queue parts for review. ${atEnd.changedOutside}`);
        process.exitCode = SETUP_EXIT;
      } else if (file) {
        const before = systemFrames(previous.sets ?? []);
        const after = systemFrames(written);
        const commented = new Set(file.comments.filter((one) => !one.kind || one.kind === "note").map((one) => one.screenId));
        const shared = [];
        const waiting = nextWaiting({
          waiting: file.waiting,
          frames: classifyFrames({ before, after }),
          before,
          after,
          declared: new Set(after.map((one) => one.screenId)),
          commented,
          viewed: Boolean(file.viewedAt),
          shared,
        });
        for (const line of sayShared(shared, "parts")) console.log(line);
        if (waiting !== file.waiting) {
          await writeCommentFile(REVIEW, { ...file, waiting }, "capture queued parts for review");
          const count = (kind) => Object.values(waiting ?? {}).filter((one) => one === kind).length;
          console.log(`parts waiting for review: ${count("new")} new, ${count("changed")} changed`);
        }
      }
      /* `--audit`: the setup cleanup right after a first build that nothing else waits on (an exploration round's run). */
      if (process.argv.includes("--audit")) {
        const { spawnSync } = await import("node:child_process");
        const { fileURLToPath } = await import("node:url");
        const toolDir = path.dirname(fileURLToPath(import.meta.url));
        /* The copies the cleanup groups are read from the screens' pictures, and a screen records what it draws only when it is
           shot with the Design System in place. `--canvas <slug>`: that canvas's frames shot before this first build (the round's
           own) are shot again first, so the audit runs after captures that saw the parts. */
        const slug = argOf("canvas");
        if (slug) {
          const unread = (() => {
            try {
              const manifest = JSON.parse(fs.readFileSync(path.join(CANVAS_DIR, "shots", slug, "manifest.json"), "utf8"));
              const shots = Array.isArray(manifest.shots) ? manifest.shots : Object.entries(manifest.shots ?? {}).map(([screenId, one]) => ({ screenId, ...one }));
              return shots.filter((one) => !one.parts).map((one) => one.screenId);
            } catch {
              return [];
            }
          })();
          if (unread.length > 0) {
            console.log(`photographing again the ${unread.length} frame(s) of ${slug} shot before the Design System, so the cleanup reads what they draw`);
            spawnSync(process.execPath, [path.join(toolDir, "capture.mjs"), "--project", ROOT, "--canvas", slug, "--url", base, "--no-warm", "--no-delta", "--no-next", "--only", unread.join(",")], { cwd: ROOT, stdio: "inherit" });
          }
        }
        spawnSync(process.execPath, [path.join(toolDir, "components.mjs"), "--project", ROOT, "audit"], { stdio: "inherit" });
      }
      /* `--check`: the Design System canvas checked the moment its pictures are written (`check-canvas.mjs --canvas design-system`,
         through the canvas server), its verdict kept where the next round reads it (`recordSystemCheck`). For a run in the
         background, whose end nobody waits on. */
      if (process.argv.includes("--check")) {
        const { spawnSync } = await import("node:child_process");
        const { fileURLToPath } = await import("node:url");
        const run = spawnSync(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), "check-canvas.mjs"), "--canvas", DESIGN_SYSTEM_SLUG, "--project", ROOT], {
          cwd: ROOT,
          encoding: "utf8",
          maxBuffer: 64 * 1024 * 1024,
        });
        process.stdout.write(run.stdout ?? "");
        process.stderr.write(run.stderr ?? "");
        const verdict = recordSystemCheck(CANVAS_DIR, { status: run.status ?? 1, output: `${run.stderr ?? ""}\n${run.stdout ?? ""}`, builtAt: systemBuiltAt(CANVAS_DIR) });
        console.log(`design system check: ${verdict.ok ? "passed" : `${verdict.failures.length} failure(s)`}, kept in design-canvas/rounds/system-check.json`);
      }
    }
  }
} finally {
  await closeBrowser(browser);
}
