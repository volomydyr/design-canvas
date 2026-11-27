/**
 * design-canvas — comment integrity: a frame leaves the declaration, and what was pinned to it goes somewhere or the run
 * stops.
 *
 * A comment is pinned to a frame, and a frame that is removed or promoted takes its pins' only place to be seen with it: the
 * canvas draws no pin without a picture and the review bar cannot walk to one.
 *
 * The rule, in two lines:
 *   1. A note keeps its frame until the reviewer approves it. A frame that is no longer declared while a note sits on it, read
 *      or not, worked or not, refuses the run, naming the frame and the comment ids: approving a note on the canvas is the only
 *      thing that deletes it, and a note with no frame has no pin to approve. Moved onto another frame, a pin would sit over
 *      parts of a picture the reviewer never commented on, so the frame stays until its notes are approved.
 *      Two exceptions. A panel removed from the map on request (`explore-map.mjs --remove`), or one exploration frame
 *      (`explore-map.mjs --remove-frame`), takes the notes that run listed with it. A retired exploration
 *      (`explore-map.mjs --retire`) hands over each worked note whose fix is shown on one of the canvas's own screens
 *      (`shownOn`): its exploration frame can never be photographed again, so it moves to the first of those frames still
 *      declared, whose picture shows the fix, and is approved there. A note no declared frame shows the
 *      fix of is refused, as above.
 *   2. `successors: { "old-id": "new-id" }` is for a renamed frame, the same screen under another id: its notes follow it and
 *      keep their rectangle, words and thread. `null` says the same as no entry.
 *
 * Verdicts are not notes. A like or a dislike belongs to the option it judged and is spent with it (trap 25), and this
 * module leaves it alone.
 *
 * This file is pure: it plans, and says what it found. `capture.mjs` applies a plan (it already owns the comments file
 * and its history), the oracle and the preflight only read one.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { handedOff } from "../core/note-state.mjs";
import { cleanupItemOf, systemSetOf } from "../core/system-id.mjs";

/** A live note: anything that is not a verdict. Absent `kind` is a note, as it has always been. */
const isNote = (comment) => !comment.kind || comment.kind === "note";

/** The route and the pinned state out of a declared screen's address, the way the comment records them. */
export function routeAndState(url) {
  if (!url) return { route: undefined, state: null };
  try {
    const parsed = new URL(url, "http://x");
    const state = parsed.searchParams.get("canvas");
    parsed.searchParams.delete("canvas");
    return { route: `${parsed.pathname}${parsed.search}`, state };
  } catch {
    return { route: url, state: null };
  }
}

/**
 * What to do with the comments of the frames that left.
 *
 * `declared` maps a frame id to what is known of it (`{ flowId, label, url }`); every frame the canvas declares is in it,
 * explanation frames included. `successors` is the declaration's record, or nothing. `removed` and `handedOver` are tests on a
 * frame id and a comment id (`removedQuestions` and `handedOverNotes` in explore-map.mjs), or null.
 */
export function planPins({ comments, declared, successors, removed = null, handedOver = null }) {
  const table = successors ?? {};
  const moves = [];
  const released = [];
  /* Notes on a removed question or frame that a Hand Off sent to the agent: they stay in the file for the reviewer. */
  const held = [];
  const verdicts = [];
  const refused = new Map();
  const problems = [];
  const reported = new Set();

  /** Where a missing frame's comments end up: a declared frame, `null` (released), or undefined (nowhere). */
  const resolve = (frame) => {
    const seen = new Set();
    let at = frame;
    while (!declared.has(at)) {
      if (seen.has(at)) {
        if (!reported.has(frame)) problems.push(`successors: "${frame}" leads round in a circle (${[...seen].join(" → ")} → ${at})`);
        reported.add(frame);
        return undefined;
      }
      seen.add(at);
      if (!Object.prototype.hasOwnProperty.call(table, at)) return at === frame ? undefined : { dead: at };
      const next = table[at];
      if (next === null) return null;
      if (typeof next !== "string" || !next) {
        if (!reported.has(frame)) problems.push(`successors: "${at}" must name a frame or be null`);
        reported.add(frame);
        return undefined;
      }
      at = next;
    }
    return at;
  };

  for (const comment of comments ?? []) {
    /* A component's comment belongs to the Design System tab, which no declaration lists; a Cleanup item's, to the Cleanup tab,
       which keeps the item's card while a note on it waits (the audit keeps it fixed; the viewer draws one from the note's own
       record when the item left before that), so the reviewer can always approve it there. */
    if (declared.has(comment.screenId) || systemSetOf(comment.screenId) || cleanupItemOf(comment.screenId) !== null) continue;
    if (!isNote(comment)) {
      verdicts.push({ id: comment.id, from: comment.screenId });
      continue;
    }
    const state = comment.consumedAt ? "answered" : "unread";
    /* Worked by removing its own frame (`drain.mjs --removed`): closed with its frame, nothing to move. */
    if (comment.removedAt && comment.consumedAt) continue;
    /* A question taken out with --remove, or a frame with --remove-frame (`removedQuestions` in explore-map.mjs): the notes
       that run listed leave with it. */
    if (removed?.(comment.screenId, comment.id)) {
      /* Only a note no Hand Off carried leaves with its question or frame; a sent one waits for the reviewer's approval, or for
         drain.mjs --removed when the reviewer asked for that screen to go. */
      if (handedOff(comment)) held.push({ id: comment.id, from: comment.screenId, state });
      else released.push({ id: comment.id, from: comment.screenId, words: comment.note ?? "" });
      continue;
    }
    /* A worked note a retired exploration handed over goes to the first declared frame that shows its fix. */
    const shown = comment.consumedAt && handedOver?.(comment.screenId, comment.id) ? (comment.shownOn ?? []).find((frame) => declared.has(frame)) : undefined;
    if (shown) {
      moves.push({ id: comment.id, from: comment.screenId, to: shown, state });
      continue;
    }
    const target = resolve(comment.screenId);
    if (typeof target === "string") {
      moves.push({ id: comment.id, from: comment.screenId, to: target, state });
    } else {
      /* Nowhere to go, or a chain ending at a frame that is gone too: the frame stays until the reviewer approves its notes. */
      const entry = refused.get(comment.screenId) ?? { frame: comment.screenId, unread: [], answered: [], released: false, dead: null };
      entry[state === "unread" ? "unread" : "answered"].push(comment.id);
      if (target === null) entry.released = true;
      if (target && typeof target === "object") {
        entry.dead = target.dead;
        if (!reported.has(comment.screenId)) problems.push(`successors: "${comment.screenId}" leads to "${target.dead}", which is not a declared frame and has no successor of its own`);
        reported.add(comment.screenId);
      }
      refused.set(comment.screenId, entry);
    }
  }
  return { moves, released, held, verdicts, refused: [...refused.values()], problems };
}

/** The record of the sent notes the last capture kept though their screens were removed (`plan.held`), one per canvas. */
export const keptRecordFile = (canvasDir, slug) => path.join(canvasDir, "rounds", `kept-comments-${slug}.json`);

/** Written by every capture: the held notes, or nothing (the record goes) when there are none. */
export function recordKept(canvasDir, slug, plan) {
  const file = keptRecordFile(canvasDir, slug);
  const held = plan?.held ?? [];
  if (held.length === 0) return rmSync(file, { force: true });
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ held }, null, 2)}\n`);
}

/** The one closing line for a round: how many sent notes stayed though their screens were removed, and how to close one. Or null. */
export function keptLine(canvasDir, slug) {
  let held = [];
  try {
    held = JSON.parse(readFileSync(keptRecordFile(canvasDir, slug), "utf8")).held ?? [];
  } catch {
    return null;
  }
  if (held.length === 0) return null;
  const ids = held.map((one) => one.id);
  return (
    `${ids.length} sent comment(s) stayed in the file though their screens were removed (${ids.join(", ")}): the reviewer approves, ` +
    `dismisses or deletes them on the canvas; one the reviewer asked to remove is closed with drain.mjs --canvas ${slug} --ids <id> --removed`
  );
}

/** From a capture's output, the lines a round repeats at its end: notes that left with a removed question, and sent notes kept. */
export function closingNoteLines(outputs) {
  const lines = outputs.flatMap((output) => String(output ?? "").split("\n")).map((line) => line.trim());
  return {
    released: [...new Set(lines.filter((line) => /leave with a question the map no longer has, so tell the reviewer/.test(line)))],
    kept: [...new Set(lines.filter((line) => /^kept c\d+ on .*: a Hand Off sent it to the agent/.test(line)))],
  };
}

/** One sentence per refused frame, and one per bad successor entry: the frame, the ids, and nothing else. */
export function refusalFailures(plan) {
  const lines = [];
  for (const one of plan.refused) {
    const parts = [];
    if (one.unread.length > 0) parts.push(`unread: ${one.unread.join(", ")}`);
    if (one.answered.length > 0) parts.push(`answered, waiting for the reviewer's Approve: ${one.answered.join(", ")}`);
    lines.push(
      `frame "${one.frame}" is no longer declared and still carries ${one.unread.length + one.answered.length} comment(s) (${parts.join("; ")})` +
        `. A note leaves only when the reviewer approves it on the canvas, so the frame stays declared until then`,
    );
  }
  lines.push(...plan.problems);
  return lines;
}

/**
 * The two ways out, once, for whoever is reading a refusal. Empty when nothing is refused. `nothingMoved` adds the sentence a
 * run that stopped before touching anything owes (the capture and the preflight); the oracle, which reads a finished state, omits it.
 */
export function remedyLine(plan, { nothingMoved = true, mapped = false } = {}) {
  if (plan.refused.length === 0) return "";
  /* explore-map.mjs --remove-frame applies only to a canvas with a question map. */
  const first = mapped ? "an exploration frame: explore-map.mjs --remove-frame <frame> first, while it is declared" : "once the frame is out of the declaration";
  return (
    "Keep the frame declared: work its unread comments (drain.mjs --list, then --ids ... --shown-on ...) and wait for the reviewer to\n" +
    "  approve them on the canvas; then it can go. Two exceptions, and which one applies is what the frame became:\n" +
    "  - removed on the reviewer's word (a note asked for it): mark that note with drain.mjs --ids <its id> --removed, which closes it\n" +
    `    with its screen (${first}; a frame the explorer made is taken out by that same command, recorded so the next snap leaves\n` +
    "    it out), and say in the chat which screen was taken out;\n" +
    "  - renamed, the same screen under a new id: name its new id, which moves its notes there:\n" +
    `    successors: { ${plan.refused.map((one) => `"${one.frame}": "<its new id>"`).join(", ")} }\n` +
    `  ${nothingMoved ? "Nothing was captured, swept or moved." : ""}`.trimEnd()
  );
}

/** Failures plus the remedy, as the lines a run prints. */
export function refusalLines(plan, { mapped = false } = {}) {
  return [...refusalFailures(plan), ...(plan.refused.length > 0 ? [remedyLine(plan, { mapped })] : [])];
}

/**
 * The comments, after their frames have moved: every move applied, nothing else touched. The region, the words, the thread,
 * `consumedAt` and `stale` stay exactly as they were; what is denormalised from the screen (its group, label, route and
 * state) follows the successor, and `movedFrom` records where the pin sat, so a reader of the file can find the round it
 * belonged to.
 */
export function applyMoves(comments, moves, declared, hashOf = () => undefined) {
  const by = new Map(moves.map((move) => [move.id, move]));
  return comments.map((comment) => {
    const move = by.get(comment.id);
    if (!move) return comment;
    const target = declared.get(move.to) ?? {};
    const { route, state } = routeAndState(target.url);
    const { shotHash: drawnOn, ...rest } = comment;
    void drawnOn;
    /* `shotHash` says which picture the outline was drawn on, and it was drawn on the old frame's, which can never equal
       the successor's: kept, it would mark the comment stale on every recapture of the successor, changed or not. The
       successor's own current hash (when it has a picture) is what "stale" should be measured against from now on. */
    const hash = hashOf(move.to);
    return {
      ...rest,
      ...(typeof hash === "string" ? { shotHash: hash } : {}),
      screenId: move.to,
      ...(target.flowId ? { flowId: target.flowId } : {}),
      ...(target.label ? { label: target.label } : {}),
      ...(route !== undefined ? { route, state } : {}),
      movedFrom: comment.movedFrom ?? move.from,
      /* The address of the frame it was written on, so a later check can tell a rename (the same page) from another screen. */
      ...(comment.movedFrom ? {} : comment.route ? { movedFromRoute: comment.route } : {}),
    };
  });
}

/**
 * Which comments go stale in a capture: only those on a screen this run photographed (`rephotographed`), measured against the
 * hash of the picture they were drawn or reopened on. A kept picture is the one the comment last saw, so a comment on a frame
 * the run did not photograph is never marked, whatever its hash. Without a recorded hash (an older comment, or a verdict) a
 * fresh photograph is enough. A comment moved this run onto a frame with no picture yet has nothing to compare and is left alone.
 * Returns the comments (changed ones are new objects) and how many were marked.
 */
export function markStale(comments, { byScreen, rephotographed, moved = new Set() }) {
  let flagged = 0;
  const marked = comments.map((comment) => {
    const shot = byScreen.get(comment.screenId);
    if (!shot || !rephotographed.has(comment.screenId)) return comment;
    if (moved.has(comment.id) && !comment.shotHash) return comment;
    if (comment.shotHash && comment.shotHash === shot.hash) return comment;
    flagged += 1;
    return { ...comment, stale: true };
  });
  return { comments: marked, flagged };
}

/** What the plan says, in one line, for a run's output. Empty when there is nothing to say. */
export function planSummary(plan) {
  const parts = [];
  if (plan.moves.length > 0) {
    const frames = [...new Set(plan.moves.map((move) => `${move.from} → ${move.to}`))];
    parts.push(`${plan.moves.length} comment(s) follow their frame (${frames.join("; ")}): ${plan.moves.map((move) => move.id).join(", ")}`);
  }
  if (plan.released.length > 0)
    parts.push(
      `${plan.released.length} comment(s) leave with a question the map no longer has, so tell the reviewer what happened to each: ` +
        plan.released.map((one) => `${one.id} on ${one.from} ("${one.words}")`).join(", "),
    );
  for (const one of plan.held ?? [])
    parts.push(
      `kept ${one.id} on ${one.from}: a Hand Off sent it to the agent and the reviewer has not approved, dismissed or deleted it, so it ` +
        `stays in the file though its screen was removed. When the reviewer asked for that screen to go, close it with ` +
        `drain.mjs --ids ${one.id} --removed`,
    );
  return parts.join("\n");
}

/**
 * This canvas's review file (`comments/<slug>.json`), or null when there is none yet. A file that is gone while the history keeps
 * a copy of its last version (`comments/.history/<slug>.json`) is a review that was deleted, not one never written: its path is
 * returned all the same, so a reader goes on to `readCommentFile`, which refuses it (`integrityProblem`).
 */
export function commentsFileFor(canvasDir, slug) {
  const file = path.join(canvasDir, "comments", `${slug}.json`);
  return existsSync(file) || existsSync(path.join(canvasDir, "comments", ".history", `${slug}.json`)) ? file : null;
}

/** The declared frames as the planner wants them, from a dump or from the served declaration's `screens`. */
export function declaredFrames(screens) {
  return new Map((screens ?? []).map((screen) => [screen.id, { flowId: screen.flowId, label: screen.label, url: screen.url }]));
}

/**
 * `--shown-on c5:frame-a+frame-b,c6:frame-c` as `{ c5: ["frame-a", "frame-b"], c6: ["frame-c"] }`. Null for nothing given.
 */
export function parseShownOn(value) {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  const out = {};
  for (const pair of String(value).split(",")) {
    const [id, frames = ""] = pair.split(":").map((part) => part.trim());
    if (!id) continue;
    out[id] = frames.split("+").map((one) => one.trim()).filter(Boolean);
  }
  return out;
}

/**
 * A note is worked where its fix can be seen. A fix that lives in a hover, an open menu or a later step is invisible on the
 * frame the note was drawn on, recaptured at rest, so the reviewer reads it as ignored. So marking a note worked names the
 * frames whose pictures show the fix, and each one must have been photographed after the note was written; the note's own
 * frame counts only when its picture changed since (its hash differs from the one the note was drawn on). `shots` is the
 * canvas's manifest list. Returns one sentence per problem, empty when the frames hold.
 */
export function shownOnProblems(comment, frames, shots) {
  if (!frames || frames.length === 0)
    return [
      `${comment.id}: name the frames that show its fix with --shown-on ${comment.id}:<frame>, a hover, open menu or later step frame ` +
        `when the fix lives there, so the reviewer can see it`,
    ];
  const byId = new Map((shots ?? []).map((shot) => [shot.screenId, shot]));
  const made = Date.parse(comment.createdAt ?? "") || 0;
  const problems = [];
  for (const frame of frames) {
    const shot = byId.get(frame);
    if (!shot) problems.push(`${comment.id}: ${frame} has no picture on this canvas; declare and capture the frame that shows the fix`);
    else if ((Date.parse(shot.capturedAt ?? "") || 0) <= made)
      problems.push(`${comment.id}: ${frame} was photographed before the note was written, so it cannot show the fix; recapture it`);
    else if (frame === comment.screenId && comment.shotHash && shot.hash === comment.shotHash)
      problems.push(`${comment.id}: ${frame} looks exactly as it did when the note was drawn, so the fix is not in its picture; name the frame that shows it`);
  }
  return problems;
}

/**
 * A note on the Design System or Cleanup tab has no frame, so `--shown-on` cannot name one. A note on a part (`system:<set>`) is
 * seen in that part's own pictures on the Design System tab: it counts as worked once they were retaken after the note was
 * written (`takenAt(set)`, the time of the set's newest picture, or null when it has none). A note on a Cleanup item
 * (`cleanup:<id>`) is seen in the item leaving the tab once applied, which the audit decides, so it needs nothing more. Returns
 * null for any other note (it is worked through `shownOnProblems`), else one sentence per problem.
 */
export function offFrameProblems(comment, { takenAt }) {
  if (cleanupItemOf(comment.screenId) !== null) return [];
  const set = systemSetOf(comment.screenId);
  if (set === null) return null;
  const made = Date.parse(comment.createdAt ?? "") || 0;
  const taken = takenAt(set);
  if (taken !== null && taken > made) return [];
  const plain = /^[A-Za-z0-9_-]+$/.test(set) ? set : "<set id>";
  return [
    `${comment.id}: the pictures of ${plain} on the Design System tab were taken before the note was written, so they cannot show the fix; ` +
      `retake them: node <skill>/tool/system-capture.mjs --only ${plain}`,
  ];
}

const squash = (text) => String(text ?? "").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Only a question gets an answer. A note that asks for a change, reports a problem or shares an idea is worked and drained
 * without one. So an answer quotes the question it answers, word for word from the note or from one of its earlier rounds: words
 * that hold a sentence ending in "?" (more words may follow it), or that ask the reader to explain ("Please explain why the total
 * sits above the fees", "Could you tell me where this label comes from", or "explain" on its own or as the last word). A
 * sentence that asks for an explanation to be added to the screen ("Add an explanation of the fee under the total") is a change
 * request. A "?" inside an address ("/trips?tab=open") is not a question mark.
 */
const ASKS_TO_EXPLAIN = new RegExp(
  [
    String.raw`\bplease explain\b`,
    String.raw`\b(can|could) you (please )?explain\b`,
    String.raw`\bexplain (to me|why|how|what|where|whether)\b`,
    String.raw`\b(need|want) (some |an )?explanation\b`,
    String.raw`\btell me (why|how|what|where|whether)\b`,
    /* "explain" alone, or as the last word: an imperative ask. */
    String.raw`(^|[\s.,;:!?])explain( (it|this|that|please|pls))?[\s.!]*$`,
  ].join("|"),
);
const QUESTION_MARK = /\?(?=$|[\s"'”’)\].!,])/;
/** Whether these words ask something: a sentence ending in "?", or an ask to explain. */
export function asksSomething(text) {
  const words = squash(text);
  return words.length > 0 && (QUESTION_MARK.test(words) || ASKS_TO_EXPLAIN.test(words));
}

/**
 * The first sentence of these words that asks something, as written, or null. A bare "explain" keeps the sentence before it,
 * which says what is to be explained.
 */
function firstQuestion(text) {
  const sentences = String(text ?? "")
    .split(/(?<=[.!?])\s+|\r?\n+/)
    .map((one) => one.trim())
    .filter(Boolean);
  const at = sentences.findIndex(asksSomething);
  if (at === -1) return null;
  const bare = /^(please )?explain( (it|this|that|please|pls))?[.!]*$/i.test(sentences[at]);
  return bare && at > 0 ? `${sentences[at - 1]} ${sentences[at]}` : sentences[at];
}

/**
 * Where a quoted question was asked: null for the note's current words, else the number of the earlier round (1 is the oldest,
 * as the canvas labels them) whose words hold it, the newest unanswered one first, then the newest answered one. Undefined when
 * no round holds it.
 */
export function questionRound(comment, question) {
  const quoted = squash(question);
  if (!quoted) return undefined;
  /* The current round's words: the note, and what the reviewer wrote in its box answering the agent (their own words too). */
  const current = [comment.note, comment.answer?.reply?.text, comment.question?.reply?.text].filter((one) => typeof one === "string");
  if (current.some((one) => squash(one).includes(quoted))) return null;
  const rounds = (comment.history ?? []).map((round, at) => ({ round, n: at + 1 })).reverse();
  const holding = rounds.filter(({ round }) => squash(round.note).includes(quoted));
  return (holding.find(({ round }) => !round.answer) ?? holding[0])?.n;
}

/**
 * The earlier rounds of a reopened note whose words asked something and got no answer, oldest first, each with the question to
 * quote. A note with one is not marked worked until each is answered (`drain.mjs --question-file --answer-file`), since its
 * answer is drawn under that round. A round that asked for a change has no question, and one that was answered has its answer.
 */
export function unansweredQuestions(comment) {
  const earlier = (comment.history ?? []).flatMap((round, at) => {
    if (round.answer) return [];
    const question = firstQuestion(round.note);
    return question ? [{ round: at + 1, question }] : [];
  });
  /* The current words too: a question the reviewer asks now is answered before the note is marked worked. */
  const now = comment.answer ? null : firstQuestion(comment.note);
  return now ? [...earlier, { round: (comment.history ?? []).length + 1, question: now }] : earlier;
}

/**
 * One sentence per earlier round still waiting on an answer, quoting its question, and the command that answers it. `drain` is
 * the path the command names, `canvas` the slug.
 */
export function unansweredLines(comment, { drain, canvas }) {
  const waiting = unansweredQuestions(comment);
  if (waiting.length === 0) return [];
  return [
    ...waiting.map(
      ({ round, question }) =>
        `${comment.id}: round ${round} asked "${question}" and has no answer, so the note cannot be marked worked until it is answered`,
    ),
    `  answer each, the question quoted word for word in one file and the answer in another: ` +
      `node ${drain} --canvas ${canvas} --ids ${comment.id} --question-file <question.txt> --answer-file <answer.txt>`,
  ];
}

/** Returns one sentence per problem, empty when the answer may be written. */
export function answerProblems(comment, question) {
  const problems = [];
  const quoted = squash(question);
  if (!quoted)
    problems.push(
      `${comment.id}: an answer quotes the question it answers (--question-file, the sentence word for word from the note); a note that asks for a change, reports a problem or shares an idea has no question to answer, so drain it without --answer`,
    );
  else if (!asksSomething(quoted))
    problems.push(`${comment.id}: the quoted sentence neither ends in "?" nor asks for an explanation, and holds no sentence that does, so it is not a question`);
  else {
    const round = questionRound(comment, quoted);
    if (round === undefined) problems.push(`${comment.id}: the quoted question is not in the note word for word, in its current words or an earlier round`);
    else if (round !== null && comment.history[round - 1].answer)
      problems.push(`${comment.id}: round ${round} already has an answer; a question asked again is answered from the round that asks it now`);
  }
  return problems;
}
