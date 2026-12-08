/**
 * The one color reader the look checks share (css-color.mjs): every CSS color form a browser reports, read as sRGB.
 *
 *   node --test tool/tests/css-color.test.mjs
 *
 * What these tests prove:
 *   - rgb() and rgba() in either syntax, hex in all four lengths, hsl() and hwb() read as before;
 *   - lab(), lch(), oklab(), oklch() and color() in every predefined space read to the sRGB value CSS Color 4 gives for them
 *     (sRGB red, and the Tailwind v4 grays and blue as a browser reports them), within one step of 255;
 *   - alpha in every form (a number or a percentage, after a slash or as a fourth value), and `none` as zero;
 *   - a color outside sRGB is clipped to it; color-mix() of readable colors is mixed in its space;
 *   - what cannot be read (currentcolor, a variable, an unknown space) is null, never a guess; `colorsIn` reads a gradient's stops.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { colorsIn, rgbaOf } from "../css-color.mjs";

/** Within one step of 255 on each channel, and the same alpha. */
const near = (got, want, label) => {
  assert.ok(got, `${label}: read`);
  for (let k = 0; k < 3; k += 1) assert.ok(Math.abs(got[k] - want[k]) <= 1, `${label}: channel ${k} is ${got[k]}, ${want[k]} expected`);
  assert.ok(Math.abs(got[3] - (want[3] ?? 1)) < 1e-6, `${label}: alpha ${got[3]}`);
};

test("rgb, hex, hsl and hwb read as sRGB, alpha in every form", () => {
  assert.deepEqual(rgbaOf("rgb(20, 20, 20)"), [20, 20, 20, 1]);
  assert.deepEqual(rgbaOf("rgba(0, 0, 0, 0.5)"), [0, 0, 0, 0.5]);
  assert.deepEqual(rgbaOf("rgb(0 0 0 / 50%)"), [0, 0, 0, 0.5]);
  assert.deepEqual(rgbaOf("rgb(100% 0% 0%)"), [255, 0, 0, 1]);
  assert.deepEqual(rgbaOf("rgb(none 0 0)"), [0, 0, 0, 1]);
  assert.deepEqual(rgbaOf("transparent"), [0, 0, 0, 0]);
  assert.deepEqual(rgbaOf("#abc"), [170, 187, 204, 1]);
  near(rgbaOf("#11223380"), [17, 34, 51, 128 / 255], "#rrggbbaa");
  near(rgbaOf("#1238"), [17, 34, 51, 136 / 255], "#rgba");
  near(rgbaOf("hsl(0, 100%, 50%)"), [255, 0, 0], "hsl");
  near(rgbaOf("hsl(120deg 100% 25% / 0.5)"), [0, 128, 0, 0.5], "hsl with a slash");
  near(rgbaOf("hsl(0.5turn 100% 50%)"), [0, 255, 255], "hsl in turns");
  near(rgbaOf("hwb(120 0% 0%)"), [0, 255, 0], "hwb");
});

test("lab, lch, oklab, oklch and color() read to the sRGB value CSS Color 4 gives them", () => {
  /* sRGB red in every space. */
  near(rgbaOf("lab(54.2905 80.8049 69.891)"), [255, 0, 0], "lab");
  near(rgbaOf("lch(54.2905 106.8372 40.8526)"), [255, 0, 0], "lch");
  near(rgbaOf("oklab(0.62796 0.22486 0.12585)"), [255, 0, 0], "oklab");
  near(rgbaOf("oklch(0.62796 0.25768 29.2339)"), [255, 0, 0], "oklch");
  near(rgbaOf("oklch(62.796% 0.25768 29.2339deg)"), [255, 0, 0], "oklch in percent and degrees");
  near(rgbaOf("color(srgb 1 0 0)"), [255, 0, 0], "color(srgb)");
  near(rgbaOf("color(srgb-linear 1 0 0)"), [255, 0, 0], "color(srgb-linear)");
  near(rgbaOf("color(display-p3 0.9175 0.2003 0.1386)"), [255, 0, 0], "color(display-p3)");
  near(rgbaOf("color(rec2020 0.7919 0.2309 0.0739)"), [255, 0, 0], "color(rec2020)");
  near(rgbaOf("color(a98-rgb 0.8585 0 0)"), [255, 0, 0], "color(a98-rgb)");
  near(rgbaOf("color(prophoto-rgb 0.7022 0.2757 0.1036)"), [255, 0, 0], "color(prophoto-rgb)");
  near(rgbaOf("color(xyz-d65 0.4124 0.2126 0.0193)"), [255, 0, 0], "color(xyz-d65)");
  near(rgbaOf("color(xyz 0.4124 0.2126 0.0193)"), [255, 0, 0], "color(xyz)");
  near(rgbaOf("color(xyz-d50 0.4361 0.2225 0.0139)"), [255, 0, 0], "color(xyz-d50)");
  /* Tailwind v4's own colors as Chrome reports them: neutral-900, neutral-500, neutral-50, blue-500, and neutral-950 in oklch. */
  near(rgbaOf("lab(7.78201 -0.0000149012 0)"), [23, 23, 23], "neutral-900 in lab");
  near(rgbaOf("lab(48.496 0 0)"), [115, 115, 115], "neutral-500 in lab");
  near(rgbaOf("lab(98.26 0 0)"), [250, 250, 250], "neutral-50 in lab");
  near(rgbaOf("lab(54.1736 13.3369 -74.6839)"), [43, 127, 255], "blue-500 in lab");
  near(rgbaOf("oklch(14.5% 0 0)"), [10, 10, 10], "neutral-950 in oklch");
  near(rgbaOf("oklch(0.546 0.245 262.881)"), [21, 93, 252], "blue-600 in oklch");
  /* Alpha after a slash. */
  near(rgbaOf("lab(48.496 0 0 / 0.4)"), [115, 115, 115, 0.4], "lab with alpha");
  near(rgbaOf("oklab(0.62796 0.22486 0.12585 / 25%)"), [255, 0, 0, 0.25], "oklab with alpha in percent");
  near(rgbaOf("color(display-p3 0.9175 0.2003 0.1386 / 0.5)"), [255, 0, 0, 0.5], "color() with alpha");
});

test("a color past sRGB is clipped to it; color-mix() of readable colors is mixed in its space", () => {
  near(rgbaOf("color(display-p3 1 0 0)"), [255, 0, 0], "p3 red, past sRGB");
  near(rgbaOf("oklch(0.7 0.4 145)"), rgbaOf("oklch(0.7 0.4 145)"), "a wide oklch value reads");
  assert.ok(rgbaOf("oklch(0.7 0.4 145)").slice(0, 3).every((v) => v >= 0 && v <= 255));
  near(rgbaOf("color-mix(in srgb, rgb(255, 255, 255), rgb(0, 0, 0))"), [127.5, 127.5, 127.5], "an even mix in srgb");
  near(rgbaOf("color-mix(in srgb, rgb(255, 0, 0) 25%, rgb(0, 0, 255))"), [64, 0, 191], "a weighted mix");
  near(rgbaOf("color-mix(in oklab, rgb(0, 0, 0) 50%, transparent)"), [0, 0, 0, 0.5], "a mix with transparent keeps the color, halves the alpha");
});

test("what cannot be read is null, never a guess; colorsIn reads a gradient's stops", () => {
  for (const text of ["currentcolor", "var(--ink)", "color(unknown-space 1 0 0)", "", null, undefined, "lab(10 20)", "inherit"]) assert.equal(rgbaOf(text), null, String(text));
  const stops = colorsIn("linear-gradient(90deg, lab(48.496 0 0) 0%, oklab(0.62796 0.22486 0.12585 / 0.5) 100%)");
  assert.equal(stops.length, 2);
  near(stops[0], [115, 115, 115], "first stop");
  near(stops[1], [255, 0, 0, 0.5], "second stop");
  assert.deepEqual(colorsIn("linear-gradient(rgb(0, 0, 0), rgba(255, 255, 255, 0))"), [[0, 0, 0, 1], [255, 255, 255, 0]]);
});
