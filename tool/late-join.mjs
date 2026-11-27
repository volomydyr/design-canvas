/**
 * design-canvas: comments sent while the agent works reach the work they were sent into.
 *
 * The waiter takes one Send and wakes the agent; no waiter listens while it works. A Send pressed then is saved and its marker
 * (`rounds/<slug>/handoff.json`) waits. The tools the agent always passes through look at it at fixed checkpoints:
 *
 *   join      the drain (every run the agent makes) and the round tool (as it starts, and just before its capture), while the
 *             round's capture has not begun: the comments are printed under "N more comment(s) were sent since you started: work
 *             them in this round.", and are this round's from then on. The round tool then stops before photographing anything
 *             (`JOIN_EXIT`), so the agent works them and runs it again with them in --only and --drain.
 *   after     once the capture began: the round's own last lines when it passes, and the drain run that closes a round that
 *             captured with notes still to look at, print them under "N comment(s) arrived during this round: work them now.".
 *             A round that passes begins the next work with them, as a waiter would.
 *
 * Either way the prompt is the waiter's own (`buildPrompt`: the core's `handoffPrompt` from the signed review file and the
 * declaration, only the comments that came late), never text a page sent, and the marker is taken as a waiter takes it (renamed
 * to a claim, `take`), so the next waiter never prints them a second time. `handoff-taken.json` keeps the session it named, and
 * records the work (`work`), what it was given (`delivered`), and which came late: `joined` or `after`, which the canvas server
 * counts for the page (`statusFor`, `late`). Only live work takes anything: a session that ended counts as no work, and a Send
 * then waits for the next waiter, as before.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { agentSession, captureBegun, finishWork, lateCandidates, liveWork, readAgent, replyIdsIn, startWork, workGoesOn } from "./agent-status.mjs";
import { currentBatch } from "./questions.mjs";
import { buildPrompt, handoffFiles, ownerOf, readMarker, take, writeTaken } from "./wait-handoff.mjs";
import { readFileSync } from "node:fs";

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

/** The first line above the prompt, by how the comments came. */
export const lateHead = (count, mode) =>
  mode === "after" ? `${count} comment(s) arrived during this round: work them now.` : `${count} more comment(s) were sent since you started: work them in this round.`;

/**
 * One checkpoint. `mode`: "join" adds the late comments to the round in progress, "after" hands them over right after it; omitted,
 * it is "after" once this work's capture began and "join" before. `fresh` (a round that passed): the next work begins with them.
 * Returns `{ ids, mode, text }` when it took any, `{ error }` when their prompt cannot be built (the marker is left for the next
 * waiter), or null when there is nothing to take.
 */
export async function lateCheckpoint({ canvasDir, slug, mode = null, fresh = false }) {
  const state = readAgent(canvasDir, slug);
  if (!liveWork(state)) return null;
  const files = handoffFiles(canvasDir, slug);
  const marker = readMarker(files.waiting);
  if (!marker) return null;
  const taken = readJson(files.taken);
  const batchIds = currentBatch(canvasDir, slug, state.startedAt)?.ids ?? [];
  const pick = (comments) => lateCandidates({ comments, state, taken, marker, batchIds, replyIds: replyIdsIn(files.dir) });
  const built = await buildPrompt(canvasDir, slug, { pick });
  if (built.error) return { error: built.error };
  if (built.empty) return null;
  const how = mode ?? (captureBegun(state) ? "after" : "join");
  const own = taken?.work === state.startedAt ? taken : null;
  /* The session the work belongs to stays named, so a Send pressed now still counts as being worked. */
  const owner =
    typeof taken?.session === "number" && typeof taken?.sessionStart === "string"
      ? { session: taken.session, sessionStart: taken.sessionStart }
      : ownerOf(agentSession()?.pid ?? null);
  const ids = built.waiting.map((one) => one.id);
  const list = (key) => [...new Set([...(Array.isArray(own?.[key]) ? own[key] : []), ...((how === "join" ? "joined" : "after") === key ? ids : [])])];
  const delivered = { ...(own?.delivered ?? {}), ...Object.fromEntries(built.waiting.map((one) => [one.id, one.handedOffAt ?? null])) };
  const got = take(files, owner, { work: state.startedAt, delivered, joined: list("joined"), after: list("after") });
  if (!got) return null;
  if (fresh) {
    /* The round is over and the next work begins with these comments, as a waiter's take begins it. */
    finishWork(canvasDir, slug);
    startWork(canvasDir, slug, { fresh: true });
    workGoesOn();
    const work = readAgent(canvasDir, slug)?.startedAt ?? null;
    try {
      writeTaken(files, { at: got.at, ...(owner ?? {}), work, delivered: Object.fromEntries(built.waiting.map((one) => [one.id, one.handedOffAt ?? null])) });
    } catch {
      /* Best effort: the comments were taken either way. */
    }
  }
  return { ids, mode: how, text: `${lateHead(ids.length, how)}\n\n${built.text}` };
}
