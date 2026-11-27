/**
 * design-canvas core: the questions-first rule, said once after a Send, in the waiter's prompt (tool/questions.mjs) and in the
 * prompt Copy puts on the clipboard (`pageHandoff` in canvas-handoff.tsx), so both give the agent the same words. Plain and pure.
 *
 * DELETE WITH: the design-canvas/ folder.
 */

/** The rule's lines for a canvas, with the drain's commands written for it. */
export function questionsFirstLines(canvas) {
  const drain = `node <skill>/tool/drain.mjs --canvas ${canvas}`;
  return (
    `Questions first: read every comment above before you change anything. If a fix needs the reviewer's decision, ask all your ` +
    `questions in one call (${drain} --ask-batch <file>, a JSON list of { "id", "question", "options" }), start the waiter again ` +
    `in the background, and meanwhile work the comments those questions do not touch. An open question holds only its own ` +
    `comment: run the round for the others; the one whose box still asks is left unmarked and worked in a later round once its ` +
    `answer comes. An answer given in the chat counts: record it with ${drain} --ids <id> --from-chat "<what they answered>" ` +
    `[--pick <n>]; ${drain} --questions --chat prints the questions to paste there.`
  );
}
