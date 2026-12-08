/**
 * A slotted option of a new look on a product whose frame sits around the slot: the starter's font, the option check's one
 * painting line, the checks' scope and the characters a font must draw.
 *
 *   node --test tool/tests/r36-xstarter2.test.mjs
 *
 * What these tests prove, with no browser, no dev server and no network:
 *   - A new look's starter reads its font on its own data-look element (fontFamily: "var(<the variable it sets>)"), so the font
 *     draws on a product that sets its font once on html or body; the starter passes the save check as written.
 *   - The option check lets through exactly that line: on a data-look element, read from a variable the same style sets. A plain
 *     fontFamily, a variable the style does not set, the line on any other element, and a painting style named by a constant
 *     (style={LOOK}) are refused.
 *   - The look check and the round judge a slotted option on its part only: the app's frame around the slot (a sidebar, a header
 *     in today's typeface, the page's own color) is not the option's to change, so a new look inside the slot passes both, and an
 *     option that keeps today's look inside its slot is refused by both, the same way.
 *   - The craft check's "did not apply" share is measured on the part too: the frame's words no longer count as the option's, and
 *     an option that draws today's part unchanged is still refused.
 *   - A font draws the characters the explored pages show, not every page of the product: a language picker on a settings page
 *     is left out when the exploration's pages are found among the canvas's frames, and with none found every frame counts.
 */
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

import { starterText } from "../explore-brief.mjs";
import * as optionLint from "../option-lint.mjs";
import * as assetsCheck from "../assets-check.mjs";
const { charactersOf } = assetsCheck;
import * as visualWorld from "../visual-world.mjs";
import { worldLines } from "../explore-look.mjs";
import { sameAsToday } from "../craft-check.mjs";
import { sameness } from "../sameness.mjs";

const { lintOption, saveCheck, shownCharacters } = optionLint;
const { judgeOptions, todayPart } = visualWorld;
import { scratch, write } from "./explore-start-helpers.mjs";

const SKILL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const ts = createRequire(path.join(SKILL, "package.json"))("typescript");

/* ------------------------------------------------------------------ fault 1: the font */

const LOOK_ENTRIES = [
  ["--app-font-family", '"Onest", sans-serif'],
  ["--app-fg", "#111111"],
];

test("a new look's starter reads its font on its data-look element, and passes the save check as written", async () => {
  const text = starterText({ label: "Ranked lists", note: "Every list ranked", lookName: "linear", newLook: true, entries: LOOK_ENTRIES, fontVar: "--app-font-family" });
  assert.match(text, /\n {10}fontFamily: "var\(--app-font-family\)",\n/, text);
  const root = scratch("r36-starter");
  write(root, "package.json", JSON.stringify({ name: "fixture", dependencies: { next: "15.0.0", react: "19.0.0" } }));
  const file = path.join(root, "design-canvas", "project", "explore", "main", "home", "1-linear.tsx");
  const checked = await saveCheck({ ts, root, file, text, question: { id: "home", states: [{ id: "default" }] }, inScreen: true });
  /* The whole starter, links and all, passes in r35-starter.test.mjs; here the font line itself. */
  assert.deepEqual(checked.problems.filter((line) => /positions or paints/.test(line)), []);
  /* A look with no font stack writes no font line. */
  assert.doesNotMatch(starterText({ label: "a", note: "b", lookName: "x", newLook: true, entries: [["--app-fg", "#111"]], fontVar: "--app-font-family" }), /fontFamily/);
});

const optionWith = (body, before = "") =>
  `import type { CSSProperties } from "react";\n${before}\nexport const option = { label: "A", note: "B" };\nfunction Page() {\n  return (\n${body}\n  );\n}\nexport const states = { default: () => <Page /> };\n`;
const lint = (text) => {
  const root = scratch("r36-lint");
  write(root, "package.json", JSON.stringify({ name: "fixture" }));
  return lintOption({ ts, root, file: path.join(root, "design-canvas", "project", "explore", "main", "home", "1-a.tsx"), text, question: { id: "home", states: [{ id: "default" }] }, words: "", inScreen: true }).problems.filter((line) => !/empty box/.test(line));
};

test("the option check lets through exactly the look's font line, and nothing else that paints", () => {
  const style = (extra) => `{ { "--app-font-family": '"Onest", sans-serif', ${extra} } as CSSProperties }`;
  assert.deepEqual(lint(optionWith(`    <div data-look="linear" style=${style('fontFamily: "var(--app-font-family)"')} />`)), []);
  const refused = (text) => lint(text).filter((line) => /positions or paints/.test(line));
  assert.equal(refused(optionWith(`    <div data-look="linear" style=${style('fontFamily: "Onest"')} />`)).length, 1, "a family written out");
  assert.equal(refused(optionWith(`    <div data-look="linear" style=${style('fontFamily: "var(--other-font)"')} />`)).length, 1, "a variable the style does not set");
  assert.equal(refused(optionWith(`    <div style=${style('fontFamily: "var(--app-font-family)"')} />`)).length, 1, "on an element with no data-look");
  assert.equal(refused(optionWith(`    <div data-look="linear" style=${style('fontFamily: "var(--app-font-family)", backgroundColor: "#fff"')} />`)).length, 1, "a painting style beside it");
  /* A style named by a constant of the file is read where the constant is written. */
  const LOOK = (extra) => `const LOOK = { "--app-font-family": '"Onest", sans-serif', ${extra} } as CSSProperties;`;
  assert.deepEqual(lint(optionWith(`    <div data-look="linear" style={LOOK} />`, LOOK('fontFamily: "var(--app-font-family)"'))), []);
  assert.equal(refused(optionWith(`    <div data-look="linear" style={LOOK} />`, LOOK('background: "#fafafa"'))).length, 1, "a painting style named by a constant");
  assert.deepEqual(optionLint.lookFontLine([{ name: "--f", value: "x" }, { name: "fontFamily", value: "var(--f)" }], { look: false }), []);
});

/* ------------------------------------------------------------------ fault 2: the frame around the slot */

/** A read as visual-world.mjs `readPage` returns it, built from short block lists. */
const block = (text, { size = 14, family = "inter", region = false, top = 0, left = 0.2, width = 0.3, heading = false, ground = "#ffffff", color = "#111111", card = 0 } = {}) => ({
  text, tag: heading ? "h1" : "div", size, bold: false, family, color, ground, left, right: left + width, width, top, height: size + 6, heading, card, region,
});
/** The app's frame: a sidebar of links and a header in today's typeface on today's page color, outside the slot. */
const FRAME = () => [
  block("Demo SaaS", { size: 30, heading: true, top: 20, left: 0.2, width: 0.2, ground: "#fafafa" }),
  ...["Overview", "Events", "Sessions", "Realtime", "Compare", "Breakdown", "Journeys", "Retention", "Settings"].map((text, k) => block(text, { size: 14, top: 80 + k * 32, left: 0.01, width: 0.12, ground: "#fafafa" })),
];
/** Today's part: the overview's lists in today's type on today's white panels. */
const PART_WORDS = ["Pages", "/pricing", "/docs", "/blog", "Referrers", "google.com", "github.com", "Browsers", "Chrome", "Safari", "Countries", "United States", "Germany", "France", "Devices", "Desktop", "Mobile", "Tablet", "Systems", "macOS", "Windows", "Linux", "Events", "signup", "checkout", "Visits 9k", "Views 31k", "Bounce 40%", "Duration 2m", "Regions", "Berlin", "Paris"];
const TODAY_PART = () => PART_WORDS.map((text, k) =>
  block(text, { size: k % 4 === 0 ? 18 : 14, top: 120 + k * 30, left: 0.22, width: 0.3, ground: "#ffffff", card: 1 }),
);
const box = (over) => ({ id: 1, left: 0.2, width: 0.75, top: 100, height: 420, fill: "#ffffff", radius: 8, shadow: false, border: true, region: false, ...over });
const todayRead = () => ({ width: 1440, background: "#fafafa", blocks: [...FRAME(), ...TODAY_PART()], boxes: [box()], icons: [{ sig: "svg:today", size: 16, region: false, left: 0.01, top: 80 }], faults: [] });
/**
 * An option drawn in the slot: the frame as today draws it (its header in today's typeface is the biggest type on the page), and
 * its part in its own type (Onest, its own sizes) on light panels with today's corners, as a light new look may well have.
 */
const newLookRead = () => ({
  width: 1440,
  background: "#fafafa",
  blocks: [
    ...FRAME(),
    ...PART_WORDS.map((text, k) => block(text, { size: k % 4 === 0 ? 22 : 14, family: "onest", region: true, top: 110 + k * 26, left: 0.22, width: 0.5, ground: "#ffffff", color: "#1a1a2e", card: 1 })),
  ],
  boxes: [box({ region: true, width: 0.6 })],
  icons: [{ sig: "svg:today", size: 16, region: false, left: 0.01, top: 80 }, { sig: "svg:pack", size: 16, region: true, left: 0.25, top: 120 }],
  faults: [],
});
/** An option drawn in the slot that keeps today's look inside it. */
const keptLookRead = () => ({ ...todayRead(), blocks: [...FRAME(), ...TODAY_PART().reverse().map((one, k) => ({ ...one, top: 120 + k * 30, region: true }))], boxes: [box({ region: true })], icons: [{ sig: "svg:today", size: 16, region: false, left: 0.01, top: 80 }, { sig: "svg:today", size: 16, region: true, left: 0.25, top: 130 }] });

/** The round's page judgment, with the arguments explore-round.mjs (step 9b) builds for one question. */
async function roundJudges(today, reads) {
  const covered = (read) => read.blocks.filter((one) => one.region).length / Math.max(1, read.blocks.length);
  const whole = reads.every((read) => covered(read) >= 0.75);
  return judgeOptions({
    screen: "Website Overview",
    kind: "new design",
    whole,
    today: { blocks: whole ? today.blocks : todayPart(today, reads[0]), read: today },
    options: reads.map((read, k) => ({ n: k + 1, label: `option ${k + 1}`, file: null, blocks: read.blocks.filter((one) => whole || one.region), read })),
  });
}

/** The look check's world lines for one direction (explore-look.mjs `worldLines`), its pages read as given. */
async function lookJudges(today, option) {
  const root = scratch("r36-world");
  const canvasDir = path.join(root, "design-canvas");
  write(root, "design-canvas/project/explore/website/map.json", JSON.stringify({ canvas: "website", kind: "new design", questions: [{ id: "overview", surface: "Website Overview", options: 3, today: { route: "/websites/1", steps: [] }, states: [{ id: "default" }] }] }));
  write(root, "design-canvas/project/explore/website/directions.json", JSON.stringify({ directions: [{ id: "1-linear", label: "Ranked lists", lookName: "linear", look: { case: "new look", font: "Onest" }, pages: { overview: {} } }] }));
  return worldLines({
    root,
    canvasDir,
    slug: "website",
    id: "1-linear",
    settings: { appUrl: "http://127.0.0.1:9" },
    stack: { platform: "web", stack: { kind: "next" } },
    frames: async () => ({ frames: [{ page: "overview", route: "/websites/1?explore=website/overview/1-linear&state=default", mark: "website/overview/1-linear:default", viewport: { w: 1440, h: 900 } }] }),
    read: async () => ({ "overview::today": today, "overview::1-linear": option }),
    todayDir: null,
  });
}

test("the look check and the round judge a slotted new look on its part, never the app's frame, and agree", async () => {
  const today = todayRead();
  const option = newLookRead();
  assert.ok(option.blocks.filter((one) => one.region).length / option.blocks.length >= 0.75, "the slot holds most of the page's words: judged as a whole screen");
  const look = await lookJudges(today, option);
  assert.deepEqual(look.fixes, [], look.fixes.join("\n"));
  const round = await roundJudges(today, [option]);
  assert.deepEqual(round.problems.filter((line) => /visual world/.test(line)), [], round.problems.join("\n"));
  /* What the option's part is read as: its own font, ground and icons; today's part as today draws it. */
  const world = visualWorld.regionRead(option);
  assert.ok(world.blocks.every((one) => one.region) && world.background === "#ffffff" && world.icons.length === 1);
  const part = visualWorld.todayRegionRead(today, option);
  assert.ok(part.blocks.length === PART_WORDS.length && part.blocks.every((one) => one.left > 0.2), "today's part holds its own words, none of the frame's");
  assert.equal(part.background, "#ffffff");
});

test("an option that keeps today's look inside its slot is still refused, by the look check and the round alike", async () => {
  const today = todayRead();
  const option = keptLookRead();
  const look = await lookJudges(today, option);
  assert.equal(look.fixes.length, 1, JSON.stringify(look));
  assert.match(look.fixes[0], /keeps today's visual world/);
  const round = await roundJudges(today, [option]);
  assert.equal(round.problems.filter((line) => /keeps today's visual world/.test(line)).length, 1, round.problems.join("\n"));
});

/** A page measured by craft-check.mjs `COLLECT`, from blocks: each `{ text, tag, s, rect, inOption }`. */
const model = (blocks, inOption) => ({ viewport: { w: 1440, h: 900 }, els: blocks.map((one) => ({ text: one.text, tag: one.tag, s: { fs: one.size, fw: 400 }, rect: [one.left * 1440, one.top, one.width * 1440, 20], inOption: inOption(one) })) });

test("the craft check's 'did not apply' share counts the option's part only, and still refuses a part drawn as today", () => {
  /* A big frame above the slot (the site's header, its tabs and filter bar, in rows) and a part whose words are all there but laid
     out anew (other sizes, two columns). */
  const frame = Array.from({ length: 28 }, (_, k) => block(`Header item ${k}`, { top: 10 + Math.floor(k / 7) * 24, left: 0.05 + (k % 7) * 0.13, width: 0.1 }));
  const below = (one) => ({ ...one, top: one.top + 100 });
  const todayBlocks = [...frame, ...TODAY_PART().map(below)];
  const redesigned = [...frame, ...TODAY_PART().map((one, k) => ({ ...one, size: 20, left: 0.5 + (k % 2) * 0.2, width: 0.15, top: 220 + Math.floor(k / 2) * 40 }))];
  const today = model(todayBlocks, () => false);
  const option = model(redesigned, (one) => !frame.includes(one));
  const found = sameAsToday(option, today, { whole: true, sameness, todayPart });
  assert.ok(found.share < 0.4, `the frame is not counted as unchanged: ${found.share}`);
  const kept = model([...frame, ...TODAY_PART().map(below)], (one) => !frame.includes(one));
  assert.ok(sameAsToday(kept, today, { whole: true, sameness, todayPart }).share >= 0.4, "a part drawn as today is still today");
});

/* ------------------------------------------------------------------ the characters a font draws */

test("a font draws the characters the explored pages show; a settings page's language picker is left out", async () => {
  const root = scratch("r36-chars");
  const shot = (url, words) => ({ url, words, controls: [] });
  write(root, "design-canvas/shots/website/manifest.json", JSON.stringify({ shots: [shot("http://localhost:3000/websites/decd820b-f019-47b4-b6e1-d6d1520d4939", ["Visitors", "Views"])] }));
  write(root, "design-canvas/shots/settings/manifest.json", JSON.stringify({ shots: [shot("http://localhost:3000/settings/preferences", ["中文", "ไทย", "한국어"])] }));
  write(root, "design-canvas/project/explore/website/map.json", JSON.stringify({ questions: [{ id: "overview", today: { route: "/websites/28db494e-96ac-4527-a8a6-37ee67319efd?date=90day" } }] }));
  const shown = await shownCharacters(root, { slug: "website" });
  assert.ok(![...shown.keys()].some((cp) => cp > 0x24f), "the save check and the starter ask for no script the explored pages do not show");
  assert.equal(optionLint.pageShape("/websites/28db494e-96ac-4527-a8a6-37ee67319efd?date=90day"), "/websites/:id");
  const scoped = optionLint.explorationCharacters({ root, slug: "website", charactersOf });
  assert.equal(scoped.scoped, true);
  assert.ok(![...scoped.chars.keys()].some((cp) => cp > 0x24f), "no script the explored pages do not show");
  assert.ok(scoped.chars.has("V".codePointAt(0)));
  /* A map whose pages match no frame reads every frame, as the whole product. */
  write(root, "design-canvas/project/explore/other/map.json", JSON.stringify({ questions: [{ id: "x", today: { route: "/nowhere" } }] }));
  const all = optionLint.explorationCharacters({ root, slug: "other", charactersOf });
  assert.equal(all.scoped, false);
  assert.ok(all.chars.has("中".codePointAt(0)));
});

test("assets-check reads --canvas: the fonts it checks draw the exploration's pages' characters", () => {
  const args = assetsCheck.parseArgs(["--font", "Onest:400", "--canvas", "website"]);
  assert.equal(args.canvas, "website", JSON.stringify(args));
  assert.equal(typeof assetsCheck.explorationCharacters, "function");
});
