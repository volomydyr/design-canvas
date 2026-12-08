/**
 * The visual world of a drawn page (tool/visual-world.mjs) on small recorded pages: snapshot trees built by hand, as the DevTools
 * protocol gives them. A new design that keeps today's icons or typefaces and accent is refused, with what it keeps; one with its
 * own world passes; two options in one world are refused; a restructure that brings a typeface or a color the product does not
 * have is refused; a word broken across lines and words in the color behind them are faults.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { faultLines, judgeOptions, readPage, sameWorld, todayPart, worldOf, worldProblems } from "../visual-world.mjs";

const WIDTH = 390;
let next = 0;
/** A snapshot element. `style` holds computed styles; children are nodes or strings (its own words). */
function el(tag, box, style = {}, ...children) {
  const node = {
    i: (next += 1),
    type: 1,
    tag,
    attrs: style.attrs ?? {},
    children: [],
    parent: null,
    layout: {
      box,
      styles: {
        display: "block",
        visibility: "visible",
        opacity: "1",
        "font-size": "16px",
        "font-weight": "400",
        "font-family": "Onest, sans-serif",
        color: "rgb(30, 30, 30)",
        "background-color": "rgba(0, 0, 0, 0)",
        "background-image": "none",
        "border-top-width": "0px",
        "border-top-left-radius": "0px",
        "box-shadow": "none",
        "mask-image": "none",
        ...style,
      },
    },
  };
  for (const child of children) {
    const one = typeof child === "string" ? { i: (next += 1), type: 3, value: child, children: [], lines: [{ box, start: 0, length: child.length }] } : child;
    one.parent = node;
    node.children.push(one);
  }
  return node;
}
const tree = (body) => {
  const html = el("html", [0, 0, WIDTH, 900], { "background-color": "rgb(255, 255, 255)" }, body);
  const nodes = [];
  const walk = (node) => {
    nodes.push(node);
    node.children.forEach(walk);
  };
  walk(html);
  return { nodes, root: html };
};
const icon = (d, x, y) => el("svg", [x, y, 20, 20], {}, Object.assign(el("path", [x, y, 20, 20], { attrs: { d } })));

/** Today's screen: a teal summary card, a list in Onest with line icons. */
function today({ family = "Onest, sans-serif", heading = "Geologica, sans-serif", accent = "rgb(32, 169, 185)", surface = "rgb(238, 242, 241)", icons = ["M3 3L9 9", "M2 7L8 2"] } = {}) {
  return tree(
    el(
      "body",
      [0, 0, WIDTH, 900],
      { "background-color": surface },
      el("h1", [16, 10, 200, 40], { "font-family": heading, "font-size": "32px", "font-weight": "700" }, "Budget"),
      el("section", [16, 60, 358, 160], { "background-color": accent, "border-top-left-radius": "20px" }, el("p", [32, 80, 200, 50], { "font-family": heading, "font-size": "40px", color: "rgb(255, 255, 255)" }, "$290")),
      ...["Groceries", "Transport", "Health"].map((name, k) =>
        el("div", [16, 240 + k * 60, 358, 56], { "background-color": "rgb(255, 255, 255)", "border-top-left-radius": "16px" }, icon(icons[k % icons.length], 24, 250 + k * 60), el("span", [56, 250 + k * 60, 120, 20], { "font-family": family }, name)),
      ),
    ),
  );
}

test("a page is read as its words, its containers and its icons, with the whole page's world", () => {
  const read = readPage(today());
  assert.deepEqual(read.blocks.map((block) => block.text), ["Budget", "$290", "Groceries", "Transport", "Health"]);
  assert.equal(read.icons.length, 3);
  assert.ok(read.boxes.length >= 4, "the summary card and the three rows are containers");
  const world = worldOf(read);
  assert.equal(world.heading, "Geologica");
  assert.equal(world.body, "Onest");
  assert.equal(world.accent, "#20a9b9");
});

test("a new design that keeps today's icons, typefaces and accent keeps today's world; one with its own passes", () => {
  const now = worldOf(readPage(today()));
  const recolor = worldOf(readPage(today({ surface: "rgb(255, 247, 214)" })));
  const own = worldOf(readPage(today({ family: "Figtree, sans-serif", heading: "Fraunces, serif", accent: "rgb(124, 58, 237)", surface: "rgb(16, 16, 16)", icons: ["M12 2C6 2 2 6 2 12", "M4 20h16"] })));
  assert.ok(sameWorld(recolor, now).some((one) => one.aspect === "icons"));
  const { problems } = worldProblems({ screen: "Budget", kind: "new", today: now, options: [{ n: 1, label: "Sunny", world: recolor }, { n: 2, label: "Night", world: own }] });
  assert.equal(problems.length, 1, problems.join("\n"));
  assert.match(problems[0], /^Budget in option 1 \(Sunny\) keeps today's visual world: the heading typeface \(Geologica\), the text typeface \(Onest\), .*today's icons, unchanged.*\. A new design brings its own type, colors, icons and containers, after its reference\.$/);
});

test("two options in one world are refused, naming what they share", () => {
  const a = worldOf(readPage(today({ family: "Figtree, sans-serif", heading: "Fraunces, serif", accent: "rgb(124, 58, 237)", icons: ["M12 2C6 2", "M4 20h16"] })));
  const now = worldOf(readPage(today()));
  const { problems } = worldProblems({ screen: "History", kind: "new", today: now, options: [{ n: 2, label: "Statement", world: a }, { n: 4, label: "Focus", world: a }] });
  assert.match(problems.at(-1), /^History in options 2 \(Statement\) and 4 \(Focus\) share one visual world: the heading typeface \(Fraunces\), the text typeface \(Figtree\).* the accent color \(#7c3aed\).*\. Give each its own\.$/);
});

test("a restructure that brings a typeface or a color the product's look does not have is refused", () => {
  const read = readPage(today());
  const palette = { fonts: [...new Set(read.blocks.map((block) => block.family))], colors: [read.background, ...read.boxes.map((box) => box.fill), ...read.blocks.map((block) => block.color)] };
  const same = worldOf(readPage(today()));
  const brought = worldOf(readPage(today({ family: "Figtree, sans-serif", accent: "rgb(124, 58, 237)" })));
  const { problems } = worldProblems({ screen: "Budget", kind: "restructure", today: same, palette, options: [{ n: 1, label: "Grid", world: same }, { n: 2, label: "Violet", world: brought }] });
  assert.equal(problems.length, 1, problems.join("\n"));
  assert.match(problems[0], /^Budget in option 2 \(Violet\) brings the typeface Figtree and the color #7c3aed, which the product's look does not have\. A restructure keeps the product's own look and parts: change the structure, not the look\.$/);
});

test("a word broken across two lines is a fault; words that may sit on their own color are a suspect until the page is photographed", () => {
  const word = el("span", [16, 100, 60, 40], {}, "Subscriptions monthly");
  word.children[0].lines = [
    { box: [16, 100, 60, 20], start: 0, length: 11 },
    { box: [16, 120, 40, 20], start: 11, length: 10 },
  ];
  const pale = el("span", [16, 200, 100, 20], { color: "rgb(250, 250, 250)" }, "Left this month");
  const read = readPage(tree(el("body", [0, 0, WIDTH, 900], {}, word, pale)));
  assert.deepEqual(read.faults.map((one) => [one.kind, one.text, Boolean(one.suspect)]), [["broken", "Subscriptions", false], ["unseen", "Left this month", true]]);
  const lines = faultLines({ screen: "Budget", n: 3, label: "Tiles", read: { ...read, faults: read.faults.map(({ suspect, ...one }) => one) } });
  assert.match(lines[0], /^Budget in option 3 \(Tiles\) draws words in the color of what is behind them, so nobody can read them: "Left this month"\./);
  assert.match(lines[1], /^Budget in option 3 \(Tiles\) breaks a word across two lines: "Subscriptions"\. Give it room, or let it wrap between words\.$/);
  assert.equal(faultLines({ screen: "Budget", n: 3, label: "Tiles", read }).length, 1, "an unconfirmed suspect is no fault");
});

test("today's part of a page with no marked part is what lies between the option's page above and below its part", () => {
  const block = (text, region = false) => ({ text, region });
  const now = { blocks: ["Header", "Total", "Row 1", "Row 2", "Footer"].map((text) => block(text)) };
  const option = { blocks: [block("Header"), block("New 1", true), block("New 2", true), block("Footer")] };
  assert.deepEqual(todayPart(now, option).map((one) => one.text), ["Total", "Row 1", "Row 2"]);
});

test("every line of a screen's judgment names the option's file", async () => {
  const now = readPage(today());
  const keep = readPage(today({ surface: "rgb(255, 247, 214)" }));
  const blocks = (read) => read.blocks.map((one) => ({ ...one }));
  const { problems } = await judgeOptions({
    screen: "Budget",
    kind: "new design",
    whole: true,
    today: { blocks: blocks(now), read: now },
    options: [{ n: 1, label: "Sunny", file: "/p/design-canvas/project/explore/home/budget/1-sunny.tsx", blocks: blocks(keep), read: keep }],
    rel: (file) => file.replace("/p/", ""),
  });
  assert.ok(problems.length >= 1);
  for (const line of problems) assert.match(line, /^design-canvas\/project\/explore\/home\/budget\/1-sunny\.tsx: Budget in option 1 \(Sunny\)/);
});

test("an option drawn in a part of the screen is held to the product's look in a restructure, on what the part draws", async () => {
  const now = readPage(today());
  const inPart = (tree) => readPage(tree, { region: (node) => node.tag === "div" });
  const kept = inPart(today());
  const brought = inPart(today({ family: "Figtree, sans-serif" }));
  const blocks = (read) => read.blocks.filter((one) => one.region).map((one) => ({ ...one }));
  const judged = await judgeOptions({
    screen: "Budget",
    kind: "restructure",
    whole: false,
    today: { blocks: blocks(kept), read: now },
    options: [
      { n: 1, label: "Rows", file: "a/1-rows.tsx", blocks: blocks(kept), read: kept },
      { n: 2, label: "Figtree", file: "a/2-figtree.tsx", blocks: blocks(brought), read: brought },
    ],
  });
  const lines = judged.problems.filter((line) => /brings/.test(line));
  assert.deepEqual(lines, ["a/2-figtree.tsx: Budget in option 2 (Figtree) brings the typeface Figtree, which the product's look does not have. A restructure keeps the product's own look and parts: change the structure, not the look."]);
  const fresh = await judgeOptions({ screen: "Budget", kind: "new design", whole: false, today: { blocks: blocks(kept), read: now }, options: [{ n: 2, label: "Figtree", file: "a/2-figtree.tsx", blocks: blocks(brought), read: brought }] });
  assert.ok(!fresh.problems.some((line) => /visual world|brings/.test(line)), "a new design in a part of a screen is not held to a world of its own");
});

test("a page with two accents shares the accent with a page whose main accent is either one", () => {
  const page = (first, second) =>
    readPage(tree(el("body", [0, 0, WIDTH, 900], {}, el("a", [16, 10, 200, 20], { color: first }, "Edit the plan today"), el("b", [16, 40, 200, 20], { color: second }, "Over by twelve dollars"))));
  const now = worldOf(page("rgb(253, 58, 100)", "rgb(229, 56, 59)"));
  const swapped = worldOf(page("rgb(229, 56, 59)", "rgb(253, 58, 100)"));
  assert.notEqual(now.accent, swapped.accent, "each page's main accent is the other's second");
  assert.ok(sameWorld(swapped, now).some((one) => one.aspect === "accent"));
  const violet = worldOf(page("rgb(124, 58, 237)", "rgb(124, 58, 237)"));
  assert.ok(!sameWorld(violet, now).some((one) => one.aspect === "accent"));
});

test("a direction drawn in the app's slot is judged on the icons inside its region, never on the app's own frame around it", () => {
  const read = (regionIcons) => ({
    width: 1280,
    background: "#ffffff",
    blocks: [{ text: "Websites", size: 24, family: "Inter", color: "#111111", region: true }],
    boxes: [],
    faults: [],
    icons: [
      { sig: "svg:sidebar-home", size: 20, region: false },
      { sig: "svg:sidebar-settings", size: 20, region: false },
      { sig: "svg:sidebar-teams", size: 20, region: false },
      ...regionIcons.map((sig) => ({ sig, size: 16, region: true })),
    ],
  });
  const today = worldOf(read(["svg:today-plus"]));
  const option = worldOf(read(["svg:phosphor-plus", "svg:phosphor-globe"]));
  assert.deepEqual(option.icons, ["svg:phosphor-plus", "svg:phosphor-globe"], "the sidebar's icons are not the direction's");
  assert.ok(!sameWorld(option, today).some((one) => one.aspect === "icons"));
});

test("words and fills in lab(), oklch() or color() are read as their sRGB colors; words in a color that cannot be read are left to the pixels", () => {
  const read = readPage(
    tree(
      el(
        "body",
        [0, 0, WIDTH, 900],
        { "background-color": "lab(98.26 0 0)" },
        el("p", [16, 16, 200, 24], { color: "lab(7.78201 -0.0000149012 0)" }, "Total visitors"),
        el("a", [16, 60, 200, 24], { color: "oklch(0.546 0.245 262.881)" }, "View all"),
        el("div", [16, 100, 300, 60], { "background-color": "color(srgb 0.0824 0.3647 0.9882)", color: "color(display-p3 1 1 1)" }, "Add website"),
        el("span", [16, 200, 200, 24], { color: "var(--ink)" }, "Unknown ink"),
      ),
    ),
  );
  const byText = Object.fromEntries(read.blocks.map((one) => [one.text, one]));
  assert.equal(byText["Total visitors"].color, "#171717");
  assert.equal(byText["Total visitors"].ground, "#fafafa");
  assert.equal(byText["View all"].color, "#155dfc");
  assert.equal(byText["Add website"].ground, "#155dfc");
  assert.equal(byText["Add website"].color, "#ffffff");
  const unseen = read.faults.filter((one) => one.kind === "unseen");
  assert.deepEqual(unseen.map((one) => [one.text, one.suspect]), [["Unknown ink", true]], "only the unreadable ink waits for the pixels, as a suspect");
});
