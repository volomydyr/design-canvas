/**
 * design-canvas: the canvas as its last passed round left it, which is what a reviewer's page is served.
 *
 * Only a finished round reaches the canvas. While a round is under way, or after one that stopped (its session died, its capture
 * failed), the pictures, the manifest, the earlier pictures, the screen list and the review file on disk hold a mix of new and
 * earlier work. So when a round passes, the tool that passed it records what the page reads, here, and the canvas server serves the
 * reviewer's page from this record (`tool/server/app.mjs`) until the next round passes.
 *
 *   where     `design-canvas/rounds/_passed/<slug>/`: `index.json` and `blobs/`. `_passed` can never be a canvas's slug.
 *   a run     a snap run records the finished canvases that never passed before it writes anything, and marks itself under way in
 *             `_passed/_runs/<pid>.json` until it ends; meanwhile nothing is adopted from its half-written files (`settleBeforeRun`).
 *   index     `{ at, declaration, files: { <path under design-canvas/>: <sha256> }, comments: { comments, waiting } | null }`:
 *             the canvas's entry of the screen list as the server would load it; every file under the folders the canvas owns
 *             (`ownedRoots`), each by the hash of its bytes; the review file's records and queue as they were.
 *   blobs     one file per hash, never written over: a blob is written under a temporary name and renamed into place.
 *   crash     a pass writes every blob first, then the index through a temporary name and a rename, then removes the blobs the
 *             new index does not name. Killed at any moment, the index on disk is the old one or the new one, whole, and every blob
 *             it names is there: the canvas is the last passed round or the new one, never a mix.
 *   served    to a person's browser only (`wantsPassed`): a tool reads the live files as before (its own fetches carry no
 *             `Sec-Fetch-Site`), and the check's browser asks for them with `LIVE_HEADER`. A canvas never passed is left out of
 *             the list, so a canvas a run declared is never shown before that run passes; one whose files are already finished
 *             work with pictures is recorded as passed once, the first time the server or a pass sees it (`adoptUnpassed`).
 *   reviewer  the review file stays live: the reviewer's notes, edits, approvals and answers are written and read as before, and
 *             the agent's questions in a note's box reach the page at once. Only what the agent's round wrote into it is held back
 *             until the round passes (`heldComments`).
 *
 * A canvas's home page covers (`shots/<slug>/cover-*.png`, canvas-cover.mjs) are no part of a record: a pass takes them from
 * the round it just recorded, for every passed canvas whose cover is missing or older than its screens (`coversDue`), and they are
 * read as they are on disk.
 *
 * The Design System and its Cleanup tab are recorded under `design-system`, with every pass of any canvas, since their pictures
 * are photographed inside other canvases' rounds and by a standalone Design System capture.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SYSTEM_SLUG = "design-system";
/** A browser that sends this header with `live` is served the files as they are now: the check's own look at the canvas page. */
export const LIVE_HEADER = "x-design-canvas-view";
const SLUG = /^[a-z0-9][a-z0-9-]*$/;
/* What a page reads from the folders a canvas owns; a lock, a process id or a half-written temporary file is none of it. */
const DATA_FILE = /\.(json|webp|png|jpe?g)$/i;
const TEMPORARY = /\.tmp$|\.tmp\.|^\./;
/*
 * A canvas's cover for the home page (`canvas-cover.mjs`): taken from the passed round itself, right after it is recorded, so it is
 * never part of a record and is always read as it is on disk.
 */
const COVER = /^cover-(dark|light)\.png$/;
/* The files a round's screens are: the pictures under a canvas's own folder, its records (manifest, indexes) left out. */
const PICTURE = /\.(webp|png|jpe?g)$/i;

export const passedDir = (canvasDir) => path.join(canvasDir, "rounds", "_passed");
const snapshotDir = (canvasDir, slug) => path.join(passedDir(canvasDir), slug);
const indexOf = (canvasDir, slug) => path.join(snapshotDir(canvasDir, slug), "index.json");
const blobOf = (canvasDir, slug, hash) => path.join(snapshotDir(canvasDir, slug), "blobs", hash);
const hashOf = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 32);
const toPosix = (rel) => rel.split(path.sep).join("/");

/** The paths under `design-canvas/` a canvas's record holds: its pictures and their records, its evidence; the Design System's own. */
export function ownedRoots(slug) {
  const roots = [`shots/${slug}`, `evidence/${slug}`];
  return slug === SYSTEM_SLUG ? [...roots, "shots/_system", "shots/_system-previous", "shots/_cleanup", "generated/cleanup.json"] : roots;
}

/** Which canvas's record answers for a path under `design-canvas/` (posix), or null for a path no record holds. */
export function ownerOf(rel) {
  if (/^shots\/[a-z0-9][a-z0-9-]*\/cover-(dark|light)\.png$/.test(rel)) return null;
  if (rel === "generated/cleanup.json" || /^shots\/_(system|system-previous|cleanup)(\/|$)/.test(rel)) return SYSTEM_SLUG;
  const found = /^(?:shots|evidence)\/([a-z0-9][a-z0-9-]*)\//.exec(rel);
  return found ? found[1] : null;
}

/** Every data file under one owned path, as posix paths under `design-canvas/`. */
function filesUnder(canvasDir, root) {
  const at = path.join(canvasDir, ...root.split("/"));
  let stat;
  try {
    stat = statSync(at);
  } catch {
    return [];
  }
  if (stat.isFile()) return DATA_FILE.test(root) ? [root] : [];
  const out = [];
  const walk = (dir, rel) => {
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const one of entries) {
      if (TEMPORARY.test(one.name) || (rel === root && COVER.test(one.name))) continue;
      if (one.isDirectory()) walk(path.join(dir, one.name), `${rel}/${one.name}`);
      else if (one.isFile() && DATA_FILE.test(one.name)) out.push(`${rel}/${one.name}`);
    }
  };
  walk(at, root);
  return out.sort();
}

/** The review file's records and queue as they are on disk, or null when there is none or it cannot be read. */
function reviewOf(canvasDir, slug) {
  try {
    const parsed = JSON.parse(readFileSync(path.join(canvasDir, "comments", `${slug}.json`), "utf8"));
    return { comments: Array.isArray(parsed.comments) ? parsed.comments : [], waiting: parsed.waiting && typeof parsed.waiting === "object" ? parsed.waiting : null };
  } catch {
    return null;
  }
}

function writeAtomically(file, bytes) {
  const temporary = `${file}.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`;
  try {
    writeFileSync(temporary, bytes);
    renameSync(temporary, file);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

/**
 * Records one canvas as passed: `declaration` is its entry of the screen list (null when it has none, as the Design System). Returns
 * the number of files recorded. Throws when it cannot write; the record from before stays whole.
 */
export function recordPassed(canvasDir, slug, { declaration = null, at = new Date() } = {}) {
  if (!SLUG.test(slug)) throw new Error(`"${slug}" is not a canvas slug`);
  const blobs = path.join(snapshotDir(canvasDir, slug), "blobs");
  mkdirSync(blobs, { recursive: true });
  const files = {};
  for (const root of ownedRoots(slug))
    for (const rel of filesUnder(canvasDir, root)) {
      let bytes;
      try {
        bytes = readFileSync(path.join(canvasDir, ...rel.split("/")));
      } catch {
        /* Gone between the listing and the read: not part of what passed. */
        continue;
      }
      const hash = hashOf(bytes);
      if (!existsSync(blobOf(canvasDir, slug, hash))) writeAtomically(blobOf(canvasDir, slug, hash), bytes);
      files[rel] = hash;
    }
  const index = {
    contract: "The canvas as its last passed round left it, served to the reviewer's page until the next round passes. Scratch: written by the round tools.",
    at: at.toISOString(),
    declaration: declaration ?? null,
    files,
    comments: reviewOf(canvasDir, slug),
  };
  /* When its screens last changed, which a cover must not be older than (`coversDue`). */
  const before = readPassed(canvasDir, slug);
  /* In fractional milliseconds as well, since a cover can be written within the same millisecond. */
  const changed = screensChanged(before, index, slug);
  index.changedAt = changed ? index.at : (before.changedAt ?? before.at ?? index.at);
  index.changedMs = changed ? performance.timeOrigin + performance.now() : (before.changedMs ?? Date.parse(index.changedAt));
  writeAtomically(indexOf(canvasDir, slug), `${JSON.stringify(index)}\n`);
  /* What passed is on the page now: a failed round before it no longer holds anything back. */
  clearRoundFailed(canvasDir, slug);
  /* Only once the new index is in place: a blob the old one named is never removed while the old one could still be read. */
  const named = new Set(Object.values(files));
  for (const name of readdirSync(blobs)) if (!named.has(name)) rmSync(path.join(blobs, name), { force: true });
  return Object.keys(files).length;
}

/** The record of a canvas, or null when it never passed or its record cannot be read. */
export function readPassed(canvasDir, slug) {
  if (!SLUG.test(slug)) return null;
  try {
    const index = JSON.parse(readFileSync(indexOf(canvasDir, slug), "utf8"));
    return index && typeof index.files === "object" && index.files !== null ? index : null;
  } catch {
    return null;
  }
}

/**
 * Of `slugs`, the canvases a person's page does not show because none of their rounds passed, in the order given. The Design System
 * is never left out of the page. With `declarations` (slug to screen list entry), a canvas the server would adopt as it is
 * (`adoptable`) counts as shown.
 */
export function waitingCanvases(canvasDir, slugs, { declarations = null } = {}) {
  return [...new Set(slugs)].filter(
    (slug) => slug !== SYSTEM_SLUG && !readPassed(canvasDir, slug)?.declaration && !(declarations?.[slug] && adoptable(canvasDir, slug, declarations[slug])),
  );
}

/** What the reviewer's page shows of a canvas after a round that failed: its last passed round, or nothing when none passed. */
export function failedRoundPageLine(canvasDir, slug) {
  return waitingCanvases(canvasDir, [slug]).length
    ? `the reviewer's page does not show ${slug}: none of its rounds passed, and nothing of it reaches the page until a round passes.`
    : `the reviewer's page still shows the last passed round of ${slug}: nothing of this round reaches it until a round passes.`;
}

/* ------------------------------------------------------------------ a round that failed */

/**
 * An exploration round that ended ROUND FAIL leaves `rounds/<slug>/round-failed.json` (`{ at, lines }`), written by
 * explore-round.mjs and removed by its next round that does not fail, or by any pass of the canvas (`recordPassed`). round.mjs
 * says the same with the `open` file it keeps in its round's folder. While either is there, the files on disk are not what the
 * reviewer's page shows, so nothing is marked worked by hand (drain.mjs) and the waiter publishes nothing.
 */
export const failedRoundFile = (canvasDir, slug) => path.join(canvasDir, "rounds", slug, "round-failed.json");

/** Records that a canvas's newest exploration round failed, with the lines it failed on (at most the first ten). Never throws. */
export function markRoundFailed(canvasDir, slug, lines = []) {
  try {
    mkdirSync(path.dirname(failedRoundFile(canvasDir, slug)), { recursive: true });
    writeAtomically(failedRoundFile(canvasDir, slug), `${JSON.stringify({ at: new Date().toISOString(), lines: lines.map(String).slice(0, 10) }, null, 2)}\n`);
  } catch {
    /* Not marked: the round's own last line still says it failed. */
  }
}

/** Clears the record of a failed round. Never throws. */
export function clearRoundFailed(canvasDir, slug) {
  try {
    rmSync(failedRoundFile(canvasDir, slug), { force: true });
  } catch {
    /* Nothing to clear. */
  }
}

/**
 * The line that says the reviewer's page is behind the files on disk, or null when it is not: when the canvas's newest work is
 * not a passed round (`unfinishedRound`), it names when the page's round passed and how the new work gets onto it. `command` is
 * the round command that puts it there.
 */
export function pageBehindLine(canvasDir, slug, { command = null, declared = null, runs = true } = {}) {
  const why = unfinishedRound(canvasDir, slug, { declared, runs });
  if (!why) return null;
  const passed = readPassed(canvasDir, slug);
  const shows = passed?.at ? `the last passed round (${passed.at.replace("T", " ").replace(/\.\d+Z$/, " UTC")})` : "nothing of this canvas yet";
  return (
    `the reviewer's page still shows ${shows}, not this work: ${why}. ` +
    `To put this work on it, fix the round's lines and run ${command ?? "the round"} again until it passes; notes worked meanwhile are marked by that round (--drain <ids> --shown-on <id>:<frame>)`
  );
}

/** The flag a round passes to its own drain: the round marks the notes it delivered while it is still deciding its verdict. */
export const IN_ROUND = "in-round";

/**
 * Why a note may not be marked worked by hand on a canvas now, as one line (`pageBehindLine`), or null when it may: its own newest
 * round failed (explore-round.mjs's record, or round.mjs's `open` file). A snap run under way elsewhere on the project, or a frame
 * a captured round went on without, holds nothing back here: those rounds still pass with the notes marked.
 */
export function roundBehind(canvasDir, slug) {
  const tool = (name) => `node ${path.join(path.dirname(fileURLToPath(import.meta.url)), name)}`;
  const explore = existsSync(failedRoundFile(canvasDir, slug));
  if (!explore && !openRound(canvasDir, slug)) return null;
  const command = explore ? `${tool("snap.mjs")} --explore ${slug}` : `${tool("round.mjs")} --canvas ${slug}`;
  return pageBehindLine(canvasDir, slug, { command, runs: false });
}

/** The newest round folder of a canvas that round.mjs left open (it did not pass), or null. */
function openRound(canvasDir, slug) {
  try {
    const rounds = path.join(canvasDir, "rounds", slug);
    const newest = readdirSync(rounds, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && /^\d{8}-\d{6}$/.test(entry.name))
      .map((entry) => entry.name)
      .sort()
      .at(-1);
    return newest && existsSync(path.join(rounds, newest, "open")) ? newest : null;
  } catch {
    return null;
  }
}

/**
 * Why a canvas's work is not a passed round now, or null when it is: its newest round did not pass (`round.mjs` keeps `open` in
 * it until it does, explore-round.mjs leaves `round-failed.json`), its last snap run never ended ready, a frame's last capture
 * failed (no ready line is given while one did), or another snap run is under way on the project (`runUnderWay`), whose
 * half-written files are no finished work.
 */
export function unfinishedRound(canvasDir, slug, { declared = null, runs = true } = {}) {
  if (runs && runUnderWay(canvasDir) !== null) return "a snap run is under way";
  if (existsSync(failedRoundFile(canvasDir, slug))) return "its newest exploration round failed";
  const rounds = path.join(canvasDir, "rounds", slug);
  try {
    const newest = readdirSync(rounds, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && /^\d{8}-\d{6}$/.test(entry.name))
      .map((entry) => entry.name)
      .sort()
      .at(-1);
    if (newest && existsSync(path.join(rounds, newest, "open"))) return `its round ${newest} did not pass`;
  } catch {
    /* No round yet. */
  }
  try {
    const snap = JSON.parse(readFileSync(path.join(canvasDir, "generated", `${slug}.snap.json`), "utf8"));
    if (snap && snap.ready !== true) return "its last snap run did not end ready";
    /* A record that names the whole run's outcome (`runReady`) passes only when that run ended ready: a canvas whose own check
       passed inside a run that failed, or was cut, is no finished round. A record from before the field existed says nothing. */
    if (snap && Object.hasOwn(snap, "runReady") && snap.runReady !== true) return "the snap run that made it did not end ready";
  } catch {
    /* Never built by snap. */
  }
  try {
    const run = JSON.parse(readFileSync(path.join(rounds, "last-run.json"), "utf8"));
    const failed = Array.isArray(run?.failed) ? run.failed.filter((id) => !declared || declared.has(id)) : [];
    if (failed.length > 0) return "a frame's last capture failed";
  } catch {
    /* Never captured. */
  }
  return null;
}

/**
 * Records every canvas `slugs` names as passed, and the Design System with them: the tool that gives the ready line calls it just
 * before. `load` reads the screen list (`loadDeclarations`); a list that cannot be read records nothing, so the canvas stays as its
 * last passed round left it. `ifFinished` (the waiter, which ends the work without a ready line of its own) records a canvas only
 * when its work is a passed round (`unfinishedRound`). Once recorded, every passed canvas of the project whose cover is missing or
 * older than its screens (`coversDue`) gets its home page covers taken from the running canvas server (`coversOf`); `covers: false` takes none, and a function
 * stands in for `takeCovers` in a test. A round that is not recorded takes no cover. Never throws: returns the lines to print when
 * something was not recorded or a cover was not taken; neither ever fails the round.
 */
export async function passRound({ canvasDir, slugs, load = null, ifFinished = false, covers = true }) {
  const lines = [];
  let registry = null;
  try {
    registry = await registryNow(canvasDir, load);
  } catch (error) {
    return [`the passed round could not be recorded for the reviewer's page (the screen list did not load: ${String(error?.message ?? error).split("\n")[0]}), so it still shows the round before`];
  }
  const named = [...new Set(slugs ?? [])].filter((one) => SLUG.test(one));
  /* The project's other canvases with no passed round are adopted when their files are finished work (`adoptUnpassed`). */
  adoptUnpassed(canvasDir, Object.fromEntries(Object.entries(registry).filter(([slug]) => !named.includes(slug))));
  if (ifFinished) {
    /* A canvas with frames and not one picture (declared by a run that was cut before its capture) is no finished round either. */
    const unpictured = (slug) => ((frameIds(registry[slug])?.size ?? 0) > 0 && !hasPictures(canvasDir, slug) ? "none of its frames is photographed yet" : null);
    const open = named.map((slug) => [slug, unfinishedRound(canvasDir, slug, { declared: frameIds(registry[slug]) }) ?? unpictured(slug)]).filter(([, why]) => why);
    if (open.length > 0) return open.map(([slug, why]) => `the reviewer's page keeps the last passed round of ${slug}: ${why}`);
  }
  /* A question that changes the result holds its canvas's round until it is answered: nothing of it is shown (questions.mjs). */
  const { roundHoldLine } = await import("./questions.mjs");
  const holding = new Set();
  for (const slug of named) {
    const hold = roundHoldLine(canvasDir, slug);
    if (!hold) continue;
    holding.add(slug);
    lines.push(`the reviewer's page keeps the last passed round of ${slug}: ${hold}`);
  }
  for (const slug of [...new Set([...named, SYSTEM_SLUG])].filter((one) => !holding.has(one))) {
    try {
      recordPassed(canvasDir, slug, { declaration: registry[slug] ?? null });
    } catch (error) {
      lines.push(`the passed round of ${slug} could not be recorded for the reviewer's page (${String(error?.message ?? error).split("\n")[0]}), so it still shows the round before`);
    }
  }
  /* Every passed canvas of the project whose cover is missing or older than its screens, not only the ones this pass changed: a
     canvas first recorded without a cover (no canvas server was running then) gets one now. */
  const due = coversDue(canvasDir, [...new Set([...Object.keys(registry), ...named])]);
  if (covers && due.length > 0) lines.push(...(await coversOf(canvasDir, due, covers === true ? null : covers)));
  return lines;
}

/** The screen list as the server would load it, slug to entry (`loadDeclarations`, `registryOf`); `load` stands in for the loader. */
async function registryNow(canvasDir, load = null) {
  const loader = load ?? (await import("./declarations.mjs")).loadDeclarations;
  const { registryOf } = await import("./server/declaration.mjs");
  return registryOf(await loader(canvasDir));
}

/* ------------------------------------------------------------------ a run under way */

/*
 * A snap run rewrites a canvas's screen list long before its verdict: the explorer writes its output after every page visit, so
 * early in a run the list can hold one page of many. So a run first records every canvas whose files are finished work and that
 * never passed (`settleBeforeRun`), and from then on, until it ends, keeps one file here named by its process id: while a live
 * run's file is here, no other process adopts a canvas or records one as finished from the files on disk (`unfinishedRound`).
 * A file whose process is gone (a run that was killed) counts for nothing and is removed by the next run.
 */
const runsDir = (canvasDir) => path.join(passedDir(canvasDir), "_runs");
const RUN_FILE = /^(\d+)\.json$/;

function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

/** The process id of a live run under way on this project other than `self`, or null. */
export function runUnderWay(canvasDir, { self = process.pid, alive = processAlive } = {}) {
  let names = [];
  try {
    names = readdirSync(runsDir(canvasDir));
  } catch {
    return null;
  }
  for (const name of names) {
    const pid = Number(RUN_FILE.exec(name)?.[1]);
    if (Number.isSafeInteger(pid) && pid > 0 && pid !== self && alive(pid)) return pid;
  }
  return null;
}

/**
 * Called by a run before it writes anything: records as passed each canvas of the screen list with no passed round whose files
 * are finished work (`adoptUnpassed`), so the reviewer's page keeps showing it while the run rewrites its files, then marks the run
 * under way. Returns `end`, which removes the mark (the run calls it as it exits), and the slugs adopted. Never throws: a screen
 * list that cannot be read adopts nothing, and the mark is still made.
 */
export async function settleBeforeRun({ canvasDir, load = null, pid = process.pid, alive = processAlive }) {
  let adopted = [];
  try {
    adopted = adoptUnpassed(canvasDir, await registryNow(canvasDir, load));
  } catch {
    /* No screen list yet (a first run) or one that does not load: nothing finished to keep. */
  }
  const dir = runsDir(canvasDir);
  const mine = path.join(dir, `${pid}.json`);
  try {
    mkdirSync(dir, { recursive: true });
    for (const name of readdirSync(dir)) {
      const other = Number(RUN_FILE.exec(name)?.[1]);
      if (!RUN_FILE.test(name) || (other !== pid && !alive(other))) rmSync(path.join(dir, name), { force: true });
    }
    writeAtomically(mine, `${JSON.stringify({ pid, at: new Date().toISOString() })}\n`);
  } catch {
    /* Not marked: the run goes on, as before this mark existed. */
  }
  const end = () => rmSync(mine, { force: true });
  return { adopted, end };
}

/**
 * Whether a round changed what a canvas's cover shows: its screen list, or a picture under its own folder (added, replaced or
 * removed). A canvas that passes for the first time has changed. `before` and `after` are records (`readPassed`).
 */
export function screensChanged(before, after, slug) {
  if (!after) return false;
  if (!before) return true;
  if (JSON.stringify(before.declaration ?? null) !== JSON.stringify(after.declaration ?? null)) return true;
  const pictures = (index) =>
    JSON.stringify(
      Object.entries(index.files ?? {})
        .filter(([rel]) => rel.startsWith(`shots/${slug}/`) && PICTURE.test(rel))
        .sort(([a], [b]) => (a < b ? -1 : 1)),
    );
  return pictures(before) !== pictures(after);
}

/* The folder this file runs from, as the canvas server records it (`tool` in its record, serve.mjs). */
const TOOL_HERE = (() => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  try {
    return realpathSync(here);
  } catch {
    return here;
  }
})();

/**
 * The address of a canvas server of this build already serving the project, or null. Read from the records serve.mjs keeps
 * (`rounds/server.json`, `rounds/servers/*.json`), and proved by asking the server; none is ever started here. Only this build's
 * server is used, since the cover is photographed from its page.
 */
async function runningCanvasBase(canvasDir) {
  const rounds = path.join(canvasDir, "rounds");
  const files = [path.join(rounds, "server.json")];
  try {
    for (const name of readdirSync(path.join(rounds, "servers"))) if (name.endsWith(".json")) files.push(path.join(rounds, "servers", name));
  } catch {
    /* No build records. */
  }
  const project = path.dirname(path.resolve(canvasDir));
  for (const file of files) {
    let record = null;
    try {
      record = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      continue;
    }
    if (!record || typeof record.port !== "number" || record.tool !== TOOL_HERE) continue;
    try {
      const response = await fetch(`http://127.0.0.1:${record.port}/api/design-canvas/server`, { signal: AbortSignal.timeout(2000) });
      const seen = response.ok ? await response.json() : null;
      if (seen && seen.pid === record.pid && path.resolve(seen.project) === project) return `http://localhost:${record.port}`;
    } catch {
      /* Not answering: not used. */
    }
  }
  return null;
}

/**
 * Takes the covers of `slugs`, the passed canvases whose cover is missing or older than their screens (`coversDue`), once the
 * round that just passed is what the server serves. `take` stands in for `takeCovers` (canvas-cover.mjs) in a test. Never throws: a cover not taken keeps the one
 * before, and is said in one line.
 */
async function coversOf(canvasDir, slugs, take = null) {
  try {
    let run = take;
    if (!run) {
      const base = await runningCanvasBase(canvasDir);
      /* No canvas of this build is open: nothing to photograph from, and the next pass with the canvas running takes the cover. */
      if (!base) return [];
      const { takeCovers } = await import("./canvas-cover.mjs");
      run = (list) => takeCovers({ base, canvasDir, slugs: list });
    }
    const result = await run(slugs);
    return (result?.failed ?? []).map((one) => `cover not taken for ${one.slug} (${one.why}), so the home page keeps the cover from before`);
  } catch (error) {
    return [`cover not taken for ${slugs.join(", ")} (${String(error?.message ?? error).split("\n")[0]}), so the home page keeps the cover from before`];
  }
}

const COVER_FILES = ["cover-dark.png", "cover-light.png"];

/**
 * The canvases of `slugs` with a passed round whose home page cover is missing (either theme) or older than the last time its
 * screens changed (`changedAt` in its record, its `at` for a record from before that field). The Design System has no cover.
 */
export function coversDue(canvasDir, slugs) {
  const due = [];
  for (const slug of slugs ?? []) {
    if (!SLUG.test(slug) || slug === SYSTEM_SLUG) continue;
    const index = readPassed(canvasDir, slug);
    if (!index?.declaration) continue;
    const since = typeof index.changedMs === "number" ? index.changedMs : Date.parse(index.changedAt ?? index.at ?? "");
    const stale = COVER_FILES.some((name) => {
      try {
        const at = statSync(path.join(canvasDir, "shots", slug, name)).mtimeMs;
        return Number.isFinite(since) && at < since;
      } catch {
        return true;
      }
    });
    if (stale) due.push(slug);
  }
  return due;
}

/* ------------------------------------------------------------------ a snap run's progress, for the mod's one row */

/**
 * One snap run's progress across all its canvases, which the mod draws as one row (`hooks/canvas-mod.tsx`):
 * `rounds/_passed/snap-run.json`, `{ pid, startedAt, endedAt, ready, label, done, total, canvases: [{ slug, title }] }`. `label`
 * is in design words; `done` never reaches `total` before the run ends; `endedAt` and `ready` are written as the run exits.
 */
export const runProgressFile = (canvasDir) => path.join(passedDir(canvasDir), "snap-run.json");

export function readRunProgress(canvasDir) {
  try {
    const record = JSON.parse(readFileSync(runProgressFile(canvasDir), "utf8"));
    return record && typeof record === "object" ? record : null;
  } catch {
    return null;
  }
}

/** Merges `fields` into this run's progress record; `fresh` starts a new one. Never throws. */
export function reportRunProgress(canvasDir, fields, { fresh = false, pid = process.pid } = {}) {
  try {
    const was = fresh ? null : readRunProgress(canvasDir);
    const base = was && was.pid === pid ? was : { pid, startedAt: new Date().toISOString(), endedAt: null, ready: null, label: null, canvases: [] };
    const next = { ...base, ...fields };
    if (Number.isInteger(next.total) && next.endedAt === null) next.done = Math.max(0, Math.min(next.done ?? 0, next.total - 1));
    mkdirSync(passedDir(canvasDir), { recursive: true });
    writeAtomically(runProgressFile(canvasDir), `${JSON.stringify(next)}\n`);
    return next;
  } catch {
    return null;
  }
}

/** Whether a canvas's own manifest on disk holds a picture. */
function hasPictures(canvasDir, slug) {
  try {
    const shots = JSON.parse(readFileSync(path.join(canvasDir, "shots", slug, "manifest.json"), "utf8"))?.shots;
    return Array.isArray(shots) && shots.length > 0;
  } catch {
    return false;
  }
}

/**
 * Whether a canvas with no passed round may be recorded as passed as its files are now (adopted): its newest round is not open,
 * its last snap run ended ready, no declared frame's last capture failed, and its manifest holds a picture. A canvas a run
 * declared and did not finish, or never photographed, is not adopted and stays off the reviewer's page until a round of it passes.
 */
export function adoptable(canvasDir, slug, declaration, { pictured = (one) => hasPictures(canvasDir, one) } = {}) {
  return SLUG.test(slug) && slug !== SYSTEM_SLUG && Boolean(declaration) && pictured(slug) && unfinishedRound(canvasDir, slug, { declared: frameIds(declaration) }) === null;
}

/**
 * Adopts every canvas of `registry` (slug to screen list entry) with no passed round that is `adoptable`: recorded once with its
 * screen list and pictures as they are, after which it is held like any passed canvas. `state(slug)` reads a record (`readPassed`
 * by default) and `pictured(slug)` says whether its manifest holds a picture. Returns the slugs adopted. Never throws: a canvas
 * that cannot be recorded stays off the page.
 */
export function adoptUnpassed(canvasDir, registry, { state = (slug) => readPassed(canvasDir, slug), pictured = (slug) => hasPictures(canvasDir, slug) } = {}) {
  const adopted = [];
  for (const [slug, declaration] of Object.entries(registry ?? {})) {
    if (state(slug)?.declaration || !adoptable(canvasDir, slug, declaration, { pictured })) continue;
    try {
      recordPassed(canvasDir, slug, { declaration });
      adopted.push(slug);
    } catch {
      /* Not recorded: left out of the page until a round of it passes. */
    }
  }
  return adopted;
}

/** Every frame id a canvas's entry of the screen list declares, or null when it has none. */
function frameIds(declaration) {
  if (!declaration) return null;
  return new Set([...(declaration.flows ?? []), ...(declaration.explorations ?? [])].flatMap((group) => (group?.screens ?? []).map((one) => one?.id)).filter((id) => typeof id === "string"));
}

/* ------------------------------------------------------------------ what the server serves */

/** Whether a request is a person's page, to be served the last passed round: a browser marks every request it sends with `Sec-Fetch-Site`. */
export function wantsPassed(request) {
  return request.headers.has("sec-fetch-site") && request.headers.get(LIVE_HEADER) !== "live";
}

/** The fields a capture writes on a note it moves to another frame. */
const PIN_FIELDS = ["screenId", "flowId", "label", "route", "state", "shotHash", "movedFrom", "movedFromRoute"];
/** The fields the agent writes when it marks a note worked or answers it, besides `consumedAt`. */
const WORK_FIELDS = ["answer", "shownOn", "removedAt", "walkKeptAt"];

/**
 * The review file as the page is served it: the records as they are now, but what the agent's unfinished round wrote into them as
 * the last passed round had it. A note marked worked since is shown as it was before (sent, or reopened by the reviewer); a pin the
 * capture moved, or marked stale, since is shown where and as it was. A screen queued as new or changed since is not queued yet; a
 * mark the reviewer cleared stays cleared. A question that goes out with the result (`kind: "with-result"`), asked since, is not
 * shown yet. Everything else (the reviewer's notes, edits, approvals, answers, the agent's other questions) is the file's own. `passed` is the record's `comments`, null for a canvas recorded with no review file.
 */
export function heldComments(file, passed) {
  if (!file || !Array.isArray(file.comments)) return file;
  const before = new Map((passed?.comments ?? []).map((one) => [one?.id, one]));
  const comments = file.comments.map((one) => {
    const was = before.get(one?.id);
    let out = one;
    if (one?.consumedAt && one.consumedAt !== (was?.consumedAt ?? null)) {
      /* Worked since the last pass. A note that was worked then too was reopened by the reviewer in between: shown reopened. */
      out = { ...out, consumedAt: null };
      for (const field of WORK_FIELDS) {
        if (was && !was.consumedAt && was[field] !== undefined) out[field] = was[field];
        else if (field !== "walkKeptAt") delete out[field];
      }
    }
    if (was && (one.screenId !== was.screenId || (one.movedFrom ?? null) !== (was.movedFrom ?? null))) {
      out = { ...out };
      for (const field of PIN_FIELDS) {
        if (was[field] === undefined) delete out[field];
        else out[field] = was[field];
      }
    }
    /* A question that goes out with the round's result, asked since the last pass: shown once the round passes, with the result. */
    if (one?.question?.kind === "with-result" && one.question.at !== (was?.question?.at ?? null)) {
      out = { ...out };
      if (was?.question !== undefined) out.question = was.question;
      else delete out.question;
      if (was?.askedFor !== undefined) out.askedFor = was.askedFor;
      else delete out.askedFor;
    }
    if (was && one.stale && !was.stale) {
      out = { ...out };
      delete out.stale;
    }
    return out;
  });
  const queued = passed?.waiting ?? {};
  const waiting =
    file.waiting && typeof file.waiting === "object"
      ? Object.fromEntries(Object.entries(file.waiting).filter(([id]) => Object.hasOwn(queued, id)).map(([id]) => [id, queued[id]]))
      : file.waiting;
  return { ...file, comments, ...(file.waiting !== undefined ? { waiting } : {}) };
}

/**
 * The server's reader of the records, each read again only when its index changed. `resolve(file)` maps a file the shots route
 * reads to the passed copy of it: a blob, a path that does not exist when the round had no such file, or the file itself when no
 * passed round holds it.
 */
export function passedReader(canvasDir) {
  const cache = new Map();
  const state = (slug) => {
    if (!SLUG.test(slug)) return null;
    let key = null;
    try {
      const stat = statSync(indexOf(canvasDir, slug));
      key = `${stat.mtimeMs}:${stat.size}`;
    } catch {
      cache.delete(slug);
      return null;
    }
    const kept = cache.get(slug);
    if (kept?.key === key) return kept.index;
    const index = readPassed(canvasDir, slug);
    cache.set(slug, { key, index });
    return index;
  };
  const missing = path.join(passedDir(canvasDir), "missing");
  const resolve = (file) => {
    const rel = toPosix(path.relative(canvasDir, file));
    if (rel.startsWith("..") || path.isAbsolute(rel)) return file;
    const owner = ownerOf(rel);
    const index = owner ? state(owner) : null;
    if (!index) return file;
    const hash = index.files[rel];
    return typeof hash === "string" && /^[0-9a-f]+$/.test(hash) ? blobOf(canvasDir, owner, hash) : missing;
  };
  /* Whether a canvas's own manifest holds a picture, read again only when the manifest changes. */
  const manifests = new Map();
  const picturedOnDisk = (slug) => {
    const file = path.join(canvasDir, "shots", slug, "manifest.json");
    let key = null;
    try {
      const stat = statSync(file);
      key = `${stat.mtimeMs}:${stat.size}`;
    } catch {
      manifests.delete(slug);
      return false;
    }
    const kept = manifests.get(slug);
    if (kept?.key === key) return kept.any;
    let any = false;
    try {
      const shots = JSON.parse(readFileSync(file, "utf8"))?.shots;
      any = Array.isArray(shots) && shots.length > 0;
    } catch {
      any = false;
    }
    manifests.set(slug, { key, any });
    return any;
  };
  /**
   * Records as passed, once, each canvas of `live` with no passed round whose files are finished work with pictures (`adoptable`),
   * so from then on it is held like any passed canvas. Called before the list is read, so the server's memo sees the new record.
   */
  const adopt = (live) => adoptUnpassed(canvasDir, live, { state, pictured: picturedOnDisk });
  /**
   * The screen list with each canvas that passed as it passed; a canvas the list no longer has is not brought back, and a canvas
   * with no passed round is left out until one passes or it is adopted (`adopt`). The Design System is the server's own canvas
   * and is never left out here.
   */
  const canvases = (live) => {
    adopt(live);
    const out = { ...(live ?? {}) };
    for (const slug of Object.keys(out)) {
      const declaration = state(slug)?.declaration;
      if (declaration) out[slug] = declaration;
      else if (slug !== SYSTEM_SLUG) delete out[slug];
    }
    return out;
  };
  /** The frames the last passed round of a canvas has pictures of, or null. */
  const pictured = (slug) => {
    const hash = state(slug)?.files?.[`shots/${slug}/manifest.json`];
    if (!hash) return null;
    try {
      const manifest = JSON.parse(readFileSync(blobOf(canvasDir, slug, hash), "utf8"));
      return new Set((manifest.shots ?? []).map((one) => one?.screenId).filter((id) => typeof id === "string"));
    } catch {
      return null;
    }
  };
  const comments = (slug, file) => {
    const index = state(slug);
    return index ? heldComments(file, index.comments) : file;
  };
  /** The canvases of `live` a person's page leaves out because none of their rounds passed (`canvases`), so the page can say so. */
  const waiting = (live) => Object.keys(live ?? {}).filter((slug) => slug !== SYSTEM_SLUG && !state(slug)?.declaration);
  return { state, resolve, adopt, canvases, pictured, comments, waiting };
}
