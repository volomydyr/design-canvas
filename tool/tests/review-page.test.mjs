/**
 * The team page (tool/review/page.html, filled by review-build.mjs): one view per page, with no tabs and no switch between views,
 * and the canvas's search. The page's own text, then the page filled and driven in a browser, then review-build.mjs building one
 * page per view of a sample canvas.
 *
 *   node --test tool/tests/review-page.test.mjs
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { NO_SKILL_DEPS, SKILL, stopCanvasServer, toolArgs } from "./skill-tools.mjs";

const PAGE = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "review", "page.html"), "utf8");

test("the team page has no jump bar: no nav.jumps, no styles or code for one", () => {
  assert.doesNotMatch(PAGE, /<nav\b/);
  assert.doesNotMatch(PAGE, /jumps/);
});

test("a page shows one view: no switch between views, and no code that changes the view", () => {
  assert.doesNotMatch(PAGE, /view-switch|viewSwitch|nameSwitch/);
  assert.doesNotMatch(PAGE, /VIEWS\[/);
  assert.match(PAGE, /const VIEW = \(DATA\.views \|\| \[\]\)\[0\] \|\| null;/);
});

test("each section keeps its link button, drawn by the one view the page draws", () => {
  assert.match(PAGE, /b\.addEventListener\("click", \(\) => copyLink\(DATA\.url \+ "#" \+ g\.anchor\)\);/);
  assert.doesNotMatch(PAGE, /drawSections|sec\.anchor/);
});

test("every frame's picture is decoded as it is drawn, never in the background, so none stays blank once it has arrived", () => {
  assert.doesNotMatch(PAGE, /decoding = "async"/);
  assert.match(PAGE, /img\.decoding = "sync";/);
});

test("the page draws only the words the canvas draws: no section subtitles, frame notes, tags or their styles", () => {
  for (const gone of [/\.panel-sub/, /\.panel-title/, /\.fname/, /\.fnote/, /\.tag\b/, /\.today-btn/, /"Original app"/, /"Original version"/, /aria-disabled/, /Compare with the original/])
    assert.doesNotMatch(PAGE, gone);
});

/** The page filled the way review-build.mjs fills it. */
const filled = (data) =>
  PAGE.replace("__TITLE__", "Goals Review")
    .replace("__CANVAS_TITLE__", "Goals")
    .replaceAll("__SLUG__", "goals")
    .replaceAll("__OWNER__", "the owner")
    .replace("__CANVAS_DATA__", () => JSON.stringify(data).replace(/<\//g, "<\\/"));

/* An exploration frame as review-build.mjs bakes it: its place and size from the core's layout, its number and its switch. */
const frame = (id, label, x, extra = {}) => ({ id, label, note: "", w: 1440, h: 900, x, y: 400, fw: 720, fh: 450, today: null, ...extra });
const SECTIONS = {
  sections: [
    {
      id: "layout",
      title: "Goal Layout",
      anchor: null,
      box: { x: 0, y: 0, w: 1590, h: 980 },
      shift: 0,
      frames: [frame("cards", "Cards", 0, { option: 1, note: "Goals as cards" }), frame("table", "Table", 870, { option: 2, today: "table-old" })],
    },
    { id: "empty", title: "No Goals Yet", anchor: null, box: { x: 0, y: 1540, w: 720, h: 980 }, shift: 0, frames: [frame("cards-empty", "Café Cards", 0, { y: 1940 })] },
  ],
  views: [],
  today: { "table-old": { label: "Goal Table", w: 1440, h: 900 } },
  url: null,
};
const FLOWS = {
  sections: [],
  views: [
    {
      id: "flows",
      title: "User Flows",
      captions: false,
      groups: [
        {
          id: "flows-sign-in",
          title: "Signing In",
          anchor: null,
          box: { x: 0, y: 0, w: 1600, h: 500 },
          shift: 0,
          nodes: [
            { id: "welcome", pic: "welcome", label: "Welcome", note: "", x: 0, y: 0, w: 720, h: 450 },
            { id: "home", pic: "home", label: "Home", note: "", x: 880, y: 0, w: 720, h: 450 },
          ],
          edges: [{ d: "M 720 225 L 880 225", mx: 800, my: 225, label: "Sign in", dashed: false }],
        },
      ],
    },
  ],
  today: {},
  url: null,
};

test("find on the team page: frames by their names and the words on their labels, a count, previous and next, Escape closes", { skip: NO_SKILL_DEPS, timeout: 120_000 }, async () => {
  const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
  const browser = await chromium.launch();
  try {
    const open = async (data) => {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      /* The page alone: no fonts, pictures or comments from anywhere. */
      await context.route(/^https?:/, (route) => route.abort());
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(String(error)));
      await page.setContent(filled(data), { waitUntil: "domcontentloaded" });
      return { page, errors };
    };
    const count = (page) => page.locator("#find-count").innerText();
    const current = (page) => page.locator(".hit.current").innerText();
    const transform = (page) => page.locator("#world").evaluate((world) => world.style.transform);

    /* Explorations: section titles and numbered frame captions, and nothing the canvas does not draw. */
    {
      const { page, errors } = await open(SECTIONS);
      assert.deepEqual(await page.locator(".ccap").allInnerTexts(), ["1. Cards", "2. Table", "Café Cards"], "each option's spoken number before its name");
      assert.equal(await page.locator(".fnote, .panel-sub, .tag").count(), 0, "no frame notes, subtitles or tags");
      /* The switch under every frame, with one hint: to the linked original, or to the note that there is no original version. */
      assert.equal(await page.locator('.foot .sw[data-today="table-old"]').count(), 1);
      assert.equal(await page.locator(".foot .sw[data-today-missing]").count(), 2);
      assert.equal(await page.locator(".sw[aria-disabled]").count(), 0, "every switch is pressable");
      const missing = page.locator(".sw[data-today-missing]").first();
      await missing.hover();
      assert.equal(await page.locator(".tip").innerText(), "Show the original version");
      await missing.click();
      assert.equal(await missing.getAttribute("aria-pressed"), "true");
      assert.equal(await page.locator(".tip").innerText(), "Show the redesign");
      assert.deepEqual(await page.locator('.frame[data-frame="cards"]').evaluate((box) => ["flipped", "no-original"].map((one) => box.classList.contains(one))), [true, true]);
      assert.equal(await page.locator('.frame[data-frame="cards"] .none').innerText(), "No original version\nIf this screen existed before your changes, ask Claude to add how it looked");
      assert.equal(await page.locator('.frame[data-frame="cards"] img').isVisible(), false, "no picture in its place");
      assert.equal(await page.locator(".ccap").first().innerText(), "Original: Cards");
      await missing.click();
      assert.equal(await page.locator('.frame[data-frame="cards"] .none').isVisible(), false);
      assert.equal(await page.locator('.frame[data-frame="cards"] img').isVisible(), true);
      assert.equal(await page.locator(".ccap").first().innerText(), "1. Cards");
      await page.locator('.sw[data-today="table-old"]').click();
      assert.equal(await page.locator('.sw[data-today="table-old"]').getAttribute("aria-pressed"), "true");
      assert.match(await page.locator('.frame[data-frame="table"] img').getAttribute("src"), /shots\/table-old\.webp$/);
      assert.deepEqual(await page.locator(".ccap").allInnerTexts(), ["1. Cards", "Original: Goal Table", "Café Cards"], "the caption names the original while it shows");
      assert.equal(await page.locator(".tip").innerText(), "Show the redesign");
      await page.locator('.sw[data-today="table-old"]').click();
      assert.equal(await page.locator(".ccap").nth(1).innerText(), "2. Table");
      await page.mouse.move(5, 500);
      const before = await transform(page);
      await page.locator("#find-toggle").click();
      assert.equal(await page.locator("#find").isVisible(), true);
      assert.equal(await page.evaluate(() => document.activeElement?.id), "find-input", "the field takes the focus");
      await page.locator("#find-input").fill("CARDS");
      assert.equal(await count(page), "1 of 2", "Cards and Café Cards");
      assert.equal(await current(page), "Cards");
      assert.notEqual(await transform(page), before, "the first match is brought into view");
      await page.keyboard.press("Enter");
      assert.equal(await count(page), "2 of 2");
      await page.keyboard.press("Shift+Enter");
      assert.equal(await count(page), "1 of 2");
      await page.locator("#find-prev").click();
      assert.equal(await count(page), "2 of 2", "previous from the first goes to the last");
      assert.equal(await page.locator(".hit").count(), 2);
      await page.locator("#find-next").click();
      assert.equal(await count(page), "1 of 2");
      assert.equal(await page.evaluate(() => document.activeElement?.id), "find-input", "a press keeps the focus in the field");
      await page.locator("#find-input").fill("cafe");
      assert.equal(await count(page), "1 of 1", "accents ignored");
      assert.equal(await current(page), "Café");
      assert.equal(await page.locator("#find-next").isDisabled(), true, "no second match to step to");
      await page.locator("#find-input").fill("goals as cards");
      assert.equal(await count(page), "No matches", "a frame's note is not on the page, as on the canvas");
      await page.locator("#find-input").fill("goal  layout");
      assert.equal(await count(page), "1 of 1", "a run of spaces matches any run");
      await page.keyboard.press("Escape");
      assert.equal(await page.locator("#find").isVisible(), false);
      assert.equal(await page.locator(".hit").count(), 0, "every mark is cleared");
      assert.equal(await page.locator(".ccap").first().innerText(), "1. Cards", "the words drawn as they were");
      assert.equal(await transform(page), before, "the view is put back");
      /* Cmd or Ctrl with F opens it, and again closes it. */
      await page.keyboard.press("ControlOrMeta+f");
      assert.equal(await page.locator("#find").isVisible(), true);
      assert.equal(await page.locator("#find-toggle").getAttribute("aria-pressed"), "true");
      await page.keyboard.press("ControlOrMeta+f");
      assert.equal(await page.locator("#find").isVisible(), false);
      assert.deepEqual(errors, []);
      await page.context().close();
    }

    /* A flow: its frames carry no drawn name, so a frame is found by its name and outlined; its titles and arrow labels as words. */
    {
      const { page, errors } = await open(FLOWS);
      await page.locator("#find-toggle").click();
      await page.locator("#find-input").fill("home");
      assert.equal(await count(page), "1 of 1");
      assert.equal(await page.locator('.frame.hit-frame.current[data-frame="home"]').count(), 1);
      await page.locator("#find-input").fill("sign");
      assert.equal(await count(page), "1 of 2", "the group title and the arrow's label");
      assert.equal(await current(page), "Sign");
      assert.equal(await page.locator(".frame.hit-frame").count(), 0, "the earlier frame's outline is gone");
      await page.locator("#find-close").click();
      assert.equal(await page.locator("#find").isVisible(), false);
      assert.deepEqual(errors, []);
      await page.context().close();
    }
  } finally {
    await browser.close();
  }
});

test("the banner sits under the comments pill, right edges aligned, clear of the status line and the first section; the title pill gives way to the comments pill; on a phone the empty count steps aside for the title", { skip: NO_SKILL_DEPS, timeout: 180_000 }, async () => {
  const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
  const browser = await chromium.launch();
  const html = filled(SECTIONS).replace(">Goals<", ">Camera<");
  const note = (id) => ({ id, frame: "cards", region: { x: 10, y: 10, w: 20, h: 20 }, note: "A note", at: "2026-11-09T10:00:00.000Z" });
  try {
    for (const comments of [[], [note("p1"), note("p2"), note("p3")]]) {
      for (const width of [1440, 390, 360]) {
        const context = await browser.newContext({ viewport: { width, height: 844 } });
        /* The page from an address of its own, so its comments file loads as it does when published. */
        await context.route(/^https?:/, (route) => {
          const url = new URL(route.request().url());
          if (url.host !== "page.test") return route.abort();
          if (url.pathname.endsWith("/review.json")) return route.fulfill({ contentType: "application/json", body: JSON.stringify({ comments }) });
          return route.fulfill({ contentType: "text/html", body: html });
        });
        const page = await context.newPage();
        await page.goto("http://page.test/index.html", { waitUntil: "domcontentloaded" });
        const said = comments.length === 0 ? "No comments yet" : "3 comments";
        await page.waitForFunction((words) => document.getElementById("count").textContent === words, said);
        const where = `${width}, ${said}`;
        const box = (selector) => page.locator(selector).first().boundingBox();
        const banner = await box("#banner");
        const pill = await box(".tools");
        const status = await box("#status");
        const panel = await box("#world .section");
        assert.equal(await page.locator("#banner-text").innerText(), "Use the Comment button, not claude.ai's own comment tool");
        assert.ok(Math.abs(banner.x + banner.width - (pill.x + pill.width)) <= 1, `${where}: the right edges line up`);
        assert.ok(banner.y >= pill.y + pill.height, `${where}: under the pill`);
        assert.ok(banner.x >= 16 && banner.x + banner.width <= width - 16, `${where}: inside the 16px gutters`);
        assert.ok(status.y >= banner.y + banner.height, `${where}: the status line is not covered`);
        assert.ok(panel.y >= banner.y + banner.height, `${where}: the first section opens below it`);
        /* No comments yet: on a phone the pill holds only the Comment button, and the title gets the room; a real count stays. */
        assert.deepEqual([...new Set(await page.locator("#world .frame img").evaluateAll((all) => all.map((img) => img.decoding)))], ["sync"], `${where}: every picture decodes as it is drawn`);
        const countShown = await page.locator("#count").isVisible();
        assert.equal(countShown, width >= 640 || comments.length > 0, `${where}: the count ${countShown ? "shows" : "is hidden"}`);
        /* The title pill and the comments pill never touch: the title is cut with an ellipsis, the comments pill keeps all of it. */
        const crumb = await box(".crumb");
        assert.ok(pill.x - (crumb.x + crumb.width) >= 8, `${where}: ${Math.round(pill.x - (crumb.x + crumb.width))}px between the title pill and the comments pill`);
        const cut = (selector) => page.locator(selector).evaluate((node) => node.scrollWidth > node.clientWidth + 1);
        if (comments.length === 0) assert.equal(await cut(".crumb"), false, `${where}: the title shows whole`);
        assert.equal(await cut("#count"), false, `${where}: the comment count is whole`);
        assert.equal(await cut("#comment-toggle"), false, `${where}: the Comment button is whole`);
        assert.ok(pill.x + pill.width <= width - 16, `${where}: the comments pill stays inside the gutter`);
        /* Dismissed, it is gone. */
        await page.locator("#banner-x").click();
        assert.equal(await page.locator("#banner").isVisible(), false);
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
});

/* ------------------------------------------------------------------ review-build.mjs: one page per view */

const made = [];
const servers = [];
after(() => {
  for (const root of servers) stopCanvasServer(root);
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
/** A project holding a copy of the sample canvas (explorations, User Flows and Grouped Screens), its pictures named as the capture names them. */
function sampleProject() {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-review-page-")));
  made.push(root);
  cpSync(path.join(SKILL, "tool", "tests", "fixtures", "design-sample", "design-canvas"), path.join(root, "design-canvas"), { recursive: true });
  const manifest = path.join(root, "design-canvas", "shots", "sample", "manifest.json");
  const parsed = JSON.parse(readFileSync(manifest, "utf8"));
  for (const shot of parsed.shots) shot.file = path.basename(shot.file);
  writeFileSync(manifest, JSON.stringify(parsed, null, 2));
  spawnSync("git", ["init", "-q"], { cwd: root });
  return root;
}
const build = (root, args) => {
  const run = spawnSync(process.execPath, toolArgs("review-build.mjs", root, ["--canvas", "sample", "--as-is", ...args]), { cwd: root, encoding: "utf8", timeout: 180_000 });
  return { code: run.status, out: `${run.stdout}${run.stderr}` };
};
const dataOf = (root, page) => JSON.parse(/<script id="canvas-data" type="application\/json">([\s\S]*?)<\/script>/.exec(readFileSync(path.join(root, "design-canvas", "review", page, "index.html"), "utf8"))[1]);

test("review-build: one page per view, each with its own folder, settings, address and publish call", { skip: NO_SKILL_DEPS, timeout: 600_000 }, () => {
  const root = sampleProject();
  servers.push(root);
  const review = path.join(root, "design-canvas", "review");

  const several = build(root, ["--views", "flows,kinds"]);
  assert.equal(several.code, 1, several.out);
  assert.match(several.out, /one page shows one view: name it with --view explorations, --view flows or --view kinds/);
  const unknown = build(root, ["--view", "everything"]);
  assert.equal(unknown.code, 1, unknown.out);
  assert.match(unknown.out, /--view takes explorations, flows or kinds, not "everything"/);

  /* Each view its own page: settings read from that page's own file, and nothing of another view in its data. */
  mkdirSync(review, { recursive: true });
  writeFileSync(path.join(review, "sample--kinds.json"), JSON.stringify({ title: "Sample Screens", owner: "the design lead" }));
  const pages = { sample: [], "sample--flows": ["flows"], "sample--kinds": ["kinds"] };
  for (const [page, views] of Object.entries(pages)) {
    const run = build(root, page === "sample" ? [] : ["--view", page.split("--")[1]]);
    assert.equal(run.code, 0, run.out);
    assert.match(run.out, new RegExp(`the page "${page}"`));
    assert.match(run.out, new RegExp(`the share page, served: http://localhost:\\d+/design-canvas/${page}/share/`));
    assert.match(run.out, /READY to publish/);
    const data = dataOf(root, page);
    assert.deepEqual(data.views.map((one) => one.id), views);
    assert.equal(data.sections.length > 0, page === "sample", "only the explorations page has sections");
    const call = JSON.parse(readFileSync(path.join(review, page, "publish.json"), "utf8"));
    assert.equal(call.file_path, path.join(review, page, "index.html"));
    assert.ok(existsSync(path.join(review, page, "review.json")));
  }
  const kinds = readFileSync(path.join(review, "sample--kinds", "index.html"), "utf8");
  assert.match(kinds, /<title>Sample Screens Grouped Screens Review<\/title>/);
  assert.match(kinds, /Ask the design lead for editor access/);
  assert.match(kinds, /"sample--kinds-review-draft"/, "a draft is kept per page");
  assert.match(readFileSync(path.join(review, "sample", "index.html"), "utf8"), /Redesign Review<\/title>/);
  assert.doesNotMatch(readFileSync(path.join(review, "sample--flows", "index.html"), "utf8"), /Ask the design lead/, "another page's settings are not read");
});
