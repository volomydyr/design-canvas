/**
 * design-canvas: the drain's commands for questions first (questions.mjs), kept apart from the drain's own flow.
 *
 *   --ask-batch <file>          every question of this Send in one call: a JSON list of { "id": "c3", "question": "...",
 *                               "options": ["...", "..."] } (options optional, any number). All are checked before any is asked.
 *   --questions                 where the batch stands: answered, open, asked again, left for later
 *   --questions --chat          the open questions with their options, as one message to paste in the chat
 *   --ask-again                 once, on the questions still open: the reviewer sees "Your agent asked again" in those boxes; then
 *                               finish the rest of the batch and end the round
 *   --ids cN --chat-answer-file <a> [--pick <n>]
 *   --ids cN --from-chat "<what they answered, in your words>" [--pick <n>]
 *                               an answer the reviewer gave in the chat to a question still waiting in the note's box, recorded
 *                               there as theirs and marked as recorded from the chat (the words, four at least, or the option
 *                               picked), so the box shows it, the batch counts it and the note is worked as any answered one
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";

import { askedThisHandOff, asking, isNote, MAX_OPTIONS } from "../core/note-state.mjs";
import { readAgent } from "./agent-status.mjs";
import { boxTextProblems, currentBatch, LONG_FLAG, readBatch, writeBatch } from "./questions.mjs";

/** The flags this module answers. */
export const QUESTION_FLAGS = ["ask-batch", "ask-again", "questions", "chat-answer-file", "from-chat"];

const nowIso = () => new Date().toISOString();

/** Why a note cannot be asked about now, or null. */
function cannotAsk(target, id) {
  if (!target) return `${id}: not in the file`;
  if (!isNote(target)) return `${id} is a like or a dislike: a question goes in a note's box`;
  if (target.consumedAt) return `${id} is already marked worked`;
  if (target.handedOffAt === null) return `${id} is still the reviewer's: no Send carried it`;
  if (askedThisHandOff(target) || asking(target)) return `${id} was asked about once already in this Send: one question per Send of a note`;
  return null;
}

/** The batch for the current work, made or extended with these ids. False when it could not be written. */
function recordAsked(canvasDir, canvas, asked) {
  const startedAt = readAgent(canvasDir, canvas)?.startedAt ?? nowIso();
  const batch = readBatch(canvasDir, canvas);
  const current = batch && batch.startedAt === startedAt && !batch.closedAt ? batch : null;
  const next = current
    ? { ...current, ids: [...new Set([...current.ids, ...asked])] }
    : { startedAt, askedAt: nowIso(), ids: asked, remindedAt: null, reminded: [], closedAt: null, left: [] };
  return writeBatch(canvasDir, canvas, next);
}

/** Exported for the drain's single `--ask-file`: a question asked alone joins the batch of this work. */
export const joinBatch = recordAsked;

/** One open question as the chat form prints it. */
function chatLines(one, number) {
  const where = one.label && one.label !== one.screenId ? one.label : one.screenId;
  const out = [`${number}. About your comment on ${where} ("${String(one.note ?? "").trim().split(/\r?\n/)[0]}"): ${one.question.text.trim()}`];
  (one.question.options ?? []).forEach((option, at) => out.push(`   ${at + 1}. ${option}`));
  return out;
}

/**
 * Runs the questions command the arguments name; returns the exit code. `comments` are the review file's records as the canvas
 * server answered them; `endpoint` is its comments route.
 */
export async function questionsCommand({ has, argOf, canvas, canvasDir, endpoint, comments, wanted }) {
  const startedAt = readAgent(canvasDir, canvas)?.startedAt ?? null;
  const byId = new Map(comments.map((one) => [one.id, one]));

  if (has("ask-batch")) {
    let list;
    try {
      const file = argOf("ask-batch");
      list = JSON.parse(readFileSync(file === "-" ? 0 : file, "utf8"));
    } catch (error) {
      console.error(`--ask-batch: the file cannot be read as JSON (${error.code ?? error.message}): a list of { "id", "question", "options"? }`);
      return 1;
    }
    if (!Array.isArray(list) || list.length === 0) {
      console.error('--ask-batch: a list of at least one { "id": "cN", "question": "...", "options": ["..."] }');
      return 1;
    }
    const batch = startedAt ? currentBatch(canvasDir, canvas, startedAt) : null;
    if (batch?.current && !batch.closed && batch.ids.length > 0) {
      console.error(`this work already asked its batch (${batch.ids.join(", ")}): one batch of questions per Send, every question in it`);
      return 1;
    }
    const problems = [];
    const seen = new Set();
    for (const one of list) {
      const id = typeof one?.id === "string" ? one.id : "(no id)";
      if (seen.has(id)) problems.push(`${id}: twice in the batch: one question per note`);
      seen.add(id);
      const why = cannotAsk(byId.get(id), id);
      if (why) problems.push(why);
      if (typeof one?.question !== "string" || !one.question.trim()) problems.push(`${id}: no question`);
      if (one?.options !== undefined && (!Array.isArray(one.options) || one.options.length === 0 || one.options.length > MAX_OPTIONS || one.options.some((option) => typeof option !== "string" || !option.trim())))
        problems.push(`${id}: options are one or more lines of words`);
      if (typeof one?.question === "string" && one.question.trim()) {
        const { refused, long } = boxTextProblems({ text: one.question, options: Array.isArray(one.options) ? one.options.map(String) : null, sendLong: has(LONG_FLAG) });
        for (const line of [...refused, ...(long ? [long] : [])]) problems.push(`${id}: ${line}`);
      }
    }
    if (problems.length > 0) {
      console.error(`nothing was asked: ${problems.length} problem(s) in the batch`);
      for (const line of problems) console.error(`  - ${line}`);
      return 1;
    }
    const asked = [];
    for (const one of list) {
      const response = await fetch(endpoint, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: one.id, ask: one.question.trim(), ...(one.options ? { options: one.options.map((option) => option.trim()) } : {}) }),
      });
      if (!response.ok) {
        console.error(`${one.id}: the route answered ${response.status}; asked so far: ${asked.join(", ") || "none"}`);
        if (asked.length > 0) recordAsked(canvasDir, canvas, asked);
        return 1;
      }
      asked.push(one.id);
    }
    recordAsked(canvasDir, canvas, asked);
    console.log(
      `asked ${asked.length === 1 ? "1 question" : `${asked.length} questions`} in one batch (${asked.join(", ")}): the reviewer answers in the boxes ` +
        `(the canvas says it needs their answers) or in the chat. Start the waiter again in the background now; it brings the answers. ` +
        `Meanwhile work only the comments these questions do not touch, and mark nothing worked and run no round until they are answered.`,
    );
    return 0;
  }

  const state = startedAt ? currentBatch(canvasDir, canvas, startedAt) : null;

  if (has("ask-again")) {
    const batch = readBatch(canvasDir, canvas);
    if (!state?.current || state.closed) {
      console.error("no batch of questions is open in this work");
      return 1;
    }
    if (batch.remindedAt) {
      console.error(`asked once more already (${batch.remindedAt}): go on without the answers still open, finish the rest and end the round`);
      return 1;
    }
    if (state.open.length === 0) {
      console.error("every question of this batch is answered: work the whole batch and end the round");
      return 1;
    }
    writeBatch(canvasDir, canvas, { ...batch, remindedAt: nowIso(), reminded: state.open });
    console.log(
      `asked once more about ${state.open.join(", ")}: the canvas shows the reminder in those boxes and says it needs their answers. ` +
        `Now finish every other comment of the batch and end the round; a question still open then stays on its comment, left for later.`,
    );
    return 0;
  }

  if (has("questions")) {
    if (!state?.current) {
      console.log("no batch of questions in this work");
      return 0;
    }
    const openOnes = state.open.map((id) => byId.get(id)).filter(Boolean);
    if (has("chat")) {
      if (openOnes.length === 0) {
        console.log("no question is waiting for the reviewer");
        return 0;
      }
      console.log(`${openOnes.length === 1 ? "One question" : `${openOnes.length} questions`} about your comments. Answer here or in the boxes on the canvas:`);
      console.log("");
      openOnes.forEach((one, at) => console.log(chatLines(one, at + 1).join("\n")));
      console.log("");
      console.log(`(For you, not to paste: record each answer given in the chat with drain.mjs --canvas ${canvas} --ids <id> --chat-answer-file <file> [--pick <n>]; in order: ${state.open.join(", ")})`);
      return 0;
    }
    console.log(`batch of ${state.ids.length}: answered ${state.answered.join(", ") || "none"}; open ${state.open.join(", ") || "none"}` +
      `${state.reminded.length ? `; asked again about ${state.reminded.join(", ")}` : ""}${state.left.length ? `; left for later ${state.left.join(", ")}` : ""}`);
    console.log(
      state.awaiting
        ? "waiting for answers: mark nothing worked and run no round yet. If some stay unanswered when you wake, --ask-again once."
        : state.closed
          ? "closed with the round"
          : state.open.length > 0
            ? "asked once more: finish the rest of the batch and end the round"
            : "every question is answered: work the whole batch and end the round",
    );
    return 0;
  }

  /* An answer given in the chat, recorded in the note's box as the reviewer's, marked as recorded from the chat. */
  if (has("chat-answer-file") || has("from-chat")) {
    const flag = has("from-chat") ? "--from-chat" : "--chat-answer-file";
    if (!wanted || wanted.length !== 1) {
      console.error(`${flag} goes with exactly one id: record each answer in its own run`);
      return 1;
    }
    const id = wanted[0];
    const target = byId.get(id);
    if (!target || !asking(target)) {
      console.error(`${id}: its box holds no question waiting for an answer`);
      return 1;
    }
    let text = "";
    if (has("from-chat")) {
      text = String(argOf("from-chat") ?? "").trim();
      /* What they answered, in a few words at least: a bare "yes" says nothing about which question it answers. */
      if (text.split(/\s+/).filter(Boolean).length < 4) {
        console.error('--from-chat "<what they answered, in your words>" needs four words at least');
        return 1;
      }
    } else
      try {
        const file = argOf("chat-answer-file");
        text = readFileSync(file === "-" ? 0 : file, "utf8").trim();
      } catch (error) {
        console.error(`--chat-answer-file cannot be read (${error.code ?? error.message})`);
        return 1;
      }
    const pick = argOf("pick") === null ? null : Number(argOf("pick"));
    if (pick !== null && (!Number.isInteger(pick) || pick < 1 || pick > (target.question.options ?? []).length)) {
      console.error(`--pick names one of the question's ${(target.question.options ?? []).length} options, from 1`);
      return 1;
    }
    if (!text && pick === null) {
      console.error("the answer needs the reviewer's words, an option picked (--pick), or both");
      return 1;
    }
    const response = await fetch(endpoint, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, reply: { ...(pick ? { option: pick } : {}), ...(text ? { text } : {}), fromChat: true } }),
    });
    if (!response.ok) {
      console.error(`${id}: the route answered ${response.status}${await response.text().then((body) => `: ${body}`, () => "")}`);
      return 1;
    }
    /* The answer is already the agent's: the marker that would wake the next waiter with it is taken away. */
    rmSync(path.join(canvasDir, "rounds", canvas, `reply-${id}.json`), { force: true });
    const after = startedAt ? currentBatch(canvasDir, canvas, startedAt) : null;
    console.log(
      `recorded the chat answer in ${id}'s box as the reviewer's${after?.current ? `; ${after.open.length ? `still open: ${after.open.join(", ")}` : "every question of the batch is answered"}` : ""}`,
    );
    return 0;
  }
  return null;
}
