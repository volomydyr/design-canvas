#!/usr/bin/env node
/**
 * design-canvas — wait for the canvas's hand-off, so one press of Send reaches the agent.
 *
 *   node <skill>/tool/wait-handoff.mjs [--project <root>] --canvas trips         # started in the background when the canvas is
 *                                                                                # handed over: waits until the reviewer presses
 *                                                                                # Send, prints the prompt and exits 0, which
 *                                                                                # wakes the session that started it
 *   node <skill>/tool/wait-handoff.mjs [--project <root>] --canvas trips --now   # the current prompt, at once
 *
 * A page cannot type into a terminal, so Send writes a marker, `design-canvas/rounds/<slug>/handoff.json` (`{ at }`, written by
 * the comments route), and this command waits on that file. The marker carries no text: the prompt is built here, with the
 * core's own wording (`core/handoff.ts`, bundled as `tool/app/dist/handoff.mjs`), from the signed review file
 * (`design-canvas/comments/<slug>.json`, refused when it was changed outside the canvas) and the declaration. So nothing a page
 * or a script posts becomes text an agent runs. A marker acted on is taken (renamed to `handoff-taken.json`, its time set to the
 * moment it was taken), so two waits never both print one. A marker no wait has taken counts whenever the wait starts, so a Send
 * pressed while none was running still reaches the next one, but only for what it was pressed on: the unread comments that were
 * already waiting when it was pressed (`sentBy`). When none of those is left (they were worked through Copy meanwhile, and any
 * unread note was written after the press), the wait sets the kept marker aside without a word and keeps waiting.
 *
 * While it waits, the wait keeps a listening record beside the marker, `listening-<pid>.json` (`{ pid, startedAt }`), written
 * before anything slow, refreshed every second and put back if it goes missing. It is removed as soon as a marker is taken (a
 * Send pressed while the prompt is being built is kept for the next wait) and however the wait exits. The route counts a record
 * only while it is fresh and its pid alive, so a wait killed outright, or a pid reused by another process, never counts. A wait
 * that takes a Send it will print writes the session it wakes into `handoff-taken.json` (`{ at, session, sessionStart }`: its
 * pid and when it started, so a pid given later to another process never matches), and the route counts that Send as being
 * worked while that same process runs, so a second press then is kept for the agent's next wait
 * rather than sent to Copy, and never after the session ends. A `--now` take, a kept Send set aside, and a take whose prompt
 * cannot be built name no session. The route reads these to tell the page whether a Send will be picked up or only kept. A wait
 * that printed a Send adds the work it began and the comments it gave (`delivered`), and a Send pressed while that work runs is
 * taken by the work's own tools when they can still add it to the round, or right after it (late-join.mjs); only one they did
 * not take is left for the next wait.
 *
 * A wait wakes only the session that started it, so it stops once that session is gone: its parent changed (reparented, often
 * to pid 1) or the session, the nearest ancestor that is not a shell, has exited. That session is a process: an agent that runs
 * inside a session which goes on (a helper agent that finished) is not one, so its wait runs until the session ends.
 *
 * Requests. An empty tab, an empty device or a frame with no original has a button that asks the agent for what would be there
 * (Build Design System, Capture Phone Screens, Add Original and the rest). Its press writes a request marker,
 * `rounds/<slug>/request-<key>.json` (`{ at, id, device, frame? }`, one id of the fixed list `CANVAS_REQUESTS` in core/handoff.ts,
 * checked by the route against that list and the declaration), and this wait takes it as it takes a Send: renamed to a claim
 * first, so one wait takes it, then `taken-<key>.json` names the session it wakes, which the route reads as that request being
 * worked. The prompt is the core's fixed wording for that id (`requestPrompt`), with the canvas, the device and the frame
 * checked again here against the declaration; a marker that fails the check is set aside. A request kept from before the wait
 * started is set aside without a word when what it asks for is on the canvas now (`requestDone`), as a kept Send is once nothing
 * it was pressed on is unread. A Send and requests waiting at once are taken together and printed as one prompt, the requests
 * first. The Design System's requests (`SYSTEM_REQUESTS`) are the project's, so a wait on any canvas takes them from
 * `rounds/design-system/` too: before the Design System is photographed, no wait can be started on its own canvas.
 *
 * Answers in a note's box. The reviewer answers the agent's question in a note's box, or picks among the options of its answer,
 * and presses the box's send button. That writes `rounds/<slug>/reply-<id>.json` (`{ at, id }`, nothing typed), which this wait
 * takes as it takes a request: renamed to a claim, then `taken-reply-<id>.json` (`{ at, id, session, sessionStart }`) names the
 * session it wakes, which the route reads as the answer taken (no longer changeable). The prompt (`replyPrompt`) is built from the
 * signed review file: the note, the agent's question or answer, the picked option's own words and the reviewer's words, as data.
 * One whose note was approved, worked since, or holds no answer any more is set aside. They come first in a prompt.
 *
 * Only what a Hand Off carried reaches the agent: the comments route records it on each record (`handedOffAt`, see
 * core/note-state.mjs), and the prompt is built from those records alone, so a note written after the press stays the reviewer's.
 *
 * A canvas Send cannot reach exits 1 at once, and nothing is created: the route marks a hand-off only for a canvas with
 * pictures (`shots/<slug>/manifest.json`, or for the Design System canvas, `--canvas design-system`, its parts' pictures in
 * `shots/_system/manifest.json`), so a wait started in the wrong folder, or before the first capture, says so instead of
 * waiting forever. So does a missing hand-off bundle.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, utimesSync, watch, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { carried } from "../core/note-state.mjs";
import { questionsFirstLines } from "../core/questions-first.mjs";
import { finishWork, isWorking, readAgent, startWork } from "./agent-status.mjs";
import { passRound } from "./passed-state.mjs";
import { batchPromptLines, currentBatch } from "./questions.mjs";
import { declarationFor, loadDeclarations, slugsOf } from "./declarations.mjs";
import { mapFile } from "./explore-map.mjs";
import { coreFile, projectFrom, TOOL_DIR } from "./project-root.mjs";

const { commentPaths, integrityProblem, readCommentFile } = await import(pathToFileURL(coreFile("comment-file.mjs")).href);

const SLUG = /^[a-z0-9][a-z0-9-]*$/;
const MAX_SLUG = 64;

/** Where the core's hand-off wording is bundled for the tools (`tool/app/build.mjs`). */
export const HANDOFF_BUNDLE = path.join(TOOL_DIR, "app", "dist", "handoff.mjs");

/** A request's marker by name (`request-<key>.json`), the key being its id, device and, for an original, a hash of its frame. */
const REQUEST_MARKER = /^request-([a-z-]+\.(?:desktop|tablet|phone)(?:\.[0-9a-f]{12})?)\.json$/;

/** The request markers waiting in a canvas's folder, as `{ file, key, dir }`, oldest name first. */
export function requestMarkers(dir) {
  let names = [];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .map((name) => ({ name, found: REQUEST_MARKER.exec(name) }))
    .filter((one) => one.found)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(({ name, found }) => ({ file: path.join(dir, name), key: found[1], dir }));
}

/** A request marker's record, `{ at, id, device, frame? }`, or null when it is not one. Its id and frame are checked later. */
function readRequest(file) {
  try {
    const record = JSON.parse(readFileSync(file, "utf8"));
    if (typeof record?.at !== "string" || Number.isNaN(Date.parse(record.at))) return null;
    if (typeof record.id !== "string" || typeof record.device !== "string") return null;
    if (record.frame !== undefined && typeof record.frame !== "string") return null;
    return { at: record.at, request: { id: record.id, device: record.device, ...(record.frame === undefined ? {} : { frame: record.frame }) } };
  } catch {
    return null;
  }
}

/** Where a taken request is recorded, beside its marker: `taken-<key>.json`. */
const takenRequestFile = (marker) => path.join(marker.dir, `taken-${marker.key}.json`);

/**
 * Take one request marker: renamed first to a name only this wait uses, so two waits never both take it, then read. A request
 * that will be printed leaves `taken-<key>.json` naming the session this wait wakes (`owner`), which the route reads as the request
 * being worked while that session runs. Returns `{ at, request, marker }`, or null when another wait took it first or it is not a
 * request.
 */
export function takeRequest(marker, owner = null) {
  const claim = `${marker.file}.${process.pid}.${randomBytes(6).toString("hex")}.claim`;
  try {
    renameSync(marker.file, claim);
  } catch {
    return null;
  }
  const record = readRequest(claim);
  try {
    if (record) {
      const temporary = `${takenRequestFile(marker)}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
      writeFileSync(temporary, `${JSON.stringify({ at: record.at, ...record.request, ...(owner ?? {}) })}\n`);
      renameSync(temporary, takenRequestFile(marker));
    }
  } catch {
    /* The folder cannot be written: the request is still this wait's, only not counted as being worked. */
  } finally {
    rmSync(claim, { force: true });
  }
  return record ? { ...record, marker } : null;
}

/** Takes a request back when it will not be printed (set aside), so the route stops counting it as being worked. */
export function releaseRequest(taken) {
  rmSync(takenRequestFile(taken.marker), { force: true });
}

/** An answer's marker by name (`reply-<id>.json`), as the comments route writes it. */
const REPLY_MARKER = /^reply-(c\d+)\.json$/;

/** The answer markers waiting in a canvas's folder, as `{ file, id, dir }`. */
export function replyMarkers(dir) {
  let names = [];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .map((name) => ({ name, found: REPLY_MARKER.exec(name) }))
    .filter((one) => one.found)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(({ name, found }) => ({ file: path.join(dir, name), id: found[1], dir }));
}

const takenReplyFile = (marker) => path.join(marker.dir, `taken-reply-${marker.id}.json`);

/**
 * Take one answer marker, as `takeRequest` takes a request: renamed to a claim first, then `taken-reply-<id>.json` names the
 * session this wait wakes. Returns `{ at, id, marker }`, or null when another wait took it first or it is not a marker.
 */
export function takeReply(marker, owner = null) {
  const claim = `${marker.file}.${process.pid}.${randomBytes(6).toString("hex")}.claim`;
  try {
    renameSync(marker.file, claim);
  } catch {
    return null;
  }
  let record = null;
  try {
    const read = JSON.parse(readFileSync(claim, "utf8"));
    if (typeof read?.at === "string" && read.id === marker.id) record = { at: read.at, id: marker.id };
  } catch {
    /* Not a marker. */
  }
  try {
    if (record) {
      const temporary = `${takenReplyFile(marker)}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
      writeFileSync(temporary, `${JSON.stringify({ ...record, ...(owner ?? {}) })}\n`);
      renameSync(temporary, takenReplyFile(marker));
    }
  } catch {
    /* The folder cannot be written: the answer is still this wait's. */
  } finally {
    rmSync(claim, { force: true });
  }
  return record ? { ...record, marker } : null;
}

/**
 * The prompts of taken answers, from the signed review file only: each note must still hold the answer the marker was written
 * for (the same time), unworked since; anything else is set aside and its taken record removed. `{ texts }` or `{ error }`.
 */
export async function replyTexts(canvasDir, slug, taken, { waitOn }) {
  if (taken.length === 0) return { texts: [] };
  const release = (one) => rmSync(takenReplyFile(one.marker), { force: true });
  const file = await readCommentFile(commentPaths(canvasDir, slug)).catch((error) => ({ unreadable: error }));
  const problem = file.unreadable ? `design-canvas/comments/${slug}.json cannot be read: ${file.unreadable.message}` : integrityProblem(file, slug);
  let logic;
  try {
    if (problem) throw new Error(problem);
    logic = await handoffLogic();
  } catch (error) {
    for (const one of taken) release(one);
    return { error: error.message };
  }
  const texts = [];
  for (const one of taken) {
    const comment = (file.comments ?? []).find((record) => record.id === one.id);
    const reply = comment?.question?.reply ?? comment?.answer?.reply;
    if (!comment || comment.consumedAt || !reply || reply.at !== one.at) {
      release(one);
      console.error(`wait-handoff: an answer in the box of ${one.id} was set aside: ${!comment ? "the note is gone" : comment.consumedAt ? "the note was worked since" : "the box holds another answer now"}`);
      continue;
    }
    texts.push(logic.replyPrompt({ canvas: slug, comment, mapped: existsSync(mapFile(canvasDir, slug)), waitOn, closing: false }));
  }
  return { texts, closing: logic.requestClosing(waitOn) };
}

/** Whether the Design System's cleanup has been built (`generated/cleanup.json`, written by `components.mjs audit`). */
function cleanupBuilt(canvasDir) {
  try {
    return typeof JSON.parse(readFileSync(path.join(canvasDir, "generated", "cleanup.json"), "utf8"))?.builtAt === "string";
  } catch {
    return false;
  }
}

/**
 * The prompts of taken requests, built from trusted files only: each is checked against the fixed list and the declaration of
 * its canvas (`requestProblem`), and one kept from before this wait started (`keptBefore`) is set aside when what it asks for is
 * on the canvas now (`requestDone`). Set aside ones are taken back (`releaseRequest`). `waitOn` is this wait's canvas, which the
 * prompt asks the agent to wait on again. `{ texts }`, or `{ error }` when the declaration cannot be read.
 */
export async function requestTexts(canvasDir, taken, { waitOn, keptBefore = null }) {
  if (taken.length === 0) return { texts: [] };
  let logic;
  let loaded = null;
  try {
    logic = await handoffLogic();
    if (existsSync(path.join(canvasDir, "project", "flows.ts"))) loaded = await loadDeclarations(canvasDir);
  } catch (error) {
    for (const one of taken) releaseRequest(one);
    return { error: error.message.startsWith("the hand-off wording") ? error.message : `the declaration cannot be read: ${error.message}` };
  }
  const facts = { systemBuilt: hasSystemPictures(canvasDir), cleanupBuilt: cleanupBuilt(canvasDir) };
  const texts = [];
  for (const one of taken) {
    const canvas = path.basename(one.marker.dir);
    let declaration;
    if (canvas === DESIGN_SYSTEM && !(loaded && slugsOf(loaded).includes(canvas))) declaration = { title: "Design System", flows: [], system: true };
    else if (loaded && slugsOf(loaded).includes(canvas)) {
      const picked = declarationFor(loaded, loaded.registry ? canvas : undefined);
      declaration = picked.error ? undefined : picked.declaration;
    }
    const problem = logic.requestProblem(one.request, declaration);
    if (problem) {
      releaseRequest(one);
      console.error(`wait-handoff: a request on the ${canvas} canvas was set aside: ${problem}`);
      continue;
    }
    if (keptBefore !== null && Date.parse(one.at) < keptBefore && logic.requestDone(one.request, declaration, facts)) {
      releaseRequest(one);
      console.error(`wait-handoff: a request kept from before this wait asks for what is on the ${canvas} canvas now, so it was set aside`);
      continue;
    }
    texts.push(logic.requestPrompt({ request: one.request, canvas, declaration, waitOn, closing: false }));
  }
  return { texts, closing: logic.requestClosing(waitOn) };
}

/** The marker as `{ at }`, or null when the file is missing, half written or not a marker. */
export function readMarker(file) {
  try {
    const record = JSON.parse(readFileSync(file, "utf8"));
    return typeof record?.at === "string" && !Number.isNaN(Date.parse(record.at)) ? { at: record.at } : null;
  } catch {
    return null;
  }
}

/** Where a canvas's marker is written, and where a taken one is kept. */
export const handoffFiles = (canvasDir, slug) => {
  const dir = path.join(canvasDir, "rounds", slug);
  return {
    dir,
    waiting: path.join(dir, "handoff.json"),
    taken: path.join(dir, "handoff-taken.json"),
    listening: (pid) => path.join(dir, `listening-${pid}.json`),
  };
};

/** A wait's listening record by name, and how long it stays fresh: the same as the comments route reads (`LISTENING` there). */
const LISTENING_RECORD = /^listening-(\d+)\.json$/;
const LISTENING_FRESH_MS = 5000;

/**
 * Whether a wait is listening for this canvas now: a listening record refreshed within the last five seconds whose pid is a live
 * process of this user, as the comments route judges it before a Send. A record left by a wait killed outright, or a pid of
 * another user (EPERM), does not count. Reads only.
 */
export function waiterListening(canvasDir, slug) {
  const { dir } = handoffFiles(canvasDir, slug);
  let names = [];
  try {
    names = readdirSync(dir);
  } catch {
    return false;
  }
  return names.some((name) => {
    const named = LISTENING_RECORD.exec(name);
    const pid = Number(named?.[1]);
    if (!named || !Number.isSafeInteger(pid) || pid <= 0) return false;
    try {
      if (Date.now() - statSync(path.join(dir, name)).mtimeMs >= LISTENING_FRESH_MS) return false;
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  });
}

/**
 * Writes this process's listening record and removes it on every exit: a normal end, `process.exit`, an uncaught error, and
 * the signals that would otherwise end the process without an exit event. `beat` refreshes its time, which the route reads as
 * the wait being alive; `remove` and `write` take it away and put it back while the wait runs.
 */
export function listen(files) {
  const { pid } = process;
  const file = files.listening(pid);
  const startedAt = new Date().toISOString();
  const write = () => {
    mkdirSync(files.dir, { recursive: true });
    const temporary = `${file}.${randomBytes(6).toString("hex")}.tmp`;
    writeFileSync(temporary, `${JSON.stringify({ pid, startedAt })}\n`);
    renameSync(temporary, file);
  };
  const remove = () => rmSync(file, { force: true });
  write();
  process.on("exit", remove);
  for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]]) process.once(signal, () => process.exit(code));
  /* Called only while the wait waits, so a missing record (removed by the route after the machine slept, or by hand) is
     written again. */
  const beat = () => {
    try {
      const now = new Date();
      utimesSync(file, now, now);
    } catch {
      try {
        write();
      } catch {
        /* The folder cannot be written: the next beat tries again. */
      }
    }
  };
  return { file, startedAt, write, remove, beat };
}

/** Processes that only pass a command on; the session that started a wait is the nearest ancestor that is none of these. */
const PASS_THROUGH = new Set(["sh", "bash", "zsh", "dash", "fish", "ksh", "tcsh", "csh", "env", "nohup"]);

/** The pid of the session that started this process: its nearest ancestor that is not a shell, or null when `ps` cannot say. */
export function sessionOf() {
  let table;
  try {
    table = execFileSync("ps", ["-A", "-o", "pid=,ppid=,comm="], { encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
  const rows = new Map();
  for (const line of table.split("\n")) {
    const found = /^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(line);
    if (found) rows.set(Number(found[1]), { ppid: Number(found[2]), name: path.basename(found[3]).replace(/^-/, "") });
  }
  let pid = process.ppid;
  for (let hops = 0; pid > 1 && hops < 32; hops += 1) {
    const row = rows.get(pid);
    if (!row) return null;
    if (!PASS_THROUGH.has(row.name)) return pid;
    pid = row.ppid;
  }
  return null;
}

/**
 * When a process started, as `ps -o lstart=` prints it (the same call as `startOf` in core/comments-route.ts, which compares the
 * two), or null when it is gone or `ps` cannot say. A pid alone can be given to a later process; a pid with its start cannot.
 * Read in one language and one time zone (`LC_ALL=C`, `TZ=UTC`), so a wait and a server started with different settings match.
 */
export function startOf(pid) {
  try {
    const started = execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], {
      encoding: "utf8",
      timeout: 3000,
      stdio: ["ignore", "pipe", "ignore"],
      env: { ...process.env, LC_ALL: "C", TZ: "UTC" },
    }).trim();
    return started || null;
  } catch {
    return null;
  }
}

/** The session a wait wakes, as `handoff-taken.json` names it: `{ session, sessionStart }`, or null when either is unknown. */
export function ownerOf(pid) {
  const sessionStart = pid ? startOf(pid) : null;
  return sessionStart ? { session: pid, sessionStart } : null;
}

/** Whether a pid names a process; one of another user (EPERM) counts as there. */
const exists = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
};

/**
 * Take the waiting marker: renamed first, to a name only this wait uses, so two waits never both take it; then read. It counts
 * when it is newer than the last one taken: the route stamps every press with the time, so only a marker put back by hand (or
 * one no wait could read) is older, and it is set aside all the same. A marker that counts leaves `handoff-taken.json` as
 * `{ at }`, with `session` and `sessionStart` when an owner is given (`ownerOf`): the session this wait wakes, which the route
 * reads as a Send being worked while that same process runs.
 */
export function take(files, owner = null, extra = {}) {
  const claim = `${files.waiting}.${process.pid}.${randomBytes(6).toString("hex")}.claim`;
  try {
    renameSync(files.waiting, claim);
  } catch {
    return null;
  }
  const record = readMarker(claim);
  const last = readMarker(files.taken);
  const counts = Boolean(record && (!last || Date.parse(record.at) > Date.parse(last.at)));
  /* One that does not count leaves the last taken record as it is, the session it names included. */
  try {
    if (counts) writeTaken(files, { at: record.at, ...(owner ?? {}), ...extra });
  } catch {
    /* The folder cannot be written: the Send is still this wait's, only not counted as being worked. */
  } finally {
    rmSync(claim, { force: true });
  }
  return counts ? record : null;
}

/**
 * Adds to this wait's `handoff-taken.json` the work it began (`work`, its start) and what it gave that work (`delivered`, each
 * comment's id with the time it was handed off). Only a record naming this wait's session is touched.
 */
export function delivered(files, owner, work, comments) {
  if (!owner || !work) return;
  try {
    const record = JSON.parse(readFileSync(files.taken, "utf8"));
    if (record?.session !== owner.session || record?.sessionStart !== owner.sessionStart) return;
    writeTaken(files, { ...record, work, delivered: Object.fromEntries(comments.map((one) => [one.id, one.handedOffAt ?? null])) });
  } catch {
    /* Best effort: without it a checkpoint judges by the work's start alone. */
  }
}

/** Writes `handoff-taken.json` whole, through a temporary name, so the route never reads half of it. */
export function writeTaken(files, record) {
  const temporary = `${files.taken}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(record)}\n`);
  renameSync(temporary, files.taken);
}

/**
 * Takes this wait's session off `handoff-taken.json` when the Send it took will not be printed (its prompt could not be built,
 * or it was set aside), so the route stops counting it as being worked. A record another wait wrote since is left alone.
 */
export function release(files, owner) {
  if (!owner) return;
  try {
    const record = JSON.parse(readFileSync(files.taken, "utf8"));
    if (record?.session === owner.session && record?.sessionStart === owner.sessionStart) writeTaken(files, { at: record.at });
  } catch {
    /* Nothing to take back. */
  }
}

/**
 * Whether a Send pressed at `at` was for any of these waiting comments: one counts when it was already waiting then, from its
 * creation or, for one reopened with a new round, from that reopening. A note written after the press was never sent.
 */
export function sentBy(waiting, at) {
  const pressed = Date.parse(at);
  return waiting.some((one) => {
    const since = one.history?.length ? one.history[one.history.length - 1].at : one.createdAt;
    return Date.parse(since) <= pressed;
  });
}

/** The Design System canvas: the canvas server adds it once its parts are photographed, and no declaration names it. */
export const DESIGN_SYSTEM = "design-system";

/** Whether the parts of the Design System have pictures (`shots/_system/manifest.json`), which is when that canvas exists. */
export function hasSystemPictures(canvasDir) {
  try {
    return Array.isArray(JSON.parse(readFileSync(path.join(canvasDir, "shots", "_system", "manifest.json"), "utf8"))?.sets);
  } catch {
    return false;
  }
}

/**
 * Whether the canvas has pictures, read as the comments route reads them before it marks a hand-off: its manifest, or for the
 * Design System canvas, the parts' pictures.
 */
export function hasPictures(canvasDir, slug) {
  try {
    const manifest = JSON.parse(readFileSync(path.join(canvasDir, "shots", slug, "manifest.json"), "utf8"));
    if (Array.isArray(manifest?.shots)) return true;
  } catch {
    /* No manifest of its own. */
  }
  return slug === DESIGN_SYSTEM && hasSystemPictures(canvasDir);
}

/**
 * Why a wait on this canvas could never be woken, or null when Send can reach it. Reads only, never creates. The declaration is
 * read only to say which case it is: declared but not captured yet, not a canvas of this project, or a declaration that fails.
 */
export async function unreachable(canvasDir, root, slug) {
  if (hasPictures(canvasDir, slug)) return null;
  if (slug === DESIGN_SYSTEM)
    return `the Design System has no pictures yet (design-canvas/shots/_system/manifest.json), so its Send cannot mark a hand-off: photograph it first with node <skill>/tool/system-capture.mjs`;
  const none =`the project at ${root} has no ${slug} canvas (no pictures of it and no declaration naming it). Run this from the project the canvas belongs to, or name it with --project <root>`;
  if (!existsSync(path.join(canvasDir, "project", "flows.ts"))) return none;
  let declared;
  try {
    declared = slugsOf(await loadDeclarations(canvasDir)).includes(slug);
  } catch (error) {
    return `the declaration cannot be read: ${error.message}`;
  }
  return declared
    ? `the ${slug} canvas has no pictures yet (design-canvas/shots/${slug}/manifest.json), so its Send cannot mark a hand-off: capture it first`
    : none;
}

const MISSING_BUNDLE = `the hand-off wording is not built (${HANDOFF_BUNDLE} is missing): build it with node <skill>/tool/app/build.mjs`;

/** The core's hand-off functions, from the bundle; a sentence naming the build when it is missing. */
async function handoffLogic() {
  if (!existsSync(HANDOFF_BUNDLE)) throw new Error(MISSING_BUNDLE);
  return import(pathToFileURL(HANDOFF_BUNDLE).href);
}

/**
 * The prompt, built from trusted files only: `{ text, waiting }` (the comments it asks to be worked), `{ empty: true }` when
 * nothing is waiting, or `{ error }`.
 *
 * What the page knew is read here instead: the comments from the signed review file, the screens from the declaration
 * (`allScreens`, as the page draws them), and whether the exploration was built from a question map. Verdicts on exploration
 * options are written as an exploration round, after the plain line for the waiting notes. The page's undo window is not on disk; the
 * comments it holds are approved ones the reviewer is deleting, which are consumed and so never waiting anyway.
 */
export async function buildPrompt(canvasDir, slug, { pick = null } = {}) {
  const file = await readCommentFile(commentPaths(canvasDir, slug)).catch((error) => ({ unreadable: error }));
  if (file.unreadable) return { error: `design-canvas/comments/${slug}.json cannot be read: ${file.unreadable.message}` };
  const problem = integrityProblem(file, slug);
  if (problem) return { error: problem };
  let declaration;
  try {
    const loaded = await loadDeclarations(canvasDir);
    if (!slugsOf(loaded).includes(slug)) {
      /* The Design System canvas, as the canvas server adds it (tool/server/app.mjs): no screens of its own, only parts. */
      if (slug !== DESIGN_SYSTEM || !hasSystemPictures(canvasDir)) return { error: `the declaration has no canvas called "${slug}"` };
      declaration = { title: "Design System", flows: [], system: true };
    } else {
      const picked = declarationFor(loaded, loaded.registry ? slug : undefined);
      if (picked.error) return { error: picked.error };
      declaration = picked.declaration;
    }
  } catch (error) {
    /* The Design System canvas needs no declaration: its comments sit on parts, never on declared screens. */
    if (slug === DESIGN_SYSTEM && hasSystemPictures(canvasDir)) declaration = { title: "Design System", flows: [], system: true };
    else return { error: `the declaration cannot be read: ${error.message}` };
  }
  let logic;
  try {
    logic = await handoffLogic();
  } catch (error) {
    return { error: error.message };
  }
  const { text, waiting } = logic.handoffPrompt({
    canvas: slug,
    file: `design-canvas/comments/${slug}.json`,
    explore: true,
    mapped: existsSync(mapFile(canvasDir, slug)),
    /* Only what a Hand Off carried: a note written since is still the reviewer's. */
    comments: pick ? pick(carried(file.comments)) : carried(file.comments),
    removing: null,
    screens: logic.allScreens(declaration),
  });
  /* The questions-first rule closes it, as it closes Copy's (core/questions-first.mjs). */
  return waiting.length === 0 ? { empty: true } : { text: `${text}\n\n${questionsFirstLines(slug)}`, waiting };
}

const argOf = (argv, name) => {
  const at = argv.indexOf(name);
  return at === -1 ? undefined : argv[at + 1];
};

async function main() {
  const argv = process.argv.slice(2);
  const canvas = argOf(argv, "--canvas") ?? "main";
  if (!SLUG.test(canvas) || canvas.length > MAX_SLUG) {
    console.error(`wait-handoff: --canvas "${canvas}" is not a canvas slug: lowercase letters, digits and dashes, at most ${MAX_SLUG}`);
    process.exit(2);
  }
  /* Checked before waiting: a wait that could never print a prompt would only be found out on the reviewer's Send. */
  if (!existsSync(HANDOFF_BUNDLE)) {
    console.error(`wait-handoff: ${MISSING_BUNDLE}`);
    process.exit(1);
  }
  const { root, canvasDir } = projectFrom();
  await (await import("../scripts/catch-up.mjs")).startOfRun({ who: "wait-handoff", root });
  const files = handoffFiles(canvasDir, canvas);
  const waits = !argv.includes("--now");
  /* A wait listens before anything slow, so a Send pressed while it starts is answered as heard. Only a canvas with pictures
     can be handed off, so on any other one nothing is written and the reason is given. */
  let record = waits && hasPictures(canvasDir, canvas) ? listen(files) : null;
  if (!record) {
    const problem = await unreachable(canvasDir, root, canvas);
    if (problem) {
      console.error(`wait-handoff: ${problem}`);
      process.exit(1);
    }
    if (waits) record = listen(files);
  }
  /* A wait means the agent waits for the reviewer, so its work is over: the page's dot stops and a changed canvas offers its
     refresh (agent-status.mjs). Its wake begins the next work. `--now` is the agent reading the prompt itself: nothing changes. */
  /* Questions first (questions.mjs): a wait started while this work's questions wait for answers is part of the work, not its
     end, and its wake goes on with the same work. */
  const batchNow = () => currentBatch(canvasDir, canvas, readAgent(canvasDir, canvas)?.startedAt ?? null);
  if (waits && !batchNow().awaiting) {
    /* The work a wait ends reaches the reviewer's canvas only when it is a passed round: a round that stopped leaves the canvas as
       the last passed one left it (passed-state.mjs). */
    if (isWorking(readAgent(canvasDir, canvas))) for (const line of await passRound({ canvasDir, slugs: [canvas], ifFinished: true })) console.error(`wait-handoff: ${line}`);
    finishWork(canvasDir, canvas);
  }
  const woke = () => waits && !(batchNow().current && !batchNow().closed) && startWork(canvasDir, canvas, { fresh: true });

  let busy = false;
  /* The session this wait wakes (`ownerOf`), named in the Send and the requests it takes; none for `--now`, which wakes nothing. */
  let owner = null;
  /* The Design System's requests are the project's: a wait on another canvas takes them too. */
  const systemDir = canvas === DESIGN_SYSTEM ? null : handoffFiles(canvasDir, DESIGN_SYSTEM).dir;
  const waitingRequests = () => [...requestMarkers(files.dir), ...(systemDir ? requestMarkers(systemDir) : [])];
  /* Prints the prompt and exits: 0 with a prompt, 1 when it cannot be built. `send` says a Send was taken, with `keptAt`, the
     time of a marker written before this wait started: when none of the comments it was pressed on is still unread, it asks for
     nothing, so it is set aside. `requests` are the requests taken with it, printed first. When everything taken was set aside,
     the wait goes on. A Send not printed takes its session back, so it is not counted as being worked. */
  const deliver = async (now, { send = false, keptAt = null, requests = [], replies = [] } = {}) => {
    const answered = await replyTexts(canvasDir, canvas, replies, { waitOn: canvas });
    if (answered.error) console.error(`wait-handoff: ${answered.error}`);
    const asked = await requestTexts(canvasDir, requests, { waitOn: canvas, keptBefore: now ? null : Date.parse(record?.startedAt ?? "") });
    if (asked.error) console.error(`wait-handoff: ${asked.error}`);
    /* Answers in notes' boxes first, then requests. */
    const texts = [...(answered.texts ?? []), ...(asked.texts ?? [])];
    if (!asked.closing && answered.closing) asked.closing = answered.closing;
    let handoff = null;
    let handoffWaiting = [];
    if (send || now) {
      const built = await buildPrompt(canvasDir, canvas);
      if (built.error) {
        release(files, owner);
        console.error(`wait-handoff: ${built.error}`);
        if (texts.length === 0) process.exit(1);
      } else {
        /* The current prompt answers a Send no wait took, so a wait started after this run does not print it a second time. */
        if (now && existsSync(files.waiting)) take(files);
        if (keptAt && (built.empty || !sentBy(built.waiting, keptAt))) {
          release(files, owner);
          console.error(`wait-handoff: a Send kept from before this wait has nothing unread left that it was pressed on, so it was set aside`);
        } else if (!built.empty) {
          handoff = built.text;
          handoffWaiting = built.waiting;
        }
        else if (now) {
          if (texts.length === 0) {
            console.error(`wait-handoff: nothing is waiting on the ${canvas} canvas: every comment has been read`);
            process.exit(1);
          }
        } else if (texts.length === 0) {
          woke();
          process.stdout.write(
            `The reviewer pressed Send on the ${canvas} canvas, but no unread comment is waiting in design-canvas/comments/${canvas}.json. Tell them so, then start node <skill>/tool/wait-handoff.mjs --canvas ${canvas} in the background again, where <skill> is the design-canvas skill's folder.\n`,
          );
          process.exit(0);
        }
      }
    }
    if (texts.length === 0 && handoff === null) {
      if (asked.error || answered.error) process.exit(1);
      /* Everything taken was set aside: the wait goes on. */
      record.write();
      busy = false;
      check();
      return;
    }
    /* Requests first, each in its own paragraph; the hand-off, or the requests' own closing, ends the prompt. */
    const out = texts.length > 0 ? `${texts.join("\n\n")}${handoff ? `\n\n${handoff}` : asked.closing}` : handoff;
    /* Questions first: where the batch stands after an answer (the rule itself closes the hand-off's text, `buildPrompt`). */
    const lines = batchPromptLines({ canvas, send: false, state: batchNow() });
    woke();
    /* What this work was given, by the time each was handed off, so a checkpoint during it takes only what came after
       (late-join.mjs). */
    if (handoff !== null && send) delivered(files, owner, readAgent(canvasDir, canvas)?.startedAt ?? null, handoffWaiting);
    process.stdout.write(`${out}${lines ? `\n\n${lines}` : ""}\n`);
    process.exit(0);
  };

  if (!waits) {
    const requests = waitingRequests().map((one) => takeRequest(one)).filter(Boolean);
    const replies = replyMarkers(files.dir).map((one) => takeReply(one)).filter(Boolean);
    return deliver(true, { requests, replies });
  }

  const parent = process.ppid;
  const session = sessionOf();
  owner = ownerOf(session);
  const sessionGone = () => process.ppid === 1 || process.ppid !== parent || (session !== null && !exists(session));
  function check() {
    if (busy) return;
    if (sessionGone()) {
      console.error("wait-handoff: the session that started this wait has ended, so nothing would read a hand-off: stopped");
      process.exit(1);
    }
    const markers = waitingRequests();
    const answers = replyMarkers(files.dir);
    if (!existsSync(files.waiting) && markers.length === 0 && answers.length === 0) return;
    /* A Send, the requests and the answers waiting with it are taken together, so they reach the agent in one prompt. */
    const marker = existsSync(files.waiting) ? take(files, owner) : null;
    const requests = markers.map((one) => takeRequest(one, owner)).filter(Boolean);
    const replies = answers.map((one) => takeReply(one, owner)).filter(Boolean);
    if (!marker && requests.length === 0 && replies.length === 0) return;
    busy = true;
    record.remove();
    void deliver(false, {
      send: Boolean(marker),
      keptAt: marker && Date.parse(marker.at) < Date.parse(record.startedAt) ? marker.at : null,
      requests,
      replies,
    });
  }
  /* The listening record made the folder, so the watch answers at once where the platform supports it; the poll covers the
     rest (the Design System's folder among it) and keeps the record fresh. */
  try {
    watch(files.dir, (_event, name) => {
      if (!name || String(name) === "handoff.json" || REQUEST_MARKER.test(String(name)) || REPLY_MARKER.test(String(name))) check();
    });
  } catch {
    /* The poll alone. */
  }
  setInterval(() => {
    if (!busy) record.beat();
    check();
  }, 1000);
  console.error(`wait-handoff: waiting for the next Hand Off on the ${canvas} canvas`);
  check();
}

/* Run as a command, not imported by a test: compared as real paths, since the skill folder may be a link. */
const runDirectly = () => {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (runDirectly()) await main();
