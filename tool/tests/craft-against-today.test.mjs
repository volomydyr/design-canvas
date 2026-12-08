/**
 * A direction's page measured against today's screen (craft-check.mjs `againstToday` and its helpers). No browser: pictures are
 * drawn here as plain pixels.
 *
 *   node --test tool/tests/craft-against-today.test.mjs
 *
 * What these tests prove:
 *   - An action of today's screen the option no longer offers is refused by name; one the option shows under the same, a longer
 *     or a shorter name is kept; one the page's plan names is decided; a label that is not a control is never refused.
 *   - A chart picture of flat dashed lines, an end dot and tick labels draws no data; one of bars, or of a line that climbs,
 *     does. An empty chart is refused only while today's screen draws a chart with data.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { againstToday, chartDrawsData, lostActions, pagePlanText, planNames } from "../craft-check.mjs";

const W = 320;
const H = 170;
const BG = [28, 28, 31];
const picture = () => {
  const data = new Uint8Array(W * H * 4);
  for (let k = 0; k < W * H; k += 1) data.set([...BG, 255], k * 4);
  return { w: W, h: H, data };
};
const paint = (pic, x, y, color) => {
  if (x < 0 || y < 0 || x >= pic.w || y >= pic.h) return;
  pic.data.set([...color, 255], (Math.round(y) * pic.w + Math.round(x)) * 4);
};
/* A dashed line from (x0, y0) to (x1, y1), 3 px thick, dashes of 3 every 8 px. */
const dashed = (pic, [x0, y0], [x1, y1], color) => {
  for (let x = x0; x <= x1; x += 1) {
    if ((x - x0) % 8 > 2) continue;
    const y = y0 + ((y1 - y0) * (x - x0)) / Math.max(1, x1 - x0);
    for (let t = -1; t <= 1; t += 1) paint(pic, x, y + t, color);
  }
};
const box = (pic, x, y, w, h, color) => {
  for (let i = x; i < x + w; i += 1) for (let j = y; j < y + h; j += 1) paint(pic, i, j, color);
};
/* Tick labels: small blocks of the axis color under the plot, like glyphs. */
const ticks = (pic, color) => {
  for (const x of [10, 150, 290]) for (let g = 0; g < 3; g += 1) box(pic, x + g * 7, 150, 2, 11, color);
};
const GRAY = [76, 76, 85];
const GREEN = [61, 220, 132];

test("flat dashed lines, an end dot and tick labels draw no data", () => {
  const pic = picture();
  dashed(pic, [10, 30], [310, 30], GRAY);
  dashed(pic, [10, 135], [310, 135], GREEN);
  box(pic, 302, 127, 16, 16, GREEN);
  dashed(pic, [10, 40], [310, 26], [242, 153, 74]);
  ticks(pic, GRAY);
  assert.equal(chartDrawsData(pic), false);
});

test("bars draw data", () => {
  const pic = picture();
  for (const [x, h] of [[30, 100], [120, 60], [210, 120]]) box(pic, x, 140 - h, 24, h, [123, 97, 255]);
  ticks(pic, GRAY);
  assert.equal(chartDrawsData(pic), true);
});

test("a dashed line that climbs draws data", () => {
  const pic = picture();
  dashed(pic, [10, 140], [310, 30], GREEN);
  ticks(pic, GRAY);
  assert.equal(chartDrawsData(pic), true);
});

test("a picture at twice the CSS size is judged the same", () => {
  const flat = picture();
  dashed(flat, [10, 80], [310, 80], GRAY);
  assert.equal(chartDrawsData(flat, { scale: 2 }), false);
});

test("an empty chart is refused only while today's screen draws a chart with data", () => {
  const option = { controls: [], words: [], charts: [{ name: 'canvas "Spending"', w: 326, h: 170, data: false }] };
  const refused = againstToday({ option, today: { actions: [], charts: [{ data: true }] } });
  assert.deepEqual(refused.map((one) => one.rule), ["empty-chart"]);
  assert.match(refused[0].line, /canvas "Spending" \(326 by 170 px\) draws no data/);
  assert.deepEqual(againstToday({ option, today: { actions: [], charts: [{ data: false }] } }), []);
  assert.deepEqual(againstToday({ option, today: { actions: [], charts: [] } }), []);
});

test("an action today offers and the option does not is refused by name", () => {
  const today = ["Export history", "Search history", "Select", "Undo", "Jul July", "Plus, add another amount", "History"];
  const controls = ["Export", "Search History", "Undo Mobile", "Undo", "Jul July New", "Add another amount", "History"];
  assert.deepEqual(lostActions({ today, controls, words: [] }), ["Select"]);
  const refused = againstToday({ option: { controls, words: [], charts: [] }, today: { actions: today, charts: [] } });
  assert.equal(refused.length, 1);
  assert.equal(refused[0].rule, "lost-action");
  assert.match(refused[0].line, /"Select"/);
});

test("a tab's name alone does not keep a longer action", () => {
  assert.deepEqual(lostActions({ today: ["Export history"], controls: ["History"] }), ["Export history"]);
});

test("a line the option prints keeps an action of the same words", () => {
  assert.deepEqual(lostActions({ today: ["Select"], controls: [], words: ["Select"] }), []);
});

test("the page's plan decides an action it names", () => {
  const entry = { pages: { history: { pattern: { actions: "a tap on a line opens the entry, undo sits in the entry, selecting days moves into the entry's menu" } } } };
  const plan = pagePlanText(entry, "history");
  assert.equal(planNames(plan, "Undo"), true);
  assert.equal(planNames(plan, "Select"), false);
  assert.equal(planNames(pagePlanText({ pages: { history: { screen: [{ does: "Select sits in each day's menu" }] } } }, "history"), "Select"), true);
  assert.deepEqual(lostActions({ today: ["Select", "Undo"], controls: [], plan }), ["Select"]);
  assert.equal(planNames(pagePlanText(entry, "trends"), "Undo"), false);
});
