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

test("contrast: words under 14 px need 7 to 1, words of 14 px and up 4.5 to 1, large words 4.5 to 1", () => {
  const found = qualityProblems(
    page(
      { sel: "span.cents", text: ".00", s: { fs: 12, color: "rgb(163, 49, 31)" } },
      { sel: "p.body", text: "Spent today", s: { fs: 14, color: "rgb(163, 49, 31)" } },
    ),
  );
  const lines = found.map((one) => one.line).join("\n");
  assert.match(lines, /the words "\.00" \(span\.cents\): #a3311f on #ffffff is 6\.\d\d to 1; text under 14 px needs 7 to 1/);
  assert.doesNotMatch(lines, /Spent today/, "6.9 to 1 at 14 px passes 4.5 to 1");
});

test("a gradient one of the direction's reference pictures shows, by the notes beside it, passes; one no picture shows is refused", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "option-quality-"));
  try {
    mkdirSync(path.join(dir, "project", "explore", "home"), { recursive: true });
    mkdirSync(path.join(dir, "evidence", "home", "references", "trends"), { recursive: true });
    writeFileSync(path.join(dir, "evidence", "home", "references", "trends", "notes.md"), "# trends references\n\nring-1a2b: Ring app. Centered big amount in gradient, an area chart.\nplain-3c4d: Plain app. White cards.\n");
    writeFileSync(
      path.join(dir, "project", "explore", "home", "directions.json"),
      JSON.stringify({ directions: [
        { id: "1-ring", references: [{ ref: "references/trends/ring-1a2b.webp", page: "trends", takes: "the centered amount" }] },
        { id: "2-plain", references: [{ ref: "references/trends/plain-3c4d.webp", page: "trends", takes: "white cards" }] },
      ] }),
    );
    const band = { sel: "div.band", tag: "div", rect: [0, 0, 402, 206], s: { bgg: "linear-gradient(rgb(58, 58, 58), rgb(20, 20, 20))" } };
    const ring = referencesOf({ canvasDir: dir, slug: "home", frameId: "budget-1-ring" });
    assert.match(ring, /amount in gradient/, "the notes of every picture of the direction are read");
    assert.equal(qualityProblems(page(band), { references: ring }).filter((one) => one.rule === "gradient").length, 0);
    const plain = referencesOf({ canvasDir: dir, slug: "home", frameId: "trends-2-plain" });
    assert.equal(qualityProblems(page(band), { references: plain }).filter((one) => one.rule === "gradient").length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("separate blocks: a label 0 px under a card, and a button over a keypad row, are refused naming both; spaced blocks and one list's rows pass", () => {
  const card = { sel: "div.card", tag: "div", rect: [16, 16, 370, 100], s: { bg: "rgb(238, 242, 241)" } };
  const label = { sel: "h3.label", tag: "h3", text: "Set aside", rect: [16, 116, 200, 24] };
  const lines = qualityProblems(page(card, label)).filter((one) => one.rule === "touching").map((one) => one.line);
  assert.equal(lines.length, 1, lines.join("\n"));
  assert.match(lines[0], /"Set aside" \(h3\.label\)|div\.card/);
  assert.match(lines[0], /touch with no gap/);
  const row = { sel: "div.kp-row", tag: "div", rect: [0, 500, 402, 72], s: { bg: "rgb(230, 230, 230)" } };
  const pay = { sel: "button.pay", tag: "button", text: "Pay", rect: [100, 480, 200, 48], s: { bg: "rgb(0, 0, 0)", color: "rgb(255, 255, 255)" } };
  const over = qualityProblems(page(row, pay)).filter((one) => one.rule === "touching").map((one) => one.line);
  assert.equal(over.length, 1);
  assert.match(over[0], /overlap by 200 by 28 px/);
  const spaced = { ...label, rect: [16, 132, 200, 24] };
  assert.equal(qualityProblems(page(card, spaced)).filter((one) => one.rule === "touching").length, 0, "a 16 px gap passes");
  const rows = [0, 1, 2].map((k) => ({ sel: "div.row", tag: "div", rect: [16, 16 + k * 50, 370, 50], s: { bg: "rgb(238, 242, 241)" } }));
  assert.equal(qualityProblems(page(...rows)).filter((one) => one.rule === "touching").length, 0, "rows of one list meet by design");
});

test("inside one fixed sheet, a key row under a pill is refused; a fixed bar over scrolling content is not", () => {
  const sheet = { sel: "div.sheet", tag: "div", rect: [0, 300, 402, 574], s: { bg: "rgb(99, 222, 74)", pos: "fixed" } };
  const zero = { sel: "button.key", tag: "button", text: "0", p: 2, rect: [60, 690, 80, 40], s: { color: "rgb(0, 0, 0)" } };
  const back = { sel: "button.pill", tag: "button", text: "Got back", p: 2, rect: [20, 710, 170, 50], s: { bg: "rgb(80, 200, 60)", color: "rgb(0, 0, 0)" } };
  const inSheet = qualityProblems(page(sheet, zero, back)).filter((one) => one.rule === "touching");
  assert.equal(inSheet.length, 1, inSheet.map((one) => one.line).join("\n"));
  assert.match(inSheet[0].line, /overlap by/);
  const bar = { sel: "nav.bar", tag: "nav", rect: [0, 780, 402, 94], s: { bg: "rgb(20, 20, 20)", pos: "fixed" } };
  const card = { sel: "div.card", tag: "div", rect: [16, 700, 370, 120], s: { bg: "rgb(238, 242, 241)" } };
  assert.equal(qualityProblems(page(bar, card)).filter((one) => one.rule === "touching").length, 0, "a bar fixed over the page scrolls apart from it");
});

test("a control with no fill, border or readable words against what is behind it is refused; one with any of them passes", () => {
  const ghost = { sel: "button.ghost", tag: "button", text: "Add", rect: [16, 16, 120, 44], s: { color: "rgb(245, 245, 245)" } };
  const found = qualityProblems(page(ghost)).filter((one) => one.rule === "invisible").map((one) => one.line);
  assert.equal(found.length, 1);
  assert.match(found[0], /"Add" \(button\.ghost\) has no fill, border or words that stand out from what is behind it \(#ffffff\)/);
  const filled = { ...ghost, sel: "button.fill", s: { color: "rgb(245, 245, 245)", bg: "rgb(20, 20, 20)" } };
  const bordered = { ...ghost, sel: "button.edge", rect: [16, 80, 120, 44], s: { color: "rgb(245, 245, 245)", bw: 4, bc: "rgb(120, 120, 120)" } };
  const worded = { ...ghost, sel: "button.words", rect: [16, 140, 120, 44], s: { color: "rgb(29, 29, 31)" } };
  assert.equal(qualityProblems(page(filled, bordered, worded)).filter((one) => one.rule === "invisible").length, 0);
});

test("words and links in lab() or oklch() are read: a dark gray link on white passes contrast and is not invisible; a pale one is still refused", () => {
  /* Tailwind v4 neutral-900 as Chrome reports it, on the white body. */
  const link = { sel: "a.inline-flex.items-center", tag: "a", text: "Overview", rect: [16, 16, 120, 32], a: { href: "/" }, s: { color: "lab(7.78201 -0.0000149012 0)" } };
  const tab = { sel: "button.tab", tag: "button", text: "URL", rect: [16, 60, 80, 32], s: { color: "oklch(0.205 0 0)", bg: "lab(98.26 0 0 / 0)" } };
  const field = { sel: "input.search", tag: "input", text: "", rect: [16, 100, 200, 32], ph: { text: "Search", color: "lab(48.496 0 0)" }, s: { bg: "color(srgb 1 1 1)" } };
  const found = qualityProblems(page(link, tab, field));
  assert.deepEqual(found.map((one) => one.line), [], "readable words in any color form pass");
  const pale = { ...link, sel: "a.pale", s: { color: "lab(96 0 0)" } };
  const lines = qualityProblems(page(pale)).map((one) => one.line).join("\n");
  assert.match(lines, /the words "Overview" \(a\.pale\): #f\w{5} on #ffffff is 1\.\d\d to 1/);
  assert.match(lines, /"Overview" \(a\.pale\) has no fill, border or words that stand out/);
});

test("a color that cannot be read is never counted as a fault", () => {
  const link = { sel: "a.mystery", tag: "a", text: "Docs", rect: [16, 16, 120, 32], a: { href: "/" }, s: { color: "color(unknown-space 0.1 0.1 0.1)" } };
  assert.deepEqual(qualityProblems(page(link)).map((one) => one.line), []);
  const onUnknown = { sel: "p.on", tag: "p", text: "Total", s: { color: "rgb(200, 200, 200)" }, p: 2 };
  const box = { sel: "div.box", tag: "div", rect: [0, 0, 402, 200], s: { bg: "var(--surface)" } };
  assert.deepEqual(qualityProblems(page(box, onUnknown)).filter((one) => one.rule === "contrast"), [], "words on a fill that cannot be read are not judged");
});

test("on a page that marks the option's part, only the elements inside it are judged; the app's own header around it never is", () => {
  const marked = (els) => ({ ...page(...els), marked: true });
  /* The app's header link: pale words on white, no fill or border, touching the header bar; all outside the option's part. */
  const bar = { sel: "header.app", tag: "header", rect: [0, 0, 402, 48], s: { bg: "rgb(240, 240, 240)" } };
  const headerLink = { sel: "a.home", tag: "a", text: "Home", rect: [16, 48, 120, 32], a: { href: "/" }, s: { color: "rgb(250, 250, 250)" } };
  const slot = { sel: "main.slot", tag: "main", rect: [0, 100, 402, 700], inOption: true };
  const good = { sel: "p.body", tag: "p", text: "Visitors", rect: [16, 120, 200, 24], inOption: true, s: { color: "rgb(29, 29, 31)" } };
  assert.deepEqual(qualityProblems(marked([bar, headerLink, slot, good])).map((one) => one.line), []);
  /* The same faults inside the part are refused. */
  const paleInside = { ...headerLink, sel: "a.inside", rect: [16, 200, 120, 32], inOption: true };
  const inside = qualityProblems(marked([bar, headerLink, slot, paleInside]));
  assert.deepEqual([...new Set(inside.map((one) => one.rule))].sort(), ["contrast", "invisible"]);
  assert.ok(inside.every((one) => one.line.includes("a.inside")), inside.map((one) => one.line).join("\n"));
  /* With no mark on the page, the whole page is judged, header included. */
  const whole = qualityProblems(page(bar, headerLink)).map((one) => one.rule);
  assert.ok(whole.includes("contrast") && whole.includes("invisible") && whole.includes("touching"), whole.join(", "));
  /* A marked page whose option draws nothing judges nothing of the app around it. */
  assert.deepEqual(qualityProblems(marked([bar, headerLink])), []);
});
