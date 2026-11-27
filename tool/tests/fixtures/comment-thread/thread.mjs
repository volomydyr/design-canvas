/**
 * The words of a long thread in one note's box, at about the lengths a real record held, in plain demo words
 * (comment-box-thread.test.mjs, stuck-question.test.mjs and the review pictures): a note of about 138 characters, an answer of
 * about 946 with options of about 123, 74 and 77, the reviewer's own words of about 222, and a question of about 1069 in four
 * paragraphs with options of about 101, 69 and 68.
 */
export const THREAD = {
  note: "The heading sits too close to the picture, and the list of orders starts right under it. Can the top of this page breathe a little more?",
  answer: {
    text:
      "The heading and the picture share one row at the top of this page, so the list of orders begins about forty pixels higher " +
      "than on the other pages of the app. On a wide window that is hard to notice, but on a laptop the picture pushes the title " +
      "onto two lines, and then the first order sits right against the date. I looked at the three pages that already solve " +
      "this: the customer page keeps its picture on the right with a fixed width, the product page puts the picture under the " +
      "title, and the settings page has no picture at all. Each of them leaves the same gap of twenty-four pixels between the " +
      "heading block and the first row of the list. Below are three ways to get this page to the same rhythm. The first keeps " +
      "your layout and only adds space, the second follows the product page, and the third removes the picture on small " +
      "screens, where it carries the least information anyway.",
    options: [
      "Keep the picture on the right, give the heading its own row above it, and move the list one step lower",
      "Move the picture under the heading on every window width",
      "Hide the picture on phones and laptops, and keep it on desktop",
    ],
  },
  reply:
    "I like the second one, but the picture should stay small, and the first order should still show without scrolling on my laptop. " +
    "Can the picture sit lower without pushing the list down, maybe next to the date?",
  question: {
    text: [
      "The picture can sit lower if the heading row gets shorter. To make room, the date would move from under the title to the " +
        "right of it, on the same line, which saves about thirty pixels.",
      "On a laptop the list would then start at the same height as it does today, so the first order still shows without " +
        "scrolling, and the picture keeps the small size it has now, beside the date.",
      "On a desktop window there is enough room for both, so nothing else on the page moves there. On a phone the date already " +
        "sits beside the title, so the phone layout stays exactly as it is.",
      "The only change you would see is the date beside the title instead of under it. If you would rather keep the date where " +
        "it is, I can shrink the picture instead, or leave the heading alone and only move the list. Which do you prefer for " +
        "this page?",
    ].join("\n\n"),
    options: [
      "Put the date beside the title and move the picture lower, keeping its current size",
      "Keep the date under the title and make the picture smaller",
      "Leave the heading as it is and only move the list down",
    ],
  },
  /* A question naming a button, with ten names to pick from: the box scrolls them with its actions pinned. */
  names: {
    text: "Which name should the button that saves a draft order have?",
    options: ["Save draft", "Save for later", "Keep as draft", "Save order", "Save and close", "Hold order", "Park order", "Save progress", "Store draft", "Finish later"],
  },
};
