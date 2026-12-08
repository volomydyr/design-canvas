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
    `questions in one call (${drain} --ask-batch <file>, a JSON list of { "id", "question", "options", "kind", "blocks" }). ` +
    `Each says its kind. "waits" when the answer changes this round's result, with "blocks", one line on what it holds: the round ` +
    `stops before anything changes, ask the same question in the chat with AskUserQuestion in the same turn, start the waiter ` +
    `again in the background and wait; nothing is captured, marked or shown until it is answered. "with-result" when it does ` +
    `not: it goes out with the round's result beside the fixed comments, and the round goes on. An answer given in the chat ` +
    `counts: record it with ${drain} --ids <id> --from-chat "<what they answered>" [--pick <n>]; ${drain} --questions --chat ` +
    `prints the questions to paste there.`
  );
}
