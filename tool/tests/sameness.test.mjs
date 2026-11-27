/**
 * The sameness measure (tool/sameness.mjs) on small recorded pages: snapshot trees as web-plain.mjs reads them, built here by
 * hand. A list pushed down by a new header, or recolored, is today's; a regrouped list, a table made of the list and a grid of
 * tiles are not; two options with one list are one option twice.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { FEWEST_BLOCKS, SAME_AS_TODAY, samenessProblems, sameness, unitsOf } from "../sameness.mjs";

const WIDTH = 390;
/** A snapshot element: `{ tag, box: [x, y, w, h], size, weight }` with children (strings are its own words). */
function el(tag, { box = [0, 0, WIDTH, 20], size = 16, weight = 400, hidden = false } = {}, ...children) {
  const node = { type: 1, tag, attrs: {}, children: [], layout: hidden ? null : { box, styles: { display: "block", visibility: "visible", opacity: "1", "font-size": `${size}px`, "font-weight": String(weight) } } };
  for (const child of children) {
    const one = typeof child === "string" ? { type: 3, value: child, children: [] } : child;
    one.parent = node;
    node.children.push(one);
  }
  return node;
}
const ROWS = [
  ["Groceries", "$129", "of $260 this month"],
  ["Eating out", "-$9", "over this month"],
  ["Transport", "$18", "of $45 this month"],
  ["Entertainment", "$28", "of $60 this month"],
  ["Shopping", "$33", "of $55 this month"],
  ["Health", "$27", "of $40 this month"],
];
/** Today's list: one full-width row per category, the name at the left, the amount and its line at the right. */
function list(rows, { top = 0 } = {}) {
  return rows.map(([name, amount, line], k) => {
    const y = top + k * 64;
    return el("button", { box: [16, y, 358, 60] }, el("span", { box: [72, y + 10, 120, 20], weight: 500 }, name), el("span", { box: [318, y + 8, 56, 22], size: 18, weight: 700 }, amount), el("span", { box: [226, y + 32, 148, 16], size: 13 }, line));
  });
}
const screen = (...children) => unitsOf([el("main", { box: [0, 0, WIDTH, 900] }, ...children)], WIDTH);
const TODAY = screen(el("h2", { box: [20, 0, 200, 24], size: 20, weight: 700 }, "Everyday spending"), ...list(ROWS, { top: 30 }));

test("the same list pushed down by a new header is today's screen", () => {
  const header = el("section", { box: [16, 0, 358, 180] }, el("p", { box: [20, 10, 200, 40], size: 40, weight: 800 }, "$290"), el("p", { box: [20, 60, 200, 20] }, "left this month"));
  const option = screen(header, el("h2", { box: [20, 200, 200, 24], size: 20, weight: 700 }, "Everyday spending"), ...list(ROWS, { top: 230 }));
  const found = sameness(option, TODAY);
  assert.ok(found.share >= SAME_AS_TODAY, `share ${found.share}`);
  assert.equal(found.run.first, "Everyday spending", "the largest unchanged part is named by its heading");
  const badges = screen(el("h2", { box: [20, 0, 200, 24], size: 20, weight: 700 }, "Everyday spending"), ...list(ROWS, { top: 30 }).map((row, k) => {
    row.children.push(Object.assign(el("span", { box: [226, k * 64 + 50, 60, 12], size: 11 }, `${k * 10}% used`), { parent: row }));
    return row;
  }));
  assert.ok(sameness(badges, TODAY).share >= SAME_AS_TODAY, "a badge added in each row leaves the list today's");
});

test("a restyle in other colors only is today's screen", () => {
  assert.equal(sameness(TODAY, TODAY).share, 1);
});

test("the same rows regrouped in another order are a different structure", () => {
  const regrouped = [ROWS[2], ROWS[0], ROWS[5], ROWS[1], ROWS[4], ROWS[3]];
  const option = screen(el("h2", { box: [20, 0, 200, 24], size: 20, weight: 700 }, "By day"), ...list(regrouped, { top: 30 }));
  assert.ok(sameness(option, TODAY).share < SAME_AS_TODAY, `share ${sameness(option, TODAY).share}`);
});

test("a table made of the list, with its figures in columns, is a different structure", () => {
  const rows = ROWS.map(([name, amount, line], k) => {
    const y = 30 + k * 40;
    return el("tr", { box: [0, y, WIDTH, 36] }, el("td", { box: [16, y, 140, 36] }, name), el("td", { box: [160, y, 80, 36], size: 15 }, amount), el("td", { box: [244, y, 130, 36], size: 13 }, line));
  });
  const option = screen(el("h2", { box: [20, 0, 200, 24], size: 20, weight: 700 }, "Everyday spending"), el("table", { box: [0, 30, WIDTH, 300] }, ...rows));
  assert.ok(sameness(option, TODAY).share < SAME_AS_TODAY, `share ${sameness(option, TODAY).share}`);
});

test("a grid of tiles made of the list is a different structure", () => {
  const tiles = ROWS.map(([name, amount, line], k) => {
    const x = 16 + (k % 2) * 183;
    const y = 30 + Math.floor(k / 2) * 120;
    return el("button", { box: [x, y, 175, 110] }, el("span", { box: [x + 12, y + 40, 150, 20], weight: 500 }, name), el("span", { box: [x + 12, y + 62, 60, 26], size: 22, weight: 700 }, amount), el("span", { box: [x + 12, y + 90, 150, 16], size: 13 }, line));
  });
  const option = screen(el("h2", { box: [20, 0, 200, 24], size: 20, weight: 700 }, "Everyday spending"), ...tiles);
  assert.ok(sameness(option, TODAY).share < SAME_AS_TODAY, `share ${sameness(option, TODAY).share}`);
});

test("hidden blocks are not drawn, and a screen with few blocks is not judged", () => {
  const hidden = screen(el("div", { hidden: true }, "Hidden words"), el("p", {}, "Shown"));
  assert.deepEqual(hidden.map((one) => one.text), ["Shown"]);
  const few = samenessProblems({ screen: "Budget", today: TODAY.slice(0, FEWEST_BLOCKS - 1), options: [{ n: 1, label: "A", blocks: TODAY.slice(0, FEWEST_BLOCKS - 1) }] });
  assert.deepEqual(few.problems, []);
});

test("the lines: an option that is today's screen, and two options that are one", () => {
  const header = el("p", { box: [20, 0, 200, 40], size: 40, weight: 800 }, "$290");
  const near = screen(header, el("h2", { box: [20, 50, 200, 24], size: 20, weight: 700 }, "Everyday spending"), ...list(ROWS, { top: 80 }));
  const table = screen(
    el("h2", { box: [20, 0, 200, 24], size: 20, weight: 700 }, "Everyday spending"),
    ...ROWS.map(([name, amount], k) => el("tr", { box: [0, 30 + k * 40, WIDTH, 36] }, el("td", { box: [16, 30 + k * 40, 140, 36] }, name), el("td", { box: [160, 30 + k * 40, 80, 36] }, amount))),
  );
  const { problems, scores } = samenessProblems({
    screen: "History",
    today: TODAY,
    options: [
      { n: 1, label: "Ledger", blocks: table },
      { n: 2, label: "Tiles", blocks: near },
      { n: 3, label: "Focus", blocks: near },
    ],
  });
  assert.equal(scores.length, 6, "each option against today, and each pair");
  assert.match(problems[0], /^History in option 2 \(Tiles\) is today's screen with small changes: \d+% of today's screen is drawn in it as today, in one part from "Everyday spending"\. Give this screen a different structure for its main content, or take this screen out of the option\.$/);
  assert.match(problems[1], /^History in option 3 \(Focus\) is today's screen with small changes/);
  assert.match(problems[2], /^History in options 2 \(Tiles\) and 3 \(Focus\) are mostly one screen: 100% of each is drawn in the other alike/);
  assert.equal(problems.length, 3, problems.join("\n"));
  const part = samenessProblems({ screen: "The summary card", today: TODAY, whole: false, options: [{ n: 1, label: "Big", blocks: TODAY }] });
  assert.match(part.problems[0], /^The summary card in option 1 \(Big\) changes almost nothing: 100% of today's part is drawn in it as today/);
});
