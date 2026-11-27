/**
 * design-canvas — which frames are new, decided from the pictures the canvas keeps.
 *
 * A frame is new when this canvas never held a picture of it: its id had no shot in the previous manifest, and it is not an
 * older frame under a new id. A frame that had a picture and got another one is changed (unchanged when the picture is byte for
 * byte the same). Changed is never new: a redesign of an existing screen is reviewed through its comments and its before and
 * after, not through the new-screens queue.
 *
 * A rename is not new. Two facts tell one:
 *   - the declaration's `successors` names the old id (`{ "old-id": "new-id" }`), the same entry that moves its comments
 *   - the new id's first picture is identical to the picture of exactly one id that left the declaration in the same capture
 * A rename that also changes the picture and is not named in `successors` cannot be told from a new frame, so it counts as new.
 *
 * What waits for review is one map in the review file, `waiting: { "<frame id>": "new" | "changed" }`, written only by
 * the capture from this classification (`nextWaiting`) and emptied per frame when the reviewer approves it. Nothing is queued
 * before the reviewer's first visit (`viewedAt` in the review file): marks collected while a canvas is being built are noise
 * to someone who has seen none of it, and the visit itself empties the map.
 *
 * The Design System's parts go through the same queue (`systemFrames`): each set is a frame filed under `system:<set id>`, the
 * id its comments use, and `system-capture.mjs` calls these functions on the Design System canvas's review file.
 *
 * Pure: no file, no browser. `capture.mjs` calls these functions after it writes the manifest; any other tool that recaptures can
 * call them the same way.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { SYSTEM_SCREEN } from "../core/system-id.mjs";
import { datedText } from "./explore-pages.mjs";

/** Where a chain of `successors` ends for `id`: the last id it points at, or null for a release or a circle. */
function resolveSuccessor(id, successors) {
  const visited = new Set([id]);
  let at = successors[id];
  while (typeof at === "string" && Object.hasOwn(successors, at)) {
    if (visited.has(at)) return null;
    visited.add(at);
    at = successors[at];
  }
  return typeof at === "string" ? at : null;
}

/**
 * Every rename `successors` declares, as `{ from, to }` pairs, chains followed to the id they end at.
 * `null` entries (comments released on purpose) and circles name no successor, so they rename nothing.
 */
export function declaredRenames(successors = {}) {
  return Object.keys(successors ?? {})
    .map((from) => ({ from, to: resolveSuccessor(from, successors) }))
    .filter((pair) => pair.to !== null && pair.to !== pair.from);
}

/**
 * Compare two manifests. `before` and `after` are lists of shots (`{ screenId, hash }`, as `shots/manifest.json` holds them; a
 * later entry for the same id wins). Returns the ids by what happened to them:
 *   new        a picture for an id the canvas never had one for, and no rename explains it
 *   changed    the id had a picture and now has a different one
 *   unchanged  the id had a picture and still has the same one
 *   renamed    `{ from, to, by }`: `to` arrived, `from` left, and `by` says which fact tied them ("successors" or "picture")
 *   deleted    the id had a picture and is gone, and is not the old name of a renamed frame
 */
export function classifyFrames({ before = [], after = [], successors = {} } = {}) {
  const was = new Map(before.map((shot) => [shot.screenId, shot.hash]));
  const now = new Map(after.map((shot) => [shot.screenId, shot.hash]));
  const departed = [...was.keys()].filter((id) => !now.has(id));
  const arrived = [...now.keys()].filter((id) => !was.has(id));

  const renamed = [];
  const claimed = new Set();
  /* The declaration first: it is the explicit fact, and it holds even when the picture changed with the rename. */
  for (const { from, to } of declaredRenames(successors)) {
    if (!arrived.includes(to) || !departed.includes(from) || claimed.has(from)) continue;
    if (renamed.some((pair) => pair.to === to)) continue;
    renamed.push({ from, to, by: "successors" });
    claimed.add(from);
  }
  /* Then the picture, only where it names one frame each way: two identical empty states leaving at once prove nothing. */
  for (const to of arrived) {
    if (renamed.some((pair) => pair.to === to)) continue;
    const hash = now.get(to);
    if (!hash) continue;
    const sources = departed.filter((id) => !claimed.has(id) && was.get(id) === hash);
    const twins = arrived.filter((id) => now.get(id) === hash);
    if (sources.length !== 1 || twins.length !== 1) continue;
    renamed.push({ from: sources[0], to, by: "picture" });
    claimed.add(sources[0]);
  }

  const renamedTo = new Set(renamed.map((pair) => pair.to));
  return {
    new: arrived.filter((id) => !renamedTo.has(id)),
    changed: [...now.keys()].filter((id) => was.has(id) && was.get(id) !== now.get(id)),
    unchanged: [...now.keys()].filter((id) => was.has(id) && was.get(id) === now.get(id)),
    renamed,
    deleted: departed.filter((id) => !claimed.has(id)),
  };
}

/**
 * The waiting map after a capture. `frames` is this capture's `classifyFrames` result over the `before` and `after` manifests,
 * `declared` the ids the canvas declares now. A rename moves its entry to the new id; a renamed frame that was not waiting
 * waits as changed when its picture changed, and a declared rename (`successors`) whose new id arrives in a later capture is
 * treated the same way. A new frame waits as new. A changed frame waits as changed unless it already waits as new. Entries
 * for frames no longer declared are dropped, except an old id that `successors` still names, whose entry its successor takes
 * when it arrives. Returns the same object when nothing changed, and always before the first visit (`viewed` false).
 * `identical` holds the ids whose new picture the change report (`visual-delta.mjs`) measured as identical to the one it
 * replaced: their bytes differ but no pixel does, so they do not wait as changed, and the queue agrees with the report.
 * A frame waits as changed only when an edit changed it: its own declaration is the same and the product's code under it
 * moved (`stamp.product`), whatever the size of the picture's change. Nor does a frame whose stamp is the same as before: only
 * its data or the date moved. Nor a frame in `commented`, the screens with comments of their own: their comments carry the
 * review. `slight` (changed by less than the change report's flag, `FLAG_PCT`) counts only beside words that differ by dates
 * and relative times alone (`movesWithClock`): that is the clock, not the edit.
 * One edit to a file under many frames (more than `SHARED_FRAMES` in this capture) marks one example, not all of them: frames
 * whose moved files are all shared are grouped by those files, and only the first declared frame of a group waits as changed,
 * none when a frame of the group already waits. A frame that also moved a file of its own still waits as changed. `shared`, an
 * optional array, receives one `{ files, frames, example }` per group, for the capture to say how far each change reached.
 * `looks`, when the capture recorded them (a non-empty map), maps each changed frame to the areas its picture changed in
 * (`changedAreas`), and the pictures then decide what one change is: a shared file holds many fixes on an app built into one
 * file, so a frame is part of a shared change only when its moved files are all shared and every area its picture changed in
 * looks alike (`alikeLooks`) on more than `SHARED_FRAMES` frames. Frames are grouped by alike areas, one example per group; a
 * frame with any area of its own, or with none recorded, waits as changed, and a frame that changed only by specks
 * (`LOOK_NEAR.speck`) does not. Apart from that, the pictures only add marks to what the files alone would collapse: the one
 * exception is a frame recorded with an empty list, every area of its change gone on a second shot (`confirmedAreas`), which is
 * no change and never waits as changed, whatever moved under it.
 */
/* Words that move with the clock: a date, a relative time, a time of day. */
const RELATIVE = /\b(?:\d+|an?|one)\s+(?:second|sec|minute|min|hour|hr|day|week|month|year)s?\s+ago\b|\b(?:just now|yesterday|today|tomorrow)\b|\b\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm)?\b/i;
export const movesWithClock = (line) => datedText(line) || RELATIVE.test(String(line ?? ""));

/** A moved file under more frames than this, in one capture, is a shared change: one example frame carries its mark. */
export const SHARED_FRAMES = 5;

/**
 * Where two pictures of one frame differ, as areas, each described so that the same change looks alike wherever it repaints: the
 * input `nextWaiting` takes as `looks`. `a` and `b` are RGBA bytes of the same `w` by `h` (the caller pads the smaller picture,
 * as the change report does), a pixel differs past `tolerance` as in the change report, and no pixel inside an `exclude`
 * rectangle (what moves on its own) counts. Differing pixels are gathered in 16-pixel cells, cells within one empty cell of each
 * other are one area, and each area is cut to the box of its differing pixels. Its `look` is that box's size and the box before
 * and after, each as the mean color of a grid of up to 8 by 8 cells at 16 levels a channel (`<w>x<h>:<before>:<after>`, three
 * hex digits a cell): the place on the screen never counts, and a pixel of antialiasing moves a mean by little (`alikeLooks`
 * compares two). `count` is the area's differing pixels. Returns `[{ look, x, y, w, h, count }]`, top to bottom.
 *
 * Self-contained on purpose: the capture ships it into its browser as source text, like the change report's `compareRgba`.
 */
export function changedAreas(a, b, w, h, tolerance, exclude = []) {
  const CELL = 16;
  const GAP = 1;
  const GRID = 8;
  const columns = Math.ceil(w / CELL);
  const rows = Math.ceil(h / CELL);
  const skip = new Uint8Array(w * h);
  for (const r of exclude ?? []) {
    const x0 = Math.max(0, Math.floor(r.x));
    const y0 = Math.max(0, Math.floor(r.y));
    const x1 = Math.min(w, Math.ceil(r.x + r.w));
    const y1 = Math.min(h, Math.ceil(r.y + r.h));
    for (let y = y0; y < y1; y += 1) if (x1 > x0) skip.fill(1, y * w + x0, y * w + x1);
  }
  const changed = new Uint8Array(w * h);
  const hit = new Uint8Array(columns * rows);
  for (let at = 0, i = 0; at < w * h; at += 1, i += 4) {
    if (skip[at]) continue;
    const diff = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) + Math.abs(a[i + 3] - b[i + 3]);
    if (diff <= tolerance) continue;
    changed[at] = 1;
    const x = at % w;
    hit[Math.floor((at - x) / w / CELL) * columns + Math.floor(x / CELL)] = 1;
  }
  /* Cells within GAP empty cells of each other are one area. */
  const root = new Int32Array(columns * rows).fill(-1);
  const find = (cell) => {
    let top = cell;
    while (root[top] !== top) top = root[top];
    while (root[cell] !== top) {
      const up = root[cell];
      root[cell] = top;
      cell = up;
    }
    return top;
  };
  for (let cell = 0; cell < hit.length; cell += 1) if (hit[cell]) root[cell] = cell;
  for (let cell = 0; cell < hit.length; cell += 1) {
    if (!hit[cell]) continue;
    const c = cell % columns;
    const r = (cell - c) / columns;
    for (let dr = 0; dr <= GAP + 1; dr += 1)
      for (let dc = -GAP - 1; dc <= GAP + 1; dc += 1) {
        if (dr === 0 && dc <= 0) continue;
        const cc = c + dc;
        const rr = r + dr;
        if (cc < 0 || cc >= columns || rr >= rows || !hit[rr * columns + cc]) continue;
        const one = find(cell);
        const two = find(rr * columns + cc);
        if (one !== two) root[Math.max(one, two)] = Math.min(one, two);
      }
  }
  const areas = new Map();
  for (let at = 0; at < w * h; at += 1) {
    if (!changed[at]) continue;
    const x = at % w;
    const y = (at - x) / w;
    const id = find(Math.floor(y / CELL) * columns + Math.floor(x / CELL));
    let area = areas.get(id);
    if (!area) areas.set(id, (area = { x0: x, y0: y, x1: x, y1: y, count: 0 }));
    if (x < area.x0) area.x0 = x;
    if (x > area.x1) area.x1 = x;
    if (y < area.y0) area.y0 = y;
    if (y > area.y1) area.y1 = y;
    area.count += 1;
  }
  /* The box in one picture as the mean color of each grid cell, three hex digits (16 levels a channel) per cell. */
  const grid = (data, area, across, down) => {
    const bw = area.x1 - area.x0 + 1;
    const bh = area.y1 - area.y0 + 1;
    let text = "";
    for (let gy = 0; gy < down; gy += 1)
      for (let gx = 0; gx < across; gx += 1) {
        const x0 = area.x0 + Math.floor((gx * bw) / across);
        const x1 = area.x0 + Math.floor(((gx + 1) * bw) / across);
        const y0 = area.y0 + Math.floor((gy * bh) / down);
        const y1 = area.y0 + Math.floor(((gy + 1) * bh) / down);
        const sum = [0, 0, 0];
        for (let y = y0; y < y1; y += 1)
          for (let x = x0; x < x1; x += 1) for (let channel = 0; channel < 3; channel += 1) sum[channel] += data[(y * w + x) * 4 + channel];
        const pixels = Math.max(1, (x1 - x0) * (y1 - y0));
        for (const total of sum) text += Math.min(15, Math.round(total / pixels / 17)).toString(16);
      }
    return text;
  };
  const out = [];
  for (const area of areas.values()) {
    const bw = area.x1 - area.x0 + 1;
    const bh = area.y1 - area.y0 + 1;
    const across = Math.min(GRID, bw);
    const down = Math.min(GRID, bh);
    out.push({ look: `${bw}x${bh}:${grid(a, area, across, down)}:${grid(b, area, across, down)}`, x: area.x0, y: area.y0, w: bw, h: bh, count: area.count });
  }
  return out.sort((one, two) => one.y - two.y || one.x - two.x);
}

/**
 * How near two looks of `changedAreas` must be to show one change: sizes within `px` plus `share` of the larger, and the before
 * and the after grids each within `level` (of 16) a channel on average. An area of `speck` pixels or fewer is no change anyone sees.
 */
export const LOOK_NEAR = { px: 2, share: 0.05, level: 1, speck: 4 };

/* A look as numbers: its size and each grid's digits, read once so that comparing many areas stays cheap. */
const parseLook = (look) => {
  const found = /^(\d+)x(\d+):([0-9a-f]*):([0-9a-f]*)$/.exec(String(look ?? ""));
  const digits = (text) => Uint8Array.from(text, (digit) => parseInt(digit, 16));
  const mean = (grid) => (grid.length === 0 ? 0 : grid.reduce((sum, digit) => sum + digit, 0) / grid.length);
  if (!found) return null;
  const before = digits(found[3]);
  const after = digits(found[4]);
  return { w: Number(found[1]), h: Number(found[2]), before, after, means: [mean(before), mean(after)] };
};

const nearSize = (x, y) => Math.abs(x - y) <= LOOK_NEAR.px + LOOK_NEAR.share * Math.max(x, y);
/* Two grids within `level` a digit on average; stops as soon as the sum is past it, since most pairs are far apart. */
const closeGrids = (x, y) => {
  const limit = LOOK_NEAR.level * x.length;
  let sum = 0;
  for (let at = 0; at < x.length && sum <= limit; at += 1) sum += Math.abs(x[at] - y[at]);
  return sum <= limit;
};

/** Whether two looks of `changedAreas` show one change (`LOOK_NEAR`): the same thing repainted the same way, anywhere. */
export function alikeLooks(one, two) {
  const a = typeof one === "string" ? parseLook(one) : one;
  const b = typeof two === "string" ? parseLook(two) : two;
  if (!a || !b || !nearSize(a.w, b.w) || !nearSize(a.h, b.h)) return false;
  if (a.before.length !== b.before.length || a.after.length !== b.after.length) return false;
  /* Grids whose means are further apart than `level` cannot be within it cell by cell. */
  if (Math.abs(a.means[0] - b.means[0]) > LOOK_NEAR.level || Math.abs(a.means[1] - b.means[1]) > LOOK_NEAR.level) return false;
  return closeGrids(a.before, b.before) && closeGrids(a.after, b.after);
}

/**
 * What moved under each frame between two manifests, as `nextWaiting` and `confirmable` judge it: `movedFiles(from, to)` and
 * `productWork(from, to)`.
 */
function workUnder({ before = [], after = [], foreign = new Set() }) {
  /* Product work only. A frame waits as changed when its own declaration is what it was and the product's code under it moved
     (its files without their review-only lines, `stamp.product`). The same stamp is the picture moving with its data or the clock;
     a changed declaration is the canvas rebuilt (a frame redeclared, a still turned live); review-only lines are plumbing. A shot
     from before `product` was recorded cannot tell, so it never waits as changed. Only the files both stamps list are compared:
     a file joins or leaves a closure only through an edit to one already in it, and a stamp written by another version of the
     tool (the pins file counted per pin) lists other keys without any code having moved. */
  const stampsOf = (shots) => new Map(shots.filter((shot) => shot.stamp).map((shot) => [shot.screenId, shot.stamp]));
  const stampWas = stampsOf(before);
  const stampNow = stampsOf(after);
  /* The files both stamps list whose hashes differ: what moved under the frame. Empty when the edit did not count as product work. */
  const movedFiles = (from, to = from) => {
    const was = stampWas.get(from);
    const now = stampNow.get(to);
    if (!was || !now) return [];
    if (was.decl !== now.decl) return [];
    if (!was.product || !now.product) return [];
    return Object.keys(now.product).filter((file) => Object.hasOwn(was.product, file) && was.product[file] !== now.product[file]).sort();
  };
  /* A frame taken from another app is drawn by code this project does not hold, so its stamp never moves: a picture that changed
     under the same declaration is its edit. */
  const pictureWas = new Map(before.map((shot) => [shot.screenId, shot.hash]));
  const pictureNow = new Map(after.map((shot) => [shot.screenId, shot.hash]));
  const otherAppWork = (from, to = from) =>
    foreign.has(to) &&
    stampWas.get(from)?.decl !== undefined &&
    stampWas.get(from)?.decl === stampNow.get(to)?.decl &&
    pictureWas.has(from) &&
    pictureWas.get(from) !== pictureNow.get(to);
  const productWork = (from, to = from) => movedFiles(from, to).length > 0 || otherAppWork(from, to);
  return { movedFiles, productWork };
}

/**
 * The frames worth a second shot when their picture looks changed: those that could wait as changed (`nextWaiting`), the product's
 * code moved under them under the same declaration (or their picture is another app's edit, `foreign`), and they have no notes of
 * their own (`commented`). `frames` is the capture's `classifyFrames` result; a renamed frame is named by its new id.
 */
export function confirmable({ frames, before = [], after = [], successors = {}, commented = new Set(), foreign = new Set() }) {
  const { productWork } = workUnder({ before, after, foreign });
  const out = new Set();
  for (const { from, to } of [...frames.renamed, ...declaredRenames(successors).filter((pair) => frames.new.includes(pair.to))])
    if (productWork(from, to) && !commented.has(to)) out.add(to);
  for (const id of frames.changed) if (productWork(id) && !commented.has(id)) out.add(id);
  return out;
}

/** The share of an area's changed pixels a second shot must draw again for the area to count as a change. */
export const CONFIRM_SHARE = 0.5;

/**
 * For each box (an area of `changedAreas` between the previous picture `old` and this capture's shot `first`), the share of its
 * changed pixels that a second shot `again` draws again: still different from `old` and the same as `first`, by the change report's
 * `tolerance`. A box with no changed pixel has share 1. `old`, `first` and `again` are RGBA bytes of one `w` by `h`.
 *
 * Self-contained on purpose: the capture ships it into its browser as source text, like `changedAreas`.
 */
export function reproducedShares(old, first, again, w, h, tolerance, boxes) {
  const differs = (a, b, i) => Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) + Math.abs(a[i + 3] - b[i + 3]) > tolerance;
  return boxes.map((box) => {
    const x0 = Math.max(0, Math.floor(box.x));
    const y0 = Math.max(0, Math.floor(box.y));
    const x1 = Math.min(w, Math.ceil(box.x + box.w));
    const y1 = Math.min(h, Math.ceil(box.y + box.h));
    let changed = 0;
    let drawnAgain = 0;
    for (let y = y0; y < y1; y += 1)
      for (let x = x0; x < x1; x += 1) {
        const i = (y * w + x) * 4;
        if (!differs(old, first, i)) continue;
        changed += 1;
        if (differs(old, again, i) && !differs(first, again, i)) drawnAgain += 1;
      }
    return changed === 0 ? 1 : drawnAgain / changed;
  });
}

/**
 * The areas of a change a second shot confirms: `shares` holds, per area, what `reproducedShares` measured. An area whose change
 * the second shot drew again for at least `CONFIRM_SHARE` of its pixels is kept; the rest is the page rendering differently from
 * one shot to the next, not an edit. Returns `{ kept, dropped }`.
 */
export function confirmedAreas(areas = [], shares = []) {
  const kept = [];
  const dropped = [];
  areas.forEach((area, at) => ((shares[at] ?? 1) >= CONFIRM_SHARE ? kept : dropped).push(area));
  return { kept, dropped };
}

/**
 * Whether two changed frames show the same change, judged from their pictures alone, for frames whose files cannot be traced (a
 * frame taken from another app has none in this project): every changed area of one has an area of the other at the same place,
 * of the same size, repainted alike (`alikeLooks`), and their pixel deltas (`changedPct`) are close. A frame with no measured areas
 * is judged by its delta alone. `areas` are `{ look, x, y, w, h }` (a bare look string has no place, so it matches by look only).
 */
export const SAME_DELTA = { points: 0.05, share: 0.25 };
function sameChange(one, two) {
  const near = (a, b) => typeof a === "number" && typeof b === "number" && Math.abs(a - b) <= Math.max(SAME_DELTA.points, SAME_DELTA.share * Math.max(a, b));
  if (one.delta !== undefined && two.delta !== undefined && !near(one.delta, two.delta)) return false;
  const a = one.areas ?? [];
  const b = two.areas ?? [];
  if (a.length === 0 || b.length === 0) return a.length === b.length && near(one.delta, two.delta) && one.delta > 0;
  if (a.length !== b.length) return false;
  const place = (x, y) => {
    if (typeof x?.x !== "number" || typeof y?.x !== "number") return true;
    const room = (size) => LOOK_NEAR.px * 4 + LOOK_NEAR.share * size;
    return Math.abs(x.x - y.x) <= room(Math.max(x.w, y.w)) && Math.abs(x.y - y.y) <= room(Math.max(x.h, y.h));
  };
  const matches = (x, list) => list.some((y) => place(x, y) && alikeLooks(x.parsed, y.parsed));
  return a.every((x) => matches(x, b)) && b.every((y) => matches(y, a));
}

export function nextWaiting({ waiting, frames, before = [], after = [], declared, successors = {}, identical = new Set(), slight = new Set(), commented = new Set(), viewed, shared, foreign = new Set(), looks, sections = new Map(), deltas = new Map() }) {
  if (!viewed) return waiting;
  const was = new Map(before.map((shot) => [shot.screenId, shot.hash]));
  /* What moves with the clock is not an edit. A frame whose code changed may still differ only by a date or a relative time
     ("2 days ago") that moved between the two captures: when every line of words that differs moves with the clock and the
     picture changed by less than the change report's flag, the edit did not reach this frame. */
  const wordsWas = new Map(before.map((shot) => [shot.screenId, shot.words]));
  const wordsNow = new Map(after.map((shot) => [shot.screenId, shot.words]));
  const onlyTheClock = (from, to = from) => {
    const a = wordsWas.get(from);
    const b = wordsNow.get(to);
    if (!Array.isArray(a) || !Array.isArray(b)) return false;
    const old = new Set(a);
    const fresh = new Set(b);
    const differ = [...a.filter((line) => !fresh.has(line)), ...b.filter((line) => !old.has(line))];
    return differ.length > 0 && differ.every(movesWithClock) && slight.has(to);
  };
  const { movedFiles, productWork } = workUnder({ before, after, foreign });
  const now = new Map(after.map((shot) => [shot.screenId, shot.hash]));
  const next = { ...(waiting ?? {}) };
  const renamedTo = new Set();
  const renames = [...frames.renamed, ...declaredRenames(successors).filter((pair) => frames.new.includes(pair.to))];
  /* Every frame this capture would mark changed (a redrawn rename, or a changed frame an edit reached), with what moved under it. */
  const candidates = new Map();
  const seen = new Set();
  for (const { from, to } of renames) {
    if (seen.has(to)) continue;
    seen.add(to);
    if (was.has(from) && was.get(from) !== now.get(to) && !identical.has(to) && productWork(from, to) && !onlyTheClock(from, to)) candidates.set(to, movedFiles(from, to));
  }
  /* Changed means an edit changed it: the product's code under the frame moved and its picture shows it, however few pixels (a
     copy edit is a change). A screen with comments of its own is reviewed through them, so it never waits as changed as well. */
  for (const id of frames.changed) if (!identical.has(id) && productWork(id) && !onlyTheClock(id) && !commented.has(id) && !candidates.has(id)) candidates.set(id, movedFiles(id));
  /* A shared change: a file moved under more than SHARED_FRAMES candidates (a common component edited once). A candidate whose
     moved files are all shared is not its own subject's change, so only one example per set of moved files waits as changed. */
  const reach = new Map();
  for (const files of candidates.values()) for (const file of files) reach.set(file, (reach.get(file) ?? 0) + 1);
  const isShared = (file) => reach.get(file) > SHARED_FRAMES;
  const order = new Map([...declared].map((id, at) => [id, at]));
  const inOrder = [...candidates].sort(([a], [b]) => (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity));
  const groups = new Map();
  /* An empty map is a capture whose change report did not run: nothing was measured, so the files decide as before. */
  const quiet = new Set();
  if (looks instanceof Map && looks.size > 0) {
    /* The pictures decide: areas that look alike (`alikeLooks`) on more than SHARED_FRAMES frames are one shared change. A frame
       the report did not measure is its own change; specks are no change at all. */
    const areasOf = new Map();
    for (const [id] of candidates) {
      const list = looks.get(id);
      areasOf.set(
        id,
        Array.isArray(list)
          ? list
              .map((area) => parseLook(typeof area === "string" ? area : area?.look))
              .filter((area) => area && area.w * area.h > LOOK_NEAR.speck)
          : null,
      );
    }
    const entries = [...areasOf].flatMap(([id, list]) => (list ?? []).map((area) => ({ id, area }))).sort((one, two) => one.area.w - two.area.w);
    const root = entries.map((_, at) => at);
    const find = (at) => (root[at] === at ? at : (root[at] = find(root[at])));
    for (let one = 0; one < entries.length; one += 1)
      for (let two = one + 1; two < entries.length; two += 1) {
        const wide = entries[two].area.w;
        if (wide - entries[one].area.w > LOOK_NEAR.px + LOOK_NEAR.share * wide) break;
        if (entries[one].id === entries[two].id || find(one) === find(two)) continue;
        if (alikeLooks(entries[one].area, entries[two].area)) root[find(two)] = find(one);
      }
    const reachOf = new Map();
    entries.forEach((entry, at) => {
      const top = find(at);
      if (!reachOf.has(top)) reachOf.set(top, new Set());
      reachOf.get(top).add(entry.id);
    });
    const clustersOf = new Map();
    entries.forEach((entry, at) => clustersOf.set(entry.id, [...(clustersOf.get(entry.id) ?? []), find(at)]));
    for (const [id, files] of inOrder) {
      /* Areas recorded and none left (each one a second shot did not show again, or all inside what moves): no change at all. */
      if (Array.isArray(looks.get(id)) && looks.get(id).length === 0) {
        quiet.add(id);
        continue;
      }
      if (files.length === 0 || !files.every(isShared) || areasOf.get(id) === null) continue;
      const clusters = [...new Set(clustersOf.get(id) ?? [])];
      if (!clusters.every((top) => reachOf.get(top).size > SHARED_FRAMES)) continue;
      if (clusters.length === 0) quiet.add(id);
      for (const top of clusters) {
        if (!groups.has(top)) groups.set(top, { files: new Set(), frames: [] });
        for (const file of files) groups.get(top).files.add(file);
        groups.get(top).frames.push(id);
      }
    }
    for (const group of groups.values()) group.files = [...group.files].sort();
  } else
    for (const [id, files] of inOrder) {
      if (files.length === 0 || !files.every(isShared)) continue;
      const key = files.join("\n");
      if (!groups.has(key)) groups.set(key, { files, frames: [] });
      groups.get(key).frames.push(id);
    }
  /* Frames whose files cannot be traced (taken from another app, whose code this project does not hold) never reach the file rule
     above. For them the pictures decide, inside one section: more than SHARED_FRAMES frames of a section showing the same change at
     the same place with close pixel deltas (`sameChange`) are one shared change, marked once. */
  const grouped = new Set([...quiet, ...[...groups.values()].flatMap((group) => group.frames)]);
  const bySection = new Map();
  for (const [id, files] of inOrder) {
    if (files.length > 0 || grouped.has(id) || !sections.has(id)) continue;
    const section = sections.get(id);
    if (!bySection.has(section)) bySection.set(section, []);
    const list = (looks instanceof Map ? looks.get(id) : null) ?? null;
    const areas = Array.isArray(list)
      ? list
          .map((area) => (typeof area === "string" ? { look: area } : area))
          .map((area) => ({ ...area, parsed: parseLook(area?.look) }))
          .filter((area) => area.parsed && area.parsed.w * area.parsed.h > LOOK_NEAR.speck)
      : null;
    bySection.get(section).push({ id, areas, delta: deltas.get(id) });
  }
  for (const [section, list] of bySection) {
    if (list.length <= SHARED_FRAMES) continue;
    /* Each frame joins the first cluster whose first frame shows the same change: compared with that one frame, never through a
       chain, so small differences cannot add up to a match between frames that differ. */
    const clusters = [];
    for (const entry of list) {
      const home = clusters.find((cluster) => sameChange(cluster[0], entry));
      if (home) home.push(entry);
      else clusters.push([entry]);
    }
    clusters.forEach((cluster, at) => {
      if (cluster.length > SHARED_FRAMES) groups.set(`section:${section}:${at}`, { files: [], section, frames: cluster.map((one) => one.id) });
    });
  }
  const unmarked = new Set([...quiet, ...[...groups.values()].flatMap((group) => group.frames)]);
  for (const { from, to } of renames) {
    if (renamedTo.has(to)) continue;
    renamedTo.add(to);
    const mark = next[from] ?? (candidates.has(to) && !unmarked.has(to) ? "changed" : undefined);
    delete next[from];
    if (mark) next[to] = mark;
  }
  for (const id of frames.new) if (!renamedTo.has(id)) next[id] = "new";
  for (const id of frames.changed) if (candidates.has(id) && !unmarked.has(id)) next[id] ??= "changed";
  /* Each shared group: a frame already waiting stands for it (an example chosen for an earlier area included); otherwise the
     first declared waits as changed. */
  for (const group of groups.values()) {
    const example = group.frames.find((id) => next[id]) ?? group.frames[0];
    next[example] ??= "changed";
    shared?.push({ files: group.files, frames: group.frames.length, example, members: group.frames, ...(group.section ? { section: group.section } : {}) });
  }
  for (const id of Object.keys(next)) if (!declared.has(id) && !Object.hasOwn(successors ?? {}, id)) delete next[id];
  const same = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((id) => a[id] === b[id]);
  return same(next, waiting ?? {}) ? waiting : next;
}

/**
 * One line for a capture's output: what the run did to the canvas's frames, by kind. `identical` is the same set `nextWaiting`
 * takes: a frame whose bytes changed but no pixel did is not called changed, so the line, the queue and the change report agree.
 */
export function sayFrames(frames, identical = new Set()) {
  const part = (label, ids) => (ids.length > 0 ? `${ids.length} ${label} (${ids.join(", ")})` : null);
  const parts = [
    part("new", frames.new),
    part("changed", frames.changed.filter((id) => !identical.has(id))),
    part("renamed", frames.renamed.map((pair) => `${pair.from} -> ${pair.to}`)),
    part("removed", frames.deleted),
  ].filter(Boolean);
  return parts.length > 0 ? `frames: ${parts.join(", ")}` : "frames: nothing new, changed, renamed or removed";
}

/**
 * One line per shared change `nextWaiting` reported: the files (at most three named), how many screens (or Design System
 * parts, `noun`) it reached, and the example.
 */
export function sayShared(groups = [], noun = "screens") {
  return groups.map(({ files, frames, example, section }) => {
    /* Frames whose files cannot be traced are tied by their pictures, inside one section. */
    const named = section && files.length === 0
      ? `the same change at the same place across section ${section}`
      : files.slice(0, 3).join(", ") + (files.length > 3 ? ` and ${files.length - 3} more` : "");
    return `one change (${named}) reaches ${frames} ${noun}: marked once, on ${example}`;
  });
}

/**
 * The Design System's sets as the shots the queue compares (`{ screenId, hash, stamp }`), from a system manifest's `sets`. A
 * set's picture is all its cells together, so retaking any of them changes it. Its stamp is the same shape as a frame's: `decl`
 * is the set's grid (its blocks, rows and columns), and `product` the part's own code (`code`, written by the capture), so a set
 * waits as changed only when the part's code moved under the same grid, never because a specimen was rewritten. A set from a
 * capture before `code` was recorded has no stamp and never waits as changed.
 */
export function systemFrames(sets = []) {
  return sets.map((set) => {
    const blocks = set.blocks ?? [];
    const cells = blocks.flatMap((block) => Object.entries(block.cells ?? {}).map(([key, cell]) => `${key}:${cell?.hash ?? ""}`)).sort();
    const grid = blocks.map((block) => `${block.id}[${(block.rows ?? []).map((row) => row.id).join(",")}|${(block.columns ?? []).map((column) => column.id).join(",")}]`).join(";");
    return {
      screenId: `${SYSTEM_SCREEN}${set.id}`,
      hash: cells.join(";"),
      ...(set.code ? { stamp: { decl: grid, product: { [set.source]: set.code } } } : {}),
    };
  });
}
