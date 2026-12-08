/**
 * The data states the explorer makes by itself (`explore.mjs`): each list a page reads, held (loading), answered with nothing
 * (empty) and failed, photographed as a frame of its own. Such a frame is a guess about the page: when the page shows the same
 * picture while its data is held, emptied or failed, or does not show the words the explorer read from it, the guess is wrong and
 * the frame shows no state of its own. It is then dropped from its canvas in the same run, with one note naming it and why, and is
 * never a failure: the capture and the check drop it (`capture.mjs`, `check-canvas.mjs`), and the explorer does not make it again
 * while the page's files are unchanged (`droppedNow`). A frame written by hand is never one of these: it keeps every check.
 *
 * A data state whose page shows no words of its own in that state (only the list disappears, only an icon changes) is still made:
 * it claims nothing (`claimsNothing`), so nothing is waited for, and it is proved by its picture instead. The capture drops it, with
 * the same note, when its picture is its page at rest's up to rendering noise (`restNoiseOnly`).
 *
 * A frame is one of them when the explorer's output for its canvas (design-canvas/generated/<slug>.json) holds it with one network
 * rule and its data-state mark: `dataState` ("loading", "empty", "failed"), or, in output written before that field existed, the
 * note the explorer gives each kind (`DATA_STATE_NOTES`).
 *
 * The record of the dropped ones is design-canvas/rounds/<slug>/dropped-data-states.json: `{ dropped: [{ id, route, device, rule,
 * word, why, stamp, at }] }`, `rule` as "<hold|answer|fail> <target>", `stamp` the page's files when it was dropped (`pageFilesStamp`).
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

import { filesReachedFrom } from "./closure.mjs";
import { routeTable, sourceOf } from "./explore-pages.mjs";
import { explorerOutputFile, withoutRemoved, writeExplored } from "./explorer-removals.mjs";

/** The note the explorer gives each kind of data state, as its output has carried it from the start. */
export const DATA_STATE_NOTES = {
  loading: "While its data is still loading",
  empty: "When its data comes back with nothing in it",
  failed: "When its data fails to load",
};

/** What a page is doing to its data in each kind, for the notes. */
const WHILE = {
  loading: "while its data is loading",
  empty: "when its data comes back empty",
  failed: "when its data fails to load",
};

/** A network rule as one string, "<hold|answer|fail> <target>", or null for any other rule. */
export function ruleKeyOf(rule) {
  for (const kind of ["hold", "answer", "fail"]) if (typeof rule?.[kind] === "string") return `${kind} ${rule[kind]}`;
  return null;
}

/** The data-state mark on one explorer frame: `{ word, rule }`, or null when it is no data state. */
export function dataStateOf(screen) {
  const rules = Array.isArray(screen?.network) ? screen.network : [];
  if (rules.length !== 1) return null;
  const word = DATA_STATE_NOTES[screen.dataState] ? screen.dataState : Object.keys(DATA_STATE_NOTES).find((one) => DATA_STATE_NOTES[one] === screen.note);
  const rule = ruleKeyOf(rules[0]);
  return word && rule ? { word, rule } : null;
}

/** The explorer's frames of a canvas, by id (none when it has no output). */
export function explorerScreens(canvasDir, slug) {
  try {
    const explored = JSON.parse(readFileSync(explorerOutputFile(canvasDir, slug), "utf8"));
    return new Map((explored.flows ?? []).flatMap((flow) => (flow.screens ?? []).filter((one) => typeof one?.id === "string").map((one) => [one.id, one])));
  } catch {
    return new Map();
  }
}

/**
 * The frames of `screens` (the declared or served list) that are the explorer's data states, `Map<id, { word, rule }>`: the mark is
 * read on the explorer's own copy, so a frame written by hand is never one, whatever it says.
 */
export function generatedDataStates(screens, explored) {
  const out = new Map();
  for (const screen of screens ?? []) {
    const own = explored.get(screen.id);
    const mark = own ? dataStateOf(own) : null;
    if (mark) out.set(screen.id, mark);
  }
  return out;
}

const deviceOf = (screen) => screen?.device ?? "desktop";
const pathOf = (route) => String(route ?? "").split(/[?#]/)[0];

/** The page at rest a data state is a state of: the frame of the same address, presses and device with no rule and no pin. */
export function pageAtRest(screen, screens) {
  return (
    (screens ?? []).find(
      (other) =>
        other.id !== screen.id &&
        other.route === screen.route &&
        !other.state &&
        !(other.network?.length > 0) &&
        JSON.stringify(other.steps ?? []) === JSON.stringify(screen.steps ?? []) &&
        deviceOf(other) === deviceOf(screen),
    ) ?? null
  );
}

/**
 * Where each of `lines` stands on the page now, read in the page (self-contained, for `page.evaluate`): `{ [line]: why }`, `why`
 * null when the line is drawn in the page's own flow and seen on top, else "inside a notice" (an alert or status role, a live
 * region, or a class or id that says notice, banner, toast and the like: words of the app, not of the page's state), "inside a
 * fixed or sticky surface" (a header, a bar, a banner pinned to the window: there on every state of the page), "under a fixed or
 * sticky surface" (its box meets one it is not
 * part of, so a taller or scrolled picture shows it covered) or "under another surface" (something else is drawn on its middle).
 * A line counts by the smallest elements whose text holds it; one place that is clear is enough.
 */
export const DATA_CLAIM_PLACES = (lines) => {
  const out = {};
  const norm = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
  const HINT = /notice|banner|toast|snackbar|alert|announce|promo|cookie|consent|callout|infobar|update-?available/i;
  const noticed = (el) => {
    for (let at = el; at && at !== document.body; at = at.parentElement) {
      const role = at.getAttribute("role") ?? "";
      const live = at.getAttribute("aria-live") ?? "";
      if (["alert", "alertdialog", "status"].includes(role) || live === "polite" || live === "assertive") return true;
      if (HINT.test(`${typeof at.className === "string" ? at.className : ""} ${at.id ?? ""}`)) return true;
    }
    return false;
  };
  const pinned = (el) => {
    for (let at = el; at && at !== document.documentElement; at = at.parentElement) {
      const position = getComputedStyle(at).position;
      if (position === "fixed" || position === "sticky") return at;
    }
    return null;
  };
  const all = [...(document.body?.querySelectorAll("*") ?? [])].filter((el) => !["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE"].includes(el.tagName));
  const surfaces = all.filter((el) => {
    const position = getComputedStyle(el).position;
    if (position !== "fixed" && position !== "sticky") return false;
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0;
  });
  const meets = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  for (const line of lines) {
    const holders = all.filter((el) => norm(el.innerText).includes(line) && ![...el.children].some((child) => norm(child.innerText).includes(line)));
    const shown = holders.filter((el) => {
      const box = el.getBoundingClientRect();
      return box.width > 0 && box.height > 0;
    });
    if (shown.length === 0) {
      out[line] = null;
      continue;
    }
    const why = shown.map((el) => {
      if (noticed(el)) return "inside a notice";
      if (pinned(el)) return "inside a fixed or sticky surface";
      const box = el.getBoundingClientRect();
      if (surfaces.some((surface) => !surface.contains(el) && meets(box, surface.getBoundingClientRect()))) return "under a fixed or sticky surface";
      const x = box.left + box.width / 2;
      const y = box.top + box.height / 2;
      if (x >= 0 && y >= 0 && x < window.innerWidth && y < window.innerHeight) {
        const top = document.elementFromPoint(x, y);
        if (top && !el.contains(top) && !top.contains(el)) return "under another surface";
      }
      return null;
    });
    out[line] = why.includes(null) ? null : why[0];
  }
  return out;
};

/** A notice's words this long or longer mark a line that holds them as the notice's (shorter ones are too common to tell). */
const NOTICE_MIN_CHARS = 8;

/**
 * The lines a data state may claim, of the `lines` its page shows in that state: only words of the state itself. Never a line the
 * page shows at rest (`atRest`: it cannot tell the state from the page), never one inside an app-wide notice (`notices`, the notices'
 * words, NOTICES_IN_PAGE in dismiss-notices.mjs), and never one whose place says it is pinned to the window or covered (`places`,
 * DATA_CLAIM_PLACES). In the lines' order.
 */
export function dataClaimLines(lines, { atRest = new Set(), notices = [], places = {} } = {}) {
  const noticeWords = notices.map((text) => String(text ?? "").replace(/\s+/g, " ").trim()).filter((words) => words.length >= NOTICE_MIN_CHARS);
  const inNotice = (line) => noticeWords.some((words) => words.includes(line) || line.includes(words));
  return [...lines].filter((line) => !atRest.has(line) && !inNotice(line) && !places[line]);
}

/**
 * Whether a frame claims nothing: no words (`expect`), no words it must not show (`expectMissing`) and no selector. A data state the
 * explorer made with no words of its own is such a frame: no claim to wait for, so it is proved by its picture instead, against its
 * page at rest (`restNoiseOnly`), and by its own rule being asked for (the check's Open pass).
 */
export const claimsNothing = (screen) =>
  !(Array.isArray(screen?.expect) ? screen.expect : screen?.expect ? [screen.expect] : []).some((one) => typeof one === "string" && one.trim()) &&
  !(Array.isArray(screen?.expectMissing) ? screen.expectMissing : []).some((one) => typeof one === "string" && one.trim()) &&
  !screen?.expectSelector;

/**
 * Of `pairs` (`[{ id, state, rest }]`, each picture `{ bytes, scale }`), the ids whose picture is its page at rest's up to rendering
 * noise (`onlyNoise` in visual-delta.mjs: no two neighboring pixels past the tolerance, no run or patch of changed pixels), decoded in
 * a page of `context` at their CSS size. Two pictures of different sizes always differ. A pair that cannot be read is left out, so it
 * is never dropped on a guess.
 */
export async function restNoiseOnly({ context, pairs }) {
  if (!pairs?.length) return new Set();
  const { NOISE, onlyNoise, PIXEL_TOLERANCE } = await import("./visual-delta.mjs");
  const page = await context.newPage();
  try {
    await page.goto("about:blank");
    await page.addScriptTag({ content: `${onlyNoise.toString()}\nwindow.__restProof = { onlyNoise };` });
    const alike = await page.evaluate(
      async ({ shown, tolerance, limits }) => {
        const decode = async ({ b64, scale }) => {
          const bitmap = await createImageBitmap(await (await fetch(`data:image/webp;base64,${b64}`)).blob());
          const w = Math.round(bitmap.width / scale);
          const h = Math.round(bitmap.height / scale);
          const canvas = new OffscreenCanvas(w, h);
          const draw = canvas.getContext("2d", { willReadFrequently: true });
          draw.imageSmoothingQuality = "high";
          draw.drawImage(bitmap, 0, 0, w, h);
          return { w, h, data: draw.getImageData(0, 0, w, h).data };
        };
        const out = [];
        for (const { id, state, rest } of shown) {
          try {
            const [a, b] = await Promise.all([decode(state), decode(rest)]);
            if (window.__restProof.onlyNoise(a, b, tolerance, limits)) out.push(id);
          } catch {
            /* Unreadable: never dropped on a guess. */
          }
        }
        return out;
      },
      {
        shown: pairs.map(({ id, state, rest }) => ({ id, state: { b64: state.bytes.toString("base64"), scale: state.scale ?? 1 }, rest: { b64: rest.bytes.toString("base64"), scale: rest.scale ?? 1 } })),
        tolerance: PIXEL_TOLERANCE,
        limits: NOISE,
      },
    );
    return new Set(alike);
  } finally {
    await page.close().catch(() => undefined);
  }
}

/**
 * Why the explorer left out a data state it tried, said in its closing lines (`dataStatesLine`), by the reason's key: a run's
 * counts can be set against an earlier run's.
 */
export const DATA_LEFT_OUT = {
  earlier: "dropped by an earlier capture or check while their page's files are unchanged",
  elsewhere: "their data sends the page to another address",
  blank: "the page drew no words or never asked for that data",
  unopened: "the page could not be opened with that data",
  repeat: "a second loading frame of one read or one page",
  same: "the same words as a state their page already has",
  cap: "their page reached its cap of states",
};

/**
 * The explorer's closing line on data states: how many it made (by kind, and how each is proved: its own words, or its picture
 * against the page at rest), and how many it left out and why. `made` is the written frames that are data states; `left` is
 * `[reason key]` over the pages explored this run.
 */
export function dataStatesLine({ made = [], left = [] }) {
  const kinds = Object.keys(DATA_STATE_NOTES)
    .map((word) => [word, made.filter((one) => one.dataState === word).length])
    .filter(([, count]) => count > 0)
    .map(([word, count]) => `${count} ${word}`);
  const byPicture = made.filter(claimsNothing).length;
  const proof = made.length > 0 ? `; ${made.length - byPicture} proved by words they show or no longer show, ${byPicture} by their picture against the page at rest` : "";
  const counts = new Map();
  for (const key of left) counts.set(key, (counts.get(key) ?? 0) + 1);
  const why = [...counts].sort((a, b) => b[1] - a[1]).map(([key, count]) => `${count} ${DATA_LEFT_OUT[key] ?? key}`);
  return `data states: ${made.length} made${kinds.length > 0 ? ` (${kinds.join(", ")}${proof})` : ""}, ${left.length} left out${why.length > 0 ? ` (${why.join("; ")})` : ""}`;
}

/** Why a data state whose page did not show its words is dropped, as its note says it. */
export function unprovedWhy(word, missed = []) {
  const words = missed.length > 0 ? ` (${missed.slice(0, 3).map((one) => `"${one}"`).join(", ")} never showed)` : "";
  return `the page does not show the words the explorer read ${WHILE[word]}${words}, so it has no ${word} state of its own to show`;
}

/** Why a data state whose picture is another frame's is dropped. `page` says whether that frame is its page at rest. */
export function sameLookWhy(word, like, page) {
  return page
    ? `the page shows the same ${WHILE[word]} as at rest (${like}), so its ${word} state is the page itself`
    : `its picture is the same as ${like}'s, so the two are one state and ${like} stays`;
}

/**
 * Groups of frames with one picture (`sameLookGroups`), with the explorer's data states taken out of them: a data state that looks
 * like a frame that is no data state is dropped for it, and of several data states that look alike the first in `order` (the
 * canvas's order) stays and the rest are dropped. Returns `{ drops: [{ id, why }], groups }`, `groups` what is left of each group
 * with two frames or more, for the check of frames that look the same.
 */
export function sameLookDrops(groups, dataStates, { order = [], screens = [] } = {}) {
  const rank = (id) => (order.indexOf(id) < 0 ? Infinity : order.indexOf(id));
  const byId = new Map((screens ?? []).map((one) => [one.id, one]));
  const drops = [];
  const left = [];
  for (const group of groups ?? []) {
    const data = group.filter((id) => dataStates.has(id));
    if (data.length === 0) {
      left.push(group);
      continue;
    }
    const others = group.filter((id) => !dataStates.has(id));
    const kept = others.length > 0 ? null : [...data].sort((a, b) => rank(a) - rank(b))[0];
    for (const id of data) {
      if (id === kept) continue;
      const screen = byId.get(id);
      const page = screen ? pageAtRest(screen, screens) : null;
      const like = others.length > 0 ? (others.includes(page?.id) ? page.id : others[0]) : kept;
      drops.push({ id, why: sameLookWhy(dataStates.get(id).word, like, like === page?.id) });
    }
    const rest = group.filter((id) => !dataStates.has(id) || id === kept);
    if (rest.length > 1) left.push(rest);
  }
  return { drops, groups: left };
}

/** Why a data state whose Open destination did not show it on the served app is dropped. */
export function unshownWhy(word) {
  return `its Open destination does not show what the explorer read ${WHILE[word]} on the served app, so it has no ${word} state of its own to show`;
}

/* The lines of the capture's record and of the check that say a frame's page did not show its words: the words claim failed. A
   line of any other kind (a moving page, a broken image, a page that did not load) is never a reason to drop a frame. */
const UNPROVED = [/^the captured page does not contain "/, /\bdoes not have "/, /\ba claim it does not prove\b/];
const UNSHOWN = [/^its Open destination has "[^]*" .* so it is not what the viewer sees$/, /^its Open destination does not show "/, /^its Open destination never asked for /, /^its Open destination shows "/];

/**
 * A failure line of the check (`kind`, "<id>: <what failed>") that says one of the explorer's data states (`dataStates`, by id) does
 * not show its words, as the drop it becomes, `{ id, why }`; null for any other line, and for every line about a frame written by
 * hand.
 */
export function dataStateDiversion(kind, line, dataStates) {
  if (kind !== "failed frame" && kind !== "open") return null;
  const at = String(line).indexOf(": ");
  if (at <= 0) return null;
  const id = line.slice(0, at);
  const mark = dataStates.get(id);
  if (!mark) return null;
  const rest = line.slice(at + 2);
  if (UNPROVED.some((one) => one.test(rest))) return { id, why: unprovedWhy(mark.word, [...rest.matchAll(/"([^"]+)"/g)].map((one) => one[1])) };
  if (UNSHOWN.some((one) => one.test(rest))) return { id, why: unshownWhy(mark.word) };
  return null;
}

/** The one note a dropped data state is said with. */
export const droppedLine = ({ id, why }) => `${id} dropped, a data state the explorer made: ${why}; it is not made again while the page's files stay as they are`;

/**
 * The page's files as one stamp: every file its page file reaches (design-canvas/ aside), names and contents. The explorer reuses a
 * page whose stamp holds (`pageStamp` in explore.mjs is this), and a dropped data state comes back only when it changes.
 */
export function pageFilesStamp(root, table, route) {
  const source = sourceOf(table, route);
  if (!source) return null;
  const hash = createHash("sha256");
  for (const file of filesReachedFrom([source], root).filter((one) => !one.startsWith("design-canvas/")).sort()) {
    try {
      hash.update(file).update(readFileSync(path.join(root, file)));
    } catch {
      hash.update(`${file}:missing`);
    }
  }
  return hash.digest("hex").slice(0, 16);
}

/** A stamp reader for a project, each page walked once: `(route) => stamp`. `adapter` as `adapterFor(root, { settings })` gives it. */
export function stampReader(root, adapter) {
  const table = routeTable(root, { adapter });
  const stamps = new Map();
  return (route) => {
    if (!stamps.has(route)) stamps.set(route, pageFilesStamp(root, table, route));
    return stamps.get(route);
  };
}

export const droppedFile = (canvasDir, slug) => path.join(canvasDir, "rounds", slug, "dropped-data-states.json");

/** A canvas's dropped data states (none when there is no record). */
export function readDropped(canvasDir, slug) {
  try {
    const record = JSON.parse(readFileSync(droppedFile(canvasDir, slug), "utf8"));
    return Array.isArray(record?.dropped) ? record.dropped.filter((one) => one && typeof one.id === "string" && typeof one.rule === "string") : [];
  } catch {
    return [];
  }
}

/** Every canvas's dropped data states, for the explorer, which makes the frames of many canvases in one run. */
export function allDropped(canvasDir) {
  let names = [];
  try {
    names = readdirSync(path.join(canvasDir, "rounds"), { withFileTypes: true }).filter((one) => one.isDirectory()).map((one) => one.name);
  } catch {
    return [];
  }
  return names.flatMap((slug) => (existsSync(droppedFile(canvasDir, slug)) ? readDropped(canvasDir, slug) : []));
}

/**
 * Whether the explorer leaves out a data state of `route` on `device` answering `rule`: one was dropped there and the page's files
 * (`stamp`) are as they were then.
 */
export function droppedNow(dropped, { route, device = "desktop", rule, stamp }) {
  if (!stamp || !rule) return false;
  return dropped.some((one) => pathOf(one.route) === pathOf(route) && (one.device ?? "desktop") === device && one.rule === rule && one.stamp === stamp);
}

function writeRecord(canvasDir, slug, dropped) {
  const file = droppedFile(canvasDir, slug);
  mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify({ dropped }, null, 2)}\n`);
  renameSync(temporary, file);
}

/**
 * Drops data states from a canvas: each is recorded (with the page's files' stamp, from `stampOf`) and the explorer's output for the
 * canvas is written without them, so the canvas, the next capture and the next check no longer hold them. `drops` is
 * `[{ id, why }]`, `explored` the explorer's frames by id (`explorerScreens`). Returns the frames dropped, as `[{ id, why }]`.
 */
export function dropDataStates({ canvasDir, slug, drops, explored, stampOf = () => null, now = new Date() }) {
  const unique = [...new Map((drops ?? []).filter((one) => explored.has(one.id)).map((one) => [one.id, one])).values()];
  if (unique.length === 0) return [];
  const entries = unique.map(({ id, why }) => {
    const screen = explored.get(id);
    const mark = dataStateOf(screen);
    return { id, route: screen.route ?? null, device: deviceOf(screen), rule: mark?.rule ?? null, word: mark?.word ?? null, why, stamp: stampOf(screen.route) ?? null, at: now.toISOString() };
  });
  const same = (a, b) => a.id === b.id || (pathOf(a.route) === pathOf(b.route) && a.device === b.device && a.rule === b.rule);
  writeRecord(canvasDir, slug, [...readDropped(canvasDir, slug).filter((one) => !entries.some((entry) => same(one, entry))), ...entries]);
  try {
    const output = JSON.parse(readFileSync(explorerOutputFile(canvasDir, slug), "utf8"));
    writeExplored(canvasDir, slug, withoutRemoved(output, unique.map(({ id }) => ({ id }))));
  } catch {
    /* No output to write: the record alone keeps the frame out of the next explore. */
  }
  return unique;
}

/**
 * The record without the frames the explorer made again (its page's files changed, so it was tried again): `present` is the ids the
 * canvas declares now. Such a frame is judged afresh, never hidden by an old drop.
 */
export function forgetReturned(canvasDir, slug, present) {
  const dropped = readDropped(canvasDir, slug);
  const kept = dropped.filter((one) => !present.has(one.id));
  if (kept.length !== dropped.length) writeRecord(canvasDir, slug, kept);
  return kept;
}
