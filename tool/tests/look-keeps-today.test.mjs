/**
 * The builder's look check (explore-look.mjs `worldLines`) on a new look that keeps today's visual world.
 *
 *   node --test tool/tests/look-keeps-today.test.mjs
 *
 * What these tests prove:
 *   - In an exploration whose direction takes a new look, an option page drawn in today's typeface and colors is a line to fix,
 *     naming the option file and saying what to write into it (its font, data-look on its outermost element, its icon pack).
 *   - In a direction that keeps the product's look, the same page is no line, and no page is read.
 *   - An option page with its own typeface and colors is no line.
 *   - The run: that line makes it LOOK FAIL, under "To fix", marked "look:".
 *   - The shared base of a new look on a component stack tells the builder to write the look into the option file, through the
 *     CSS variables the product's library reads, and no line forbids it; a product look keeps the product's styles.
 *   - The reader on a running page: today's page and the option's page are read in a browser of their own, and today's read is
 *     kept for the next run.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { baseText, NEW_LOOK_OPTION } from "../explore-brief.mjs";
import { lookRun, worldLines } from "../explore-look.mjs";
import { scratch, write } from "./explore-start-helpers.mjs";

const SLUG = "website";
const ID = "1-linear";
const COMPONENT = { platform: "web", stack: { kind: "next" } };

/** A project with one page and one direction whose look is `lookCase`. */
function project(lookCase) {
  const root = scratch("look-keeps-today");
  const canvasDir = path.join(root, "design-canvas");
  write(canvasDir, `project/explore/${SLUG}/map.json`, JSON.stringify({ canvas: SLUG, kind: lookCase === "new look" ? "new design" : "restructure", questions: [{ id: "overview", surface: "Website overview", today: { route: "/websites/1", steps: [] }, states: [{ id: "default" }] }] }));
  write(
    canvasDir,
    `project/explore/${SLUG}/directions.json`,
    JSON.stringify({ directions: [{ id: ID, label: "Dense lists with a side rail", lookName: "linear", look: { case: lookCase, font: "Onest, from Google Fonts", icons: "Phosphor regular 2.1.1" } }] }),
  );
  write(canvasDir, `project/explore/${SLUG}/overview/${ID}.tsx`, "export const option = { label: 'Dense lists with a side rail' };\n");
  return { root, canvasDir };
}

/** A page as visual-world.mjs `readPage` gives it: words in one family and color on one surface, with one container. */
function page({ family, surface, cards, text, accent, region = true }) {
  const block = (words, size, heading = false) => ({ text: words, tag: heading ? "h1" : "div", size, bold: heading, family, color: text, ground: cards, left: 0.1, right: 0.6, width: 0.5, top: 100, height: 20, heading, card: 1, region });
  return {
    width: 1440,
    background: surface,
    blocks: [block("Overview", 32, true), block("Visitors 23.3k over the last 90 days", 14), block("Top pages and where visitors came from", 14), { ...block("View all", 14), color: accent }],
    boxes: [{ id: 1, left: 0.1, width: 0.8, top: 80, height: 400, fill: cards, radius: 8, shadow: false, border: true, region }],
    icons: [],
    faults: [],
  };
}
const TODAY = page({ family: "Inter", surface: "#fafafa", cards: "#fafafa", text: "#222222", accent: "#2563eb" });
const KEEPS = page({ family: "Inter", surface: "#fafafa", cards: "#fafafa", text: "#222222", accent: "#2563eb" });
const OWN = page({ family: "Onest", surface: "#0f1011", cards: "#17181a", text: "#e6e6e6", accent: "#5e6ad2" });

const frames = async () => ({ frames: [{ id: `overview-${ID}`, page: "overview", route: `/websites/1?explore=${SLUG}/overview/${ID}&state=default`, steps: [], viewport: { w: 1440, h: 900 }, mark: `${SLUG}/overview/${ID}:` }] });
/** A stand-in reader: today's page and the option's, by frame id; every call kept. */
function reader(option) {
  const calls = [];
  return {
    calls,
    read: async (input) => {
      calls.push(input.frames.map((one) => one.id));
      return { "overview::today": TODAY, [`overview::${ID}`]: option };
    },
  };
}
const settings = { appUrl: "http://localhost:3999" };

test("a new look whose page keeps today's typeface and colors is a line to fix, saying what to write into the option file", async () => {
  const { root, canvasDir } = project("new look");
  const stand = reader(KEEPS);
  const out = await worldLines({ root, canvasDir, slug: SLUG, id: ID, settings, stack: COMPONENT, frames, read: stand.read, todayDir: null });
  assert.equal(out.fixes.length, 1);
  const [line] = out.fixes;
  assert.match(line, new RegExp(`^design-canvas/project/explore/${SLUG}/overview/${ID}\\.tsx: Website overview in option 1 \\(Dense lists with a side rail\\) keeps today's visual world: `));
  assert.match(line, /the heading typeface \(Inter\)/);
  assert.match(line, /load its font \(Onest, from Google Fonts\)/);
  assert.match(line, /data-look="linear"/);
  assert.match(line, /from its pack \(Phosphor regular 2\.1\.1\)/);
  assert.deepEqual(stand.calls, [["overview::today", `overview::${ID}`]], "today's page and the option's page, read together");
  assert.ok(out.said.some((one) => /^Website overview against today's screen: shares heading, body/.test(one)));
});

test("a direction in the product's own look is never held to a world of its own, and nothing is read", async () => {
  const { root, canvasDir } = project("product look");
  const stand = reader(KEEPS);
  const out = await worldLines({ root, canvasDir, slug: SLUG, id: ID, settings, stack: COMPONENT, frames, read: stand.read, todayDir: null });
  assert.deepEqual(out, { fixes: [], notes: [], said: [] });
  assert.deepEqual(stand.calls, []);
});

test("a new look with its own typeface and colors passes that line", async () => {
  const { root, canvasDir } = project("new look");
  const out = await worldLines({ root, canvasDir, slug: SLUG, id: ID, settings, stack: COMPONENT, frames, read: reader(OWN).read, todayDir: null });
  assert.deepEqual(out.fixes, []);
  assert.deepEqual(out.notes, []);
});

test("a plain app's pages are left to the option check, which judges their world the same way", async () => {
  const { root, canvasDir } = project("new look");
  const stand = reader(KEEPS);
  const out = await worldLines({ root, canvasDir, slug: SLUG, id: ID, settings, stack: { platform: "web", stack: { kind: "plain" } }, frames, read: stand.read, todayDir: null });
  assert.deepEqual(out.fixes, []);
  assert.deepEqual(stand.calls, []);
});

test("the run: a kept visual world makes it LOOK FAIL, under To fix, marked look", async () => {
  const said = [];
  const result = await lookRun({
    root: "/project",
    canvasDir: "/project/design-canvas",
    slug: SLUG,
    id: ID,
    ready: () => true,
    say: (line) => said.push(line),
    tool: (name) => `/skill/tool/${name}`,
    pictures: () => [],
    record: { read: () => null, write: () => {} },
    hashes: () => ({}),
    foundation: async () => [],
    drawn: async () => [],
    glyphs: async () => [],
    save: async () => "",
    world: async () => ({ fixes: ["overview/1-linear.tsx: Website overview in option 1 keeps today's visual world: the text typeface (Inter)."], notes: [], said: ["Website overview against today's screen: shares body"] }),
    run: async () => ({ code: 0, stdout: "CRAFT PASS (1 screen(s) measured; 0 note(s))\n", stderr: "" }),
  });
  assert.equal(result.code, 1);
  assert.equal(result.last, `LOOK FAIL (${ID}: 1 line(s) to fix)`);
  assert.ok(said.includes("== a new look against today's visual world"));
  assert.ok(said.includes("1. look: overview/1-linear.tsx: Website overview in option 1 keeps today's visual world: the text typeface (Inter)."));
});

test("the shared base of a new look on a component stack says the look is written into the option file now, never forbids it", () => {
  const directions = (lookCase) => [{ id: ID, label: "Dense lists with a side rail", look: { case: lookCase, font: "Onest", icons: "Phosphor" } }];
  const fresh = baseText({ slug: SLUG, stack: COMPONENT, pages: ["overview"], directions: directions("new look") });
  assert.ok(fresh.includes(NEW_LOOK_OPTION), "the new look's line");
  assert.ok(!/painting styles/.test(fresh), "no line forbids the look's own colors");
  assert.match(NEW_LOOK_OPTION, /CSS variables the product's component library and stylesheets read/);
  const kept = baseText({ slug: SLUG, stack: COMPONENT, pages: ["overview"], directions: directions("product look") });
  assert.ok(!kept.includes(NEW_LOOK_OPTION) && /adds no stylesheet, classes or painting styles of its own/.test(kept), "a product look keeps the product's styles");
});

test("the reader on a running page: today's and the option's page read in a browser of their own, today's kept for the next run", async () => {
  const html = (family, background, marked) =>
    `<!doctype html><html><body style="margin:0;background:${background};font-family:${family}"><main ${marked ? `data-explore-state="${SLUG}/overview/${ID}:default"` : ""} style="padding:24px"><h1 style="font-size:32px">Overview</h1><p>Visitors 23.3k over the last 90 days</p><p>Top pages and where visitors came from</p><a style="color:#2563eb">View all</a></main></body></html>`;
  const server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(/explore=/.test(req.url) ? html("Inter, sans-serif", "#fafafa", true) : html("Inter, sans-serif", "#fafafa", false));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const appUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const { root, canvasDir } = project("new look");
    write(canvasDir, "settings.json", JSON.stringify({ appUrl }));
    const todayDir = path.join(canvasDir, "rounds", SLUG, "today", "kept");
    const first = await worldLines({ root, canvasDir, slug: SLUG, id: ID, settings: { appUrl }, stack: COMPONENT, frames, todayDir });
    assert.deepEqual(first.notes, []);
    assert.equal(first.fixes.length, 1, first.fixes.join("\n"));
    assert.match(first.fixes[0], /keeps today's visual world: the heading typeface \(Inter\)/);
    assert.ok(existsSync(todayDir) && readdirSync(todayDir).some((name) => name.endsWith(".world.json")), "today's read is kept");
    const again = await worldLines({ root, canvasDir, slug: SLUG, id: ID, settings: { appUrl }, stack: COMPONENT, frames, todayDir });
    assert.deepEqual(again.fixes, first.fixes, "the kept read judges the same");
  } finally {
    server.close();
  }
});
