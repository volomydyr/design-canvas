/**
 * The craft check's measures, on pages read into plain data (craft-check.mjs `craftProblems` and its helpers). No browser: the
 * browser half is craft-check.browser.test.mjs.
 *
 *   node --test tool/tests/craft-check.test.mjs
 *
 * What these tests prove:
 *   - Contrast by size, each line naming its source: 7 to 1 under 14 px (with the larger size as the other way out), 4.5 to 1
 *     from 14 px, 3 to 1 for large or bold text, refused with the element, both colors, the ratio and the nearest color of the
 *     same hue that passes; one line per text color, every selector and ground
 *     named; a ground read from the page's pixels wins over the colors around the words, and words on a picture or a gradient
 *     are judged only from pixels; an ancestor's opacity fades the words.
 *   - On a phone page a control under 44 by 44 px is refused unless a pressable parent gives it the room; a link in running text,
 *     a disabled control and a desktop page are not judged; a focusable element the page listens to clicks on counts.
 *   - Text under 12 px is refused on every page, grouped by size with every selector named; on a phone or tablet page, body words
 *     (the most used size by characters, headings and display sizes left out) under 14 px are one line per screen; words cut off by a box that hides overflow are refused unless it ends them with an ellipsis or
 *     a line clamp, a row marked to scroll sideways, a scroller and words wholly outside the box are not; anything reaching past
 *     the screen's edge is refused once, at its outermost element, unless it sits in a box that clips it.
 *   - An emoji as a control or a short label is refused; in a sentence it is content. A broken picture, a blank canvas and an
 *     empty svg taking space are refused.
 *   - Content edges 1 to 6 px apart in one column are refused once per pair of positions, naming both and examples at each; a
 *     component's own inset, centered text, inline pieces of a sentence, words after a child of their own, glyphs, icons, a
 *     sideways strip and bands as wide as the screen are not; bars fixed to the screen are compared only among themselves.
 *   - Corner radii a pixel apart are refused, and spacing a pixel apart once both values are 8 px or more, chained values in one
 *     line with one element per value; smaller spacing, type sizes and typefaces stay notes, and so does the control size.
 *   - Impeccable's findings: "slop" is a note, every other category a line of its own rule with its name, snippet, places and
 *     first sentence.
 *   - Which rules are notes (RULES.noteRules): contrast, small type, body size, edges, spacing, radii, Impeccable and the control
 *     size are notes, the largest groups said first; refused are only cut words, the screen's edge, emoji, empty pictures and a
 *     direction that did not apply. The measures above are each read as refusals to test them alone.
 *   - On a page that marks the option's part (`data-explore-state`), only the elements inside it are measured one by one (contrast,
 *     controls under 44 px, small type, cut text, spacing, radii, pixel reads); the app's own parts around it never are. Words in
 *     lab() or oklch() are read like rgb(); a color that cannot be read is not judged.
 *   - Every threshold comes from RULES.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { blocksOf, contrastOf, craftLinesOf, contrastRatio, craftProblems, dominantColors, fixColor, groundOf, impeccableOf, judgedOf, isControl, nearDuplicates, nearRuns, optionCovers, pixelSuspects, resultLines, RULES, sameAsToday, todayCacheDir, todayKey, todayRouteOf, touchFrame } from "../craft-check.mjs";
import { sameness } from "../sameness.mjs";

/** A page of a phone's width: the html and body, then the elements given, each `[tag, parent, props]`. */
function page(elements, { w = 402, scrollWidth = w, marked } = {}) {
  const els = [
    { i: 0, p: -1, tag: "html", sel: "html", text: "", rect: [0, 0, w, 900], client: [0, 0, w, 900], s: { bg: "rgba(0, 0, 0, 0)", op: 1, ox: "visible", oy: "visible" }, a: {} },
    { i: 1, p: 0, tag: "body", sel: "body", text: "", rect: [0, 0, w, 900], client: [0, 0, w, 900], s: { bg: "rgb(255, 255, 255)", op: 1, ox: "visible", oy: "visible" }, a: {} },
  ];
  for (const [tag, p, props] of elements) {
    const i = els.length;
    const rect = props.rect ?? [16, 40 * i, 200, 20];
    els.push({ i, p, tag, sel: props.sel ?? tag, text: props.text ?? "", label: props.label ?? "", rect, client: props.client ?? rect, textRect: props.textRect ?? (props.text ? rect : null), s: { fs: 16, fw: 400, ff: "Inter", color: "rgb(20, 20, 20)", bg: "rgba(0, 0, 0, 0)", op: 1, ox: "visible", oy: "visible", to: "clip", lc: "none", rad: 0, bw: 0, pad: [0, 0, 0, 0], mar: [0, 0, 0, 0], gap: 0, ...props.s }, a: props.a ?? {}, clickable: props.clickable, scrollX: props.scrollX, img: props.img, canvas: props.canvas, svg: props.svg, pixelGround: props.pixelGround, inSvg: props.inSvg, inOption: props.inOption });
  }
  return { viewport: { w, h: 900 }, scrollWidth, els, ...(marked === undefined ? {} : { marked }) };
}
/* The measures themselves, every rule judged as a refusal so each can be read alone; which are notes is tested on its own. */
const MEASURED = { ...RULES, noteRules: [] };
const rulesOf = (model, touch = true) => craftProblems(model, { touch, rules: MEASURED }).refusals.map((one) => one.rule);
const linesOf = (model, touch = true) => craftProblems(model, { touch, rules: MEASURED }).refusals.map((one) => one.line);

test("words against their ground: 4.5 to 1, 3 to 1 for large or bold text, pixels over the colors around them", () => {
  const gray = page([["p", 1, { text: "Left this month", sel: "p.sub", s: { color: "rgb(150, 150, 150)" } }]]);
  assert.deepEqual(rulesOf(gray), ["contrast"]);
  assert.match(linesOf(gray)[0], /^the words "Left this month" \(p\.sub\) are 2\.96 to 1 against what is painted behind them \(#969696 on #ffffff\); text of 14 px and up needs 4\.5 to 1 \(WCAG AA, Impeccable\): set the color to #[0-9a-f]{6} \(the same hue, 4\.5\d to 1\)$/);
  /* 5.3 to 1: enough from 14 px, not under it. */
  const slate = (fs, k = 0) => ["span", 1, { text: `caption ${k}`, sel: k % 2 ? "span.cap" : "h2", s: { color: "rgb(98, 107, 133)", fs } }];
  assert.deepEqual(rulesOf(page([slate(14)])), [], "14 px needs 4.5 to 1");
  const captions = page([slate(13, 0), slate(13, 1), slate(12, 2), ["p", 1, { text: "on grey", sel: "p.g", s: { color: "rgb(98, 107, 133)", fs: 13, bg: "rgb(246, 248, 252)" } }]]);
  const said = linesOf(captions, false);
  assert.equal(said.length, 1, "one line per text color and need");
  assert.match(said[0], /^4 texts in h2, span\.cap, p\.g \("caption 0", "caption 1", "caption 2"\) are 4\.99 to 5\.30 to 1 against what is painted behind them \(#626b85 on #ffffff, #f6f8fc\); text under 14 px needs 7 to 1 \(WCAG AAA for words smaller than body size\): set the color to (#[0-9a-f]{6}) \(the same hue, 7\.\d\d to 1\), or set it at 14 px or more, where 4\.5 to 1 is enough$/);
  const fix = said[0].match(/set the color to #([0-9a-f]{6})/)[1].match(/../g).map((one) => Number.parseInt(one, 16));
  assert.ok(contrastRatio(fix, [246, 248, 252]) >= 7 && contrastRatio(fix, [255, 255, 255]) >= 7, "the fix passes on every ground");
  assert.deepEqual(fixColor([224, 234, 252, 1], [43, 94, 196, 1], 7), null, "no color of the hue reaches 7 to 1 on that blue");
  assert.match(linesOf(page([["p", 1, { text: "Friday", s: { color: "rgb(224, 234, 252)", fs: 13, bg: "rgb(43, 94, 196)" } }]]))[0], /no color of this hue reaches it on #2b5ec4, so change what is behind them, or set it at 14 px or more, where 4\.5 to 1 is enough$/);
  /* 3.84 to 1: enough for large text, not for body text. */
  assert.deepEqual(rulesOf(page([["h1", 1, { text: "$1,215", s: { color: "rgb(130, 130, 130)", fs: 24 } }]])), [], "large text needs 3 to 1");
  assert.deepEqual(rulesOf(page([["b", 1, { text: "$1,215", s: { color: "rgb(130, 130, 130)", fs: 19, fw: 700 } }]])), [], "19 px bold is large");
  assert.deepEqual(rulesOf(page([["b", 1, { text: "$1,215", s: { color: "rgb(130, 130, 130)", fs: 19, fw: 600 } }]])), ["contrast"], "19 px semibold is not");
  /* White words on a band painted by a sibling: the colors around them say white on white, the pixels say a dark band. */
  const band = page([["span", 1, { text: "Budget", s: { color: "rgb(255, 255, 255)" }, pixelGround: [{ color: [40, 30, 90], share: 0.9 }] }]]);
  assert.deepEqual(rulesOf(band), []);
  /* On a picture or a gradient only the pixels can tell: no pixels, no verdict. */
  const photo = page([
    ["div", 1, { s: { bgi: true } }],
    ["span", 2, { text: "Over the plan", s: { color: "rgb(255, 255, 255)" } }],
  ]);
  assert.deepEqual(rulesOf(photo), []);
  assert.deepEqual(pixelSuspects(photo), [3], "the words on a picture are read from the pixels");
  /* Two grounds each covering a fair share of the box: the worse one counts. */
  const split = page([["span", 1, { text: "Paid", s: { color: "rgb(0, 0, 0)" }, pixelGround: [{ color: [255, 255, 255], share: 0.6 }, { color: [40, 40, 40], share: 0.35 }] }]]);
  assert.deepEqual(rulesOf(split), ["contrast"]);
  /* A faded parent fades the words. */
  const faded = page([
    ["div", 1, { s: { op: 0.4 } }],
    ["span", 2, { text: "Paid", s: { color: "rgb(20, 20, 20)" } }],
  ]);
  assert.deepEqual(rulesOf(faded), ["contrast"]);
  assert.ok(contrastRatio([0, 0, 0, 1], [255, 255, 255, 1]) > 20.9);
  const byIndex = new Map(faded.els.map((one) => [one.i, one]));
  const ancestors = function* (one) {
    for (let up = byIndex.get(one.p); up; up = byIndex.get(up.p)) yield up;
  };
  assert.deepEqual(groundOf(faded.els[3], ancestors), [255, 255, 255, 1]);
  assert.equal(contrastOf(faded.els[3], { ancestors, opacity: 1 }).need, 4.5);
});

test("what a person presses on a phone: 44 by 44, its padding and a pressable parent counted", () => {
  const small = page([["button", 1, { label: "Settings", sel: "button.gear", rect: [350, 10, 32, 32] }]]);
  assert.deepEqual(rulesOf(small), ["target"]);
  assert.match(linesOf(small)[0], /^the control "Settings" \(button\.gear\) is 32 by 32 px; on a phone or tablet whatever a person presses is at least 44 by 44 px/);
  assert.deepEqual(rulesOf(small, false), [], "a desktop page is not judged");
  const row = page([
    ["li", 1, { rect: [0, 100, 402, 56], clickable: true }],
    ["button", 2, { label: "Open", rect: [360, 112, 24, 24] }],
  ]);
  assert.deepEqual(rulesOf(row), [], "the row takes the press");
  const label = page([
    ["label", 1, { rect: [0, 100, 402, 48] }],
    ["input", 2, { rect: [16, 114, 20, 20], a: { type: "checkbox" } }],
  ]);
  assert.deepEqual(rulesOf(label), []);
  const sentence = page([
    ["p", 1, { text: "Read the terms before you start", rect: [16, 100, 370, 20] }],
    ["a", 2, { text: "terms", rect: [80, 100, 40, 20], a: { href: "/terms" } }],
  ]);
  assert.deepEqual(rulesOf(sentence), [], "a link in running text");
  assert.deepEqual(rulesOf(page([["button", 1, { label: "Next", rect: [0, 0, 30, 30], a: { disabled: true } }]])), []);
  const div = page([["div", 1, { text: "Spend", rect: [0, 0, 80, 30], clickable: true, a: { tabindex: "0" } }]]);
  assert.deepEqual(rulesOf(div), ["target"], "a focusable element the page listens to clicks on");
  assert.deepEqual(rulesOf(page([["div", 1, { text: "Spend", rect: [0, 0, 80, 30], clickable: true }]])), [], "not focusable: not exposed as a control");
  assert.equal(isControl({ tag: "input", a: { type: "hidden" } }), false);
  assert.equal(touchFrame({ device: "phone", viewport: { w: 1440 } }), true);
  assert.equal(touchFrame({ viewport: { w: 1440, h: 900 } }), false);
  assert.equal(touchFrame({ viewport: { w: 402, h: 874 } }), true);
});

test("small type, cut words and anything past the screen's edge", () => {
  assert.match(linesOf(page([["small", 1, { text: "per week", sel: "small.hint", s: { fs: 10 } }]]))[0], /^the words "per week" \(small\.hint\) are set at 10 px: Impeccable: text under 12 px is hard to read$/);
  assert.deepEqual(rulesOf(page([["small", 1, { text: "per week", s: { fs: 12 } }]]), false), [], "12 px is the floor");
  assert.deepEqual(rulesOf(page([["small", 1, { text: "per week", s: { fs: 11.5 } }]]), false), ["small"], "on a desktop page too");
  /* Body size on a phone: the most used size by characters, headings and display sizes left out. */
  const body = (sizes) => page(sizes.map(([fs, text, tag = "p"]) => [tag, 1, { text, s: { fs } }]));
  const bodyLines = (model, touch = true) => craftProblems(model, { touch, rules: MEASURED }).refusals.filter((one) => one.rule === "body").map((one) => one.line);
  assert.deepEqual(bodyLines(body([[13, "Groceries at the corner shop"], [13, "Coffee with a friend"], [16, "Rent"], [28, "Budget overview for the month", "h1"]])), [
    `most of this screen's words are set at 13 px (2 texts, e.g. "Groceries at the corner shop", "Coffee with a friend"): Impeccable asks at least 14 px for body content, 16 is ideal; keep smaller sizes for short labels`,
  ]);
  assert.deepEqual(bodyLines(body([[16, "Groceries at the corner shop"], [13, "Paid"], [13, "Owed"]])), [], "short labels may be smaller");
  assert.deepEqual(bodyLines(body([[13, "Groceries at the corner shop"]]), false), [], "a desktop page is not judged");
  assert.deepEqual(bodyLines(body([[13, "Spending this month, by category", "h2"], [15, "Rent"]])), [], "headings are left out");
  assert.deepEqual(rulesOf(page([["text", 1, { text: "Mon", inSvg: true, s: { fs: 9 } }]])), [], "words in an svg are the chart's");
  const cut = page([
    ["div", 1, { sel: "div.row", rect: [16, 100, 200, 20], client: [16, 100, 200, 20], s: { ox: "hidden", oy: "hidden" } }],
    ["span", 2, { text: "Groceries and household things", sel: "span.name", rect: [16, 100, 246, 20], textRect: [16, 100, 246, 20] }],
  ]);
  assert.deepEqual(rulesOf(cut), ["clipped"]);
  assert.match(linesOf(cut)[0], /^the words "Groceries and household things" \(span\.name\) run 46 px past their box \(div\.row, which hides what overflows\) with no ellipsis/);
  const ellipsis = structuredClone(cut);
  ellipsis.els[3].s.to = "ellipsis";
  assert.deepEqual(rulesOf(ellipsis), []);
  const clamp = structuredClone(cut);
  clamp.els[3].textRect = [16, 100, 190, 60];
  clamp.els[2].s.lc = "2";
  assert.deepEqual(rulesOf(clamp), [], "a line clamp ends what runs down");
  const scroller = structuredClone(cut);
  scroller.els[2].s.ox = "auto";
  assert.deepEqual(rulesOf(scroller), []);
  const away = structuredClone(cut);
  away.els[3].textRect = [400, 100, 120, 20];
  assert.deepEqual(rulesOf(away), [], "a slide out of view is hidden on purpose, not cut");
  const marked = structuredClone(cut);
  marked.els[3].scrollX = true;
  assert.deepEqual(rulesOf(marked), []);
  const wide = page(
    [
      ["table", 1, { sel: "table.pk-table", rect: [0, 100, 452, 300], s: { bg: "rgb(250, 250, 250)" } }],
      ["td", 2, { text: "Budget", rect: [380, 100, 72, 20] }],
    ],
    { scrollWidth: 452 },
  );
  assert.deepEqual(rulesOf(wide), ["wide"], "said once, at the outermost element");
  assert.match(linesOf(wide)[0], /^table\.pk-table reaches 452 px on a 402 px screen, past its edge, and the page scrolls sideways \(452 px wide\)/);
  const clipped = page([
    ["div", 1, { rect: [0, 0, 402, 300], s: { ox: "hidden" } }],
    ["div", 2, { rect: [300, 0, 402, 300], s: { bg: "rgb(230, 230, 250)" } }],
  ]);
  assert.deepEqual(rulesOf(clipped), [], "inside a box that clips it");
  assert.deepEqual(rulesOf(page([["div", 1, { rect: [0, 0, 500, 10] }]], { scrollWidth: 402 })), [], "a box that paints nothing and widens nothing");
  assert.match(linesOf(page([], { scrollWidth: 430 }))[0], /^the page is 430 px wide on a 402 px screen/);
});

test("emoji as interface, and space taken by what draws nothing", () => {
  assert.deepEqual(rulesOf(page([["button", 1, { text: "🛒", rect: [0, 0, 48, 48] }]])), ["emoji"]);
  assert.deepEqual(rulesOf(page([["span", 1, { text: "☕" }]])), ["emoji"], "a short label");
  assert.deepEqual(rulesOf(page([["p", 1, { text: "Coffee with Sam ☕ before the meeting" }]])), [], "inside a sentence it is content");
  assert.deepEqual(rulesOf(page([["span", 1, { text: "© 2026 Piggy" }]])), []);
  assert.match(linesOf(page([["img", 1, { sel: "img.hero", rect: [0, 0, 120, 120], img: { broken: true } }]]))[0], /^the picture img\.hero takes 120 by 120 px and draws nothing \(its picture did not load\)/);
  assert.deepEqual(rulesOf(page([["img", 1, { rect: [0, 0, 120, 120], img: { nosrc: true } }]])), ["empty"]);
  assert.deepEqual(rulesOf(page([["img", 1, { rect: [0, 0, 16, 16], img: { broken: true } }]])), [], "too small to be a hole");
  assert.deepEqual(rulesOf(page([["canvas", 1, { sel: "canvas#trend", rect: [0, 0, 370, 180], canvas: { blank: true } }]])), ["empty"]);
  assert.deepEqual(rulesOf(page([["svg", 1, { rect: [0, 0, 300, 120], svg: { empty: true } }]])), ["empty"]);
  assert.deepEqual(rulesOf(page([["canvas", 1, { rect: [0, 0, 370, 180], canvas: { blank: false } }]])), []);
});

test("notes stay notes; radii and big spacing a pixel apart are measured, chained values in one line; groups are one line", () => {
  const busy = page([14, 15, 16, 17, 18, 19, 20, 22, 28, 32].map((fs, k) => ["span", 1, { text: `size ${fs}`, s: { fs, ff: ["Inter", "Geist", "Lora", "Mono", "Material Symbols"][k % 5], pad: [k === 2 ? 5 : 0, k === 3 ? 6 : 0, 0, 0] } }]));
  const { refusals, notes } = craftProblems(busy, { touch: true });
  assert.deepEqual(refusals, []);
  assert.match(notes.join("\n"), /^10 type sizes on one screen \(14, 15, 16, 17, 18, 19, 20, 22, 28, 32 px\)/m);
  assert.match(notes.join("\n"), /^4 typefaces on one screen \(Inter, Geist, Lora, Mono\)/m, "an icon font is no typeface");
  assert.match(notes.join("\n"), /spacing values a pixel apart: 5 and 6 px/, "spacing under 8 px is a note");
  const near = page([
    ["div", 1, { sel: "div.card", rect: [16, 40, 370, 80], s: { bg: "rgb(240, 240, 240)", rad: 11, pad: [14, 14, 14, 14] } }],
    ["div", 1, { sel: "div.tile", rect: [16, 140, 370, 80], s: { bg: "rgb(240, 240, 240)", rad: 12, pad: [15, 15, 15, 15] } }],
    ["div", 1, { sel: "div.row", rect: [16, 240, 370, 80], s: { gap: 16 } }],
    ["span", 1, { sel: "span.pill", rect: [16, 340, 80, 24], s: { bg: "rgb(240, 240, 240)", rad: 999 } }],
    ["span", 1, { sel: "span.chip", rect: [116, 340, 80, 24], s: { bg: "rgb(240, 240, 240)", rad: 12.5 } }],
  ]);
  const lines = craftProblems(near, { touch: true, rules: MEASURED }).refusals;
  assert.deepEqual(lines.map((one) => one.rule).sort(), ["radii", "spacing"]);
  assert.equal(lines.find((one) => one.rule === "radii").line, "corner radii 11 px, 12 px sit a pixel apart (11 px on div.card, 12 px on div.tile): use one value", "a pill past half its height is round with any radius");
  assert.equal(lines.find((one) => one.rule === "spacing").line, "spacing values 14 px, 15 px, 16 px sit a pixel apart (padding-top 14 px on div.card, padding-top 15 px on div.tile, gap 16 px on div.row): use one value for each step of one spacing scale (Impeccable layout: one spacing scale)");
  assert.deepEqual(nearRuns([8, 9, 10, 14, 16, 17]), [[8, 9, 10], [16, 17]]);
  /* Nine texts of one size are one line, every one counted. */
  const many = page(Array.from({ length: 9 }, (_, k) => ["small", 1, { text: `tiny ${k}`, sel: k < 6 ? "small" : "em.x", s: { fs: 9 } }]));
  const said = craftProblems(many, { touch: false, rules: MEASURED });
  assert.equal(said.refusals.length, 1);
  assert.equal(said.refusals[0].line, '9 texts at 9 px in small, em.x ("tiny 0", "tiny 1", "tiny 2"): Impeccable: text under 12 px is hard to read');
  assert.deepEqual(said.counts, { small: 1 });
  const { lines: printed, refused, notes: noted } = resultLines([{ id: "a", label: "Budget / 1-ledger" }], { a: said });
  assert.equal(refused, 1);
  assert.equal(noted, 0);
  assert.match(printed[0], /^Budget \/ 1-ledger: 9 texts at 9 px/);
  assert.deepEqual(resultLines([{ id: "b", label: "History" }], { b: { problem: "the page did not load" } }).lines, ["History: could not be measured: the page did not load"]);
});

test("content edges a few pixels apart in one column", () => {
  /* Section headers at 19 px, rows at 23 px: each used twice, unrelated. */
  const column = (more = []) =>
    page([
      ["h2", 1, { text: "Spending", sel: "h2", rect: [19, 100, 150, 20] }],
      ["div", 1, { sel: "div.row", rect: [23, 130, 356, 40], s: { bg: "rgb(246, 248, 252)" } }],
      ["h2", 1, { text: "Goals", sel: "h2", rect: [19, 300, 150, 20] }],
      ["div", 1, { sel: "div.row", rect: [23, 330, 356, 40], s: { bg: "rgb(246, 248, 252)" } }],
      ...more,
    ]);
  const edges = (model) => craftProblems(model, { touch: true, rules: MEASURED }).refusals.filter((one) => one.rule === "edges").map((one) => one.line);
  assert.deepEqual(edges(column()), ['left edges at 19 and 23 px: 2 at 19 ("Spending" (h2), "Goals" (h2)) and 2 at 23 (div.row, div.row): put them on one line or clearly apart (Impeccable polish: align to the grid)']);
  /* 7 px apart is clearly apart; under 1 px is one line. */
  const shifted = column();
  shifted.els[3].rect[0] = 26;
  shifted.els[5].rect[0] = 26;
  assert.deepEqual(edges(shifted), []);
  const once = page([
    ["h2", 1, { text: "Spending", rect: [19, 100, 150, 20] }],
    ["div", 1, { rect: [23, 130, 356, 40], s: { bg: "rgb(246, 248, 252)" } }],
  ]);
  assert.deepEqual(edges(once), [], "each position used at least twice");
  /* A pill's own words inset from the pill, in every copy of it. */
  const pills = page([
    ["span", 1, { sel: "span.pill", rect: [19, 100, 80, 30], s: { bg: "rgb(230, 230, 250)" } }],
    ["span", 2, { text: "Food", rect: [23, 105, 40, 20], s: { disp: "inline" } }],
    ["span", 1, { sel: "span.pill", rect: [19, 200, 80, 30], s: { bg: "rgb(230, 230, 250)" } }],
    ["span", 4, { text: "Rent", rect: [23, 205, 40, 20], s: { disp: "inline" } }],
  ]);
  assert.deepEqual(edges(pills), []);
  /* Left out: centered words, words in a sideways strip, glyphs, icons, a sentence's inline piece, a band as wide as the screen. */
  const left = (props) => edges(page([["h2", 1, { text: "Spending", rect: [19, 100, 150, 20] }], ["h2", 1, { text: "Goals", rect: [19, 300, 150, 20] }], ["p", 1, { text: "Paid", rect: [23, 400, 150, 20], ...props }], ["p", 1, { text: "Owed", rect: [23, 500, 150, 20], ...props }]]));
  assert.equal(left({}).length, 1);
  assert.deepEqual(left({ s: { ta: "center" } }), []);
  assert.deepEqual(left({ scrollX: true }), []);
  assert.deepEqual(left({ text: "›" }), [], "a glyph alone");
  assert.deepEqual(left({ s: { pos: "fixed" } }), [], "a bar fixed to the screen is not compared with what scrolls");
  assert.deepEqual(left({ inSvg: true }), []);
  const sentence = page([
    ["h2", 1, { text: "Spending", rect: [19, 100, 150, 20] }],
    ["h2", 1, { text: "Goals", rect: [19, 300, 150, 20] }],
    ["p", 1, { text: "You spent", rect: [16, 400, 300, 20] }],
    ["b", 4, { text: "$40", rect: [23, 400, 30, 20], s: { disp: "inline" } }],
    ["p", 1, { text: "You saved", rect: [16, 500, 300, 20] }],
    ["b", 6, { text: "$10", rect: [23, 500, 30, 20], s: { disp: "inline" } }],
  ]);
  assert.ok(!edges(sentence).some((one) => /23 px/.test(one)), "inline pieces of a sentence");
  const amounts = page([
    ["h2", 1, { text: "Spending", rect: [19, 100, 150, 20] }],
    ["h2", 1, { text: "Goals", rect: [19, 300, 150, 20] }],
    ["span", 1, { text: "340", rect: [16, 400, 60, 20], textRect: [23, 400, 30, 20] }],
    ["span", 4, { text: "$", rect: [16, 400, 7, 20], s: { disp: "inline" } }],
    ["span", 1, { text: "128", rect: [16, 500, 60, 20], textRect: [23, 500, 30, 20] }],
    ["span", 6, { text: "$", rect: [16, 500, 7, 20], s: { disp: "inline" } }],
  ]);
  assert.deepEqual(edges(amounts), [], "an amount after its own currency sign does not begin the line; the sign is a glyph");
  const band = page([
    ["h2", 1, { text: "Spending", rect: [19, 100, 150, 20] }],
    ["h2", 1, { text: "Goals", rect: [19, 300, 150, 20] }],
    ["div", 1, { rect: [0, 400, 402, 40], s: { bg: "rgb(20, 20, 60)" } }],
    ["div", 1, { rect: [0, 500, 402, 40], s: { bg: "rgb(20, 20, 60)" } }],
    ["i", 1, { rect: [23, 600, 20, 20], s: { bg: "rgb(20, 20, 60)" } }],
    ["i", 1, { rect: [23, 700, 20, 20], s: { bg: "rgb(20, 20, 60)" } }],
  ]);
  assert.deepEqual(edges(band), [], "bands and icons");
  const centered = page([
    ["div", 1, { rect: [0, 0, 402, 900] }],
    ["div", 2, { rect: [101, 100, 200, 40], s: { bg: "rgb(240, 240, 240)" } }],
    ["div", 2, { rect: [101, 200, 200, 40], s: { bg: "rgb(240, 240, 240)" } }],
    ["p", 2, { text: "One", rect: [97, 300, 100, 20] }],
    ["p", 2, { text: "Two", rect: [97, 400, 100, 20] }],
  ]);
  assert.deepEqual(edges(centered), [], "a box centered in its parent");
  /* Right edges: right-aligned words and painted boxes. */
  const right = page([
    ["div", 1, { rect: [16, 100, 370, 40], s: { bg: "rgb(240, 240, 240)" } }],
    ["div", 1, { rect: [16, 200, 370, 40], s: { bg: "rgb(240, 240, 240)" } }],
    ["p", 1, { text: "$12", rect: [300, 300, 82, 20], textRect: [350, 300, 32, 20], s: { ta: "right" } }],
    ["p", 1, { text: "$40", rect: [300, 400, 82, 20], textRect: [350, 400, 32, 20], s: { ta: "right" } }],
  ]);
  assert.match(edges(right).join("\n"), /^right edges at 382 and 386 px: 2 at 382 \("\$12" \(p\), "\$40" \(p\)\) and 2 at 386 \(div, div\)/);
});

test("Impeccable's findings: slop is a plain note, the rest a line of their own rule with its name, snippet, places and first sentence", () => {
  const detected = [
    { antipattern: "ai-color-palette", name: "AI color palette", description: "Purple gradients are a tell. Choose a palette.", category: "slop", snippet: "Purple gradient background", selector: "span.a" },
    { antipattern: "ai-color-palette", name: "AI color palette", description: "Purple gradients are a tell. Choose a palette.", category: "slop", snippet: "Purple gradient background", selector: "span.b" },
    { antipattern: "low-contrast", name: "Low contrast text", description: "Text is hard to read. More words.", category: "quality", snippet: "2.1:1", selector: "p.x" },
    { antipattern: "low-contrast", name: "Low contrast text", description: "Text is hard to read. More words.", category: "quality", snippet: "2.1:1", selector: "p.y" },
  ];
  const { refusals, notes, counts } = craftProblems(page([]), { touch: true, detected, rules: MEASURED });
  assert.deepEqual(refusals, [{ rule: "impeccable", line: "Impeccable: Low contrast text: 2.1:1 (p.x, p.y): Text is hard to read." }]);
  assert.deepEqual(counts, { impeccable: 1 });
  assert.deepEqual(notes, ["Impeccable: AI color palette: Purple gradient background (span.a, span.b)"]);
  const asNoted = craftProblems(page([]), { touch: true, detected });
  assert.deepEqual(asNoted.refusals, [], "by default every Impeccable finding is a note");
  assert.deepEqual(asNoted.notes, ["Impeccable: Low contrast text: 2.1:1 (p.x, p.y): Text is hard to read.", "Impeccable: AI color palette: Purple gradient background (span.a, span.b)"]);
  assert.equal(impeccableOf("/nonexistent-project", "/nonexistent-home"), null);
});

test("pixels: the colors a picture is mostly painted in, and near-duplicate values", () => {
  const data = new Uint8Array(10 * 10 * 4);
  for (let at = 0; at < data.length; at += 4) data.set(at < 70 * 4 ? [250, 250, 250, 255] : [20, 20, 20, 255], at);
  const colors = dominantColors({ w: 10, h: 10, data });
  assert.equal(colors.length, 2);
  assert.deepEqual(colors[0].color, [250, 250, 250]);
  assert.equal(colors[0].share, 0.7);
  assert.deepEqual(nearDuplicates([8, 12, 11, 16, 24, 32, 33, 1, 1.5]), [[11, 12], [32, 33]]);
  assert.deepEqual(nearDuplicates([100, 104]), [[100, 104]], "past 24 px, within 5% of each other");
});

test("only the broken things are refused; contrast, small type and the control size are notes, the largest groups first, a few per kind", () => {
  const busy = page([
    ["span", 1, { text: "secondary", s: { color: "rgb(140, 140, 140)" } }],
    ...Array.from({ length: 5 }, (_, k) => ["button", 1, { label: `Tool ${k}`, sel: "button.tool", rect: [16 + 50 * k, 10, 36, 36] }]),
    ["small", 1, { text: "per week", s: { fs: 10 } }],
    ["img", 1, { sel: "img.hero", rect: [0, 300, 120, 120], img: { broken: true } }],
  ]);
  const { refusals, notes, counts } = craftProblems(busy, { touch: true });
  assert.deepEqual(refusals.map((one) => one.rule), ["empty"]);
  assert.deepEqual(counts, { empty: 1 });
  assert.ok(notes.some((one) => /^the words "secondary" \(span\) are /.test(one)), "contrast is a note");
  assert.ok(notes.some((one) => /^the words "per week" \(small\) are set at 10 px/.test(one)), "small type is a note");
  assert.equal(notes.filter((one) => /is 36 by 36 px/.test(one)).length, RULES.perNote);
  assert.ok(notes.includes(`and ${5 - RULES.perNote} more of the same kind (target)`));
  const { lines, refused, notes: noted } = resultLines([{ id: "a", label: "Budget" }], { a: { refusals, notes, counts } });
  assert.equal(refused, 1);
  assert.equal(noted, notes.length);
  /* The largest group of a noted kind is said first. */
  const groups = page([
    ["small", 1, { text: "one", sel: "small.a", s: { fs: 10 } }],
    ...Array.from({ length: 4 }, (_, k) => ["small", 1, { text: `four ${k}`, sel: "small.b", s: { fs: 9 } }]),
  ]);
  assert.match(craftProblems(groups, { touch: false }).notes[0], /^4 texts at 9 px/);
  assert.deepEqual(RULES.noteRules.slice().sort(), ["body", "contrast", "edges", "impeccable", "radii", "small", "spacing", "target"]);
  assert.ok(lines.some((one) => /^Budget: note: the control "Tool 0"/.test(one)));
  assert.deepEqual(craftProblems(page([["button", 1, { label: "Go", rect: [0, 0, 36, 36] }]]), { touch: true }).refusals, [], "a page with only notes passes");
});

test("a glyph rising above a tight line height and an icon font's word are not cut words; half a line hidden is", () => {
  const box = (textRect, s = {}) =>
    page([
      ["div", 1, { sel: "div.line", rect: [16, 100, 300, 64], client: [16, 100, 300, 64], s: { ox: "hidden", oy: "hidden" } }],
      ["span", 2, { text: "$1,330.90", sel: "span.giant", rect: [16, 100, 200, 64], textRect, s: { fs: 72, ...s } }],
    ]);
  assert.deepEqual(rulesOf(box([16, 90, 200, 84])), [], "10 px above and below a 72 px number");
  assert.deepEqual(rulesOf(box([16, 100, 200, 110])), ["clipped"], "46 px of a 72 px line hidden");
  assert.deepEqual(rulesOf(box([16, 100, 302, 64])), [], "2 px across is within the slack");
  const icon = page([
    ["span", 1, { sel: "span.material-symbols-rounded", rect: [16, 100, 24, 24], client: [16, 100, 24, 24], s: { ox: "hidden", oy: "hidden", ff: "\"Material Symbols Rounded\"" }, text: "chevron_right", textRect: [16, 100, 96, 24] }],
  ]);
  assert.deepEqual(rulesOf(icon), []);
});

test("a whole-screen direction still drawing today's screen did not apply; a part of a screen is left to the round", () => {
  const rows = (prefix) => Array.from({ length: 10 }, (_, k) => ["p", 1, { text: `${prefix} row ${k}`, rect: [16, 60 + 30 * k, 300, 20] }]);
  const today = page(rows("Groceries"));
  const same = page(rows("Groceries"));
  const other = page(Array.from({ length: 10 }, (_, k) => ["h3", 1, { text: `Pocket ${k}`, rect: [16 + 190 * (k % 2), 60 + 120 * Math.floor(k / 2), 170, 24], s: { fs: 20, fw: 700 } }]));
  const unapplied = sameAsToday(same, today, { whole: true, sameness });
  assert.equal(unapplied.share, 1);
  assert.equal(unapplied.todayBlocks, 10);
  assert.match(craftProblems({ ...same, sameAsToday: unapplied }, { touch: true }).refusals[0].line, /^the page still draws today's design with the direction switched on: 100% of today's screen is drawn unchanged, from "Groceries row 0"\. The direction did not apply/);
  assert.deepEqual(craftProblems({ ...other, sameAsToday: sameAsToday(other, today, { whole: true, sameness }) }, { touch: true }).refusals, []);
  assert.deepEqual(craftProblems({ ...same, sameAsToday: { ...unapplied, whole: false } }, { touch: true }).refusals, [], "a slot's part is the round's to judge");
  assert.deepEqual(craftProblems({ ...same, sameAsToday: { ...unapplied, todayBlocks: 3 } }, { touch: true }).refusals, [], "too little to judge");
  assert.equal(blocksOf(today).length, 10);
  const marked = page([["div", 1, { text: "inside", inOption: true }], ["p", 1, { text: "outside" }]]);
  marked.els[2].inOption = true;
  assert.equal(optionCovers(marked), 0.5);
  assert.equal(todayRouteOf("/?explore=piggy/budget/1-pace&state=default"), "/");
  assert.equal(todayRouteOf("/tasks?tab=open&explore=t/a/1-b&state=s#top"), "/tasks?tab=open#top");
});

test("today's screen is kept per finished base, by everything that changes what it draws", () => {
  assert.equal(todayCacheDir("/p/design-canvas", "main", null), null, "no finished base, nothing kept");
  const one = todayCacheDir("/p/design-canvas", "main", { at: "2026-11-25T13:24:52.341Z" });
  assert.match(one, /^\/p\/design-canvas\/rounds\/main\/today\/[0-9a-f]{12}$/);
  assert.notEqual(todayCacheDir("/p/design-canvas", "main", { at: "2026-11-25T14:00:00.000Z" }), one, "a base marked again starts empty");
  const frame = { route: "/?explore=main/budget/1-ledger", steps: [{ click: "History" }], viewport: { w: 402, h: 874 }, device: "phone" };
  const key = todayKey("http://localhost:8780", frame, "/", { clock: "2026-11-13T18:40:00" });
  assert.equal(todayKey("http://localhost:8780", { ...frame, route: "/?explore=main/budget/2-plain" }, "/", { clock: "2026-11-13T18:40:00" }), key, "every direction shares today's screen");
  assert.notEqual(todayKey("http://localhost:8780", { ...frame, steps: [] }, "/", { clock: "2026-11-13T18:40:00" }), key);
  assert.notEqual(todayKey("http://localhost:8780", { ...frame, viewport: { w: 390, h: 844 } }, "/", { clock: "2026-11-13T18:40:00" }), key);
  assert.notEqual(todayKey("http://localhost:8780", frame, "/", { clock: "2026-11-14T09:00:00" }), key);
});

test("the round's craft lines never block it: what is left is listed per option, and a direction whose look check passed on its files now is not handed back", () => {
  const [mk, rm, touch, write, p] = [mkdirSync, rmSync, utimesSync, writeFileSync, path];
  const dir = mkdtempSync(path.join(tmpdir(), "craft-lines-"));
  try {
    const explore = p.join(dir, "project", "explore", "home");
    mk(p.join(explore, "budget"), { recursive: true });
    mk(p.join(dir, "rounds", "home"), { recursive: true });
    write(p.join(explore, "directions.json"), JSON.stringify({ directions: [{ id: "1-ring" }, { id: "2-plain" }] }));
    for (const id of ["1-ring", "2-plain"]) write(p.join(explore, "budget", `${id}.js`), "");
    const past = new Date(Date.now() - 60_000);
    for (const id of ["1-ring", "2-plain"]) touch(p.join(explore, "budget", `${id}.js`), past, past);
    write(p.join(dir, "rounds", "home", "look-1-ring.json"), "{}");
    const frames = [{ id: "budget-1-ring", label: "Ring" }, { id: "budget-2-plain", label: "Plain" }];
    const results = { "budget-1-ring": { refusals: [{ line: "a gradient" }], notes: [] }, "budget-2-plain": { refusals: [{ line: "low contrast" }], notes: ["type sizes"] } };
    const out = craftLinesOf(frames, results, { canvasDir: dir, slug: "home" });
    assert.deepEqual(out.refused, [], "nothing keeps the round off the canvas");
    assert.deepEqual(out.left, { Plain: ["low contrast"] });
    assert.ok(out.notes.includes("left to fix in Plain: low contrast") && out.notes.includes("Plain: type sizes"));
    /* Without the project, every line is left to fix, still blocking nothing. */
    assert.deepEqual(craftLinesOf(frames, results).left, { Ring: ["a gradient"], Plain: ["low contrast"] });
  } finally {
    rm(dir, { recursive: true, force: true });
  }
});

test("on a page that marks the option's part, only what is inside it is measured; the app's own header around it never is", () => {
  /* The app's header: a small pale link, 11 px words and spacing a pixel apart, all outside the option's part. */
  const header = [
    ["header", 1, { sel: "header.app", rect: [0, 0, 402, 60], s: { pad: [12, 16, 12, 16] } }],
    ["a", 2, { sel: "a.home", text: "Home", rect: [16, 20, 40, 20], a: { href: "/" }, s: { fs: 11, color: "rgb(200, 200, 200)", pad: [13, 0, 13, 0] } }],
  ];
  const slot = ["main", 1, { sel: "main.slot", rect: [0, 80, 402, 700], inOption: true }];
  const good = ["p", 4, { sel: "p.body", text: "Visitors this week", rect: [16, 100, 300, 24], inOption: true }];
  const outsideOnly = craftProblems(page([...header, slot, good], { marked: true }), { touch: true, rules: MEASURED });
  assert.deepEqual(outsideOnly.refusals.map((one) => one.line), [], "nothing outside the part is measured");
  /* The same faults inside the part are measured. */
  const inside = ["a", 4, { sel: "a.inside", text: "More", rect: [16, 140, 40, 20], inOption: true, a: { href: "/more" }, s: { fs: 11, color: "rgb(200, 200, 200)" } }];
  const found = craftProblems(page([...header, slot, good, inside], { marked: true }), { touch: true, rules: MEASURED }).refusals;
  assert.deepEqual([...new Set(found.map((one) => one.rule))].sort(), ["contrast", "small", "target"]);
  assert.ok(found.every((one) => one.line.includes("More") || one.line.includes("a.inside")), found.map((one) => one.line).join("\n"));
  /* With no mark, the whole page is measured, the header included. */
  const plain = (one) => [one[0], one[1], { ...one[2], inOption: undefined }];
  const whole = rulesOf(page([...header, slot, good].map(plain), { marked: false }));
  for (const rule of ["contrast", "small", "target", "spacing"]) assert.ok(whole.includes(rule), `${rule} in ${whole.join(", ")}`);
  /* A page read before the mark was recorded counts as marked when any element is inside it; pixel reads go only inside. */
  const legacy = page([...header, slot, good, inside]);
  assert.equal(judgedOf(legacy)(legacy.els[3]), false);
  assert.equal(judgedOf(legacy)(legacy.els[6]), true);
  assert.deepEqual(pixelSuspects(page([...header, slot, good, inside], { marked: true })), [6]);
});

test("words in lab() or oklch() are measured like rgb(); words in a color that cannot be read are not judged", () => {
  const dark = page([["p", 1, { sel: "p.lab", text: "Total visitors", s: { color: "lab(7.78201 -0.0000149012 0)" } }]]);
  assert.deepEqual(rulesOf(dark), []);
  assert.ok(contrastOf(dark.els[2], { ancestors: function* () {}, rules: RULES }).ratio > 15);
  const pale = page([["p", 1, { sel: "p.oklch", text: "Total visitors", s: { color: "oklch(0.9 0 0)" } }]]);
  assert.deepEqual(rulesOf(pale), ["contrast"]);
  const unknown = page([["p", 1, { sel: "p.var", text: "Total visitors", s: { color: "var(--ink)" } }]]);
  assert.deepEqual(rulesOf(unknown), []);
  const onUnknown = page([["div", 1, { sel: "div.box", rect: [0, 0, 402, 200], s: { bg: "var(--surface)" } }], ["p", 2, { sel: "p.on", text: "Total", s: { color: "rgb(200, 200, 200)" } }]]);
  assert.deepEqual(rulesOf(onUnknown), [], "words on a fill that cannot be read are not judged");
});
