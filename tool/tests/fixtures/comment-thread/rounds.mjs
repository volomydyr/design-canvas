/**
 * Comments with more than one round, in plain demo words about an order list, for the round tabs of a note's box
 * (comment-box-tabs.test.mjs, the lab the reviewer presses through, and the review pictures). Each builder returns the fields
 * written over a lab record; `t(minute)` gives the times, oldest first.
 *   asking    three rounds, the agent's question waiting in the third, two screenshots on the first round's words
 *   approve   the same three rounds, the question answered and the work finished, waiting for approval
 *   single    one round with a brief question waiting
 *   worked    one round, worked, waiting for approval
 *   six       six rounds, worked, waiting for approval; `long` puts a question of four paragraphs in the newest
 */
import { copyFileSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { THREAD } from "./thread.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
/* Two real screenshots of the sample app, 1440 by 900, attached as the reviewer's pictures. */
const SCREENSHOTS = [
  path.join(HERE, "..", "design-sample-current", "design-canvas", "comments", "sample", "c1.png"),
  path.join(HERE, "..", "design-sample-current", "design-canvas", "comments", "sample", "c2.png"),
];

/** Copies the two screenshots beside a comment's picture and returns them as its attachments. */
export function attachScreenshots(canvasDir, canvas, id) {
  const folder = path.join(canvasDir, "comments", canvas);
  mkdirSync(folder, { recursive: true });
  return SCREENSHOTS.map((from, at) => {
    const file = `${id}-a${at + 1}.png`;
    copyFileSync(from, path.join(folder, file));
    return { file: `design-canvas/comments/${canvas}/${file}`, name: at === 0 ? "Order list" : "Order list, scrolled", width: 1440, height: 900, bytes: statSync(from).size };
  });
}

export const FIRST = "The order list is hard to scan when there are many orders";
export const SECOND = "The status still gets lost at the end of the row";
export const THIRD = "The label is too loud next to the price";
export const QUESTION = {
  text: "How should the late label look beside the price?",
  options: ["Smaller, same red", "Outlined in red", "A red dot before the name"],
};

/** The first two rounds of the order list conversation. */
const earlier = (t, pictures = []) => [
  {
    note: FIRST,
    at: t(20),
    ...(pictures.length ? { attachments: pictures } : {}),
    question: {
      text: "Should the customer names get bolder, or should lines separate groups of rows?",
      at: t(12),
      options: ["Bolder names", "A line after every five rows", "Both"],
      reply: { option: 1, text: "Keep the dates grey", at: t(14) },
    },
    answer: "Customer names are bold now and the dates are grey",
  },
  {
    note: SECOND,
    at: t(40),
    question: {
      text: "Where should the status sit?",
      at: t(30),
      options: ["Right after the name", "Under the name", "As a colored label at the end", "Leave it there and make it bolder"],
      reply: { option: null, text: "A colored label, but only for late orders", at: t(32) },
    },
    answer: "Late orders carry a red label at the end of the row",
  },
];

export const asking = (t, pictures = []) => ({
  note: THIRD,
  createdAt: t(0),
  history: earlier(t, pictures),
  handedOffAt: t(41),
  consumedAt: null,
  question: { ...QUESTION, at: t(45) },
  askedFor: t(41),
});

export const approve = (t, pictures = []) => ({
  note: THIRD,
  createdAt: t(0),
  history: earlier(t, pictures),
  handedOffAt: t(41),
  askedFor: t(41),
  question: { ...QUESTION, at: t(45), reply: { option: 2, text: null, at: t(46) } },
  consumedAt: t(50),
  answer: { text: "The late label is outlined now and sits left of the price", at: t(50) },
});

export const single = (t) => ({
  note: "The error message is easy to miss",
  createdAt: t(0),
  handedOffAt: t(2),
  consumedAt: null,
  question: { text: "Should the error sit under the password field, or above the whole form?", at: t(4), options: ["Under the password field", "Above the whole form"] },
  askedFor: t(2),
});

export const worked = (t) => ({
  note: "Make the welcome heading bigger and put the date under it",
  createdAt: t(0),
  handedOffAt: t(2),
  consumedAt: t(5),
  answer: { text: "The heading is larger now and the date sits under it", at: t(5) },
});

const SIX = [
  ["Save should be the main button on this form", "Save is the filled button now, and Cancel is outlined"],
  ["Cancel looks like a link now, it should still look like a button", "Cancel is an outlined button again"],
  ["The two buttons are too far apart", "The gap between them is half what it was"],
  ["Now they feel cramped on a phone", "On a phone the buttons stack, Save on top"],
  ["Save on top reads as the only choice", "On a phone Save sits under Cancel, both full width"],
];

export const six = (t, { long = false } = {}) => ({
  note: long ? THREAD.note : "Full width is right, but the buttons need a little more room above them",
  createdAt: t(0),
  history: SIX.map(([note, answer], at) => ({ note, at: t(10 * (at + 1)), answer })),
  handedOffAt: t(55),
  ...(long
    ? { consumedAt: null, askedFor: t(55), question: { text: THREAD.question.text, at: t(58), options: THREAD.question.options } }
    : { consumedAt: t(58), answer: { text: "There is more room above the buttons now, the same as above the price field", at: t(58) } }),
});
