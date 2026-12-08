/**
 * design-canvas: the picture each frame had before its last change, kept so the canvas can show it while the reviewer holds the
 * frame's "see before" action.
 *
 *   where      `design-canvas/shots/<slug>/previous/`: one `<frame id>.webp` per frame that has an earlier picture, and
 *              `index.json` naming each one: `{ frames: { <id>: { hash, current, w, h, scale?, at } } }`. `hash` is the earlier
 *              picture's own hash (the manifest's kind: sha256 of its bytes, 16 hex), `current` the hash of the picture it came
 *              before. The canvas offers it only while `current` is the frame's picture now (`previousFor` in
 *              core/shots-route.ts), so a record a later capture left behind is never shown under the wrong picture. It lives
 *              beside the pictures, so it goes wherever they go: kept out of git with them on a local canvas, committed with them
 *              on a shared one (`--share`), where a teammate's canvas offers the same earlier pictures. A canvas whose pictures
 *              predate this record has none, and the action is simply not there until a frame changes again.
 *   written    by the web capture once per run, after the change report and the review file (`keepPrevious` in capture.mjs),
 *              and by the device capture after its manifest (capture-device.mjs, which capture-sim.mjs runs too): only for frames
 *              whose picture the run replaced with a changed one (the report's word on the web; a moved code stamp on a device,
 *              whose screenshots differ in the clock and the status bar from one shot to the next). One picture per frame at most, overwritten in place, so the folder never
 *              holds more than one earlier picture per frame of the canvas.
 *   which      the picture the reviewer was last shown before the current one, as far as the records can tell (`stillUnseen`):
 *              while the frame waits as changed, has a note the agent worked and the reviewer has not closed, has a note drawn
 *              on another picture than the one being replaced, belongs to a shared change whose one marked example still waits
 *              (`groups`), or is retaken inside a round that has not passed yet, the
 *              earlier picture stays and only the picture it precedes moves on. Otherwise the replaced picture becomes the
 *              earlier one.
 *   noise      a picture that differs from the one it replaces only by rendering noise nobody can see (`onlyNoise` in
 *              visual-delta.mjs: scattered specks, never a run or a patch, `NOISE`) is no change, and any real edit is: the report
 *              calls a screen identical, and a Design System cell keeps its picture and hash (`steadyCells`), so neither keeps an
 *              earlier picture, offers the hold or waits as changed. A card's earlier cells kept for noise alone are dropped.
 *   shown      only a picture the reviewer could have seen becomes an earlier picture: one of the canvas's last passed round
 *              (`passed`, the record passed-state.mjs serves the reviewer's page from). A picture of a round that was refused,
 *              stopped or is still under way, or a retake inside the round, never reached the canvas, so replacing it keeps no
 *              earlier picture; a record it was chained to moves on as for any unseen picture.
 *   first visit nothing is kept before the reviewer first opened the canvas (`viewedAt` in its review file, passed in by the
 *              capture): a picture taken while the canvas was still being built was never seen, so it is no "before", and a
 *              record kept before that visit is dropped, as the change marks start at zero on the first visit.
 *   changedAt  the last capture that changed the frame's picture while this record stood: written when the earlier picture is
 *              kept, and again when a changed picture moves it on. The canvas offers the hold through the whole review of the
 *              round that changed the frame, until the agent next takes work (`keptThisRound` in core/canvas-hold.tsx), so the
 *              earlier picture stays on disk until a later capture replaces the frame's picture or the frame leaves the canvas.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { decodePng } from "./device-look.mjs";
import { NOISE, onlyNoise, PIXEL_TOLERANCE } from "./visual-delta.mjs";

/** Where a canvas's earlier pictures are kept. */
export const previousDir = (canvasDir, slug) => path.join(canvasDir, "shots", slug, "previous");
const indexFile = (canvasDir, slug) => path.join(previousDir(canvasDir, slug), "index.json");
const hashOf = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);
/** A frame id is a file name here, as it is in `shots/<slug>/`. */
const SAFE_ID = /^[\w.-]+$/;

/** The record, or an empty one when there is none or it cannot be read. */
export function readPrevious(canvasDir, slug) {
  try {
    const parsed = JSON.parse(readFileSync(indexFile(canvasDir, slug), "utf8"));
    if (parsed && typeof parsed.frames === "object" && parsed.frames !== null && !Array.isArray(parsed.frames)) return { frames: { ...parsed.frames } };
  } catch {
    /* No record yet. */
  }
  return { frames: {} };
}

/**
 * Whether the reviewer has not yet been through the picture a capture is about to replace, so the earlier picture they last saw
 * should stay. Read from the review file as it was when the capture started: the frame waits as changed (seen, changed since and
 * not approved), or one of its notes was worked by the agent and is not closed yet, or one of its notes was drawn on another
 * picture than the one being replaced (the agent changed it again before the reviewer looked). `retried` is a frame the round's
 * change report compared with the pictures the round started from (`sinceFirstAttempt`).
 */
export function stillUnseen({ id, waiting = {}, comments = [], replacedHash, retried = false, example = null, was = null }) {
  if (retried) return true;
  /* `was`: the frame's name before a rename this run, which the review file still uses. */
  const names = [id, ...(was ? [was] : [])];
  if (names.some((name) => waiting?.[name] === "changed")) return true;
  /* A frame of a shared change is not marked itself: its marked example stands for it. */
  if (example && waiting?.[example] === "changed") return true;
  return comments.some(
    (one) => names.includes(one.screenId) && (!one.kind || one.kind === "note") && (Boolean(one.consumedAt) || (typeof one.shotHash === "string" && one.shotHash !== replacedHash)),
  );
}

/**
 * What one replaced picture does to a frame's record: `set` keeps the replaced picture as the earlier one, `repoint` keeps the
 * earlier picture and moves it on to the new current one (the same look in new bytes, or a picture the reviewer never saw),
 * `none` leaves the record as it is.
 */
export function nextPrevious({ record, replacedHash, changed, unseen, shown = true }) {
  const chained = Boolean(record) && record.current === replacedHash;
  if (!changed) return chained ? "repoint" : "none";
  if (chained && (unseen || !shown)) return "repoint";
  /* A picture the reviewer was never shown is no "before". */
  if (!shown) return "none";
  return "set";
}

/**
 * Whether a picture's bytes were part of the canvas's last passed round, which is what the reviewer's page shows (`passed`: the
 * record `readPassed` in passed-state.mjs returns, null when the canvas never passed). The record names each file by a prefix of
 * the sha256 of its bytes.
 */
export function passedPicture(passed, bytes) {
  const hashes = Object.values(passed?.files ?? {}).filter((one) => typeof one === "string" && one.length > 0);
  if (hashes.length === 0 || !bytes) return false;
  const full = createHash("sha256").update(bytes).digest("hex");
  return hashes.some((one) => full.startsWith(one));
}

/**
 * Keep the earlier pictures of one capture run. `inputs` is the capture's map of id to `{ before, after, size, scale?,
 * beforeScale? }` (WebP bytes, `before` null for a frame that had no picture); `measured` the change report's frames (`status`,
 * `areas`, `sinceFirstAttempt`), empty when the report did not run; `was` the manifest entries the run started from, by id, for the
 * earlier picture's size; `waiting` and `comments` the review file as the run found it; `declared` the frame ids the canvas still
 * has; `renamed` maps a frame renamed this run to its old name; `groups` maps each frame of a shared change marked once to its
 * marked example. `passed` is the canvas's last passed record (`readPassed`): given, a replaced picture that is not part of it was
 * never shown and keeps nothing (`passedPicture`); left out, it is not judged. `viewedAt` is the review file's first visit: null when the reviewer has not opened the canvas yet, in which
 * case nothing is kept and every record is dropped; a record kept before that visit is dropped too. Left out, the visit is not
 * judged. Returns `{ set, repointed, removed }`, frame ids.
 */
export function keepPrevious({ canvasDir, slug, inputs, measured = [], was = new Map(), waiting = {}, comments = [], declared = null, renamed = new Map(), groups = new Map(), viewedAt = undefined, passed = undefined, now = new Date() }) {
  const dir = previousDir(canvasDir, slug);
  const record = readPrevious(canvasDir, slug);
  const out = { set: [], repointed: [], removed: [] };
  /* Before the first visit nothing was seen, so nothing is a "before"; a record from before that visit was never seen either. */
  const unvisited = viewedAt === null;
  if (viewedAt !== undefined) {
    const visited = unvisited ? null : Date.parse(viewedAt);
    for (const [id, one] of Object.entries(record.frames))
      if (unvisited || !Number.isFinite(visited) || !(Date.parse(one?.at ?? "") >= visited)) {
        delete record.frames[id];
        out.removed.push(id);
      }
  }
  /* A renamed frame takes its record, and its picture file, under its new name. */
  for (const [to, from] of renamed) {
    if (!record.frames[from] || record.frames[to] || !SAFE_ID.test(to) || !SAFE_ID.test(from)) continue;
    record.frames[to] = record.frames[from];
    delete record.frames[from];
    if (existsSync(path.join(dir, `${from}.webp`))) renameSync(path.join(dir, `${from}.webp`), path.join(dir, `${to}.webp`));
  }
  const byId = new Map(measured.map((frame) => [frame.id, frame]));
  for (const [id, input] of inputs) {
    if (unvisited || !SAFE_ID.test(id) || !input?.before || !input?.after) continue;
    const replacedHash = hashOf(input.before);
    const newHash = hashOf(input.after);
    /* The same bytes: nothing moved. */
    if (replacedHash === newHash) continue;
    const frame = byId.get(id);
    /* The report's word when it has one: a change no area of which a second shot drew again is no change. */
    const changed =
      frame?.status === "changed" ? !(Array.isArray(frame.areas) && frame.areas.length === 0) : frame?.status !== "identical";
    const action = nextPrevious({
      record: record.frames[id],
      replacedHash,
      changed,
      unseen: stillUnseen({ id, waiting, comments, replacedHash, retried: Boolean(frame?.sinceFirstAttempt), example: record.frames[id]?.example ?? null, was: renamed.get(id) ?? null }),
      shown: passed === undefined || passedPicture(passed, input.before),
    });
    if (action === "none") continue;
    if (action === "repoint") {
      record.frames[id] = { ...record.frames[id], current: newHash, ...(changed ? { changedAt: now.toISOString() } : {}), ...(groups.has(id) ? { example: groups.get(id) } : {}) };
      out.repointed.push(id);
      continue;
    }
    const earlier = was.get(id) ?? was.get(renamed.get(id));
    const scale = input.beforeScale ?? earlier?.scale ?? 1;
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, `${id}.webp`), input.before);
    record.frames[id] = {
      hash: replacedHash,
      current: newHash,
      w: earlier?.w ?? input.size?.w,
      h: earlier?.h ?? input.size?.h,
      ...(scale !== 1 ? { scale } : {}),
      ...(groups.has(id) ? { example: groups.get(id) } : {}),
      at: now.toISOString(),
      changedAt: now.toISOString(),
    };
    out.set.push(id);
  }
  /* A frame the canvas no longer has takes its earlier picture with it, and no picture stays without its line. */
  if (declared)
    for (const id of Object.keys(record.frames))
      if (!declared.has(id)) {
        delete record.frames[id];
        out.removed.push(id);
      }
  if (out.set.length + out.repointed.length + out.removed.length === 0 && renamed.size === 0) return out;
  mkdirSync(dir, { recursive: true });
  for (const name of readdirSync(dir)) if (name.endsWith(".webp") && !record.frames[name.slice(0, -".webp".length)]) rmSync(path.join(dir, name), { force: true });
  const file = indexFile(canvasDir, slug);
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify({ contract: "The picture each frame had before its last change, for the canvas's hold to see before. Scratch: written by the capture.", frames: record.frames }, null, 2)}\n`);
  renameSync(temp, file);
  return out;
}

/** The disk the earlier pictures take, in bytes. */
export function previousBytes(canvasDir, slug) {
  const dir = previousDir(canvasDir, slug);
  if (!existsSync(dir)) return 0;
  let total = 0;
  for (const name of readdirSync(dir)) total += readFileSync(path.join(dir, name)).length;
  return total;
}

/* ------------------------------------------------------------------ the Design System's cards */

/**
 * A Design System card waits as changed and takes notes as a screen does (system-capture.mjs queues it; its notes are filed under
 * `system:<set id>`), so its earlier pictures are kept too: the cell pictures of the set as it was, in
 * `shots/_system-previous/<set id>/`, named in `index.json` by the signature of the cells they were (`hash`) and of the cells they
 * came before (`current`), with the earlier set's cell keys (`cells`). A name starting with `_` is never a canvas or a set.
 */
export const systemPreviousDir = (canvasDir) => path.join(canvasDir, "shots", "_system-previous");
const SYSTEM_SCREEN = "system:";

/** One signature for a set's cells: every cell's key and picture hash, sorted. The shots route reckons it the same way. */
export function cellsSignature(set) {
  const cells = (set?.blocks ?? []).flatMap((block) => Object.entries(block.cells ?? {}).map(([key, cell]) => `${key}:${cell?.hash ?? ""}`)).sort();
  return createHash("sha256").update(cells.join(";")).digest("hex").slice(0, 16);
}

/**
 * A cell photographed again that differs from its picture on disk only by rendering noise (`onlyNoise` in visual-delta.mjs) keeps
 * that picture, bytes and hash, so nothing downstream sees a change: no earlier picture is kept, no hold is offered, the card does
 * not wait as changed, and the canvas keeps the cached picture. `dir` is the Design System's pictures folder (`shots/_system`),
 * `sets` the run's sets (their cells are updated in place), `staged` the run's pictures by set id and file name, `fileOf` a cell
 * key's file name and `hashOf` the capture's own picture hash. Returns the steadied cells as `<set>/<key>`.
 */
export function steadyCells({ dir, sets, staged, fileOf, hashOf: hash }) {
  const steadied = [];
  for (const set of sets) {
    const files = staged.get(set.id);
    if (!files || !SAFE_ID.test(set.id)) continue;
    for (const block of set.blocks ?? [])
      for (const [key, cell] of Object.entries(block.cells ?? {})) {
        const file = fileOf(key);
        const fresh = files.get(file);
        const on = path.join(dir, set.id, file);
        if (!fresh || !cell || !existsSync(on)) continue;
        const kept = readFileSync(on);
        if (kept.equals(fresh)) continue;
        try {
          if (!onlyNoise(decodePng(kept), decodePng(fresh), PIXEL_TOLERANCE, NOISE)) continue;
        } catch {
          continue;
        }
        files.set(file, kept);
        cell.hash = hash(kept);
        steadied.push(`${set.id}/${key}`);
      }
  }
  return steadied;
}

export function readSystemPrevious(canvasDir) {
  try {
    const parsed = JSON.parse(readFileSync(path.join(systemPreviousDir(canvasDir), "index.json"), "utf8"));
    if (parsed && typeof parsed.sets === "object" && parsed.sets !== null && !Array.isArray(parsed.sets)) return { sets: { ...parsed.sets } };
  } catch {
    /* No record yet. */
  }
  return { sets: {} };
}

/**
 * Whether a card's kept earlier cells are its cells now but for rendering noise (`onlyNoise`), as a capture before `steadyCells`
 * could keep them: the same cells, each within noise of its picture now. Such a record is no "before" and is dropped.
 */
function noiseOnlyRecord(dir, shots, id, one) {
  if (!SAFE_ID.test(id) || !Array.isArray(one?.cells) || one.cells.length === 0) return false;
  const now = existsSync(path.join(shots, id)) ? readdirSync(path.join(shots, id)).filter((name) => name.endsWith(".png")) : [];
  const files = one.cells.map((key) => `${key.replace(/\//g, "--")}.png`);
  if (now.length !== files.length || !files.every((name) => now.includes(name))) return false;
  try {
    return files.every((name) => {
      const earlier = readFileSync(path.join(dir, id, name));
      const current = readFileSync(path.join(shots, id, name));
      return earlier.equals(current) || onlyNoise(decodePng(earlier), decodePng(current), PIXEL_TOLERANCE, NOISE);
    });
  } catch {
    return false;
  }
}

/**
 * The tool a Design System run is made with, as a hash: the skill's files that draw and photograph the parts, and the project's
 * sample data. A run whose only difference from the last is this keeps no earlier picture of a part whose code did not change.
 */
export function toolFingerprint(skillDir, canvasDir) {
  const files = [];
  const walk = (dir) => {
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const one of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, one.name);
      if (one.isDirectory()) {
        if (!["tests", "CanvasDriver", "node_modules", "app"].includes(one.name)) walk(full);
      } else if (/\.(?:mjs|swift)$/.test(one.name) && /system|code-system|previous|ios|stubs|specimen|samples|catalog|device-look/.test(full)) files.push(full);
    }
  };
  walk(path.join(skillDir, "tool"));
  walk(path.join(skillDir, "stubs"));
  files.push(path.join(canvasDir, "project", "samples.json"), path.join(canvasDir, "project", "samples.swift"));
  const hash = createHash("sha256");
  for (const file of files) {
    try {
      hash.update(readFileSync(file));
    } catch {
      hash.update("missing");
    }
  }
  return hash.digest("hex").slice(0, 16);
}

/** Whether a part changed between two of its manifest entries: its own code's stamp (`code`) moved. Without both, never. */
export const partChanged = (old, fresh) => Boolean(old?.code && fresh?.code && old.code !== fresh.code);


/**
 * Keep the earlier cell pictures of the sets a Design System run is about to write again, before their folders are replaced.
 * `before` and `after` are the manifest's sets before and after the run; `replacing` the set ids whose folders the run rewrites;
 * `waiting` and `comments` the Design System canvas's review file. The same rules as a frame's (`nextPrevious`, `stillUnseen`):
 * a note's own picture hash is a whole card's, not a cell signature, so only its being worked counts. `changedAt` is stamped as on a
 * frame's record (every replaced set here changed), so a card's hold follows the same round. Returns
 * `{ set, repointed, removed }`.
 */
export function keepSystemPrevious({ canvasDir, before = [], after = [], replacing = new Set(), waiting = {}, comments = [], now = new Date(), toolChanged = false, tool = null, dropUntooled = false }) {
  const dir = systemPreviousDir(canvasDir);
  const shots = path.join(canvasDir, "shots", "_system");
  const record = readSystemPrevious(canvasDir);
  const out = { set: [], repointed: [], removed: [] };
  const worked = comments.map(({ shotHash: _card, ...one }) => one);
  /* The sets whose record this run sets or moves on: their pictures on disk are about to be replaced. */
  const touched = new Set();
  for (const id of replacing) {
    const old = before.find((one) => one.id === id);
    const fresh = after.find((one) => one.id === id);
    if (!old || !fresh || !SAFE_ID.test(id)) continue;
    const replacedHash = cellsSignature(old);
    const newHash = cellsSignature(fresh);
    if (replacedHash === newHash) continue;
    /* A card's earlier pictures are a "before" only when the part itself changed. A run made with another tool (the generator,
       the drawing, the sample data: `toolChanged`) changes every picture, so then only a part whose own code moved (`code`) keeps
       its earlier ones; with the same tool, a new picture is the part's (or the app's look) changing. */
    if (toolChanged && !partChanged(old, fresh)) continue;
    touched.add(id);
    const action = nextPrevious({
      record: record.sets[id],
      replacedHash,
      changed: true,
      unseen: stillUnseen({ id: `${SYSTEM_SCREEN}${id}`, waiting, comments: worked, replacedHash }),
    });
    if (action === "repoint") {
      record.sets[id] = { ...record.sets[id], current: newHash, changedAt: now.toISOString() };
      out.repointed.push(id);
      continue;
    }
    if (!existsSync(path.join(shots, id))) continue;
    const target = path.join(dir, id);
    rmSync(target, { recursive: true, force: true });
    mkdirSync(target, { recursive: true });
    for (const name of readdirSync(path.join(shots, id))) if (name.endsWith(".png")) writeFileSync(path.join(target, name), readFileSync(path.join(shots, id, name)));
    const cells = (old.blocks ?? []).flatMap((block) => Object.keys(block.cells ?? {}));
    record.sets[id] = { hash: replacedHash, current: newHash, cells, ...(old.code ? { code: old.code } : {}), ...(tool ? { tool } : {}), at: now.toISOString(), changedAt: now.toISOString() };
    out.set.push(id);
  }
  for (const id of Object.keys(record.sets))
    if (!after.some((one) => one.id === id) || (!touched.has(id) && (noiseOnlyRecord(dir, shots, id, record.sets[id]) || (dropUntooled && !record.sets[id].tool)))) {
      delete record.sets[id];
      rmSync(path.join(dir, id), { recursive: true, force: true });
      out.removed.push(id);
    }
  if (out.set.length + out.repointed.length + out.removed.length === 0) return out;
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "index.json");
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify({ contract: "The cell pictures of each Design System card before its last change, for the canvas's hold to see before. Written by system-capture.mjs.", sets: record.sets }, null, 2)}\n`);
  renameSync(temp, file);
  return out;
}
