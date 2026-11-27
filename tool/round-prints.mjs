/**
 * design-canvas: the lines a round and a snap print so the agent sees the next step instead of remembering it. Each is a print,
 * never a refusal, and each is a pure function of what the tool already read:
 *
 *   - `unworkedNotes`, `unworkedLine`: the notes of the current hand-off that this round does not drain, so the fixes of one
 *     hand-off go into one round.
 *   - `waiterLine`, `waiterLines`: the waiter's command, for each canvas with pictures that no waiter listens to.
 *   - `changedNotNamed`, `changedNotNamedLine`: with `--only`, the frames whose files or declaration changed since their picture
 *     that it does not name, which the round retakes as well; `stillOldLine`: those it could not retake, named in its last lines.
 *   - `liveWanted`, `preflightArgs`: whether the round runs the preflight's live pass (only when asked), and what the preflight is
 *     given: always the frames about to be captured, so its static checks of them (stale claims, renamed controls) run every round.
 *   - `roundSystemWork`: whether the round photographs and checks the Design System (only when asked).
 *   - `retakeLine`, `longRetakeLine`: before the capture, how many frames the round will retake, how long that takes (the live
 *     pass when asked, the capture, and the check's Open pass) by this canvas's measured times (`roundTimesFile`), and which
 *     changed files reach the most frames; a retake estimated at more than `LONG_RETAKE_SECONDS` adds one line with the count and
 *     the time for the reviewer, and the round goes on.
 *   - `otherAppLines`: after the capture, the frames taken from another app (`app`) that this round did not retake, one line per
 *     app: their stamp is their declaration alone, so a change in that app's code never makes them due, and the round says so
 *     instead of counting them among the frames that did not change.
 *   - `removeFrameHint`: in a round's FAIL line, the command that takes out exploration frames that failed again in a capture
 *     after failing in the one before, for a hand-over without them once the reviewer agrees.
 *   - `currentKit`: the kit the app compiles, compared with the skill's at the start of a round or a capture and brought current
 *     by the installer, as snap and an exploration round do. Not a print alone either: a kit still behind after the installer
 *     stops the run.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { codeHash } from "./live-pass.mjs";
import { SKILL_DIR, toolCommand } from "./project-root.mjs";
import { filesByReach, fromOtherApp } from "./recapture.mjs";
import { hasPictures, waiterListening } from "./wait-handoff.mjs";

/** How many ids a line names before it counts the rest. */
const SHOWN = 10;
const named = (ids) => `${ids.slice(0, SHOWN).join(", ")}${ids.length > SHOWN ? `, and ${ids.length - SHOWN} more` : ""}`;

/* ------------------------------------------------------------------ one round per batch */

/**
 * The notes of the current hand-off still unworked: notes (not likes or dislikes) not consumed and not named in this round's
 * `--drain`. When a Send was taken (`takenAt`, the time in `rounds/<slug>/handoff-taken.json`), only notes already waiting then
 * belong to it, from their creation or, for one reopened with a new round, from that reopening (as `sentBy` in wait-handoff.mjs
 * reads it); with none taken, every unread note is the hand-off.
 */
export function unworkedNotes({ comments, drain = [], takenAt = null }) {
  const pressed = takenAt ? Date.parse(takenAt) : Number.NaN;
  return (comments ?? [])
    .filter((one) => (!one.kind || one.kind === "note") && !one.consumedAt && !drain.includes(one.id))
    .filter((one) => {
      if (!Number.isFinite(pressed)) return true;
      const since = Date.parse(one.history?.length ? one.history[one.history.length - 1].at : one.createdAt);
      return !Number.isFinite(since) || since <= pressed;
    })
    .map((one) => one.id);
}

/** The line for `unworkedNotes`, or null when none is left. */
export const unworkedLine = (ids) =>
  ids.length === 0 ? null : `${ids.length} ${ids.length === 1 ? "note" : "notes"} of this hand-off still unworked: ${named(ids)}`;

/* ------------------------------------------------------------------ the waiter */

/** The waiter's command for a canvas, as its `next:` line; `project` when the tool was given `--project`. */
export const waiterLine = (slug, project = null) =>
  `next: ${toolCommand("wait-handoff.mjs")} --canvas ${slug}${project ? ` --project ${project}` : ""}   (in the background: no waiter is listening for this canvas)`;

/**
 * The waiter's line for each canvas that has pictures (a Send there marks a hand-off) and no waiter listening for it. A canvas
 * with no pictures yet is left out: a waiter started on it stops at once.
 */
export function waiterLines({ canvasDir, slugs, project = null }) {
  return [...new Set(slugs)].filter((slug) => hasPictures(canvasDir, slug) && !waiterListening(canvasDir, slug)).map((slug) => waiterLine(slug, project));
}

/* ------------------------------------------------------------------ --only and the frames a fix reaches */

/**
 * The frames `--only` does not name that are not a current picture (`staleFrames` in recapture.mjs): changed since their picture
 * (a file they are drawn from, or their own declaration), or with no picture yet. A round takes them too: `--only` adds frames the
 * tool cannot know changed, and never leaves one out. A frame the declaration keeps out of every capture (`explain`, or `frozen`
 * preserved history) is never listed by `staleFrames`. Without `--only` the capture's own plan takes every such frame, so there are
 * none.
 */
export function changedNotNamed({ stale, only }) {
  if ((only ?? []).length === 0) return [];
  return (stale ?? []).filter((one) => ["edited", "declaration", "no picture"].includes(one.why) && !only.includes(one.id)).map((one) => one.id);
}

/** The line for `changedNotNamed`, with how many changed and how many have no picture yet (`noPicture`), or null when none. */
export const changedNotNamedLine = (ids, noPicture = []) => {
  if (ids.length === 0) return null;
  const fresh = ids.filter((id) => noPicture.includes(id)).length;
  const counts = [ids.length - fresh > 0 ? `${ids.length - fresh} frame(s) changed since their picture` : null, fresh > 0 ? `${fresh} frame(s) with no picture yet` : null].filter(Boolean);
  return `also retaking ${counts.join(" and ")} that --only does not name: ${named(ids)}`;
};

/**
 * The frames that changed since their picture and still have that picture after the capture (it failed on them, stopped before
 * them, or their device was not running): the round names them in its last lines and does not pass. Null when there are none.
 */
export const stillOldLine = (ids) =>
  ids.length === 0
    ? null
    : `${ids.length} frame(s) changed since their picture and still show the old one: this round could not retake them (the capture's lines above say why): ${named(ids)}`;

/**
 * The frames taken from another app (`fromOtherApp`) that this round did not retake, one line per app, or none. Such a frame is
 * stamped by its declaration alone, because this project holds none of that app's files, so an edit there never makes it due and
 * the capture leaves it with its old picture. The line names the frames and the command that retakes them. A frame with no picture
 * of its own (`explain`) or kept as history (`frozen`) is never retaken, so it is left out.
 */
export function otherAppLines({ screens, retaken = [], slug }) {
  const taken = new Set(retaken);
  const byApp = new Map();
  for (const screen of screens ?? []) {
    if (!fromOtherApp(screen) || screen.explain || screen.frozen || taken.has(screen.id)) continue;
    byApp.set(screen.app, [...(byApp.get(screen.app) ?? []), screen.id]);
  }
  return [...byApp].map(
    ([app, ids]) =>
      `${ids.length} frame(s) come from the app "${app}", whose code this canvas cannot see, so this round could not tell whether they changed ` +
      `and kept their pictures: ${named(ids)}. When that app changed, retake them: ${toolCommand("round.mjs")} --canvas ${slug} --only ${ids.join(",")}`,
  );
}

/* ------------------------------------------------------------------ the live pass, only when asked */

/**
 * Does a round run the preflight's live pass? Only with `--live` or `--live-all`, and never under `--no-preflight`. The capture
 * opens every frame it takes anyway: it presses the steps, puts on the network rules and reads the claims, keeps the last good
 * picture of a frame that fails and names the failure on its own line, so a second open of every frame before it costs a
 * round more than it saves. The static checks, the stale claims among them, still run before any capture. `--no-live` is
 * accepted and changes nothing.
 */
export function liveWanted(argv) {
  const has = (name) => (argv ?? []).includes(`--${name}`);
  return (has("live") || has("live-all")) && !has("no-preflight");
}

/**
 * The preflight's arguments in a round. The frames about to be captured (`planned`) are always named with `--only`: the preflight
 * then judges their stale claims as problems and other frames' as notes, and looks up their press targets in the source and the
 * locale files (a static warning that a control was renamed or moved). `--live` (and `--live-all`) only when the round was asked
 * for the live pass. With nothing planned, nothing is named and every frame's static checks run.
 */
export function preflightArgs({ slug, appUrl, planned = [], live = false, liveAll = false }) {
  const named = planned.length > 0 ? ["--only", planned.join(",")] : [];
  return ["--canvas", slug, "--url", appUrl, ...(planned.length > 0 && live ? ["--live"] : []), ...named, ...(planned.length > 0 && live && liveAll ? ["--live-all"] : [])];
}

/* ------------------------------------------------------------------ the Design System, only when asked */

/**
 * What a round does with the Design System: "asked" (`--system`: its parts whose code changed are photographed again and its tab
 * is checked), "off" (the default: left as it was last photographed, neither photographed nor checked), "hold" (on hold with
 * `system-generate.mjs --later`, even when asked), or "none" (never photographed: nothing to retake).
 */
export function roundSystemWork({ canvasDir, asked = false }) {
  if (existsSync(path.join(canvasDir, "project", "system-later.txt"))) return "hold";
  if (!existsSync(path.join(canvasDir, "shots", "_system", "manifest.json"))) return "none";
  return asked ? "asked" : "off";
}

/* ------------------------------------------------------------------ the retake, counted and timed before it starts */

/**
 * Above this many seconds a retake is long, and the round says so in a line of its own for the reviewer (`longRetakeLine`). Five
 * minutes is past what a fix round of a few frames takes on a dev server (one to three minutes, preflight and capture together),
 * so the line stays out of everyday rounds, and a shared file that reaches every frame never costs an hour the reviewer did not
 * hear about.
 */
export const LONG_RETAKE_SECONDS = 300;

/**
 * The seconds a frame assumed while nothing is measured, for the live pass and for the capture: what a 600-frame canvas measured
 * against a dev server (about 5 s a frame each, over rounds of 100 frames and more). Said as a first estimate wherever it is used.
 */
export const FIRST_ESTIMATE = { live: 5, capture: 5, check: 5 };

/** A round of fewer frames is mostly start-up (the browser, the login check, the first compile): its time says little per frame. */
export const MIN_MEASURED_FRAMES = 5;
/** The newest rounds an estimate reads, so it follows the machine and the app as they are now. */
const NEWEST_USED = 10;
/** The rounds a canvas keeps on record. */
export const KEPT_TIMES = 20;

/** Where a canvas's measured round times are kept: scratch, under `rounds/` with the rest of what a round leaves. */
export const roundTimesFile = (canvasDir, slug) => path.join(canvasDir, "rounds", slug, "round-times.json");

const readTimes = (file) => {
  try {
    const rounds = JSON.parse(readFileSync(file, "utf8")).rounds;
    return Array.isArray(rounds) ? rounds.filter((one) => one && typeof one.at === "string") : [];
  } catch {
    return [];
  }
};

/**
 * Keep what one round measured: `{ at, live?: { frames, seconds }, capture?: { frames, seconds }, check?: { frames, seconds } }`
 * (`check` is the check's Open pass), each part only when that part ran over at least one frame. A round that measured none
 * writes nothing.
 */
export function recordRoundTimes(canvasDir, slug, { at = new Date().toISOString(), live = null, capture = null, check = null } = {}) {
  const part = (one) => (one && one.frames > 0 && one.seconds > 0 ? { frames: one.frames, seconds: Math.round(one.seconds * 10) / 10 } : null);
  const entry = { at, ...(part(live) ? { live: part(live) } : {}), ...(part(capture) ? { capture: part(capture) } : {}), ...(part(check) ? { check: part(check) } : {}) };
  if (!entry.live && !entry.capture && !entry.check) return;
  const file = roundTimesFile(canvasDir, slug);
  const rounds = [...readTimes(file), entry].slice(-KEPT_TIMES);
  mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  const contract = "What each round of this canvas measured: frames and seconds of the live pass, the capture and the check's Open pass (written by round.mjs), and what snap measured building it (`snap`: the explorer's pictures and the check's Open visits, written by snap.mjs). Scratch.";
  writeFileSync(temporary, `${JSON.stringify({ contract, rounds }, null, 2)}\n`);
  renameSync(temporary, file);
}

/**
 * The measured rounds an estimate reads: this canvas's, else every other canvas's of the project (the same app on the same
 * machine), else none. `from` says which, for the line.
 */
export function readRoundTimes(canvasDir, slug) {
  const own = readTimes(roundTimesFile(canvasDir, slug));
  if (own.length > 0) return { records: own, from: "this canvas" };
  let others = [];
  try {
    others = readdirSync(path.join(canvasDir, "rounds"), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name !== slug)
      .flatMap((entry) => readTimes(roundTimesFile(canvasDir, entry.name)));
  } catch {
    /* No rounds yet. */
  }
  return others.length > 0 ? { records: others, from: "other canvases" } : { records: [], from: null };
}

/**
 * The lanes each part of a round runs with, which a measurement made with other lanes is scaled to: the preflight's live pass
 * opens four frames at a time (preflight.mjs), the capture six unless `--lanes` says (capture.mjs), the check's Open pass two
 * (check-canvas.mjs, which a round runs without `--lanes`).
 */
export const ROUND_LANES = { live: 4, capture: 6, check: 2 };

/**
 * What a snap run measured frame by frame, read from what its steps printed: the explorer reaching and photographing every state
 * it kept (`explore`: its time by phase summed over its tabs, loads, presses, waits and the capture's shutter on each state,
 * over the states photographed) and the check's Open visit of every frame (`open`: `frames` visited in `seconds` with `lanes`
 * side by side: a fresh page, its steps, its claims). Each null when its line is missing. Snap's capture is not among them: it
 * adopts the explorer's pictures, so its time says nothing of a capture's.
 */
export function snapMeasures({ exploreOutput = "", checkOutput = "", checkLanes = ROUND_LANES.check } = {}) {
  const phases = /time by phase, summed over the tabs: ([^;\n]*)/.exec(exploreOutput)?.[1] ?? "";
  const spent = [...phases.matchAll(/\b([a-z]+) (\d+(?:\.\d+)?)s \((\d+)\)/g)];
  const photos = Number(spent.find((one) => one[1] === "photo")?.[3] ?? 0);
  const laneSeconds = spent.reduce((sum, one) => sum + Number(one[2]), 0);
  const checked = /(\d+) frame\(s\) checked on \S+ in (\d+(?:\.\d+)?)s/.exec(checkOutput);
  const visited = /open: (\d+) of \d+ live Open destination\(s\) visited/.exec(checkOutput);
  const explore = photos > 0 && laneSeconds > 0 ? { frames: photos, laneSeconds } : null;
  const open = checked && visited && Number(visited[1]) > 0 ? { frames: Number(visited[1]), seconds: Number(checked[2]), lanes: checkLanes } : null;
  return { explore, open };
}

/** Keep what a snap run measured (`snapMeasures`) beside the rounds' times, as one record `{ at, snap: { explore, open } }`. */
export function recordSnapTimes(canvasDir, slug, { explore = null, open = null } = {}, at = new Date().toISOString()) {
  if (!explore && !open) return;
  const file = roundTimesFile(canvasDir, slug);
  const rounds = [...readTimes(file), { at, snap: { ...(explore ? { explore } : {}), ...(open ? { open } : {}) } }].slice(-KEPT_TIMES);
  mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  const contract = "What each round of this canvas measured: frames and seconds of the live pass, the capture and the check's Open pass (written by round.mjs), and what snap measured building it (`snap`: the explorer's pictures and the check's Open visits, written by snap.mjs). Scratch.";
  writeFileSync(temporary, `${JSON.stringify({ contract, rounds }, null, 2)}\n`);
  renameSync(temporary, file);
}

/**
 * The frames a capture photographed rather than adopted from the explorer (`adopted N picture(s)` in its output), of `total`:
 * only those say how long a capture takes.
 */
export function photographedFrames(output, total) {
  const adopted = /adopted (\d+) picture\(s\)/.exec(String(output ?? ""));
  return Math.max(0, total - (adopted ? Number(adopted[1]) : 0));
}

/**
 * Seconds a frame for one part from the newest snap run's measurements, scaled to the lanes the part runs with (`ROUND_LANES`):
 * a frame's work summed over lanes is about the same at any lane count on one machine (on the proof canvas the check's Open
 * visit cost 2.5 lane-seconds a frame at sixteen lanes and 2.2 at two). The live pass and the check's Open pass are an Open visit
 * a frame; a capture reaches each frame and photographs it, as the explorer did. Null without a snap record of the part's
 * measurement over `MIN_MEASURED_FRAMES` frames or more.
 */
export function snapPerFrame(records, kind, lanes = ROUND_LANES) {
  const wanted = (one) => (kind === "capture" ? one?.snap?.explore?.frames >= MIN_MEASURED_FRAMES && one.snap.explore.laneSeconds > 0 : one?.snap?.open?.frames >= MIN_MEASURED_FRAMES && one.snap.open.seconds > 0 && one.snap.open.lanes > 0);
  const newest = (records ?? []).filter(wanted).sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))[0];
  if (!newest) return null;
  const { explore, open } = newest.snap;
  if (kind === "capture") return { seconds: explore.laneSeconds / explore.frames / lanes.capture };
  return { seconds: (open.seconds * open.lanes) / open.frames / lanes[kind] };
}

/**
 * Seconds a frame for one part (`live` or `capture`): total seconds over total frames of the newest `NEWEST_USED` rounds that ran
 * that part over at least `MIN_MEASURED_FRAMES` frames, so the larger rounds weigh most. Null when none did.
 */
export function perFrame(records, kind) {
  const used = (records ?? [])
    .filter((one) => one?.[kind]?.frames >= MIN_MEASURED_FRAMES && one[kind].seconds > 0)
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
    .slice(0, NEWEST_USED);
  if (used.length === 0) return null;
  const frames = used.reduce((sum, one) => sum + one[kind].frames, 0);
  const seconds = used.reduce((sum, one) => sum + one[kind].seconds, 0);
  return { seconds: seconds / frames, rounds: used.length };
}

/**
 * The time a retake takes: `live` frames the preflight will open, `capture` frames the capture will take and `check` frames the
 * check's Open pass will visit after it (`checkToOpen` in live-pass.mjs), each at its measured seconds a frame (`perFrame`), else
 * at `FIRST_ESTIMATE`. The check's seconds a frame include its fixed work (the canvas page, the comments), as the live pass's
 * include the static checks. Returns { seconds, live, capture, check, from }, each part { frames, each, seconds, measured, rounds }.
 */
export function retakeEstimate({ live, capture, check = 0, records, from, lanes = ROUND_LANES }) {
  const part = (kind, frames) => {
    const measured = perFrame(records, kind);
    /* Before a round of this canvas measured the part, what snap measured building it, before the guess. */
    const snapped = measured ? null : snapPerFrame(records, kind, lanes);
    const each = measured ? measured.seconds : snapped ? snapped.seconds : FIRST_ESTIMATE[kind];
    return { frames, each, seconds: frames * each, measured: Boolean(measured), snap: Boolean(snapped), rounds: measured?.rounds ?? 0 };
  };
  const parts = { live: part("live", live), capture: part("capture", capture), check: part("check", check) };
  return { seconds: parts.live.seconds + parts.capture.seconds + parts.check.seconds, ...parts, from };
}

/**
 * The planned frames the preflight's live pass will open: all but those whose last clean visit is on record (`live-pass.mjs`)
 * with every file it depended on unchanged. The visit's other inputs (the settings, the session, the tool's own files) are not
 * compared, so a change there opens more than this counts; a change to a file, which is what puts frames out of date, is counted.
 */
export function liveToOpen({ planned, memory, hashOf }) {
  return (planned ?? []).filter((id) => {
    const proof = memory?.frames?.[id];
    const files = proof ? memory.closures?.[proof.closure] : null;
    return !Array.isArray(files) || codeHash(files, hashOf) !== proof.code;
  });
}

/**
 * Why the planned frames are retaken: the changed files by the frames they reach (`filesByReach`), then how many are retaken for
 * their own declaration, for having no picture yet, and for anything else (a frame that failed last time and is taken first, or
 * one a capture brings along with another).
 */
export function retakeReasons({ planned, stale }) {
  const ids = new Set(planned ?? []);
  const why = new Map((stale ?? []).filter((one) => ids.has(one.id)).map((one) => [one.id, one.why]));
  const count = (reason) => [...why.values()].filter((one) => one === reason).length;
  return { reach: filesByReach(stale, [...ids]), declaration: count("declaration"), noPicture: count("no picture"), other: ids.size - why.size };
}

/** A time as the line says it: seconds under a minute, whole minutes under an hour, then hours and minutes. */
export function durationWords(seconds) {
  const whole = Math.max(0, Math.round(seconds));
  if (whole < 60) return `${whole} s`;
  const minutes = Math.round(whole / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 === 0 ? `${hours} h` : `${hours} h ${minutes % 60} min`;
}

const frameWord = (count) => `${count} ${count === 1 ? "frame" : "frames"}`;

/**
 * The line a long retake adds (above `LONG_RETAKE_SECONDS`): the count and the time, for the agent to pass on to the reviewer.
 * The round goes on: every frame that changed is retaken. Null for a retake that is not long.
 */
export const longRetakeLine = ({ count, estimate }) =>
  estimate.seconds > LONG_RETAKE_SECONDS
    ? `a long retake: ${frameWord(count)} to photograph again, about ${durationWords(estimate.seconds)}; tell the reviewer the count and the time, the round goes on`
    : null;

/** Where the estimate's seconds a frame come from, for the line. */
function basisWords(estimate) {
  const parts = [
    estimate.live.frames > 0 ? ["live pass", estimate.live] : null,
    ["capture", estimate.capture],
    estimate.check?.frames > 0 ? ["check", estimate.check] : null,
  ].filter(Boolean);
  const where = estimate.from === "other canvases" ? "this project's other canvases" : "this canvas";
  const each = (one) => `${one.each.toFixed(1)} s a frame`;
  if (parts.every(([, one]) => one.measured)) return `measured on ${where}: ${parts.map(([name, one]) => `${name} ${each(one)}`).join(", ")}`;
  if (parts.every(([, one]) => one.snap))
    return `measured by snap when it built ${where === "this canvas" ? "this canvas" : "the project's canvases"} (its explorer reaching and photographing each frame, the check's Open visits, at this round's lanes): ${parts.map(([name, one]) => `${name} ${each(one)}`).join(", ")}`;
  if (parts.every(([, one]) => !one.measured && !one.snap))
    return `a first estimate: no round of ${MIN_MEASURED_FRAMES} frames or more measured here yet, ${parts.map(([name, one], index) => `${one.each} s${index === 0 ? " a frame assumed" : ""} for the ${name}`).join(" and ")}`;
  return parts
    .map(([name, one]) => (one.measured ? `${name} measured on ${where} at ${each(one)}` : one.snap ? `${name} measured by snap at ${each(one)}` : `${name} a first estimate at ${each(one)}`))
    .join(", ");
}

/**
 * The one line a round prints before its capture: how many frames of how many it retakes, about how long that takes (the live
 * pass when asked, the capture, the check's Open pass, and where the seconds a frame come from), the changed files that reach the
 * most frames and the other reasons a frame is retaken. `liveAsked` says whether the round runs a live pass at all (`liveWanted`).
 */
export function retakeLine({ count, total, estimate, reasons, liveAsked = true }) {
  const live = estimate.live.frames > 0 ? `live pass ${durationWords(estimate.live.seconds)}` : liveAsked ? "nothing for the live pass to open" : "no live pass";
  const check = estimate.check?.frames > 0 ? `, the check's Open pass ${durationWords(estimate.check.seconds)}` : "";
  const time = `${live}, capture ${durationWords(estimate.capture.seconds)}${check}`;
  const parts = [`retake: ${count} of ${total} frames, about ${durationWords(estimate.seconds)} (${time}; ${basisWords(estimate)})`];
  const widest = (reasons?.reach ?? []).slice(0, 3).map((one) => `${one.file} (${frameWord(one.frames.length)})`);
  if (widest.length > 0) parts.push(`changed files reaching the most: ${widest.join(", ")}`);
  const also = [
    reasons?.declaration ? `${reasons.declaration} by their declaration` : null,
    reasons?.noPicture ? `${reasons.noPicture} with no picture yet` : null,
    reasons?.other ? `${reasons.other} failed last time or brought along` : null,
  ].filter(Boolean);
  if (also.length > 0) parts.push(`also ${also.join(", ")}`);
  return parts.join("; ");
}

/* ------------------------------------------------------------------ a frame that fails again */

/**
 * The hint a round's FAIL line carries when its capture failed only on exploration frames that had failed in the capture before
 * it too: the command that takes them out of the canvas with their notes (`explore-map.mjs --remove-frame`), for a hand-over
 * without them once the reviewer agrees. `before` and `after` are the failed frames on record (`readRun` in capture-gates.mjs)
 * before and after this capture, `taken` the frames it was asked to take. Null for a first failure (it is fixed, not dropped), for
 * a frame of the flows (which `--remove-frame` does not take), when another frame failed beside them (removing them would not
 * clear the round), and when no frame failed (the capture stopped for another reason).
 */
export function removeFrameHint({ slug, explorations, taken, before, after }) {
  const takenNow = new Set(taken ?? []);
  const failed = (after ?? []).filter((id) => takenNow.has(id));
  if (failed.length === 0) return null;
  const options = new Set((explorations ?? []).flatMap((one) => (one.screens ?? []).map((screen) => screen.id)));
  const earlier = new Set(before ?? []);
  if (!failed.every((id) => options.has(id) && earlier.has(id))) return null;
  const one = failed.length === 1;
  return (
    `${failed.join(", ")} failed again after ${one ? "its" : "their"} retry: to hand over without ${one ? "it" : "them"}, ask the reviewer, and on their word run ` +
    `${toolCommand("explore-map.mjs")} --canvas ${slug} --remove-frame ${failed.join(",")}, then take ${one ? "it" : "them"} out of the declaration`
  );
}

/* ------------------------------------------------------------------ the kit the app compiles, current at the start */

/**
 * Bring the project's kit (`KIT` in scripts/in-project.mjs) current before a run photographs anything, as snap and an exploration
 * round do through check-install: a kit file missing or different from the skill's (`kitProblems`) runs the installer, which
 * writes the kit (`writeKit`), and the kit is compared again. Returns the problems left: none when the kit is current, else the
 * lines the caller stops on, as snap stops on its second check. `say` prints a line. A project with no `design-canvas/core/` was
 * never set up by the installer (a test fixture, or a canvas run on its data alone) and is left as it was, as it is by a copy of
 * the skill without its installer.
 */
export async function currentKit({ root, say, skill = SKILL_DIR }) {
  if (!existsSync(path.join(root, "design-canvas", "core"))) return [];
  let kitProblems;
  let installPlanOf;
  let appNeeds;
  try {
    ({ kitProblems, installPlanOf, appNeeds } = await import(pathToFileURL(path.join(skill, "scripts", "in-project.mjs")).href));
  } catch {
    return [];
  }
  /* The kit the platform's install plan names, as the installer and its check compare it; none (today's kit) without a plan. What
     the app needs is read only when the adapter asks for it, since reading it loads the declaration. */
  let needs;
  const needed = () => (needs ??= appNeeds(root, skill));
  const lazyNeeds = {
    get pin() {
      return needed().pin;
    },
    get specimen() {
      return needed().specimen;
    },
    get explore() {
      return needed().explore;
    },
  };
  let kit;
  try {
    kit = typeof installPlanOf === "function" ? (await installPlanOf(root, skill, { needs: lazyNeeds })).plan?.kit : undefined;
  } catch {
    kit = undefined;
  }
  const behind = kitProblems(root, skill, { kit });
  if (behind.length === 0) return [];
  say(`${behind.map((line) => line.split(":")[0]).join("; ")}: installing the canvas, as snap and an exploration round do`);
  const installed = spawnSync(process.execPath, [path.join(skill, "scripts", "install-canvas.mjs"), "--target", root], { cwd: root, encoding: "utf8", env: process.env });
  const output = `${installed.stdout ?? ""}${installed.stderr ?? ""}`;
  /* What the installer could not do and the run does not need, kept in view rather than dropped, as snap does. */
  if (installed.status !== 0) {
    const lines = output.split("\n");
    const at = lines.findIndex((line) => line.startsWith("Not done"));
    for (const line of at < 0 ? [] : lines.slice(at + 1).filter((one) => one.startsWith("  - "))) say(`note from the install: ${line.slice(4)}`);
  }
  const left = kitProblems(root, skill, { kit });
  if (left.length === 0) say("the kit in design-canvas/core/ is the skill's again");
  else say(`the installer exited ${installed.status}; its last lines:\n${output.trim().split("\n").slice(-12).join("\n")}`);
  return left;
}
