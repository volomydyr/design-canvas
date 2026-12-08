/**
 * The one way a new look's option loads its plan's font: a stylesheet link to the copy of that font saved in the project, in the
 * folder the app serves (`/design-canvas-fonts/<family>/font.css`), written in the option file. The option check (option-lint.mjs
 * `planFontSheet`), the builder's brief (explore-brief.mjs `FONT_SHEET`) and the font download (explore-assets.mjs `saveLocalFont`)
 * agree on it.
 *
 *   node --test tool/tests/look-keeps-today-font.test.mjs
 *
 * What these tests prove:
 *   - In a new look, a link to the plan's own saved font families passes the option check, a group the plan names ("Noto Sans
 *     families") included; a link to another family, to a font on another host, a <style> block and an inline painting style
 *     stay refused.
 *   - In a product look, the same link is refused as before.
 *   - The address the brief gives passes the option check once the font is saved.
 */
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";

import { FONT_SHEET, NEW_LOOK_OPTION } from "../explore-brief.mjs";
import { lintOption, newLookOf, planFontSheet, projectTypescript } from "../option-lint.mjs";
import { scratch, write } from "./explore-start-helpers.mjs";

const SLUG = "website";
const ID = "1-linear";
const FONT = "Onest, from Google Fonts, Noto Sans families after it for other scripts";
const QUESTION = { id: "overview", surface: "Website overview", states: [{ id: "default" }] };

/** A project whose one direction has the look `lookCase`, with Onest and Noto Sans JP saved; returns the option file's path. */
function project(lookCase) {
  const root = scratch("look-font");
  write(root, "package.json", JSON.stringify({ name: "app", private: true }));
  write(root, `design-canvas/project/explore/${SLUG}/directions.json`, JSON.stringify({ directions: [{ id: ID, look: { case: lookCase, font: FONT, icons: "Phosphor regular 2.1.1" } }] }));
  for (const family of ["onest", "noto-sans-jp"]) write(root, `public/design-canvas-fonts/${family}/font.css`, `@font-face { font-family: '${family}'; src: url(./${family}-1.woff2); }\n`);
  return { root, file: path.join(root, "design-canvas", "project", "explore", SLUG, "overview", `${ID}.tsx`) };
}
const option = (body) =>
  `export const option = { label: "Dense lists with a side rail", note: "Dense grouped lists" };\nexport const states = {\n  default: () => (\n    <div data-look="linear">\n${body}\n    </div>\n  ),\n};\n`;
/** The option check's lines about styles of the option's own. */
const styleLines = ({ root, file }, body) =>
  lintOption({ ts: projectTypescript(root), root, file, text: option(body), question: QUESTION, words: [] }).problems.filter((line) => /stylesheet|<style>|<link>|positions or paints|font/.test(line));

test("in a new look, links to the plan's own saved font families pass; any other style of its own stays refused", () => {
  const fresh = project("new look");
  assert.equal(newLookOf(fresh.file)?.font, FONT);
  assert.deepEqual(
    styleLines(fresh, `      <link rel="stylesheet" href="/design-canvas-fonts/onest/font.css" />\n      <link rel="stylesheet" href="/design-canvas-fonts/noto-sans-jp/font.css" />`),
    [],
    "the plan's font, a group it names included",
  );
  const other = styleLines(fresh, `      <link rel="stylesheet" href="/design-canvas-fonts/inter/font.css" />`);
  assert.equal(other.length, 1);
  assert.match(other[0], /a stylesheet link that is not the plan's font: a new look loads only its font \(Onest, /);
  const remote = styleLines(fresh, `      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Onest:wght@400&display=swap" />`);
  assert.equal(remote.length, 1, "the plan's own font, but from another host");
  assert.match(remote[0], /a font loaded from another host \(fonts\.googleapis\.com\)/);
  assert.equal(styleLines(fresh, `      <link rel="stylesheet" href="https://fonts.bunny.net/css?family=onest:400" />`).length, 1, "another host");
  assert.equal(styleLines(fresh, `      <link rel="stylesheet" href="/looks/linear.css" />`).length, 1, "a stylesheet of its own");
  assert.match(styleLines(fresh, "      <style>{'.row { color: red }'}</style>")[0], /a <style> element of its own/);
  assert.match(styleLines(fresh, `      <p style={{ color: "#5e6ad2" }}>Visitors</p>`)[0], /a style that positions or paints \(color\)/);
  assert.deepEqual(styleLines(fresh, `      <p style={{ "--zen-primary": "#5e6ad2" } as any}>Visitors</p>`), [], "a CSS variable only hands a value on");
});

test("in a product look, the same font link is refused as before", () => {
  const kept = project("product look");
  assert.equal(newLookOf(kept.file), null);
  const lines = styleLines(kept, `      <link rel="stylesheet" href="/design-canvas-fonts/onest/font.css" />`);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /a <link> element of its own: an option draws with the product's own styles, so it brings none/);
});

test("the address the brief gives is the one the option check lets through", () => {
  const look = { case: "new look", font: FONT };
  assert.ok(NEW_LOOK_OPTION.includes(FONT_SHEET));
  assert.ok(planFontSheet(FONT_SHEET.replace("<family>", "onest"), look));
  assert.ok(!planFontSheet(FONT_SHEET.replace("<family>", "onestly"), look), "a whole family name, never a part of one");
  assert.ok(!planFontSheet("https://fonts.googleapis.com/css2?family=Onest:wght@400;600&display=swap", look), "never a font from another host");
});
