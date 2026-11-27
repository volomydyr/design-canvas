/**
 * A Design System cell whose picture shows no content is never kept: only ruled lines (a chart's empty axes and gridlines, a
 * panel's lone divider), or one faint mark repeated (a grid of placeholder dots). Real parts are kept: a bar chart, a small
 * button with a short label, a small icon, a field's outline. Judged by `emptyPictureReason` on synthetic pictures at 2x.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import { test } from "node:test";

import { decodePng, emptyPictureReason, encodePng } from "../device-look.mjs";

const WHITE = [255, 255, 255];
const AXIS = [200, 200, 200];
const GRID = [229, 231, 235];
const INK = [20, 20, 20];
const BLUE = [59, 130, 246];

function canvas(w, h, ground = WHITE) {
  const data = new Uint8Array(w * h * 4);
  for (let at = 0; at < w * h; at += 1) data.set([...ground, 255], at * 4);
  return { w, h, data };
}
function rect(image, x, y, w, h, color) {
  for (let yy = y; yy < y + h; yy += 1) for (let xx = x; xx < x + w; xx += 1) image.data.set([...color, 255], (yy * image.w + xx) * 4);
}
function dot(image, cx, cy, r, color) {
  for (let y = cy - r; y <= cy + r; y += 1) for (let x = cx - r; x <= cx + r; x += 1) if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) image.data.set([...color, 255], (y * image.w + x) * 4);
}
/** Glyph-like strokes of differing sizes, standing in for a short label. */
function words(image, x, y, text, size = 22) {
  let at = x;
  for (const char of text) {
    const wide = 6 + (char.charCodeAt(0) % 7) * 2;
    rect(image, at, y + (char.charCodeAt(0) % 3) * 3, 3, size - (char.charCodeAt(0) % 3) * 3, INK);
    rect(image, at, y + size - 3, wide, 3, INK);
    if (char.charCodeAt(0) % 2) rect(image, at + wide - 3, y + 6, 3, size - 6, INK);
    at += wide + 4;
  }
}
const chartFrame = (image) => {
  for (let i = 0; i < 6; i += 1) rect(image, 60, 40 + i * 120, image.w - 80, 2, GRID);
  rect(image, 60, 40, 2, 602, AXIS);
  rect(image, 60, 640, image.w - 80, 2, AXIS);
  /* Axis labels outside the plot, as an empty chart keeps them. */
  for (let i = 0; i < 6; i += 1) words(image, 4, 30 + i * 120, "100", 18);
  for (let i = 0; i < 7; i += 1) words(image, 80 + i * 90, 660, "Mon", 18);
};
const roundTrip = (image) => decodePng(encodePng(image));

test("a chart with only axes and gridlines (labels outside) shows no content", () => {
  const image = canvas(728, 700);
  chartFrame(image);
  assert.equal(emptyPictureReason(roundTrip(image)), "lines");
});

test("a grid of lines alone shows no content", () => {
  const image = canvas(600, 400);
  for (let i = 0; i < 8; i += 1) rect(image, 0, i * 50, 600, 2, GRID);
  for (let i = 0; i < 12; i += 1) rect(image, i * 50, 0, 2, 400, GRID);
  assert.equal(emptyPictureReason(roundTrip(image)), "lines");
});

test("an empty panel with one thin divider shows no content", () => {
  const image = canvas(800, 230);
  rect(image, 0, 120, 800, 2, GRID);
  assert.equal(emptyPictureReason(roundTrip(image)), "lines");
});

test("a heatmap of identical faint dots, with its labels, shows no content", () => {
  const image = canvas(1200, 400);
  for (let row = 0; row < 7; row += 1) for (let col = 0; col < 24; col += 1) dot(image, 90 + col * 45, 40 + row * 50, 14, GRID);
  for (let row = 0; row < 7; row += 1) words(image, 4, 30 + row * 50, "Su", 16);
  assert.equal(emptyPictureReason(roundTrip(image)), "marks");
});

test("a bar chart is kept", () => {
  const image = canvas(728, 700);
  chartFrame(image);
  for (let i = 0; i < 7; i += 1) rect(image, 90 + i * 90, 640 - (100 + i * 60), 30, 100 + i * 60, BLUE);
  assert.equal(emptyPictureReason(roundTrip(image)), null);
});

test("a line chart is kept", () => {
  const image = canvas(728, 700);
  chartFrame(image);
  for (let x = 70; x < 700; x += 1) rect(image, x, 600 - Math.round((x - 70) * 0.7 + 30 * Math.sin(x / 40)), 4, 4, BLUE);
  assert.equal(emptyPictureReason(roundTrip(image)), null);
});

test("a small button with a short label is kept", () => {
  const image = canvas(124, 72);
  rect(image, 0, 0, 124, 72, BLUE);
  const ground = canvas(140, 88);
  for (let y = 0; y < 72; y += 1) ground.data.set(image.data.subarray(y * 124 * 4, (y + 1) * 124 * 4), ((y + 8) * 140 + 8) * 4);
  words(ground, 30, 30, "Save");
  assert.equal(emptyPictureReason(roundTrip(ground)), null);
});

test("a small icon is kept", () => {
  const image = canvas(48, 48);
  dot(image, 24, 24, 16, INK);
  dot(image, 24, 24, 10, WHITE);
  rect(image, 22, 14, 4, 12, INK);
  assert.equal(emptyPictureReason(roundTrip(image)), null);
});

test("an empty text field (its outline only) is kept", () => {
  const image = canvas(468, 94);
  rect(image, 4, 4, 460, 2, AXIS);
  rect(image, 4, 88, 460, 2, AXIS);
  rect(image, 4, 4, 2, 86, AXIS);
  rect(image, 462, 4, 2, 86, AXIS);
  assert.equal(emptyPictureReason(roundTrip(image)), null);
});

test("faint placeholder words are kept: letters are not one repeated mark", () => {
  const image = canvas(468, 94);
  let at = 30;
  for (const char of "Select an item") {
    const wide = 4 + (char.charCodeAt(0) % 7) * 5;
    rect(image, at, 30 + (char.charCodeAt(0) % 3) * 4, 3, 26 - (char.charCodeAt(0) % 3) * 4, GRID);
    rect(image, at, 53, wide, 3, GRID);
    at += wide + 4;
  }
  assert.equal(emptyPictureReason(roundTrip(image)), null);
});

/* A real project's Design System pictures, when the run names one (`CANVAS_SYSTEM_SHOTS`); skipped otherwise. */
const REAL = process.env.CANVAS_SYSTEM_SHOTS ?? "";
test("real pictures from a project's Design System are kept", { skip: !existsSync(REAL) && "the sample project is not on this machine" }, () => {
  for (const file of ["chart/variants--default--default.png", "badge/variants--good--default.png", "combo-box/variants--default--disabled.png"]) {
    if (!existsSync(`${REAL}/${file}`)) continue;
    assert.equal(emptyPictureReason(decodePng(readFileSync(`${REAL}/${file}`))), null, file);
  }
});
