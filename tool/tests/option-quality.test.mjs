/**
 * The quality floor's measures, on pages read into plain data (option-quality.mjs `qualityProblems` and its helpers). No browser:
 * the browser half is option-quality.browser.test.mjs.
 *
 *   node --test tool/tests/option-quality.test.mjs
 *
 * What these tests prove:
 *   - Contrast at 4.5 to 1 for every size, large words (24 px, or 18.66 px bold) included; a line names the
 *     words, both colors and the ratio; words that pass, disabled words and words painted through a gradient are not judged by
 *     color; a placeholder is judged like words; a ground read from the pixels wins.
 *   - An icon whose glyph is under 3 to 1 against its ground is refused; one that reaches it passes; a glyph under 4% of its box
 *     is not judged (never by its plate); covered words and icons (`cov`) are not measured.
 *   - Gradient text is refused, naming its words.
 *   - A background gradient is refused when the direction's references are known and none names a gradient; it passes when one
 *     does, when the references are unknown, and when it only fades one color to transparent.
 *   - Three typefaces on one screen are refused; two pass; an icon font is not a typeface.
 *   - Impeccable's low-contrast and gradient-text findings are split out to refuse; its other findings stay notes.
 *   - `referencesOf` reads the direction of a round's screen id and keeps the references of that page and of no page.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { qualityProblems, referencesOf, splitDetected, visibleGradient } from "../option-quality.mjs";

/* A page: the html and body, then the given elements as children of the body (or of `p`). */
const page = (...els) => ({
  viewport: { w: 402, h: 874 },
  els: [
    { i: 0, p: -1, tag: "html", sel: "html", text: "", rect: [0, 0, 402, 874], s: { bg: "rgba(0, 0, 0, 0)", op: 1 } },
    { i: 1, p: 0, tag: "body", sel: "body", text: "", rect: [0, 0, 402, 874], s: { bg: "rgb(255, 255, 255)", op: 1 } },
    ...els.map((el, k) => ({ i: k + 2, p: 1, tag: "p", text: "", rect: [16, 16 + k * 40, 200, 30], a: {}, ...el, s: { fs: 16, fw: 400, ff: "Inter, sans-serif", color: "rgb(29, 29, 31)", bg: "rgba(0, 0, 0, 0)", op: 1, ...el.s } })),
  ],
});
const rules = (list) => list.map((one) => one.rule);

test("contrast: 4.5 to 1 for every size, large words included, each line naming the words, both colors and the ratio", () => {
  const found = qualityProblems(
    page(
      { sel: "p.pale", text: "Left this month", s: { color: "rgb(150, 150, 150)" } },
      { sel: "p.fine", text: "Spent today", s: { color: "rgb(100, 100, 100)" } },
      { sel: "h1.big", tag: "h1", text: "$0", s: { fs: 64, fw: 700, color: "rgb(20, 120, 60)", bg: "rgb(30, 200, 90)" } },
      { sel: "h2.bold", tag: "h2", text: "Budget", s: { fs: 19, fw: 700, color: "rgb(140, 140, 140)" } },
      { sel: "div.ca-kamt", tag: "div", text: "$0", s: { fs: 88, fw: 600, color: "rgb(10, 90, 40)", bg: "rgb(22, 204, 88)" } },
      { sel: "button.off", tag: "button", text: "Save", a: { disabled: true }, s: { color: "rgb(200, 200, 200)" } },
    ),
  );
  const lines = found.map((one) => one.line).join("\n");
  assert.match(lines, /the words "Left this month" \(p\.pale\): #969696 on #ffffff is 2\.\d\d to 1; text needs 4\.5 to 1 \(WCAG 2: AA 1\.4\.3, AAA 1\.4\.6 for large text\)/);
  assert.match(lines, /the words "\$0" \(h1\.big\): #14783c on #1ec85a is 2\.50 to 1; large text needs 4\.5 to 1/);
  assert.match(lines, /the words "Budget" \(h2\.bold\): #8c8c8c on #ffffff is 3\.\d\d to 1; large text needs 4\.5 to 1/);
  assert.match(lines, /the words "\$0" \(div\.ca-kamt\): #0a5a28 on #16cc58 is 3\.92 to 1; large text needs 4\.5 to 1/, "an 88 px amount at 3.92 to 1 is refused");
  assert.doesNotMatch(lines, /Spent today|Save/, "passing words and disabled words are not refused");
  assert.ok(rules(found).every((rule) => rule === "contrast"));
});

test("18.66 px bold is large text and needs 4.5 to 1 like any words; a placeholder is judged as words; a ground read from the pixels wins over the fills", () => {
  const found = qualityProblems(
    page(
      { sel: "h2.bold", tag: "h2", text: "Budget", s: { fs: 18.66, fw: 700, color: "rgb(130, 130, 130)" } },
      { sel: "input.note", tag: "input", text: "", ph: { text: "Note (optional)", color: "rgb(117, 117, 117)" }, s: { bg: "rgb(28, 28, 30)" } },
      { sel: "span.on-photo", tag: "span", text: "Paid", s: { color: "rgb(255, 255, 255)" }, pixelGround: [{ color: [240, 240, 240], share: 1 }] },
    ),
  );
  const lines = found.map((one) => one.line).join("\n");
  assert.match(lines, /the words "Budget" \(h2\.bold\): #828282 on #ffffff is 3\.\d\d to 1; large text needs 4\.5 to 1/);
  assert.match(lines, /the placeholder "Note \(optional\)" \(input\.note\): #757575 on #1c1c1e is 3\.\d\d to 1; text needs 4\.5 to 1/);
  assert.match(lines, /the words "Paid" \(span\.on-photo\): #ffffff on #f0f0f0 is 1\.\d\d to 1/);
});

test("an icon under 3 to 1 against its ground is refused, one that reaches it passes", () => {
  const found = qualityProblems(
    page(
      { sel: "svg.pale", tag: "svg", label: "Settings", iconPixels: [{ color: [255, 255, 255], share: 0.7 }, { color: [205, 205, 205], share: 0.3 }] },
      { sel: "svg.dark", tag: "svg", label: "Close", iconPixels: [{ color: [255, 255, 255], share: 0.7 }, { color: [40, 40, 40], share: 0.3 }] },
    ),
  );
  assert.deepEqual(rules(found), ["icon"]);
  assert.match(found[0].line, /the icon "Settings" \(svg\.pale\): #cdcdcd on #ffffff is 1\.\d\d to 1; an icon that carries meaning needs 3 to 1 \(WCAG 2 AA, 1\.4\.11\)/);
});

test("a glyph under 4% of its box is skipped, not judged by its plate; covered words and icons are not measured", () => {
  const found = qualityProblems(
    page(
      { sel: "svg.plate", tag: "svg", label: "Back", iconPixels: [{ color: [0, 0, 0], share: 0.5 }, { color: [28, 28, 30], share: 0.47 }, { color: [255, 255, 255], share: 0.03 }] },
      { sel: "svg.under", tag: "svg", label: "Gear", cov: true, iconPixels: [{ color: [255, 255, 255], share: 0.7 }, { color: [220, 220, 220], share: 0.3 }] },
      { sel: "p.under", text: "4 days left", cov: true, s: { color: "rgb(200, 200, 200)" } },
    ),
  );
  assert.deepEqual(found, []);
});

test("gradient text is refused, naming its words; its words are not judged by color", () => {
  const found = qualityProblems(
    page({ sel: "h1.hero", tag: "h1", text: "Save more", s: { fs: 32, btc: true, tfc: "rgba(0, 0, 0, 0)", bgg: "linear-gradient(90deg, rgb(124, 58, 237), rgb(192, 38, 211))", color: "rgb(250, 250, 250)" } }),
  );
  assert.deepEqual(rules(found), ["gradient-text"]);
  assert.match(found[0].line, /the words "Save more" \(h1\.hero\) are painted with a gradient \(linear-gradient/);
});

test("a background gradient: refused when known references name none; passes when one does, when unknown, and for a fade", () => {
  const band = { sel: "div.card", tag: "div", rect: [0, 100, 402, 160], s: { bgi: true, bgg: "linear-gradient(rgb(124, 58, 237), rgb(30, 64, 175))" } };
  const fade = { sel: "div.scrim", tag: "div", rect: [0, 300, 402, 120], s: { bgi: true, bgg: "linear-gradient(rgba(0, 0, 0, 0), rgba(0, 0, 0, 0.6))" } };
  const known = JSON.stringify({ references: [{ of: "Cash App, Pay keypad", takes: "a green field with a heavy amount" }], look: { font: "Golos" } });
  const refused = qualityProblems(page(band, fade), { references: known });
  assert.deepEqual(rules(refused), ["gradient"]);
  assert.match(refused[0].line, /div\.card paints a gradient background \(linear-gradient\(rgb\(124, 58, 237\), rgb\(30, 64, 175\)\), 402 by 160 px\) that none of this direction's references or its look names/);
  assert.deepEqual(qualityProblems(page(band), { references: JSON.stringify({ references: [{ takes: "a soft violet gradient header" }] }) }), []);
  assert.deepEqual(qualityProblems(page(band), { references: null }), []);
  assert.equal(visibleGradient(fade.s.bgg), false);
  assert.equal(visibleGradient(band.s.bgg), true);
});

test("three typefaces on one screen are refused, two pass, an icon font is no typeface", () => {
  const two = [
    { sel: "h1", tag: "h1", text: "Budget", s: { ff: "Golos Text, sans-serif" } },
    { sel: "p", text: "Left", s: { ff: "Inter, sans-serif" } },
    { sel: "i.icon", tag: "i", text: "home", s: { ff: "Material Symbols Rounded" } },
  ];
  assert.deepEqual(qualityProblems(page(...two)), []);
  const three = qualityProblems(page(...two, { sel: "code", tag: "code", text: "45.20", s: { ff: "Menlo, monospace" } }));
  assert.deepEqual(rules(three), ["families"]);
  assert.match(three[0].line, /3 typefaces on one screen \(Golos Text on "Budget" \(h1\), Inter on "Left" \(p\), Menlo on "45\.20" \(code\)\): use 2 at most/);
});

test("Impeccable: low contrast and gradient text refuse, its other findings stay notes", () => {
  const detected = [
    { antipattern: "low-contrast", name: "Low contrast text", category: "quality", selector: "p.pale", description: "Text does not meet WCAG AA. More." },
    { antipattern: "gradient-text", name: "Gradient text", category: "slop", selector: "h1" },
    { antipattern: "overused-font", name: "Overused font", category: "slop", selector: "body" },
  ];
  const { refused, rest } = splitDetected(detected);
  assert.deepEqual(refused.map((one) => one.antipattern), ["low-contrast", "gradient-text"]);
  assert.deepEqual(rest.map((one) => one.antipattern), ["overused-font"]);
  const found = qualityProblems(page(), { detected: refused });
  assert.deepEqual(rules(found), ["impeccable", "impeccable"]);
  assert.match(found[0].line, /^Impeccable: Low contrast text: \(p\.pale\): Text does not meet WCAG AA\.$/);
});

test("referencesOf: the direction of a round's screen, with the references of its page and of no page", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "option-quality-"));
  try {
    mkdirSync(path.join(dir, "project", "explore", "home"), { recursive: true });
    writeFileSync(
      path.join(dir, "project", "explore", "home", "directions.json"),
      JSON.stringify({ directions: [{ id: "1-big-number", look: { font: "Golos" }, references: [{ takes: "green field", page: "spend" }, { takes: "violet gradient", page: "budget" }, { takes: "black pill" }] }] }),
    );
    const text = referencesOf({ canvasDir: dir, slug: "home", frameId: "spend-1-big-number" });
    assert.match(text, /green field/);
    assert.match(text, /black pill/);
    assert.doesNotMatch(text, /violet gradient/);
    assert.equal(referencesOf({ canvasDir: dir, slug: "home", frameId: "spend-9-other" }), null);
    assert.equal(referencesOf({ canvasDir: dir, slug: "nope", frameId: "spend-1-big-number" }), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
