/**
 * After a failed exploration round the canvas tells the truth, and a navigation-only option can pass.
 *
 *   1. An option drawn in a part of the screen (a slot) whose change carries no words (a gallery's dots made thumbnails) changed
 *      its part: its wordless drawing is judged beside its words (visual-world.mjs `marks`, sameness.mjs `marksSameness`). An
 *      option that draws its part exactly as today still "changes almost nothing".
 *   2. A round that failed leaves its record (passed-state.mjs): the waiter publishes nothing, a drain by hand is refused with
 *      the line that says the page still shows the last passed round, and a pass clears it.
 *   3. An option its page check refuses again by the same rule after its file changed is left out as a fault of the check
 *      (explore-refusals.mjs); one whose file did not change is refused again.
 *
 * Pages are snapshot trees built by hand, as web-plain.mjs reads them; no browser, no app.
 *
 *   node --test tool/tests/r37-xround.test.mjs
 *   R37_TOOL=<another skill's tool folder> node --test tool/tests/r37-xround.test.mjs     # the same fixtures on another copy
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, test } from "node:test";

import { SKILL } from "./skill-tools.mjs";

const TOOL = process.env.R37_TOOL ?? path.join(SKILL, "tool");
const load = (name) => import(pathToFileURL(path.join(TOOL, name)).href);
const SCRATCH = path.join(SKILL, ".work");
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/* ------------------------------------------------------------------ 1. a slot whose change is wordless */

const WIDTH = 390;
function el(tag, { box = [0, 0, WIDTH, 20], size = 14, weight = 400, fill = null, attrs = {} } = {}, ...children) {
  const styles = { display: "block", visibility: "visible", opacity: "1", "font-size": `${size}px`, "font-weight": String(weight), color: "rgb(44, 42, 38)", "font-family": "Figtree" };
  if (fill) styles["background-color"] = fill;
  const node = { type: 1, tag, attrs, children: [], layout: { box, styles } };
  for (const child of children) {
    const one = typeof child === "string" ? { type: 3, value: child, children: [] } : child;
    one.parent = node;
    node.children.push(one);
  }
  return node;
}
const tree = (body) => {
  const html = el("html", { box: [0, 0, WIDTH, 2000], fill: "rgb(255, 255, 255)" }, body);
  const nodes = [];
  const walk = (node) => {
    if (node.type !== 1) return;
    nodes.push(node);
    for (const child of node.children) walk(child);
  };
  walk(html);
  return { root: html, nodes };
};
/* The item's words drawn over its gallery, as a share page draws them: the same in every option. */
const slotWords = () => [
  el("span", { box: [24, 109, 100, 16], size: 12 }, "Cocktail Ring"),
  el("span", { box: [300, 109, 60, 16], size: 12 }, "2 left"),
  el("h1", { box: [24, 130, 340, 30], size: 22, weight: 600 }, "White Gold Cocktail Ring with Round Cabochon"),
  el("span", { box: [24, 170, 10, 20], size: 16 }, "$"),
  el("span", { box: [36, 170, 60, 20], size: 16, weight: 600 }, "2,180"),
  el("span", { box: [40, 360, 40, 14], size: 11 }, "360°"),
  el("p", { box: [24, 760, 300, 18] }, "Would you like to see more of this piece?"),
  el("button", { box: [24, 784, 140, 22] }, "Ask for more media"),
];
const slides = () => [0, 1, 2].map((k) => el("img", { box: [16 + k * 366, 347, 358, 358], attrs: { src: `/p/${k}.jpg` } }));
/* Today's way through the gallery: five dots under it. */
const dots = () => [0, 1, 2, 3, 4].map((k) => el("button", { box: [160 + k * 16, 720, 8, 8], fill: "rgb(180, 170, 160)", attrs: { "aria-label": `Go to slide ${k + 1}` } }));
/* The option's way through it: a strip of thumbnails, the same pictures small. */
const thumbs = () => [0, 1, 2, 3, 4].map((k) => el("button", { box: [24 + k * 64, 712, 56, 56], attrs: { "aria-label": `Go to slide ${k + 1}` } }, el("img", { box: [24 + k * 64, 712, 56, 56], attrs: { src: `/p/${k}-small.jpg` } })));
const page = (slot) =>
  tree(
    el(
      "body",
      { box: [0, 0, WIDTH, 2000] },
      el("a", { box: [12, 10, 120, 20] }, "Skip to content"),
      el("span", { box: [12, 40, 160, 24], size: 18, weight: 600 }, "Halcyon Atelier"),
      slot,
      el("h2", { box: [24, 900, 300, 24], size: 18, weight: 600 }, "Specifications"),
      el("p", { box: [24, 940, 300, 18] }, "A round cabochon pearl with diamonds"),
      el("p", { box: [24, 970, 300, 18] }, "Free shipping and 30-day returns"),
    ),
  );

async function judged(optionSlots) {
  const { readPage, judgeOptions, todayPart } = await load("visual-world.mjs");
  const todaySlot = el("div", { box: [0, 100, WIDTH, 720] }, ...slotWords(), ...slides(), ...dots());
  const today = readPage(page(todaySlot));
  const options = optionSlots.map(([n, label, children]) => {
    const slot = el("div", { box: [0, 100, WIDTH, 720], attrs: { "data-explore-state": `x/gallery/${n}:default` } }, ...children);
    const read = readPage(page(slot), { region: (node) => node === slot });
    return { n, label, file: `design-canvas/project/explore/x/gallery/${n}-${label}.tsx`, blocks: read.blocks.filter((one) => one.region), read };
  });
  return judgeOptions({ screen: "Share page", kind: "restructure", whole: false, today: { blocks: todayPart(today, options[0].read), read: today }, options });
}
const unchangedLines = (result) => result.problems.filter((line) => /changes almost nothing/.test(line));

test("an option that changes only the wordless navigation of its slot changed its part", async () => {
  const result = await judged([
    [3, "thumbs", [...slotWords(), ...slides(), ...thumbs()]],
    [4, "same", [...slotWords(), ...slides(), ...dots()]],
  ]);
  const lines = unchangedLines(result);
  assert.ok(!lines.some((line) => /option 3 /.test(line)), `the thumbnails option was judged unchanged:\n${lines.join("\n")}`);
  assert.ok(lines.some((line) => /option 4 /.test(line)), `the option drawn exactly as today passed:\n${result.problems.join("\n")}`);
});

test("pill dots moved onto the picture are a changed part too", async () => {
  const pill = [el("div", { box: [155, 680, 80, 20], fill: "rgba(0, 0, 0, 0.4)" }, ...[0, 1, 2, 3, 4].map((k) => el("button", { box: [163 + k * 14, 687, 6, 6], fill: "rgb(255, 255, 255)", attrs: { "aria-label": `Go to slide ${k + 1}` } })))];
  const result = await judged([
    [3, "dots", [...slotWords(), ...slides(), ...pill]],
    [4, "same", [...slotWords(), ...slides(), ...dots()]],
  ]);
  const lines = unchangedLines(result);
  assert.ok(!lines.some((line) => /option 3 /.test(line)), `the pill dots option was judged unchanged:\n${lines.join("\n")}`);
  assert.ok(lines.some((line) => /option 4 /.test(line)));
});

/* ------------------------------------------------------------------ 2. a failed round and the reviewer's page */

test("after a failed round the page is said to be behind, drain by hand is refused, and the waiter publishes nothing", async () => {
  const state = await load("passed-state.mjs");
  mkdirSync(SCRATCH, { recursive: true });
  const canvasDir = mkdtempSync(path.join(SCRATCH, "r37-xround-"));
  made.push(canvasDir);
  mkdirSync(path.join(canvasDir, "shots", "gallery"), { recursive: true });
  writeFileSync(path.join(canvasDir, "shots", "gallery", "manifest.json"), JSON.stringify({ shots: [{ screenId: "a" }] }));
  state.recordPassed(canvasDir, "gallery", { declaration: { explorations: [{ screens: [{ id: "a" }] }] } });
  assert.equal(typeof state.roundBehind, "function", "passed-state.mjs says nothing about a page behind a failed round");
  assert.equal(state.roundBehind(canvasDir, "gallery"), null, "a canvas whose round passed is not behind");

  state.markRoundFailed(canvasDir, "gallery", ["option 3 changes almost nothing"]);
  const behind = state.roundBehind(canvasDir, "gallery");
  assert.match(behind ?? "", /the reviewer's page still shows the last passed round/);
  assert.match(behind ?? "", /snap\.mjs --explore gallery/);
  assert.equal(state.unfinishedRound(canvasDir, "gallery"), "its newest exploration round failed", "the waiter would publish the failed round");
  const lines = await state.passRound({ canvasDir, slugs: ["gallery"], ifFinished: true, covers: false, load: async () => [] });
  assert.ok(lines.some((line) => /keeps the last passed round of gallery/.test(line)), `the waiter published a failed round: ${lines.join("; ")}`);

  /* drain refuses by hand, and only its round's own drain (--in-round) goes past the record. */
  const { readFileSync } = await import("node:fs");
  const drain = readFileSync(path.join(TOOL, "drain.mjs"), "utf8");
  assert.match(drain, /if \(!has\(IN_ROUND\)\) \{\s+const behind = roundBehind\(CANVAS_DIR, canvas\);/);
  assert.match(readFileSync(path.join(TOOL, "explore-round.mjs"), "utf8"), /tool\("drain\.mjs"\), \["--canvas", slug, `--\$\{IN_ROUND\}`/);
  assert.match(readFileSync(path.join(TOOL, "check-canvas.mjs"), "utf8"), /roundBehind\(CANVAS_DIR, canvasSlug\)/);

  /* A pass puts the work on the page: nothing is behind any more. */
  state.recordPassed(canvasDir, "gallery", { declaration: { explorations: [{ screens: [{ id: "a" }] }] } });
  assert.equal(state.roundBehind(canvasDir, "gallery"), null);
});

/* ------------------------------------------------------------------ 3. a refusal one fix did not clear */

test("an option refused again by the same rule after its file changed is left out; one not changed is refused again", async () => {
  const { splitRepeated } = await load("explore-refusals.mjs");
  const file = "design-canvas/project/explore/x/gallery/3-dots.tsx";
  const other = "design-canvas/project/explore/x/gallery/4-thumbs.tsx";
  const line = (share) => `${file}: Share page in option 3 (Pill dots) changes almost nothing: ${share}% of today's part is drawn in it as today, in one part from "White Gold". Redesign the part this option is about.`;
  const otherLine = `${other}: Share page in option 4 (Thumbs) changes almost nothing: 100% of today's part is drawn in it as today. Redesign the part this option is about.`;
  const first = splitRepeated({ lines: [line(100), otherLine], files: { [file]: "a1", [other]: "b1" }, last: {} });
  assert.equal(first.kept.length, 2, "a first refusal fails the round");
  /* Round two: option 3 changed and is refused by the same rule; option 4 did not change. */
  const second = splitRepeated({ lines: [line(96), otherLine], files: { [file]: "a2", [other]: "b1" }, last: first.record });
  assert.deepEqual(second.repeated.map((one) => one.file), [file]);
  assert.deepEqual(second.kept, [otherLine]);
  /* Round three: the refusal stays and nothing changed: still left out. */
  const third = splitRepeated({ lines: [line(96)], files: { [file]: "a2", [other]: "b1" }, last: second.record });
  assert.deepEqual(third.repeated.map((one) => one.file), [file]);
  /* Another rule on the left-out option fails the round. */
  const fourth = splitRepeated({ lines: [line(96), `${file}: Share page in option 3 (Pill dots) breaks a word across two lines: "Cocktail". Give it room.`], files: { [file]: "a3", [other]: "b1" }, last: third.record });
  assert.equal(fourth.repeated.length, 0);
  assert.equal(fourth.kept.length, 2);
});
