/**
 * Fonts and icons an option needs, served by the app itself: a plan's font saved into the folder the app serves and linked from
 * there, and a pack's icons drawn through the skill's icon module. An app whose content policy allows fonts, styles and reads
 * only from itself still draws both.
 *
 *   node --test tool/tests/r30-assets.test.mjs
 *
 * What these tests prove:
 *   - `saveLocalFont` writes a family's woff2 files and one stylesheet of @font-face rules with local addresses into
 *     public/design-canvas-fonts/<family>/, kept out of commits through the repository's exclude list; a second run at the same
 *     weights downloads nothing.
 *   - An option linking that saved sheet passes the option check; the same font from another host, and a saved-sheet address
 *     whose files are not in the project, are refused with the way out.
 *   - The font check reads the option file's own font stack (a constant joined into the product's font variable) and the saved
 *     sheets: a font without a sign the product shows is named, and a saved fallback after it in the stack clears it; a family
 *     set only as a fallback is never checked alone.
 *   - A pack icon drawn with `<PackIcon src="<address>" />` from design-canvas/project/explore/pack-icons passes the option check, and
 *     the look run saves its file into that module, drawn in currentColor; an <svg> drawn in the option is still refused.
 *   - The craft check names a pack icon whose file is not saved (it draws nothing), at any size.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { charactersOf } from "../assets-check.mjs";
import { craftProblems, RULES } from "../craft-check.mjs";
import { FONT_SHEET, NEW_LOOK_OPTION, PACK_ICON } from "../explore-brief.mjs";
import {
  fontSheetHref,
  glyphLines,
  packIcon,
  packIconsFile,
  readPackIcons,
  saveExploration,
  saveLocalFont,
  savePackIcons,
  scriptFontStacks,
  servedFolder,
} from "../explore-assets.mjs";
import { lintOption, projectTypescript } from "../option-lint.mjs";
import { fixtureFont } from "./fixture-font.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const SLUG = "website";
const ID = "1-linear";
const LOOK = { case: "new look", font: "Onest, from Google Fonts, with Sign after it for the hryvnia", icons: "Phosphor Regular 2.1.1" };
const QUESTION = { id: "overview", surface: "Website overview", states: [{ id: "default" }] };
const CSS2 = "https://fonts.googleapis.com/css2?family=Onest:wght@400;600&display=swap";
const SIGN_CSS2 = "https://fonts.googleapis.com/css2?family=Sign:wght@400&display=swap";
const GEAR = "https://api.iconify.design/ph/gear.svg";
const FUNNEL = "https://cdn.jsdelivr.net/npm/@coolicons/svg@5.5.0/line/sharp/filter.svg";

/** A React web project with a canvas, one new-look direction and a public folder; returns its paths. */
function project({ git = false } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "r30-assets-"));
  made.push(root);
  const put = (file, text) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  put("package.json", JSON.stringify({ name: "app", private: true, dependencies: { next: "16.0.0", react: "19.0.0", "react-dom": "19.0.0" } }));
  put("public/favicon.ico", "");
  put(`design-canvas/project/explore/${SLUG}/directions.json`, JSON.stringify({ directions: [{ id: ID, look: LOOK }] }));
  if (git) spawnSync("git", ["init", "-q", root]);
  const canvasDir = path.join(root, "design-canvas");
  return { root, canvasDir, put, file: path.join(canvasDir, "project", "explore", SLUG, "overview", `${ID}.tsx`) };
}

/** A stand-in for fetch: answers from a table, counts every request. */
function fakeFetch(table) {
  const asked = [];
  const fetcher = async (url) => {
    asked.push(url);
    const hit = table[url];
    if (!hit) return new Response("nope", { status: 404 });
    return new Response(hit.body, { status: 200, headers: { "content-type": hit.type } });
  };
  return { fetcher, asked };
}

/** Google Fonts' answer to a browser for one family: one face per weight, each with its own woff2 file. */
const googleCss = (family, files) =>
  files.map(({ weight, url }) => `/* latin */\n@font-face {\n  font-family: '${family}';\n  font-style: normal;\n  font-weight: ${weight};\n  font-display: swap;\n  src: url(${url}) format('woff2');\n}`).join("\n");
const ONEST_400 = "https://fonts.gstatic.com/s/onest/v8/onest-400.woff2";
const ONEST_600 = "https://fonts.gstatic.com/s/onest/v8/onest-600.woff2";
const SIGN_400 = "https://fonts.gstatic.com/s/sign/v1/sign-400.woff2";
const FONTS = {
  [CSS2]: { type: "text/css", body: googleCss("Onest", [{ weight: 400, url: ONEST_400 }, { weight: 600, url: ONEST_600 }]) },
  [ONEST_400]: { type: "font/woff2", body: fixtureFont("Left41.5 ", { woff2: true }) },
  [ONEST_600]: { type: "font/woff2", body: fixtureFont("Left41.5 ", { woff2: true }) },
  [SIGN_CSS2]: { type: "text/css", body: googleCss("Sign", [{ weight: 400, url: SIGN_400 }]) },
  [SIGN_400]: { type: "font/woff2", body: fixtureFont("₴", { woff2: true }) },
};
const ICONS = {
  [GEAR]: { type: "image/svg+xml", body: `<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 256 256"><path fill="currentColor" d="M128 80a48 48 0 1 0 48 48a48.05 48.05 0 0 0-48-48"/></svg>` },
  [FUNNEL]: { type: "image/svg+xml", body: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M4 5h16l-6 8v5l-4 2v-7L4 5Z" stroke="#000000" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><script>alert(1)</script></svg>` },
};

const option = (head, body) =>
  `${head}\nexport const option = { label: "Dense lists with a side rail", note: "Dense grouped lists" };\nexport const states = {\n  default: () => (\n    <div data-look="linear">\n${body}\n    </div>\n  ),\n};\n`;
const lint = ({ root, file }, text) => lintOption({ ts: projectTypescript(root), root, file, text, question: QUESTION, words: [] }).problems;

test("a plan's font is saved into the folder the app serves, with local addresses, kept out of commits, once", async () => {
  const one = project({ git: true });
  const { fetcher, asked } = fakeFetch(FONTS);
  const saved = await saveLocalFont({ root: one.root, family: "Onest", weights: [400, 600], fetcher });
  assert.equal(saved.error, undefined);
  assert.equal(saved.href, "/design-canvas-fonts/onest/font.css");
  assert.equal(saved.href, fontSheetHref(one.root, "Onest"));
  const folder = path.join(one.root, "public", "design-canvas-fonts", "onest");
  const css = readFileSync(path.join(folder, "font.css"), "utf8");
  assert.match(css, /url\(\.\/onest-1\.woff2\)/);
  assert.match(css, /url\(\.\/onest-2\.woff2\)/);
  assert.doesNotMatch(css, /gstatic/, "no address of another host is left in the saved sheet");
  assert.deepEqual(readFileSync(path.join(folder, "onest-1.woff2")), fixtureFont("Left41.5 ", { woff2: true }));
  const exclude = readFileSync(path.join(one.root, ".git", "info", "exclude"), "utf8");
  assert.match(exclude, /^\/public\/design-canvas-fonts\/$/m, "kept out of commits like every canvas file");
  const before = asked.length;
  const again = await saveLocalFont({ root: one.root, family: "Onest", weights: [400, 600], fetcher });
  assert.equal(again.already, true);
  assert.equal(asked.length, before, "nothing downloaded twice");
  const missing = await saveLocalFont({ root: one.root, family: "Nowhere", weights: [400], fetcher });
  assert.ok(missing.error, "a family Google does not answer for is said, not saved");
});

test("the folder an app serves as is: public/, static/, an Angular app's assets, a plain page's own folder", () => {
  const at = (files) => {
    const root = mkdtempSync(path.join(tmpdir(), "r30-served-"));
    made.push(root);
    for (const one of files) mkdirSync(path.join(root, one), { recursive: true });
    return root;
  };
  const svelte = at(["static", "src"]);
  assert.equal(servedFolder(svelte).dir, path.join(svelte, "static"));
  const angular = at(["src/assets"]);
  writeFileSync(path.join(angular, "angular.json"), "{}");
  assert.deepEqual(servedFolder(angular), { dir: path.join(angular, "src", "assets"), base: "/assets" });
  assert.equal(fontSheetHref(angular, "Golos Text"), "/assets/design-canvas-fonts/golos-text/font.css");
  const bare = at([]);
  assert.equal(servedFolder(bare).dir, path.join(bare, "public"), "made when there is none");
});

test("an option links the saved font; the same font from another host, or one not saved yet, is refused with the way out", async () => {
  const one = project();
  await saveLocalFont({ root: one.root, family: "Onest", weights: [400, 600], fetcher: fakeFetch(FONTS).fetcher });
  const linked = (href) => option("", `      <link rel="stylesheet" href="${href}" />`);
  assert.deepEqual(lint(one, linked("/design-canvas-fonts/onest/font.css")), []);
  const remote = lint(one, linked(CSS2));
  assert.equal(remote.length, 1);
  assert.match(remote[0], /a font loaded from another host \(fonts\.googleapis\.com\): an app whose content policy allows fonts and styles only from itself draws it in a system font/);
  assert.match(remote[0], /<link rel="stylesheet" href="\/design-canvas-fonts\/<family>\/font\.css">/);
  const unsaved = lint(one, linked("/design-canvas-fonts/sign/font.css"));
  assert.equal(unsaved.length, 1);
  assert.match(unsaved[0], /the font sheet \/design-canvas-fonts\/sign\/font\.css is not in the project yet .*assets-check\.mjs --font "<Family>:<the plan's weights>"/);
  assert.ok(NEW_LOOK_OPTION.includes(FONT_SHEET) && !/fonts\.googleapis/.test(NEW_LOOK_OPTION), "the brief gives the saved form only");
});

test("the font check reads the option's own font stack and the saved sheets", async () => {
  const one = project();
  const { fetcher } = fakeFetch(FONTS);
  await saveLocalFont({ root: one.root, family: "Onest", weights: [400, 600], fetcher });
  await saveLocalFont({ root: one.root, family: "Sign", weights: [400], fetcher });
  const chars = charactersOf(["Left", "41.45 ₴"]);
  const check = () => glyphLines({ root: one.root, canvasDir: one.canvasDir, slug: SLUG, direction: ID, sheets: async () => [], fetcher, chars });
  const write = (stack, links) =>
    one.put(
      `design-canvas/project/explore/${SLUG}/overview/${ID}.tsx`,
      option(
        `const FONT = [${stack.map((family) => JSON.stringify(family)).join(", ")}].join(", ");\nconst LOOK = { "--zen-font-family": FONT, fontFamily: "var(--zen-font-family)" };`,
        links.map((family) => `      <link rel="stylesheet" href="/design-canvas-fonts/${family}/font.css" />`).join("\n"),
      ),
    );
  assert.deepEqual(scriptFontStacks([`const FONT = ["'Onest'", "'Sign'", "sans-serif"].join(", ");\nconst LOOK = { "--zen-font-family": FONT };`]), [["onest", "sign", "sans-serif"]]);
  write(["'Onest'", "sans-serif"], ["onest"]);
  assert.deepEqual(await check(), ['Onest has no ₴ (U+20B4), which the product shows in amounts ("41.45 ₴"): pick a font that has it, or name a fallback the look sets for that sign only']);
  write(["'Onest'", "'Sign'", "sans-serif"], ["onest", "sign"]);
  assert.deepEqual(await check(), [], "the saved fallback in the option's stack draws the sign, and is never checked alone");
});

test("a pack icon drawn through the skill's icon module passes; the look run saves its file; a drawn <svg> is refused", async () => {
  const one = project();
  const { fetcher } = fakeFetch(ICONS);
  const importLine = `import { PackIcon } from "../../pack-icons";`;
  const body = `      <PackIcon src="${GEAR}" />\n      <PackIcon src="${FUNNEL}" size={16} className="icon" />`;
  const before = lint(one, option(importLine, body));
  assert.equal(before.length, 1, "before the module exists");
  assert.match(before[0], /the skill's icon module, which is not written yet: run node .*explore-assets\.mjs --canvas <slug>/);
  one.put(`design-canvas/project/explore/${SLUG}/overview/${ID}.tsx`, option(importLine, body));
  const said = await saveExploration({ root: one.root, canvasDir: one.canvasDir, slug: SLUG, direction: ID, sheets: async () => [], fetcher });
  assert.match(said, /PACK ICONS SAVED \(2 new, 0 already in design-canvas\/project\/explore\/pack-icons\.tsx\)/);
  const module = readFileSync(packIconsFile(one.canvasDir), "utf8");
  assert.match(module, /export function PackIcon/);
  assert.match(module, /data-pack-icon=\{src\}/);
  const icons = readPackIcons(packIconsFile(one.canvasDir));
  assert.deepEqual(Object.keys(icons).sort(), [FUNNEL, GEAR].sort());
  assert.match(icons[FUNNEL].body, /stroke="currentColor"/, "a one-color icon takes the color of the words around it");
  assert.doesNotMatch(icons[FUNNEL].body, /script/, "nothing but the drawing is kept");
  assert.equal(icons[GEAR].attrs.fill, "currentColor");
  assert.deepEqual(lint(one, option(importLine, body)), [], "the sanctioned form passes the option check");
  assert.ok(NEW_LOOK_OPTION.includes(PACK_ICON), "the brief gives the same form");
  const drawn = lint(one, option("", `      <svg viewBox="0 0 24 24" width="16" height="16"><path d="M4 5h16l-6 8v5l-4 2v-7L4 5Z" /></svg>`));
  assert.equal(drawn.length, 1);
  assert.match(drawn[0], /draws its own icon or picture \(fixed path data\)/);
  const again = await savePackIcons({ root: one.root, canvasDir: one.canvasDir, addresses: [GEAR], fetcher });
  assert.deepEqual([again.added, again.already], [0, 1], "a saved icon is not downloaded again");
});

test("an icon of several colors keeps them; a file that is no svg is not saved", () => {
  const two = packIcon(`<svg viewBox="0 0 32 32"><path fill="#f25022" d="M1 1h14v14H1z"/><path style="fill:#7fba00" d="M17 1h14v14H17z"/></svg>`);
  assert.match(two.body, /#f25022/);
  assert.match(two.body, /#7fba00/);
  assert.equal(two.attrs.fill, undefined);
  assert.equal(packIcon("<html>not found</html>"), null);
});

test("the craft check names a pack icon that draws nothing, at any size", () => {
  const page = (svg) => ({
    viewport: { w: 402, h: 900 },
    scrollWidth: 402,
    els: [
      { i: 0, p: -1, tag: "html", sel: "html", text: "", rect: [0, 0, 402, 900], client: [0, 0, 402, 900], s: { bg: "rgba(0, 0, 0, 0)", op: 1 }, a: {} },
      { i: 1, p: 0, tag: "body", sel: "body", text: "", rect: [0, 0, 402, 900], client: [0, 0, 402, 900], s: { bg: "rgb(255, 255, 255)", op: 1 }, a: {} },
      { i: 2, p: 1, tag: "svg", sel: "svg", text: "", rect: [16, 16, 16, 16], client: [16, 16, 16, 16], s: { op: 1 }, a: {}, svg },
    ],
  });
  const rules = { ...RULES, noteRules: [] };
  const empty = craftProblems(page({ empty: true, pack: GEAR }), { rules }).refusals;
  assert.deepEqual(empty.map((one) => one.rule), ["empty"]);
  assert.match(empty[0].line, /^the pack icon https:\/\/api\.iconify\.design\/ph\/gear\.svg draws nothing: its file is not saved in the project/);
  assert.deepEqual(craftProblems(page({ empty: false, pack: GEAR }), { rules }).refusals, [], "a saved icon draws");
  assert.deepEqual(craftProblems(page({ empty: true, pack: null }), { rules }).refusals, [], "a small empty svg of the product's own is no hole");
});
