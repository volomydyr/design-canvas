/**
 * design-canvas: what the agent is doing on a canvas, for the page to show while it works and to refresh itself when a round is
 * finished.
 *
 * One small file per canvas, in the folder git never sees: `design-canvas/rounds/<slug>/agent.json`, written only by the tools.
 *
 *   {
 *     "startedAt":  "<ISO>" | null,   when the current, or the last, work began
 *     "finishedAt": "<ISO>" | null,   when the last work ended
 *     "step":       { "text": "Capturing screens", "done": 12, "total": 40, "at": "<ISO>" } | null
 *                                     the last thing a tool reported, in plain design words; the counts are optional
 *     "session":    { "pid": 4312, "start": "<ps lstart>" } | absent
 *                                     the agent's own process the work belongs to (`agentSession`), when it could be told
 *     "sessionEndedAt": "<ISO>" | absent   when the canvas server first found that process gone
 *     "captureAt":  "<ISO>" | absent   when this work's round began its capture (`captureBegan`); cleared when that round
 *                                     stopped before passing, since its next run captures again
 *     "updatedAt":  "<ISO>"
 *   }
 *
 * The agent works while `startedAt` is later than `finishedAt` (or nothing has finished yet), and its recorded session, if any,
 * still runs. A session that is gone ends the work for certain (a closed terminal, a crash), without a finished round: the page
 * stops its dot and says when the session ended. A session that cannot be told (no `ps`, an unusual process tree) is recorded as
 * nothing, and the work behaves as without it: unknown is never reported as gone.
 *
 *   start    the waiter takes a Send (or a request, or an answer in a note's box) and wakes its session (`startWork`, a new run);
 *            a round tool (snap, round, explore-round, capture) starts with no work recorded (`reportRun`, `reportStep`)
 *   step     a tool reports where it is (`reportStep`): the capture per frame, the drain when it writes; a failed run is a step
 *            (`STOPPED_STEP`), never an end
 *   end      a round tool ends its run with its ready line (exit 0), or the agent starts the waiter again, since it then waits for
 *            the reviewer (`finishWork`)
 *
 * The page reads it through the canvas server (`statusFor`, at `/api/design-canvas/agent?canvas=<slug>`), which adds how many
 * comments a Send carried after the work began (`queued`), and how those stand to the round in progress (`late`: `joined`, added
 * to it, and `after`, taken right after it; see `lateOf`). Nothing here is trusted beyond display and the page's freeze: it is
 * local data, read defensively, and a missing or unreadable file means not working. Every write is best effort: a tool that
 * cannot write it goes on without it, and nothing it prints changes.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { asking } from "../core/note-state.mjs";
import { closeBatch, currentBatch } from "./questions.mjs";

/** The skill's tools: a process running one of them is a tool, never the agent's session. */
const TOOL_DIR = path.dirname(fileURLToPath(import.meta.url));

/** The words a failed run leaves: the state stays working, since the agent goes on to fix it. */
export const STOPPED_STEP = "The last run stopped: fix in progress";
/** After a round that captured with notes still to look at: the agent opens the pictures, marks the notes and runs the check. */
export const CHECKING_STEP = "Checking the canvas";
/** After a round that waits for the reviewer's go-ahead on a long retake, asked in the chat. */
export const ASKED_STEP = "Waiting for your go-ahead in the chat";

const SLUG = /^[a-z0-9][a-z0-9-]*$/;
const MAX_SLUG = 64;
const MAX_STEP = 120;

/** Whether a slug may name a canvas's folder: the same rule as the waiter and the tools. */
export const slugOk = (slug) => typeof slug === "string" && slug.length <= MAX_SLUG && SLUG.test(slug);

/** Where a canvas's state is kept. */
export const agentFile = (canvasDir, slug) => path.join(canvasDir, "rounds", slug, "agent.json");

const isTime = (value) => typeof value === "string" && !Number.isNaN(Date.parse(value));
const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);

/** A step as kept, or null when the record holds none or a malformed one. */
function stepOf(value) {
  if (!value || typeof value !== "object" || typeof value.text !== "string" || !value.text.trim()) return null;
  const done = count(value.done);
  const total = count(value.total);
  return {
    text: value.text.trim().slice(0, MAX_STEP),
    ...(done !== null && total !== null && total > 0 ? { done: Math.min(done, total), total } : {}),
    at: isTime(value.at) ? value.at : null,
  };
}

/** A recorded session, or null when the record holds none or a malformed one. */
function sessionIn(value) {
  if (!value || typeof value !== "object") return null;
  const { pid, start } = value;
  return Number.isSafeInteger(pid) && pid > 1 && typeof start === "string" && start.trim() ? { pid, start: start.trim() } : null;
}

/** The state as a page may show it, from whatever the file holds; null when there is none or it cannot be read. */
export function readAgent(canvasDir, slug) {
  if (!slugOk(slug)) return null;
  try {
    const record = JSON.parse(readFileSync(agentFile(canvasDir, slug), "utf8"));
    if (!record || typeof record !== "object") return null;
    const session = sessionIn(record.session);
    return {
      startedAt: isTime(record.startedAt) ? record.startedAt : null,
      finishedAt: isTime(record.finishedAt) ? record.finishedAt : null,
      step: stepOf(record.step),
      ...(session ? { session } : {}),
      ...(session && isTime(record.sessionEndedAt) ? { sessionEndedAt: record.sessionEndedAt } : {}),
      ...(isTime(record.captureAt) ? { captureAt: record.captureAt } : {}),
    };
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ the agent's session */

/**
 * Processes that only pass a command on, never an agent: shells, and the wrappers an agent may put before a command. A process
 * running one of the skill's own tools (`TOOL_DIR` in its command, such as snap running explore-round) is passed too.
 */
const PASS_THROUGH = new Set([
  "sh", "bash", "zsh", "dash", "fish", "ksh", "tcsh", "csh", "env", "nohup", "timeout", "gtimeout", "time", "caffeinate",
  "xargs", "sudo", "npx", "npm", "pnpm", "yarn", "bunx",
]);
/** Runtimes that run the skill's tools: such a process is the agent only when it runs none of them. */
const RUNTIMES = /^(node|nodejs|bun|deno)$/;
/** `ps` read in one language and one time zone, so a start time written by one process matches one read by another. */
const PS_ENV = () => ({ ...process.env, LC_ALL: "C", TZ: "UTC" });
const ps = (args) => execFileSync("ps", args, { encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "ignore"], env: PS_ENV() });

/** Every process as `pid -> { ppid, start, name }`, or null when `ps` cannot say. */
export function processTable() {
  let out;
  try {
    out = ps(["-A", "-o", "pid=,ppid=,lstart=,comm="]);
  } catch {
    return null;
  }
  const table = new Map();
  for (const line of out.split("\n")) {
    /* lstart is five words: "Thu Nov 19 22:58:01 2026". */
    const found = /^\s*(\d+)\s+(\d+)\s+(\S+\s+\S+\s+\S+\s+\S+\s+\S+)\s+(.+?)\s*$/.exec(line);
    if (found) table.set(Number(found[1]), { ppid: Number(found[2]), start: found[3].replace(/\s+/g, " "), name: path.basename(found[4]).replace(/^-/, "") });
  }
  return table.size > 0 ? table : null;
}

/** A process's whole command line, or null. */
const argsOf = (pid) => {
  try {
    return ps(["-o", "command=", "-p", String(pid)]).trim() || null;
  } catch {
    return null;
  }
};

/**
 * The agent's session this process belongs to: its nearest ancestor that is neither a shell or a wrapper (`PASS_THROUGH`) nor a
 * runtime running one of the skill's tools. That is the process that outlives the tool: an agent CLI of any name (it runs the tool
 * through a shell), never the shell itself, and never the terminal app above the agent, which stays open after the agent quits.
 * `{ pid, start }`, the start as `ps` prints it, so a pid given later to another process never matches. Null when it cannot be
 * told: then nothing is recorded.
 */
export function agentSession({ table = processTable(), from = process.pid, toolDir = TOOL_DIR, commandOf = argsOf } = {}) {
  if (!table) return null;
  let at = table.get(from)?.ppid;
  for (let hops = 0; at && at > 1 && hops < 40; hops += 1) {
    const one = table.get(at);
    if (!one) return null;
    const tool = RUNTIMES.test(one.name) && (commandOf(at) ?? "").includes(toolDir);
    if (!PASS_THROUGH.has(one.name) && !tool) return { pid: at, start: one.start };
    at = one.ppid;
  }
  return null;
}

/**
 * Whether a recorded session still runs: "alive", "gone" (no such process, or the pid now names a process that started at
 * another time), or "unknown" (`ps` cannot say), which is never taken as gone.
 */
export function sessionState(session) {
  if (!session) return "unknown";
  try {
    process.kill(session.pid, 0);
  } catch (error) {
    if (error.code === "ESRCH") return "gone";
  }
  try {
    const start = ps(["-o", "lstart=", "-p", String(session.pid)]).replace(/\s+/g, " ").trim();
    if (!start) return "gone";
    return start === session.start ? "alive" : "gone";
  } catch (error) {
    /* `ps` exits 1 when the pid names no process. */
    return error?.status === 1 ? "gone" : "unknown";
  }
}

/** Whether a state is work in progress whose session is not known to be gone. */
export const liveWork = (state) => isWorking(state) && sessionState(state.session ?? null) !== "gone";

/** Whether a state is work in progress: begun, and not ended since. */
export function isWorking(state) {
  if (!state?.startedAt) return false;
  return !state.finishedAt || Date.parse(state.finishedAt) < Date.parse(state.startedAt);
}

/** Writes the state through a temporary name, so a reader never sees half a file. Returns false when it could not. */
function writeAgent(canvasDir, slug, state, at) {
  if (!slugOk(slug)) return false;
  const file = agentFile(canvasDir, slug);
  const temporary = `${file}.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`;
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(temporary, `${JSON.stringify({ ...state, updatedAt: at }, null, 2)}\n`);
    renameSync(temporary, file);
    return true;
  } catch {
    try {
      rmSync(temporary, { force: true });
    } catch {
      /* Its folder could not be made either: nothing was written. */
    }
    return false;
  }
}

const nowIso = (at) => (isTime(at) ? new Date(at).toISOString() : new Date().toISOString());
/** A start never at or before the last end, so a run begun in the same millisecond another ended still reads as working. */
const after = (now, finishedAt) =>
  finishedAt && Date.parse(now) <= Date.parse(finishedAt) ? new Date(Date.parse(finishedAt) + 1).toISOString() : now;

/**
 * Work begins. `fresh` (the waiter waking its session with something new): a new run from now, whatever was recorded. Otherwise
 * (a round tool) only when no work is recorded, so a round inside the agent's work keeps the time that work began.
 */
export function startWork(canvasDir, slug, { at, fresh = false, step = null, session = agentSession() } = {}) {
  const now = nowIso(at);
  const was = readAgent(canvasDir, slug);
  if (!fresh && liveWork(was)) return false;
  const began = after(now, was?.finishedAt ?? null);
  return writeAgent(
    canvasDir,
    slug,
    { startedAt: began, finishedAt: was?.finishedAt ?? null, step: step ? stepOf({ ...step, at: now }) : null, ...(session ? { session } : {}) },
    now,
  );
}

/** Work ends, when there is work to end: a round's ready line, or the waiter started again. */
export function finishWork(canvasDir, slug, { at } = {}) {
  const was = readAgent(canvasDir, slug);
  if (!isWorking(was)) return false;
  const now = nowIso(at);
  const ended = Date.parse(now) < Date.parse(was.startedAt) ? was.startedAt : now;
  /* The round's questions still open are left for later: answerable, and an answer then reaches the agent as a new send. */
  closeBatch(canvasDir, slug, was.startedAt, { at: ended });
  return writeAgent(canvasDir, slug, { startedAt: was.startedAt, finishedAt: ended, step: was.step, ...(was.session ? { session: was.session } : {}) }, now);
}

/**
 * Set by a round tool for the tools it runs (its capture): their steps report inside its work and never begin work of their own,
 * since only the round tool's own exit ends it (a canvas the run's explorer adds is no canvas the reviewer has open).
 */
const IN_ROUND = "DESIGN_CANVAS_IN_ROUND";

/**
 * Where the work is: `text` in plain design words, with `done` of `total` when there are counts. `start` (the default) begins
 * the work when none is recorded, as a capture run by itself does; the drain passes false, since it only reports inside work,
 * and so does every tool a round tool runs.
 */
export function reportStep(canvasDir, slug, { text, done, total, at, start = true, session } = {}) {
  return step(canvasDir, slug, { text, done, total, at, start: start && process.env[IN_ROUND] !== "1", session });
}

function step(canvasDir, slug, { text, done, total, at, start, session }) {
  const now = nowIso(at);
  const next = stepOf({ text, done, total, at: now });
  if (!next) return false;
  const was = readAgent(canvasDir, slug);
  /* Work whose session is gone is over: a tool of the next session begins its own. */
  if (liveWork(was)) return writeAgent(canvasDir, slug, { ...was, step: next }, now);
  if (!start) return false;
  const owner = session === undefined ? agentSession() : session;
  return writeAgent(
    canvasDir,
    slug,
    { startedAt: after(now, was?.finishedAt ?? null), finishedAt: was?.finishedAt ?? null, step: next, ...(owner ? { session: owner } : {}) },
    now,
  );
}

/**
 * What a round tool's exit means for the work: exit 0 is its ready line (the round is finished); 3 is captured with notes still
 * to look at, then checked; 4 waits for the reviewer's go-ahead in the chat; anything else stopped, and the agent goes on to fix
 * it. Only exit 0 ends the work.
 */
export function endRun(canvasDir, slugs, code, { at } = {}) {
  for (const slug of slugs) {
    try {
      /* A round that handed over the comments sent during it (`workGoesOn`) has begun the next work itself. */
      if (code === 0) {
        if (!goesOn) finishWork(canvasDir, slug, { at });
        continue;
      }
      /* A round that stopped before passing captures again on its next run, so the comments sent meanwhile can still join it. */
      if (code !== 3) clearCapture(canvasDir, slug);
      /* Stopped to take in comments sent meanwhile: the work goes on with what it was doing. */
      if (code === JOIN_EXIT) continue;
      step(canvasDir, slug, { text: code === 3 ? CHECKING_STEP : code === 4 ? ASKED_STEP : STOPPED_STEP, at, start: false });
    } catch {
      /* Best effort: the tool's own exit is never changed. */
    }
  }
}

/** A round's exit when it stopped before its capture to take in comments sent since the work began (late-join.mjs). */
export const JOIN_EXIT = 6;

/** Set by a round whose last lines handed over comments sent during it and began the next work: its exit ends nothing. */
let goesOn = false;
export const workGoesOn = () => {
  goesOn = true;
};

/** The round's capture begins: from now on a comment sent meanwhile is taken right after the round, not in it. */
export function captureBegan(canvasDir, slug, { at } = {}) {
  const was = readAgent(canvasDir, slug);
  if (!liveWork(was)) return false;
  const now = nowIso(at);
  return writeAgent(canvasDir, slug, { ...was, captureAt: now }, now);
}

function clearCapture(canvasDir, slug) {
  const was = readAgent(canvasDir, slug);
  if (!was?.captureAt) return;
  const { captureAt: _gone, ...rest } = was;
  writeAgent(canvasDir, slug, rest, nowIso());
}

/** Whether this work's round has begun its capture. */
export const captureBegun = (state) => Boolean(state?.startedAt && isTime(state.captureAt) && Date.parse(state.captureAt) >= Date.parse(state.startedAt));

/**
 * The comments a Send carried while this work runs, not yet in it: unread, carried by a Hand Off after the work began and at or
 * before the Send marker still waiting (`marker`), none the work was already given (`taken.delivered`, written for this work), none
 * whose box waits on the reviewer or belongs to this work's questions (`batchIds`, `replyIds`). Pure.
 */
export function lateCandidates({ comments, state, taken, marker, batchIds = [], replyIds = [] }) {
  if (!state?.startedAt || !marker || !isTime(marker.at)) return [];
  const began = Date.parse(state.startedAt);
  const sent = Date.parse(marker.at);
  const delivered = taken?.work === state.startedAt && taken.delivered && typeof taken.delivered === "object" ? taken.delivered : {};
  return (Array.isArray(comments) ? comments : []).filter(
    (one) =>
      one &&
      !one.consumedAt &&
      isTime(one.handedOffAt) &&
      Date.parse(one.handedOffAt) > began &&
      Date.parse(one.handedOffAt) <= sent &&
      !batchIds.includes(one.id) &&
      !replyIds.includes(one.id) &&
      delivered[one.id] !== one.handedOffAt &&
      !asking(one),
  );
}

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};
/** The answers in notes' boxes waiting for a wait, by id (`reply-<id>.json`). */
export const replyIdsIn = (dir) => {
  try {
    return readdirSync(dir).flatMap((name) => /^reply-(c\d+)\.json$/.exec(name)?.[1] ?? []);
  } catch {
    return [];
  }
};

/**
 * The comments sent while this work runs, as the page tells them apart: `joined`, added to the round in progress (taken in at a
 * checkpoint, or waiting while its capture has not begun, so the next checkpoint takes them in), and `after`, taken right after
 * the round (sent once its capture began). Null when there are none.
 */
function lateOf(canvasDir, slug, state, comments, batchIds) {
  const dir = path.join(canvasDir, "rounds", slug);
  const taken = readJson(path.join(dir, "handoff-taken.json"));
  const marker = readJson(path.join(dir, "handoff.json"));
  const pending = lateCandidates({ comments, state, taken, marker, batchIds, replyIds: replyIdsIn(dir) }).length;
  const own = taken?.work === state.startedAt ? taken : null;
  const present = (ids) => (Array.isArray(ids) ? ids : []).filter((id) => comments.some((one) => one?.id === id)).length;
  const begun = captureBegun(state);
  const joined = present(own?.joined) + (begun ? 0 : pending);
  const after = present(own?.after) + (begun ? pending : 0);
  return joined + after > 0 ? { joined, after } : null;
}

/**
 * The one call a round tool makes as it starts: the work begins when none is recorded, with the tool's first step, and its exit
 * says how it ended (`endRun`). Never throws.
 */
export function reportRun({ canvasDir, slugs, step: first }) {
  const named = [...new Set((slugs ?? []).filter(slugOk))];
  const session = named.length > 0 ? agentSession() : null;
  for (const slug of named) {
    try {
      step(canvasDir, slug, { text: first, start: true, session });
    } catch {
      /* Best effort. */
    }
  }
  process.env[IN_ROUND] = "1";
  process.once("exit", (code) => endRun(canvasDir, named, code));
}

/** A wait's listening record and how long it stays fresh, as the waiter writes them (`listen` in wait-handoff.mjs). */
const LISTENING_RECORD = /^listening-(\d+)\.json$/;
const LISTENING_FRESH_MS = 5000;

/**
 * Whether a wait listens on this canvas now, so a Send reaches an agent at once: a listening record refreshed within the last
 * five seconds whose process runs. Reads only.
 */
export function listeningOn(canvasDir, slug) {
  if (!slugOk(slug)) return false;
  const dir = path.join(canvasDir, "rounds", slug);
  let names = [];
  try {
    names = readdirSync(dir);
  } catch {
    return false;
  }
  return names.some((name) => {
    const pid = Number(LISTENING_RECORD.exec(name)?.[1]);
    if (!Number.isSafeInteger(pid) || pid <= 1) return false;
    try {
      if (Date.now() - statSync(path.join(dir, name)).mtimeMs >= LISTENING_FRESH_MS) return false;
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return error?.code === "EPERM";
    }
  });
}

/**
 * What the canvas server answers the page: the state, whether it is work in progress, and how many comments a Send carried
 * since the work began that no tool has worked yet (`queued`), from the review file. Unknown or unreadable is not working.
 */
export function statusFor(canvasDir, slug, { now } = {}) {
  const state = slugOk(slug) ? readAgent(canvasDir, slug) : null;
  /* The session gone: the work is over for certain, though no round finished. The first read that finds it says when. */
  let ended = null;
  if (isWorking(state) && state.session && sessionState(state.session) === "gone") {
    ended = state.sessionEndedAt ?? nowIso(now);
    if (!state.sessionEndedAt) writeAgent(canvasDir, slug, { ...state, sessionEndedAt: ended }, nowIso(now));
  }
  const working = isWorking(state) && !ended;
  /* The batch of questions of this work (questions.mjs): open while working, left for later once the round ended. */
  const batch = state?.startedAt && !ended ? currentBatch(canvasDir, slug, state.startedAt) : null;
  let queued = 0;
  let late = null;
  if (working) {
    try {
      const file = JSON.parse(readFileSync(path.join(canvasDir, "comments", `${slug}.json`), "utf8"));
      const comments = Array.isArray(file?.comments) ? file.comments : [];
      const began = Date.parse(state.startedAt);
      /* An answer in a question's box is no queued comment: it is the batch's. */
      const asked = new Set(batch?.ids ?? []);
      queued = comments.filter(
        (one) => one && !one.consumedAt && !asked.has(one.id) && isTime(one.handedOffAt) && Date.parse(one.handedOffAt) > began,
      ).length;
      late = lateOf(canvasDir, slug, state, comments, [...asked]);
    } catch {
      queued = 0;
      late = null;
    }
  }
  return {
    working,
    /* A send can arrive now: a wait listens (or the agent works, which takes a send after its round). */
    listening: listeningOn(canvasDir, slug),
    startedAt: state?.startedAt ?? null,
    finishedAt: state?.finishedAt ?? null,
    step: working ? (state?.step ?? null) : null,
    queued,
    late,
    sessionEndedAt: ended,
    questions: batch?.current
      ? { ids: batch.ids, open: working ? batch.open : [], reminded: working ? batch.reminded : [], left: batch.left }
      : null,
  };
}
