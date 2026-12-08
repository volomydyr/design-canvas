/**
 * design-canvas core: where a reviewer's note stands, read from its record. Plain JavaScript and pure, so the page, the comments
 * route and the tools read one rule.
 *
 * A note moves through four states:
 *   written  the reviewer wrote it (or reopened it with new words) and has not pressed Hand Off since: `handedOffAt` is null.
 *            It is the reviewer's until Hand Off, so no tool names it, prints it or works it.
 *   sent     a Hand Off carried it (`handedOffAt` set) and the agent has not marked it worked.
 *   asked    sent, and the agent asked the reviewer a question in its box (`question`) that has no answer yet. Nothing was
 *            fixed, so it is neither the agent's to work nor the reviewer's to approve; the reviewer answers it on the canvas.
 *   worked   the agent marked it worked (`consumedAt`): the reviewer approves or reopens it.
 *
 * A record with no `handedOffAt` at all was written before Hand Off was recorded, and counts as handed off.
 */

/** A note, as against a like or a dislike. */
export const isNote = (comment) => !comment?.kind || comment.kind === "note";

/** Whether a Hand Off carried this record: null means not yet; a record from before this field counts as carried. */
export const handedOff = (comment) => comment?.handedOffAt !== null;

/**
 * The one rule for what a note's box offers the reviewer to answer, read by the box, its Send, the review row, the questions batch
 * and the hand-off: the agent's question while the note is not marked worked, else the options of the agent's answer once it is
 * worked or answered. `waiting`: the reviewer has not answered it yet. Null when the box offers nothing to answer. Only the
 * offered box's own answer counts: an earlier answer to another box (the options of an answer before a newer question) is never
 * read as this one's.
 */
export const offerOf = (comment) => {
  if (!isNote(comment) || comment?.removedAt) return null;
  if (comment?.question?.text && !comment.consumedAt) return { kind: "question", box: comment.question, waiting: !comment.question.reply };
  if (Array.isArray(comment?.answer?.options) && comment.answer.options.length > 0 && (comment.consumedAt || comment.answer.reply))
    return { kind: "answer", box: comment.answer, waiting: !comment.answer.reply };
  return null;
};

/** The reviewer's answer in the box that offers something to answer (`offerOf`), when there is one. */
export const replyOf = (comment) => offerOf(comment)?.box.reply ?? null;

/** Whether the agent's question in this note's box waits for the reviewer's answer. */
export const asking = (comment) => offerOf(comment)?.kind === "question" && offerOf(comment).waiting;

/** The kinds of the agent's question (`tool/questions.mjs`): the round waits for its answer, or it goes out with the result. */
export const QUESTION_KINDS = ["waits", "with-result"];
/** The longest line a waiting question's `blocks` holds: one line, in the reviewer's terms. */
export const BLOCKS_MAX = 160;

/**
 * Why a question's kind cannot be written, or null: a kind is one of `QUESTION_KINDS`, and a waiting question says in one line
 * what it holds (`blocks`). A missing kind is the caller's to refuse: the route keeps it optional for records written before.
 */
export function questionKindProblem(kind, blocks) {
  if (kind === undefined) return null;
  if (!QUESTION_KINDS.includes(kind)) return `a question's kind is "waits" or "with-result", not ${JSON.stringify(kind)}`;
  if (kind === "waits") {
    const line = typeof blocks === "string" ? blocks.trim() : "";
    if (!line) return 'a question that waits says in one line what it blocks ("blocks"): what its answer changes, in the reviewer\'s terms';
    if (/[\r\n]/.test(line) || line.length > BLOCKS_MAX) return `"blocks" is one line of at most ${BLOCKS_MAX} characters`;
  } else if (blocks !== undefined) return '"blocks" goes only with a question that waits';
  return null;
}

/** Whether the agent's question in this note's box holds the round until it is answered: a waiting one, not answered yet. */
export const holdsRound = (comment) => asking(comment) && comment.question?.kind === "waits";

/** Whether the agent's answer offers options the reviewer has not chosen from yet. */
export const choosing = (comment) => offerOf(comment)?.kind === "answer" && offerOf(comment).waiting;

/** Which Hand Off of a note this is: the time it carried it, or one name for a note from before Hand Off was recorded. */
const handOffOf = (comment) => (comment?.handedOffAt === undefined ? "before hand-offs were recorded" : comment.handedOffAt);

/**
 * Whether the agent already asked in this note's box during the Hand Off that carried it now (`askedFor`): one question per Hand
 * Off of a note. Reopened and handed off again, a note can be asked about once more; editing it keeps the same Hand Off.
 */
export const askedThisHandOff = (comment) => comment?.askedFor !== undefined && comment.askedFor !== null && comment.askedFor === handOffOf(comment);

/** The value `askedFor` takes when the agent asks: the Hand Off the note is in now. */
export const handOffKey = handOffOf;

/** The state of a note (see above); a like or dislike is "sent" once carried and "written" before. */
export function noteState(comment) {
  if (!handedOff(comment)) return "written";
  if (comment.consumedAt) return "worked";
  if (asking(comment)) return "asked";
  return "sent";
}

/** The records a Hand Off carried, in their order. */
export const carried = (comments) => (comments ?? []).filter(handedOff);

/** How many open records (not worked) the reviewer has not handed off yet. */
export const heldBackCount = (comments) => (comments ?? []).filter((one) => !one.consumedAt && !handedOff(one)).length;

/** The line a tool prints in place of the records the reviewer has not handed off: a count, no words and no ids. */
export const heldBackLine = (count) =>
  count === 0
    ? null
    : `${count} more ${count === 1 ? "note" : "notes"} the reviewer has not handed off yet (theirs until they press Send to Claude)`;

/* The options an answer or a question may offer. No upper limit: a note's box scrolls its options with the actions pinned, so any number is written (ten names for a button). */
export const MAX_OPTIONS = Infinity;

/**
 * When the reviewer wrote a record's current words: when it was reopened with new words (its last earlier round's time), else
 * when it was first written. An edit before Hand Off keeps its place.
 */
export const writtenAt = (comment) => {
  const rounds = Array.isArray(comment?.history) ? comment.history : [];
  const last = rounds.length > 0 ? rounds[rounds.length - 1]?.at : null;
  return typeof last === "string" && last ? last : (comment?.createdAt ?? "");
};

/** Records in the order the reviewer wrote them, oldest first (`writtenAt`); records written at the same time keep their order. */
export const byWritten = (comments) =>
  (comments ?? [])
    .map((comment, index) => ({ comment, index, at: writtenAt(comment) }))
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.index - b.index))
    .map((one) => one.comment);

/** A position in words: 1st, 2nd, 3rd, 4th, 11th, 21st. */
export const ordinal = (n) => {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th";
  return `${n}${suffix}`;
};

/** A record's written time, plainly and the same on every machine: "2026-11-18 10:02 UTC". */
export const plainTime = (at) => {
  const time = new Date(at);
  return Number.isNaN(time.getTime()) ? "time unknown" : `${time.toISOString().slice(0, 16).replace("T", " ")} UTC`;
};
