/**
 * design-canvas: questions first. When the agent needs the reviewer's decision on comments a Send carried, it asks every question
 * in one batch, before it builds anything that depends on an answer; a round is one batch of work and one batch to approve.
 *
 * The batch is one small file per canvas beside the agent's state, in the folder git never sees:
 * `design-canvas/rounds/<slug>/questions.json`, written only by the tools.
 *
 *   {
 *     "startedAt":  "<ISO>",          the work the batch belongs to (`startedAt` in agent.json): another work, another batch
 *     "askedAt":    "<ISO>",
 *     "ids":        ["c3", "c7", "c9"], the comments whose boxes hold the batch's questions
 *     "remindedAt": "<ISO>" | null,   the agent asked once more (`drain.mjs --ask-again`), on the ones still open then
 *     "reminded":   ["c9"],
 *     "closedAt":   "<ISO>" | null,   the round ended; those still open then are left for later
 *     "left":       ["c9"]
 *   }
 *
 * Every question has a kind, on its record in the review file (`question.kind`; `questionKindProblem` in core/note-state.mjs):
 *
 *   waits        its answer changes this round's result; `blocks` says in one line what it holds. Asked on the canvas at once
 *                and in the chat in the same turn; while it is unanswered nothing is captured, marked worked or shown
 *                (`roundHoldLine`: round, explore round, capture, drain, pass). Only its answer releases it.
 *   with-result  it does not change the result: it is held from the reviewer's page until the round passes (`heldComments` in
 *                passed-state.mjs), so it goes out with the result beside the fixed comments, and it never holds the round.
 *
 * A question recorded before kinds existed has none and counts as it did then: open, holding only its own note.
 *
 * A question is open while its comment's box holds it with no answer (`asking` in core/note-state.mjs): the reviewer answers in the
 * box, or the agent records an answer given in the chat (`drain.mjs --chat-answer-file`). The batch is:
 *
 *   awaiting   current (same work), not closed, some open, not yet asked again: nothing of the batch is marked worked and no round
 *              runs; the waiter started meanwhile keeps the work going (the round is not over)
 *   reminded   asked once more: the agent finishes the rest of the batch and ends the round; the ones still open then are left
 *   closed     the round ended (`closeBatch`, called where the work ends)
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { asking, holdsRound } from "../core/note-state.mjs";
import { questionsFirstLines } from "../core/questions-first.mjs";

export const batchFile = (canvasDir, slug) => path.join(canvasDir, "rounds", slug, "questions.json");

const isTime = (value) => typeof value === "string" && !Number.isNaN(Date.parse(value));
const ids = (value) => (Array.isArray(value) ? value.filter((one) => typeof one === "string" && /^c\d+$/.test(one)) : []);

/** The batch as kept, or null when there is none or it cannot be read. */
export function readBatch(canvasDir, slug) {
  try {
    const record = JSON.parse(readFileSync(batchFile(canvasDir, slug), "utf8"));
    if (!record || typeof record !== "object" || !isTime(record.startedAt)) return null;
    return {
      startedAt: record.startedAt,
      askedAt: isTime(record.askedAt) ? record.askedAt : null,
      ids: ids(record.ids),
      remindedAt: isTime(record.remindedAt) ? record.remindedAt : null,
      reminded: ids(record.reminded),
      closedAt: isTime(record.closedAt) ? record.closedAt : null,
      left: ids(record.left),
    };
  } catch {
    return null;
  }
}

/** Writes the batch through a temporary name. False when it could not. */
export function writeBatch(canvasDir, slug, batch) {
  const file = batchFile(canvasDir, slug);
  const temporary = `${file}.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`;
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(temporary, `${JSON.stringify(batch, null, 2)}\n`);
    renameSync(temporary, file);
    return true;
  } catch {
    try {
      rmSync(temporary, { force: true });
    } catch {
      /* Nothing was written. */
    }
    return false;
  }
}

/** The review file's records, or [] when it cannot be read. */
export function recordsOf(canvasDir, slug) {
  try {
    const file = JSON.parse(readFileSync(path.join(canvasDir, "comments", `${slug}.json`), "utf8"));
    return Array.isArray(file?.comments) ? file.comments : [];
  } catch {
    return [];
  }
}

/**
 * Where the batch of the current work stands: `startedAt` is the current work's start (agent.json), so a batch of earlier work
 * never counts. `open` are the batch's questions still without an answer.
 */
export function batchState({ batch, startedAt, comments }) {
  if (!batch || !startedAt || batch.startedAt !== startedAt) return { current: false, ids: [], open: [], answered: [], reminded: [], left: [], withResult: [], holding: [], awaiting: false };
  const byId = new Map((comments ?? []).map((one) => [one.id, one]));
  /* A question that goes out with the result waits on nothing in this round: it is not open, and never left for later. */
  const withResult = (id) => byId.get(id)?.question?.kind === "with-result";
  const open = batch.ids.filter((id) => byId.has(id) && asking(byId.get(id)) && !withResult(id));
  const answered = batch.ids.filter((id) => !open.includes(id) && !(withResult(id) && asking(byId.get(id))));
  const outWithResult = batch.ids.filter((id) => byId.has(id) && withResult(id) && asking(byId.get(id)));
  const closed = Boolean(batch.closedAt);
  return {
    current: true,
    ids: batch.ids,
    open: closed ? [] : open,
    answered,
    reminded: closed ? [] : batch.reminded.filter((id) => open.includes(id)),
    left: closed ? batch.left.filter((id) => byId.has(id) && asking(byId.get(id)) && !withResult(id)) : [],
    withResult: outWithResult,
    /* Questions that change the result, still open: the round holds on them whatever else the batch says (`roundHoldLine`). */
    holding: batch.ids.filter((id) => byId.has(id) && holdsRound(byId.get(id))),
    awaiting: !closed && open.length > 0 && !batch.remindedAt,
    remindedAt: batch.remindedAt,
    closed,
  };
}

/** The current batch's state for a canvas, read from disk: the agent's state, the batch and the review file. */
export function currentBatch(canvasDir, slug, startedAt) {
  return batchState({ batch: readBatch(canvasDir, slug), startedAt, comments: recordsOf(canvasDir, slug) });
}

/** The ids as words: "c3", "c3 and c7", "c3, c7 and c9". */
const listed = (list) => (list.length <= 1 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`);

/**
 * The notes of a canvas whose question holds the round (`holdsRound` in core/note-state.mjs): asked as one that changes the
 * result and not answered yet. Read from the review file itself, not from the batch, so only the answer releases the hold: asking
 * again, a restarted waiter or a new Send leave it as it is.
 */
export function holdingIds(canvasDir, slug) {
  return recordsOf(canvasDir, slug).filter((one) => one && holdsRound(one)).map((one) => one.id);
}

/**
 * What holds a round, a capture, a drain or a pass while a question that changes the result waits for the reviewer's answer:
 * the one line that says so, or null when none waits. Nothing is captured, marked or shown until the answer comes, given on the
 * canvas or in the chat (`drain.mjs --from-chat`).
 */
export function roundHoldLine(canvasDir, slug) {
  const ids = holdingIds(canvasDir, slug);
  if (ids.length === 0) return null;
  const records = new Map(recordsOf(canvasDir, slug).map((one) => [one.id, one]));
  const blocks = ids.map((id) => `${id} (blocks: ${records.get(id)?.question?.blocks ?? "unstated"})`);
  return (
    `held: ${ids.length === 1 ? "a question waits" : `${ids.length} questions wait`} for the reviewer's answer and change${ids.length === 1 ? "s" : ""} ` +
    `the result, ${listed(blocks)}. Nothing is captured, marked worked or shown until the answer comes, on the canvas or in the chat ` +
    `(record a chat answer with drain.mjs --canvas ${slug} --ids <id> --from-chat "<what they answered>"); start the waiter again and wait`
  );
}

/** The one line that names the notes whose questions still wait for the reviewer's answer, or null when none does. */
export function waitingLine(state) {
  const lines = [];
  if (state?.awaiting && state.open.length > 0)
    lines.push(`still waiting for the reviewer's answer: ${listed(state.open)}, left unmarked and worked in a later round once the answer comes`);
  if (state?.withResult?.length > 0)
    lines.push(`${listed(state.withResult)}: the question goes out with this round's result, beside the fixed comments, and the note is worked once it is answered`);
  return lines.length > 0 ? lines.join("\n") : null;
}

/** The round ended: the batch closes, and the questions still open are left for later (still answerable, as a new send). */
export function closeBatch(canvasDir, slug, startedAt, { at = new Date().toISOString() } = {}) {
  const batch = readBatch(canvasDir, slug);
  if (!batch || batch.closedAt || batch.startedAt !== startedAt) return false;
  const comments = recordsOf(canvasDir, slug);
  const byId = new Map(comments.map((one) => [one.id, one]));
  const left = batch.ids.filter((id) => byId.has(id) && asking(byId.get(id)));
  return writeBatch(canvasDir, slug, { ...batch, closedAt: at, left });
}

/**
 * The lines the waiter adds to its prompt: after a Send, the questions-first rule; after an answer, where the batch stands. Null
 * when there is nothing to say.
 */
export function batchPromptLines({ canvas, send, state }) {
  const drain = `node <skill>/tool/drain.mjs --canvas ${canvas}`;
  if (state?.current && !state.closed) {
    if (state.holding?.length > 0)
      return (
        `Still waiting on ${listed(state.holding)}, which change${state.holding.length === 1 ? "s" : ""} the result: nothing is captured, ` +
        `marked or shown until answered. Start this waiter again in the background and wait; an answer given in the chat is recorded ` +
        `with ${drain} --ids <id> --from-chat "<what they answered>".`
      );
    if (state.open.length === 0) return "Every question of this batch is answered: work the whole batch, then end the round.";
    if (state.remindedAt) return `Still open after asking once more: ${listed(state.open)}. Finish every other comment and end the round; those stay open on their comments.`;
    return (
      `Still open in this batch: ${listed(state.open)}. Start this waiter again in the background and keep working the comments those ` +
      `questions do not touch. Only when nothing else is left, ask once more (${drain} --ask-again), then finish and end the round.`
    );
  }
  return send ? questionsFirstLines(canvas) : null;
}

/* ------------------------------------------------------------------ what the agent writes in a note's box */

/**
 * The longest question or answer that reads whole in a note's box at its width (468 pixels, about 60 characters a line) beside
 * the note, four options, the answer field and the actions, in a laptop window: about seven lines. A longer text is handed back
 * once, unwritten; it is written as it is only when sent again with `LONG_FLAG`.
 */
export const BOX_TEXT_MAX = 400;
/** The flag that writes a long question or answer as it is, on the second send. */
export const LONG_FLAG = "send-long";
/** The longest option that reads whole in its row (two lines); a longer one is handed back as a long text is. */
export const BOX_OPTION_MAX = 120;

/** A local address or a path on this machine: what the reviewer cannot open from the box. */
const LOCAL = /\b(?:localhost|127\.0\.0\.1|0\.0\.0\.0)\b|\[::1\]|(?:^|[\s("'`])(?:~|\.{1,2})?\/(?:[\w.@-]+\/)+[\w.@-]*|\b[A-Za-z]:\\|file:\/\//;
/** A file or code name: a file with its extension, or a call. */
const CODE = /\b[\w@-]+\.(?:tsx?|jsx?|mjs|cjs|css|scss|less|json|md|mdx|py|rb|go|rs|swift|kt|java|html|vue|svelte|ya?ml|sh)\b|\b[A-Za-z_$][\w$]*\(\)/;

/**
 * What stops a question or an answer from going into a note's box, as `{ refused, long }`: `refused`, the reasons it is never
 * written (a local address or a path, a file or code name); `long`, a line to hand the text back with when it, or one of its
 * options, is longer than the box shows whole (`BOX_TEXT_MAX`, `BOX_OPTION_MAX`) and `sendLong` is not given. Both empty: write
 * it. Any number of options is written: the box scrolls them with its actions pinned.
 */
export function boxTextProblems({ text, options = null, what = "question", sendLong = false }) {
  const refused = [];
  const words = String(text ?? "");
  const all = [words, ...(options ?? [])];
  if (all.some((one) => LOCAL.test(one))) refused.push(`the ${what} names a local address or a path, which the reviewer cannot open from the box: say what it shows instead`);
  if (all.some((one) => CODE.test(one))) refused.push(`the ${what} names a file or code (${all.map((one) => one.match(CODE)?.[0]).find(Boolean)}): say what the reviewer sees instead`);
  const length = words.trim().length;
  const longOption = (options ?? []).find((one) => one.trim().length > BOX_OPTION_MAX);
  const how = `Say it as briefly and naturally as to a person beside you; the reasoning and detail stay in your chat reply. To write it as it is, send it again with --${LONG_FLAG}`;
  const long = sendLong
    ? null
    : length > BOX_TEXT_MAX
      ? `the ${what} is ${length} characters, more than the ${BOX_TEXT_MAX} the box shows whole, so it was not written. ${how}`
      : longOption
        ? `an option is ${longOption.trim().length} characters, more than the ${BOX_OPTION_MAX} its row shows whole, so nothing was written. ${how}`
        : null;
  return { refused, long };
}
