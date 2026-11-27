/**
 * The feature test: a fresh install of a sample project, opened with the skill's own canvas server, has every feature working.
 *
 * The project is a small app whose screen list, pictures, comments and design system are the current-schema sample
 * (tool/tests/fixtures/design-sample-current/), plus a second canvas with pictures of its own. It is installed with
 * scripts/install-canvas.mjs, started with tool/serve.mjs, and driven in one browser, one feature at a time:
 *   - search finds the text drawn on the tab and device in view, highlighted behind its letters and counted; the arrows,
 *     Enter and Shift and Enter step through it in reading order; Escape, the close button, the magnifier and the shortcut
 *     again close it; at desktop, phone and tablet sizes;
 *   - the canvas switcher lists every canvas with its count, and the tabs' dot marks each canvas that waits for the reviewer, and the button when another one does;
 *   - the review bar steps through the worked comments; Approve keeps the view, Approve & Next opens the next one;
 *   - the open comment's outline fades so the screen shows through it, its pin staying solid red like every other;
 *   - an address with a section's or a screen's anchor opens the canvas fitted to it;
 *   - the Changed Screens queue steps to a changed frame and Mark All Seen empties it;
 *   - Hand Off shows and copies the prompt, which names the skill's own tools;
 *   - an exploration option switches to today's screen and back;
 *   - the Design System canvas draws its pictures, and a feature's canvas has no Design System tab;
 *   - zoomed out, frames draw their small pictures, and close up their full ones.
 * Every new part drawn on the way (`data-canvas-new`) is held to the reference's values (tool/tests/design-reference/values.json).
 * The install also brings an older review file's contract text up to date, with the earlier text kept in the history.
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs), alone or in the full suite inside a test slot:
 *   DESIGN_REF_PORT=<the slot's port> node --test tool/tests/features.test.mjs
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { browserSkip, withPort } from "./browser-port.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const HARNESS = path.join(SKILL, "tool", "design-ref");
const FIXTURE = path.join(SKILL, "tool", "tests", "fixtures", "design-sample-current", "design-canvas");
const INSTALLER = path.join(SKILL, "scripts", "install-canvas.mjs");
const SERVE = path.join(SKILL, "tool", "serve.mjs");

/** An older review file's contract text: an install replaces it with today's. */
const OLDER_CONTRACT =
  "Design comments from /design-canvas. Start with `node design-canvas/drain.mjs --canvas <this file's name> --list`, and mark them consumed with `node design-canvas/drain.mjs --canvas <this file's name> --ids <ids>`.";

const LAYOUT = 'export default function RootLayout({ children }) {\n  return (\n    <html lang="en">\n      <body>{children}</body>\n    </html>\n  );\n}\n';

const envFor = (dir) => ({
  ...process.env,
  CANVAS_ANSWERS_FILE: path.join(dir, "answers.json"),
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  XDG_CONFIG_HOME: path.join(dir, "xdg-config-home"),
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.com",
});
const write = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));

/**
 * The sample project: an app with a page for every file the screen list names, the sample's data in design-canvas/, and a
 * second canvas (notes) with two pictures, one of them new, whose review file still carries the older contract text.
 */
function sampleProject(dir) {
  const repo = path.join(dir, "repo");
  write(repo, "package.json", '{\n  "name": "sample",\n  "private": true,\n  "scripts": { "dev": "next dev -p 4199" }\n}\n');
  write(repo, ".gitignore", "node_modules/\n");
  write(repo, "app/layout.tsx", LAYOUT);
  const declaration = readFileSync(path.join(FIXTURE, "project", "flows.ts"), "utf8");
  for (const [, file] of declaration.matchAll(/"((?:app|components|lib)\/[^"]+\.tsx?)"/g))
    write(repo, file, `export default function Page() {\n  return <p>${path.basename(path.dirname(file))}</p>;\n}\n`);
  const git = (...args) => execFileSync("git", ["-c", "commit.gpgsign=false", ...args], { cwd: repo, env: envFor(dir), stdio: "pipe" });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "app");

  const canvasDir = path.join(repo, "design-canvas");
  for (const part of ["project", "shots", "comments"]) cpSync(path.join(FIXTURE, part), path.join(canvasDir, part), { recursive: true });
  const notes = path.join(canvasDir, "shots", "notes");
  mkdirSync(notes, { recursive: true });
  const sample = readJson(path.join(canvasDir, "shots", "sample", "manifest.json"));
  const welcome = sample.shots.find((one) => one.screenId === "welcome");
  const shots = ["note-list", "note-new"].map((id) => {
    copyFileSync(path.join(canvasDir, "shots", "sample", "welcome.webp"), path.join(notes, `${id}.webp`));
    const { small: _small, origins: _origins, ...shot } = welcome;
    /* Measured parts, so the frames carry their chips: the search reads their names. */
    const parts = { button: [{ x: 40, y: 120, w: 120, h: 40 }], "icon-button": [{ x: 180, y: 120, w: 40, h: 40 }] };
    return { ...shot, parts, screenId: id, url: `http://localhost:4100/${id === "note-list" ? "notes" : "notes/new"}`, file: `design-canvas/shots/notes/${id}.webp` };
  });
  writeFileSync(path.join(notes, "manifest.json"), `${JSON.stringify({ ...sample, shots, bases: undefined }, null, 2)}\n`);
  writeFileSync(
    path.join(canvasDir, "comments", "notes.json"),
    `${JSON.stringify({ contract: OLDER_CONTRACT, updatedAt: "2026-09-23T12:00:00.000Z", comments: [], waiting: { "note-new": "new" }, viewedAt: "2026-09-23T12:00:00.000Z", maxId: 0 }, null, 2)}\n`,
  );
  /*
   * A third canvas, only here: one exploration frame carrying every remark a frame can have (a sticky note, a highlight with
   * a label, an evidence screenshot with its name), so the search is held over that text too. The design reference never
   * draws it.
   */
  const declarationFile = path.join(canvasDir, "project", "flows.ts");
  writeFileSync(
    declarationFile,
    readFileSync(declarationFile, "utf8")
      .replace(
        "export const CANVASES",
        `export const REMARKS: CanvasDeclaration = {
  title: "Sample remarks",
  note: "A third canvas, with the remarks an exploration frame can carry",
  viewport: { w: 1440, h: 900 },
  frameScale: 0.8,
  flows: [],
  explorations: [
    {
      id: "note-place",
      surface: "Notes page",
      title: "Where the note is written",
      note: "One option, with its remarks",
      round: 1,
      screens: [
        {
          id: "note-aside",
          label: "Note aside",
          note: "The note written beside the list",
          route: "/notes",
          source: ["app/notes/page.tsx"],
          sticky: "Keeps the list in view while writing",
          marks: [{ x: 0.1, y: 0.2, w: 0.4, h: 0.3, label: "Writing area" }],
          stickyOn: 0,
          evidence: [{ file: "other-notes.webp", w: ${welcome.w}, h: ${welcome.h}, name: "Another notes app", caption: "Its note beside the list" }],
        },
      ],
    },
  ],
};

export const CANVASES`,
      )
      .replace("  notes: NOTES,\n};", "  notes: NOTES,\n  remarks: REMARKS,\n};"),
  );
  const remarks = path.join(canvasDir, "shots", "remarks");
  mkdirSync(remarks, { recursive: true });
  mkdirSync(path.join(canvasDir, "evidence", "remarks"), { recursive: true });
  copyFileSync(path.join(canvasDir, "shots", "sample", "welcome.webp"), path.join(remarks, "note-aside.webp"));
  copyFileSync(path.join(canvasDir, "shots", "sample", "welcome.webp"), path.join(canvasDir, "evidence", "remarks", "other-notes.webp"));
  const { small: _small, origins: _origins, ...aside } = welcome;
  writeFileSync(
    path.join(remarks, "manifest.json"),
    `${JSON.stringify({ ...sample, shots: [{ ...aside, screenId: "note-aside", url: "http://localhost:4100/notes", file: "design-canvas/shots/remarks/note-aside.webp" }], bases: undefined }, null, 2)}\n`,
  );
  /* One frame the reviewer had seen whose picture changed since: the Changed Screens queue. */
  const review = path.join(canvasDir, "comments", "sample.json");
  const file = readJson(review);
  /* A screen without comments of its own: one with comments is reviewed through them and never waits as changed. */
  writeFileSync(review, `${JSON.stringify({ ...file, waiting: { ...file.waiting, welcome: "changed" } }, null, 2)}\n`);
  return { repo, canvasDir };
}

/** The new parts on the page right now, each element with its computed styles, for the lint. */
const partsOnPage = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("[data-canvas-new], [data-canvas-new] *")]
      .filter((el) => !el.closest("svg") || el.localName === "svg")
      .filter((el) => {
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) > 0;
      })
      .map((el) => {
        const s = getComputedStyle(el);
        const part = el.closest("[data-canvas-new]").getAttribute("data-canvas-new");
        const inWorld = Boolean(el.closest("[data-canvas-world]"));
        return {
          part,
          key: `${inWorld ? "[data-canvas-world] " : ""}${el.localName}${el.textContent ? ` "${el.textContent.trim().slice(0, 30)}"` : ""}`,
          style: {
            fontFamily: s.fontFamily,
            fontSize: s.fontSize,
            fontWeight: s.fontWeight,
            lineHeight: s.lineHeight,
            color: s.color,
            backgroundColor: s.backgroundColor,
            borderWidth: s.borderWidth,
            borderColor: s.borderColor,
            borderRadius: s.borderRadius,
            padding: s.padding,
            gap: `${s.rowGap} ${s.columnGap}`,
            boxShadow: s.boxShadow,
          },
        };
      }),
  );

test("a fresh install, opened with serve.mjs, has every feature working", { skip: browserSkip, timeout: 900_000 }, async (t) => {
  const { chromium, webkit } = createRequire(path.join(HARNESS, "package.json"))("playwright");
  /** WebKit is driven too when a Playwright WebKit build is on this machine; nothing installs one. */
  const webkitPresent = (() => {
    try {
      return existsSync(webkit.executablePath());
    } catch {
      return false;
    }
  })();
  const { settle } = await import(pathToFileURL(path.join(HARNESS, "render.mjs")).href);
  const { decodePng, partProblems, readValues } = await import(pathToFileURL(path.join(HARNESS, "compare.mjs")).href);
  const { CONTRACT } = await import(pathToFileURL(path.join(SKILL, "core", "comment-file.mjs")).href);

  await withPort(async (port) => {
    const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-features-")));
    const { repo, canvasDir } = sampleProject(dir);
    const pristine = path.join(dir, "comments-as-installed");
    let browser = null;
    try {
      const installed = spawnSync(process.execPath, [INSTALLER, "--target", repo], { cwd: repo, env: envFor(dir), encoding: "utf8" });
      assert.equal(installed.status, 0, `${installed.stdout}\n${installed.stderr}`);

      await t.test("the install brings an older review file's contract up to date and keeps the earlier text in the history", () => {
        const notes = readJson(path.join(canvasDir, "comments", "notes.json"));
        assert.equal(notes.contract, CONTRACT);
        assert.deepEqual(notes.waiting, { "note-new": "new" }, "the records are untouched");
        assert.match(CONTRACT, /node <skill>\/tool\/drain\.mjs/);
        const history = execFileSync("git", ["-C", path.join(canvasDir, "comments", ".history"), "log", "-p", "--format=%s", "--", "notes.json"], { encoding: "utf8" });
        assert.match(history, /node design-canvas\/drain\.mjs/, "the text it had is in the history");
      });
      cpSync(path.join(canvasDir, "comments"), pristine, { recursive: true, filter: (from) => !from.includes(`${path.sep}.history`) });
      /* Every feature starts from the comments as installed, so one feature's approvals never change the next one's queue. */
      const resetComments = () => {
        for (const name of ["sample.json", "notes.json"]) {
          copyFileSync(path.join(pristine, name), path.join(canvasDir, "comments", name));
          /* Readers compare the file with the history's copy of the last write, so the reset counts as that write. */
          copyFileSync(path.join(pristine, name), path.join(canvasDir, "comments", ".history", name));
        }
      };

      const started = spawnSync(process.execPath, [SERVE, "--project", repo, "--port", String(port)], { cwd: repo, env: envFor(dir), encoding: "utf8", timeout: 60_000 });
      assert.equal(started.status, 0, `${started.stdout}\n${started.stderr}`);
      const link = started.stdout.trim().split("\n").pop();
      assert.equal(link, `http://localhost:${port}/design-canvas`);

      browser = await chromium.launch({ channel: "chromium", args: ["--disable-gpu", "--force-color-profile=srgb"] });
      const values = readValues();
      const lint = [];
      /* Read at rest: a color mid-transition (a hover easing in, a panel fading) is not a value anything draws with. */
      const collect = async (page) => {
        await settle(page);
        for (const one of partProblems(await partsOnPage(page), values)) lint.push(`${one.part}: ${one.kind} ${one.value} (${one.key})`);
      };

      /** A fresh page on a canvas, settled. `size` is the window; a phone or tablet is touch. */
      const open = async (address, { size = { width: 1600, height: 1000 }, touch = false, engine = browser } = {}) => {
        resetComments();
        const context = await engine.newContext({
          viewport: size,
          deviceScaleFactor: 1,
          isMobile: touch,
          hasTouch: touch,
          locale: "en-US",
          /* WebKit grants no clipboard permissions; the features that need them run in Chromium only. */
          ...(engine.browserType().name() === "chromium" ? { permissions: ["clipboard-read", "clipboard-write"] } : {}),
        });
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (error) => errors.push(String(error)));
        await page.goto(address.startsWith("http") ? address : `${link}/${address}`);
        await page.waitForSelector("[data-canvas-toolbar]");
        await settle(page);
        return { page, context, errors };
      };
      const tab = async (page, label) => {
        await page.locator("[data-canvas-toolbar] button", { hasText: new RegExp(`^${label}$`) }).click();
        await settle(page);
      };
      const boxOf = (page, selector) => page.locator(selector).first().boundingBox();
      /**
       * The box is fitted: wholly in the window, and as large as a fit makes it in one direction (a fit keeps 120 pixels of the
       * window clear on every side, `FIT_PADDING` in canvas-surface.tsx, and never magnifies past actual size).
       */
      const fitted = async (page, selector, size) => {
        const box = await boxOf(page, selector);
        assert.ok(box, `${selector} is drawn`);
        assert.ok(box.x >= -1 && box.y >= -1 && box.x + box.width <= size.width + 1 && box.y + box.height <= size.height + 1, `${selector} is in the window: ${JSON.stringify(box)}`);
        const room = { width: size.width - 240, height: size.height - 240 };
        assert.ok(box.width >= room.width * 0.9 || box.height >= room.height * 0.9, `${selector} is as large as a fit makes it: ${JSON.stringify(box)}`);
      };
      const reviewFile = async (page, canvas) => (await page.request.get(`http://localhost:${port}/api/design-canvas/comments?canvas=${canvas}`)).json();

      /**
       * What the search has highlighted: the current match and the others, each with its words, the frame it is drawn on (or
       * null), whether it is a section heading, its box in the window and its place on the canvas (world units).
       */
      const findState = (page) =>
        page.evaluate(() => {
          const camera = window.__devCanvas.read();
          const host = document.querySelector("[data-canvas-world]").parentElement.getBoundingClientRect();
          const read = (el) => {
            const box = el.getBoundingClientRect();
            return {
              text: el.textContent,
              screen: el.closest("[data-canvas-screen]")?.getAttribute("data-canvas-screen") ?? null,
              heading: Boolean(el.closest("[data-canvas-group]")),
              box: { x: box.x, y: box.y, w: box.width, h: box.height },
              world: { x: (box.x - host.left - camera.x) / camera.z, y: (box.y - host.top - camera.y) / camera.z },
            };
          };
          const marks = [...document.querySelectorAll("[data-canvas-world] [data-canvas-find]")].filter((el) => el.checkVisibility({ visibilityProperty: true }));
          const current = marks.filter((el) => el.hasAttribute("data-canvas-find-current"));
          if (current.length > 1) throw new Error(`${current.length} current matches`);
          return { current: current[0] ? read(current[0]) : null, others: marks.filter((el) => !el.hasAttribute("data-canvas-find-current")).map(read) };
        });
      const searchField = (page) => page.locator("[data-canvas-search-field] input");
      const searchCount = async (page) => ((await page.locator("[data-canvas-search-count]").count()) ? page.locator("[data-canvas-search-count]").innerText() : "");
      const stepButtons = (page) =>
        page.evaluate(() => [...document.querySelectorAll("[data-canvas-search-step]")].map((one) => `${one.getAttribute("data-canvas-search-step")}:${one.disabled ? "off" : "on"}`));
      const inWindow = (box, size) => box.x >= -1 && box.y >= -1 && box.x + box.w <= size.width + 1 && box.y + box.h <= size.height + 1;
      /**
       * Every piece of text drawn on the canvas that is in the window and clear of the bars, with the words the search has
       * marked in it and how many times the query appears in it (counted here, apart from the search's own code), and the
       * orange the window actually shows over it: marked words are painted orange, so a piece of text whose marks are
       * gone must show none.
       */
      const markedText = async (page, query, file) => {
        const pieces = await page.evaluate((wanted) => {
          const bars = [...document.querySelectorAll("[data-canvas-toolbar], [data-canvas-zoombar], [data-canvas-search-field], [data-canvas-review-row], [data-canvas-switcher]")].map((el) => el.getBoundingClientRect());
          const crosses = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
          const seen = new Set();
          const walker = document.createTreeWalker(document.querySelector("[data-canvas-world]"), NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            /* A marked run is drawn as a part of its text: the piece is the element the text belongs to. */
            const el = node.parentElement.hasAttribute("data-canvas-find") ? node.parentElement.parentElement : node.parentElement;
            /* A screen's part chips are buttons, and their names are text the search finds like any other. */
            if (!node.data.trim() || (el.closest("button, a, input, textarea, [aria-hidden='true'], [data-canvas-pin], [data-canvas-pin-open]") && !el.closest("[data-canvas-part-chip]"))) continue;
            if (!el.checkVisibility({ visibilityProperty: true })) continue;
            seen.add(el);
          }
          return [...seen].map((el) => {
            const box = el.getBoundingClientRect();
            const text = el.textContent;
            let count = 0;
            if (wanted) for (let at = text.toLowerCase().indexOf(wanted); at !== -1; at = text.toLowerCase().indexOf(wanted, at + wanted.length)) count += 1;
            const clear = box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight && box.height >= 6 && !bars.some((bar) => crosses(box, bar));
            const marks = [...el.children].filter((one) => one.hasAttribute("data-canvas-find")).map((one) => one.textContent);
            return { text, count, marks, box: { x: box.x, y: box.y, w: box.width, h: box.height }, clear };
          });
        }, query.toLowerCase());
        await page.screenshot({ path: file });
        const picture = decodePng(file);
        for (const piece of pieces) {
          if (!piece.clear) continue;
          let orange = 0;
          for (let y = Math.floor(piece.box.y); y < piece.box.y + piece.box.h; y += 1)
            for (let x = Math.floor(piece.box.x); x < piece.box.x + piece.box.w; x += 1) {
              const at = (y * picture.w + x) * 4;
              const [r, g, b] = [picture.rgba[at], picture.rgba[at + 1], picture.rgba[at + 2]];
              if (r > 200 && g > 100 && g < 175 && b < 90) orange += 1;
            }
          piece.orange = orange;
        }
        return pieces;
      };

      /** The query typed and then deleted one key at a time, in one browser engine. */
      const typedKeyByKey = async (engine) => {
        const size = { width: 1600, height: 1000 };
        /* Reached the way a reviewer does, from another canvas through the switcher, with the field used there first. */
        const { page, context, errors } = await open("sample", { size, engine });
        await page.keyboard.press("ControlOrMeta+f");
        await page.keyboard.type("item");
        await settle(page);
        await page.keyboard.press("Escape");
        await page.locator("[data-canvas-switcher] button").first().click();
        await page.locator('[data-canvas-switcher] a[href="/design-canvas/notes"]').click();
        await page.waitForSelector('[data-canvas-screen="note-new"]');
        await settle(page);
        await page.evaluate(() => window.__devCanvas.setView("kinds"));
        await settle(page);
        await page.keyboard.press("ControlOrMeta+f");
        await searchField(page).waitFor();
        const shot = path.join(path.dirname(pristine), "typing.png");
        const steps = [..."notes"].map((key) => ({ key })).concat([{ key: "Backspace" }, { key: "Backspace" }, { key: "Backspace" }, { key: "Backspace" }, { key: "Backspace" }]);
        let query = "";
        let checked = 0;
        for (const { key } of steps) {
          await page.keyboard.press(key);
          query = key === "Backspace" ? query.slice(0, -1) : query + key;
          await settle(page);
          const pieces = await markedText(page, query, shot);
          const total = pieces.reduce((sum, one) => sum + one.count, 0);
          assert.equal(await searchCount(page), query ? (total ? `1 of ${total}` : "No matches") : "", `the count follows "${query}" only`);
          for (const piece of pieces) {
            assert.equal(piece.marks.length, piece.count, `"${query}": "${piece.text}" holds ${piece.count} matches and has ${piece.marks.length} marked: ${JSON.stringify(piece.marks)}`);
            assert.ok(piece.marks.every((one) => one.toLowerCase() === query), `"${query}": only the words typed are marked in "${piece.text}": ${JSON.stringify(piece.marks)}`);
            if (piece.orange === undefined) continue;
            checked += 1;
            assert.equal(piece.orange > 0, piece.count > 0, `"${query}": the window shows orange on "${piece.text}" exactly when it holds a match (${piece.orange} orange pixels)`);
          }
        }
        assert.ok(checked >= steps.length, `the pictures held enough text to judge: ${checked}`);
        assert.equal(await searchField(page).inputValue(), "");
        assert.deepEqual(await findState(page), { current: null, others: [] }, "nothing is marked once the words are deleted");
        assert.deepEqual(errors, []);
        await context.close();
      };
      /*
       * The search in each browser engine there is: Chromium, and WebKit (the engine of Safari) when a Playwright WebKit build
       * is on this machine. The new parts' values are linted in Chromium, where the reference was drawn.
       */
      const engines = [["", browser]];
      if (webkitPresent) engines.push([" (WebKit)", await webkit.launch()]);
      for (const [named, engine] of engines) {
        const lintIn = engine === browser ? collect : async () => {};
        await t.test(`search finds the text drawn on the tab in view, highlights it, steps through it and closes four ways${named}`, async () => {
          const size = { width: 1600, height: 1000 };
          const { page, context, errors } = await open("sample", { size, engine });
          await tab(page, "Grouped Screens");
          const camera = () => page.evaluate(() => window.__devCanvas.read());
          /* The browser's own find never opens on the canvas page: the page takes both shortcuts. */
          await page.evaluate(() => {
            window.__shortcuts = [];
            window.addEventListener("keydown", (event) => {
              /* Read once the press has reached every listener. */
              if (event.metaKey || event.ctrlKey) setTimeout(() => window.__shortcuts.push(`${event.key.toLowerCase()}:${event.defaultPrevented}`));
            });
          });

          const opened = await camera();
          await page.keyboard.press("ControlOrMeta+f");
          await searchField(page).waitFor();
          assert.ok(await page.evaluate(() => Boolean(document.activeElement?.closest("[data-canvas-search-field]"))), "the field takes the focus");
          assert.equal(await searchCount(page), "", "nothing typed, no count");
          assert.deepEqual(await stepButtons(page), ["previous:off", "next:off"], "the arrows are there, and off, before any match");
          assert.equal(await page.locator("[data-canvas-search-close]").count(), 1, "the field has its close button");
          await searchField(page).fill("wrong password");
          await settle(page);
          for (const part of ["[data-canvas-search-field]", "[data-canvas-search-count]", '[data-canvas-search-step="previous"]', '[data-canvas-search-step="next"]', "[data-canvas-search-close]"]) {
            const box = await boxOf(page, part);
            assert.ok(box && inWindow({ x: box.x, y: box.y, w: box.width, h: box.height }, size), `${part} is wholly on screen: ${JSON.stringify(box)}`);
          }
          await searchField(page).fill("");

          await page.keyboard.type("item");
          await settle(page);
          const first = await findState(page);
          const total = 1 + first.others.length;
          assert.ok(total >= 4, `every place the word is drawn: ${total}`);
          assert.equal(await searchCount(page), `1 of ${total}`);
          assert.ok([first.current, ...first.others].every((one) => one.text.toLowerCase() === "item"), "the highlight covers the letters found, nothing more");
          assert.ok(first.others.some((one) => one.screen === "item-edit"), "a frame's title is found");
          assert.equal(await page.locator("[data-canvas-found]").count(), 0, "no frame is marked");
          const faded = await page.evaluate(() => [...document.querySelectorAll("[data-canvas-screen]")].filter((el) => getComputedStyle(el).opacity !== "1").length);
          assert.equal(faded, 0, "nothing is dimmed");
          assert.ok(inWindow(first.current.box, size), `the first match is in view: ${JSON.stringify(first.current.box)}`);
          assert.deepEqual(await stepButtons(page), ["previous:on", "next:on"]);
          /* The marks are new parts in the world: their colors are held to the reference's. */
          await lintIn(page);

          /* Next and previous, by the arrows and by Enter, in reading order, wrapping at both ends. */
          const places = [first.current];
          for (let at = 2; at <= total; at += 1) {
            if (at % 2) await page.locator('[data-canvas-search-step="next"]').click();
            else await page.keyboard.press("Enter");
            await settle(page);
            assert.equal(await searchCount(page), `${at} of ${total}`);
            const now = (await findState(page)).current;
            assert.ok(inWindow(now.box, size), `match ${at} is brought into view: ${JSON.stringify(now.box)}`);
            if (now.screen) assert.ok(inWindow(await boxOf(page, `[data-canvas-screen="${now.screen}"]`).then((b) => ({ x: b.x, y: b.y, w: b.width, h: b.height })), size), `the frame of match ${at} is in view with it`);
            places.push(now);
          }
          for (let at = 1; at < places.length; at += 1) {
            const [a, b] = [places[at - 1].world, places[at].world];
            assert.ok(b.y > a.y + 1 || (Math.abs(b.y - a.y) <= 1 && b.x > a.x), `reading order, top to bottom then left to right: ${JSON.stringify([a, b])}`);
          }
          assert.ok(await page.evaluate(() => Boolean(document.activeElement?.closest("[data-canvas-search-field]"))), "the arrows leave the focus in the field");
          await page.keyboard.press("Enter");
          await settle(page);
          assert.equal(await searchCount(page), `1 of ${total}`, "next wraps to the first");
          await page.keyboard.press("Shift+Enter");
          await settle(page);
          assert.equal(await searchCount(page), `${total} of ${total}`, "previous wraps to the last");
          await page.locator('[data-canvas-search-step="previous"]').click();
          await settle(page);
          assert.equal(await searchCount(page), `${total - 1} of ${total}`);

          /* One match: found and in view, the arrows off. No match: nothing highlighted, the arrows off. */
          await searchField(page).fill("wrong password");
          await settle(page);
          assert.equal(await searchCount(page), "1 of 1");
          assert.equal((await findState(page)).current.screen, "sign-in-error");
          assert.deepEqual(await stepButtons(page), ["previous:off", "next:off"], "one match: nowhere to step");
          await page.keyboard.press("Enter");
          assert.equal(await searchCount(page), "1 of 1");
          await searchField(page).fill("cards");
          await settle(page);
          assert.equal(await searchCount(page), "No matches", "the exploration's text is not on this tab");
          assert.deepEqual(await findState(page), { current: null, others: [] });
          assert.deepEqual(await stepButtons(page), ["previous:off", "next:off"]);

          /* Another tab: its own text. A section heading found does not make its frames found. */
          await tab(page, "Exploration");
          assert.equal(await searchCount(page), "1 of 1", "on the tab that draws it, it is found");
          assert.equal((await findState(page)).current.text, "Cards");
          await searchField(page).fill("items page");
          await settle(page);
          const heading = await findState(page);
          assert.equal(await searchCount(page), "1 of 1");
          assert.ok(heading.current.heading && heading.current.screen === null, `the section heading alone: ${JSON.stringify(heading)}`);
          assert.ok(inWindow(heading.current.box, size));

          /* Another device: only what is drawn for it. */
          await tab(page, "Grouped Screens");
          await searchField(page).fill("item");
          await page.evaluate(() => window.__devCanvas.setDevice("phone"));
          await settle(page);
          const phone = await findState(page);
          assert.ok(phone.current, "the phone frames hold the word too");
          assert.ok([phone.current, ...phone.others].every((one) => one.screen === null || one.screen === "item-list-phone"), `the phone's text only: ${JSON.stringify(phone)}`);
          assert.equal(await searchCount(page), `1 of ${1 + phone.others.length}`);
          await page.evaluate(() => window.__devCanvas.setDevice("desktop"));
          await settle(page);

          /* Closing clears the words, takes the highlights away and puts back the view the field opened on. */
          const back = async (how) => {
            await settle(page);
            assert.equal(await page.locator("[data-canvas-search-field]").count(), 0, `${how} closes it`);
            assert.deepEqual(await findState(page), { current: null, others: [] }, `${how}: nothing is highlighted once closed`);
            const now = await camera();
            return now;
          };
          const reopen = async (key, query = "edit") => {
            const at = await camera();
            await page.keyboard.press(key);
            await searchField(page).waitFor();
            assert.equal(await searchField(page).inputValue(), "", "the words were cleared");
            await searchField(page).fill(query);
            await settle(page);
            assert.notEqual(await searchCount(page), "No matches");
            return at;
          };
          const same = (a, b, how) => assert.ok(Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1 && Math.abs(a.z - b.z) < 1e-3, `${how} puts the view back: ${JSON.stringify({ a, b })}`);
          await page.keyboard.press("Escape");
          same(await back("Escape"), opened, "Escape");
          let at = await reopen("ControlOrMeta+k");
          await page.keyboard.press("ControlOrMeta+k");
          same(await back("the shortcut again"), at, "Cmd or Ctrl and K again");
          at = await reopen("ControlOrMeta+f");
          await page.keyboard.press("ControlOrMeta+f");
          same(await back("the shortcut again"), at, "Cmd or Ctrl and F again");
          at = await reopen("ControlOrMeta+k");
          await page.locator("[data-canvas-search-close]").click();
          same(await back("the close button"), at, "the close button");
          at = await reopen("ControlOrMeta+f");
          await page.locator("[data-canvas-search] > button").click();
          same(await back("the magnifier"), at, "the magnifier");
          const shortcuts = await page.evaluate(() => window.__shortcuts.filter((one) => /^[fk]:/.test(one)));
          assert.deepEqual(shortcuts, ["f:true", "k:true", "k:true", "f:true", "f:true", "k:true", "f:true"], "every press of either shortcut is taken from the browser");
          assert.deepEqual(errors, []);
          await context.close();
        });


        await t.test(`typed and deleted one key at a time, the search marks exactly the current words' matches, no more${named}`, () => typedKeyByKey(engine));

        /* No phone width: under 700 px the canvas shows its too-small screen (`NARROWEST` in tool/canvas-page.tsx). */
        for (const [device, size] of [["tablet", { width: 820, height: 1180 }]]) {
          await t.test(`search works on a ${device}${named}`, async () => {
            const { page, context, errors } = await open("sample", { size, touch: true, engine });
            await page.evaluate(() => window.__devCanvas.setView("kinds"));
            await settle(page);
            const button = await boxOf(page, "[data-canvas-search] > button");
            assert.ok(button && button.x >= 0 && button.x + button.width <= size.width, `the search button is on screen: ${JSON.stringify(button)}`);
            await page.locator("[data-canvas-search] > button").tap();
            await searchField(page).fill("wrong password");
            await settle(page);
            for (const part of ["[data-canvas-search-field]", "[data-canvas-search-count]", '[data-canvas-search-step="next"]', "[data-canvas-search-close]"]) {
              const box = await boxOf(page, part);
              assert.ok(box && box.x >= 0 && box.x + box.width <= size.width, `${part} fits the window: ${JSON.stringify(box)}`);
            }
            assert.equal(await searchCount(page), "1 of 1");
            const found = await findState(page);
            assert.equal(found.current.screen, "sign-in-error");
            assert.ok(inWindow(found.current.box, size), `the match is in view: ${JSON.stringify(found.current.box)}`);
            await lintIn(page);
            await page.locator("[data-canvas-search-close]").tap();
            await settle(page);
            assert.equal(await page.locator("[data-canvas-search-field]").count(), 0, "the close button closes it");
            assert.deepEqual(errors, []);
            await context.close();
          });
        }
      }
      if (engines[1]) await engines[1][1].close();
      if (!webkitPresent) await t.test("the search in WebKit", { skip: "no Playwright WebKit build on this machine (none is installed by the tests)" }, () => {});

      await t.test("search finds a frame's remarks: its sticky note, a highlight's label and an evidence screenshot's name", async () => {
        const size = { width: 1600, height: 1000 };
        const { page, context, errors } = await open("remarks", { size });
        await page.locator('[data-canvas-screen="note-aside"]').waitFor();
        await settle(page);
        await page.keyboard.press("ControlOrMeta+f");
        await searchField(page).waitFor();
        for (const [query, words] of [
          ["list in view", "list in view"],
          ["writing area", "Writing area"],
          ["another notes", "Another notes"],
        ]) {
          await searchField(page).fill(query);
          await settle(page);
          assert.equal(await searchCount(page), "1 of 1", `"${query}" is found once`);
          const { current } = await findState(page);
          assert.equal(current.text, words);
          assert.equal(current.screen, "note-aside", "drawn with its frame");
          assert.ok(inWindow(current.box, size), `"${query}" is brought into view: ${JSON.stringify(current.box)}`);
        }
        await searchField(page).fill("beside the list");
        await settle(page);
        assert.equal(await searchCount(page), "No matches", "a caption shown only once a screenshot is opened large is not on the canvas");
        await collect(page);
        assert.deepEqual(errors, []);
        await context.close();
      });

      await t.test("the canvas switcher lists every canvas and its frame count; a dot marks each canvas that waits for the reviewer", async () => {
        const { page, context, errors } = await open("sample");
        await page.locator("[data-canvas-switcher-dot]").waitFor();
        await page.locator("[data-canvas-switcher] button").first().click();
        await page.locator('[data-canvas-switcher] a[href="/design-canvas/notes"]').waitFor();
        const rows = await page.locator("[data-canvas-switcher] a").allInnerTexts();
        /* Status only: no counts or words of what waits, just the names and frame counts. All Canvases leads, then the project's
           Design System canvas, counting its parts. */
        assert.deepEqual(rows.map((one) => one.replace(/\s+/g, " ").trim()), ["All Canvases", "Design System 2", "Sample app 12", "Sample notes 2", "Sample remarks 1"]);
        /* The dot sits on exactly the canvases where something waits for the reviewer's decision: new screens on both, changed
           screens and handed-back notes on the sample; the remarks canvas has nothing waiting. */
        const dotted = await page.locator("[data-canvas-switcher-waiting]").evaluateAll((all) => all.map((one) => one.getAttribute("data-canvas-switcher-waiting")));
        assert.deepEqual(dotted, ["sample", "notes"]);
        await collect(page);
        await page.locator('[data-canvas-switcher] a[href="/design-canvas/notes"]').click();
        await page.waitForURL(/\/design-canvas\/notes$/);
        await page.waitForSelector('[data-canvas-screen="note-list"]');
        assert.deepEqual(errors, []);
        await context.close();
      });

      await t.test("the review bar: Approve keeps the view and the note's place, Approve & Next opens the next comment", async () => {
        const { page, context, errors } = await open("sample");
        await tab(page, "Grouped Screens");
        /* The comments come first in the row's walk, so it opens on them: its current item opens the first comment. */
        await page.locator('[data-canvas-review="comments"] [data-canvas-stepper] button[title="Go to this one"]').click();
        await settle(page);
        const first = await page.locator("[data-canvas-pin-open]").getAttribute("data-canvas-pin-open");
        const count = () => page.locator('[data-canvas-review="comments"] [data-canvas-stepper] button[title="Go to this one"]').innerText();
        const before = await page.evaluate(() => document.querySelector("[data-canvas-world]").style.transform);
        const counted = await count();
        await collect(page);
        await page.locator(`[data-canvas-pin-open="${first}"] button`, { hasText: /^Approve$/ }).click();
        await page.locator("[data-canvas-pin-open]").waitFor({ state: "detached" });
        await settle(page);
        assert.equal(await page.evaluate(() => document.querySelector("[data-canvas-world]").style.transform), before, "Approve keeps the view");
        /* Approved, it keeps its place and its count until the review of the comments ends. */
        assert.equal(await count(), counted, "the row stays on it, with the same count");
        /* The approval is written by a request of its own after the box closes: read the file once it has landed, and name any
           page error with a failure. */
        await page.waitForFunction(() => !document.querySelector("[data-canvas-busy]"), null, { timeout: 5000 }).catch(() => undefined);
        const approved = await (async () => {
          for (let tries = 0; tries < 20; tries += 1) {
            const found = (await reviewFile(page, "sample")).comments.find((one) => one.id === first);
            if (found?.approvedAt) return found;
            await page.waitForTimeout(150);
          }
          return null;
        })();
        assert.ok(approved?.approvedAt, `${first} is approved (page errors: ${JSON.stringify(errors)})`);

        await page.locator('[data-canvas-review="comments"] [data-canvas-stepper] button[aria-label="Next"]').click();
        await settle(page);
        await page.locator("[data-canvas-pin-open]").waitFor();
        const second = await page.locator("[data-canvas-pin-open]").getAttribute("data-canvas-pin-open");
        assert.notEqual(second, first);
        await page.locator(`[data-canvas-pin-open="${second}"] button`, { hasText: "Approve & Next" }).click();
        await page.locator(`[data-canvas-pin-open="${second}"]`).waitFor({ state: "detached" });
        await page.locator("[data-canvas-pin-open]").waitFor();
        const third = await page.locator("[data-canvas-pin-open]").getAttribute("data-canvas-pin-open");
        assert.ok(third !== first && third !== second, `the next comment is open (${third})`);
        const left = (await reviewFile(page, "sample")).comments;
        assert.ok(left.find((one) => one.id === second)?.approvedAt, `${second} is approved`);
        assert.ok(left.some((one) => one.id === third && !one.approvedAt), `${third} still waits`);
        assert.deepEqual(errors, []);
        await context.close();
      });

      await t.test("the open comment's outline fades so what it points at shows through; a pin is red while its note waits for the agent and green once worked, whatever its history", async () => {
        const { page, context, errors } = await open("sample");
        await tab(page, "Grouped Screens");
        /* A pin draws on its disc, inside its larger press area. */
        const colors = (selector) => page.locator(`${selector} [data-canvas-pin-disc]`).first().evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).color]);
        const RED = ["rgb(239, 68, 68)", "rgb(248, 250, 252)"];
        /* A worked note waits for the reviewer: it takes the review bar's green for comments. */
        const GREEN = ["rgb(43, 117, 85)", "rgb(248, 250, 252)"];
        /* Closed, a reopened note and a new note look the same. */
        assert.deepEqual(await colors('[data-canvas-pin="c5"]'), RED, "a reopened note is a pin like any other");
        assert.deepEqual(await colors('[data-canvas-pin="c4"]'), RED, "a new note");
        await collect(page);
        /* Open one: its pin and outline stay as they were; pressing it again closes it. */
        await page.evaluate(() => window.__devCanvas.goTo("home"));
        await settle(page);
        await page.locator('[data-canvas-pin="c4"]').first().click();
        await page.locator('[data-canvas-pin-open="c4"]').waitFor();
        assert.deepEqual(await colors('[data-canvas-pin="c4"]'), RED, "the open pin keeps its solid red, so its number stays readable");
        assert.equal(await page.locator("[data-canvas-pin-current]").count(), 1, "one pin is the open one");
        assert.equal(await page.locator("[data-canvas-outline-current]").count(), 1, "and its outline is the one that changes with it");
        assert.equal(await page.locator("[data-canvas-outline-current]").evaluate((el) => getComputedStyle(el).opacity), "1", "at its usual weight and color");
        await page.locator('[data-canvas-pin="c4"]').first().click();
        await page.locator('[data-canvas-pin-open="c4"]').waitFor({ state: "detached" });
        assert.deepEqual(await colors('[data-canvas-pin="c4"]'), RED, "closed again");
        /* Sending a worked note back with new words keeps its history; closed, it is red like the rest. */
        await page.evaluate(() => window.__devCanvas.goTo("item-detail"));
        await settle(page);
        await page.locator('[data-canvas-pin="c3"]').first().click();
        assert.deepEqual(await colors('[data-canvas-pin="c3"]'), GREEN, "the open pin of a worked note, on another frame, solid green");
        await page.locator('[data-canvas-pin-open="c3"] button', { hasText: /^Dismiss$/ }).click();
        await page.locator('[data-canvas-pin-open="c3"] textarea').fill("Still too far from the title");
        await page.locator('[data-canvas-pin-open="c3"] button', { hasText: /^Send$/ }).click();
        await page.waitForFunction(() => !document.querySelector('[data-canvas-pin-open="c3"] textarea'));
        assert.equal(await page.locator("[data-canvas-outline-current]").evaluate((el) => getComputedStyle(el).opacity), "1", "still the open one while its box shows: its outline as usual");
        await page.locator('[data-canvas-pin="c3"]').first().click();
        await page.locator('[data-canvas-pin-open="c3"]').waitFor({ state: "detached" });
        assert.deepEqual(await colors('[data-canvas-pin="c3"]'), RED, "closed, a note sent back is a pin like any other");
        const c3 = (await reviewFile(page, "sample")).comments.find((one) => one.id === "c3");
        assert.equal(c3.note, "Still too far from the title");
        assert.equal(c3.history?.at(-1)?.note, "Move Edit next to the title");
        assert.deepEqual(errors, []);
        await context.close();
      });

      await t.test("an address with a section's or a screen's anchor opens the canvas fitted to it", async () => {
        const size = { width: 1600, height: 1000 };
        const onScreen = await open(`http://localhost:${port}/design-canvas/sample#kinds-screen-item-detail`, { size });
        await onScreen.page.waitForSelector('[data-canvas-screen="item-detail"]');
        await settle(onScreen.page);
        const shown = await onScreen.page.locator('[data-canvas-screen="item-detail"]').first().boundingBox();
        assert.ok(shown.x >= 0 && shown.x + shown.width <= size.width && shown.width > size.width / 2, `the linked screen is in view at reading size: ${JSON.stringify(shown)}`);
        assert.deepEqual(onScreen.errors, []);
        await onScreen.context.close();

        const again = await open(`http://localhost:${port}/design-canvas/sample#kind-forms`, { size });
        await again.page.waitForSelector('[data-canvas-section="kind-Forms"]');
        await settle(again.page);
        await fitted(again.page, '[data-canvas-section="kind-Forms"]', size);
        const panel = await again.page.locator('[data-canvas-section="kind-Forms"]').boundingBox();
        /* A fit centres in the band the bars along the top and the bottom leave free (`freeBand` in core/canvas-surface.tsx),
           and the opening view follows a bar that shows after it, so the band is read once everything has arrived. */
        const band = await again.page.evaluate((h) => {
          let top = 0;
          let bottom = 0;
          for (const el of document.querySelectorAll("[data-canvas-chrome]")) {
            if (el.closest("[data-canvas-world]")) continue;
            const bar = el.getBoundingClientRect();
            if (bar.width <= 0 || bar.height <= 0 || bar.height > h / 3) continue;
            if (bar.bottom <= h / 3) top = Math.max(top, bar.bottom);
            else if (bar.top >= (h * 2) / 3) bottom = Math.max(bottom, h - bar.top);
          }
          return { top, bottom };
        }, size.height);
        const middle = (band.top + size.height - band.bottom) / 2;
        assert.ok(Math.abs(panel.y + panel.height / 2 - middle) < 2 && Math.abs(panel.x + panel.width / 2 - size.width / 2) < 2, `the section is in the middle of the free band ${JSON.stringify(band)}: ${JSON.stringify(panel)}`);
        assert.deepEqual(again.errors, []);
        await again.context.close();
      });

      await t.test("the Changed Screens queue steps to the changed frame, and Mark All Seen empties it", async () => {
        const { page, context, errors } = await open("sample");
        await tab(page, "Grouped Screens");
        await page.locator('[data-canvas-review-kind="changed"]').click();
        await settle(page);
        const bar = page.locator('[data-canvas-review="changed"]');
        assert.match(await bar.locator("[data-canvas-review-counter]").innerText(), /^\d+ of \d+$/);
        assert.equal(await bar.locator('[data-canvas-review-kind="changed"] [data-canvas-review-kind-count]').innerText(), "1", "one changed screen waits");
        assert.equal(await page.locator('[data-canvas-screen="welcome"] [data-canvas-new="changed-screens"]').count(), 1, "the frame wears the changed edge");
        await collect(page);
        await bar.locator("button", { hasText: "Mark All Seen" }).click();
        await page.waitForFunction(() => !document.querySelector('[data-canvas-review="changed"]'));
        /* Mark All Seen offers Undo for a moment, and the frames are marked seen in the file when that window closes. */
        assert.match(await page.locator('[data-canvas-undo="seen"]').innerText(), /Marked Seen 1/);
        let file = await reviewFile(page, "sample");
        for (const until = Date.now() + 10_000; file.waiting?.welcome !== undefined && Date.now() < until; file = await reviewFile(page, "sample")) await page.waitForTimeout(250);
        assert.equal(file.waiting?.welcome, undefined, "the changed frame is approved");
        assert.equal(file.waiting?.["sign-in-error"], "new", "the new one still waits");
        assert.deepEqual(errors, []);
        await context.close();
      });

      await t.test("Hand Off's arrow opens a menu that sends nothing by itself; Copy copies the prompt and says Copied on itself", async () => {
        const { page, context, errors } = await open("sample");
        await tab(page, "Grouped Screens");
        await page.locator('[data-canvas-toolbar] [aria-label="More send options"]').click();
        /* The menu: one line of what a send carries, then its rows; Copy Prompt says Copied on itself. */
        await page.locator("[data-canvas-toolbar] [data-canvas-send-summary]").waitFor();
        await page.locator("[data-canvas-toolbar] [data-canvas-send-copy]", { hasText: /^Copy Prompt$/ }).click();
        await page.locator("[data-canvas-toolbar] [data-canvas-send-copy]", { hasText: /^Copied$/ }).waitFor();
        assert.match(await page.evaluate(() => navigator.clipboard.readText()), /^Act on all \d+ design comment\(s\)/);
        assert.doesNotMatch(await page.locator("[data-canvas-toolbar]").innerText(), /design comment\(s\)/, "the prompt is never drawn in the menu");
        assert.deepEqual(errors, []);
        await context.close();
      });

      await t.test("an exploration option switches to today's screen and back", async () => {
        const { page, context, errors } = await open("sample");
        await tab(page, "Exploration");
        const picture = () => page.locator('[data-canvas-screen="list-cards"] img').first().getAttribute("src");
        assert.match(await picture(), /[?&]id=list-cards\b/);
        await page.locator('[data-canvas-screen="list-cards"] [data-canvas-today]').click();
        await page.waitForFunction(() => /[?&]id=item-list\b/.test(document.querySelector('[data-canvas-screen="list-cards"] img')?.getAttribute("src") ?? ""));
        await settle(page);
        await page.locator('[data-canvas-screen="list-cards"] [data-canvas-today]').click();
        await page.waitForFunction(() => /[?&]id=list-cards\b/.test(document.querySelector('[data-canvas-screen="list-cards"] img')?.getAttribute("src") ?? ""));
        assert.equal(await page.locator('[data-canvas-screen="list-compact"] [data-canvas-today]').count(), 1, "every option has the switch");
        assert.deepEqual(errors, []);
        await context.close();
      });

      await t.test("the Design System canvas draws its pictures; a feature's canvas has no Design System tab; the browser tab names the canvas", async () => {
        const { page: feature, context: featureContext } = await open("sample");
        assert.equal(await feature.locator("[data-canvas-toolbar] button", { hasText: /^Design System$/ }).count(), 0, "no Design System tab on a feature's canvas");
        assert.equal(await feature.title(), "Sample app");
        await featureContext.close();
        const { page, context, errors } = await open("design-system");
        assert.equal(await page.title(), "Design System");
        const cells = page.locator("img[data-canvas-system-cell]");
        /* The shared Button's four, and IconButton's two. Cards only: no card carries a mark. */
        assert.equal(await cells.count(), 6);
        assert.equal(await page.locator("[data-canvas-system-copies], [data-canvas-system-duplicate]").count(), 0, "no card is marked");
        await page.waitForFunction(() => [...document.querySelectorAll("img[data-canvas-system-cell]")].every((img) => img.complete && img.naturalWidth > 0));
        await collect(page);
        assert.deepEqual(errors, []);
        await context.close();
      });

      await t.test("zoomed out, frames draw their small pictures; close up, the full ones", async () => {
        const { page, context, errors } = await open("sample");
        await tab(page, "Grouped Screens");
        const shot = '[data-canvas-screen="item-list"] img[data-canvas-shot]';
        await page.waitForFunction((selector) => document.querySelector(selector)?.complete, shot);
        assert.match(await page.locator(shot).first().getAttribute("src"), /&size=small$/);
        assert.equal(await page.locator(shot).first().evaluate((img) => img.naturalWidth), 360, "the quarter-size copy");
        await page.evaluate(() => window.__devCanvas.goTo("item-list"));
        await settle(page);
        await page.waitForFunction((selector) => !document.querySelector(selector)?.getAttribute("src")?.endsWith("&size=small"), shot);
        await page.waitForFunction((selector) => document.querySelector(selector)?.naturalWidth === 1440, shot);
        assert.deepEqual(errors, []);
        await context.close();
      });

      await t.test("an outline drawn on a frame lands in the comments file with its region, and its picture beside it", async () => {
        /* The remarks canvas exists only in this sample project, so the comment written here is nobody's review. */
        const { page, context, errors } = await open("remarks");
        const frame = page.locator('[data-canvas-screen="note-aside"]').first();
        await page.evaluate(() => window.__devCanvas.goTo("note-aside"));
        await settle(page);
        await page.evaluate(() => window.__devCanvas.setCommenting(true));
        const box = await frame.boundingBox();
        const size = page.viewportSize();
        const left = Math.max(box.x, 0);
        const top = Math.max(box.y, 0);
        const w = Math.min(box.x + box.width, size.width) - left;
        const h = Math.min(box.y + box.height, size.height) - top;
        await page.mouse.move(left + w * 0.2, top + h * 0.6);
        await page.mouse.down();
        await page.mouse.move(left + w * 0.55, top + h * 0.85, { steps: 10 });
        await page.mouse.up();
        await page.keyboard.type("Does this outline land in the file");
        await page.getByRole("button", { name: "Save", exact: true }).click();
        const file = path.join(canvasDir, "comments", "remarks.json");
        let written = null;
        for (const until = Date.now() + 10_000; !written && Date.now() < until; await page.waitForTimeout(200))
          written = existsSync(file) ? (readJson(file).comments ?? []).find((one) => one.note === "Does this outline land in the file") ?? null : null;
        assert.ok(written, "the comment is in the canvas's comments file");
        assert.equal(written.screenId, "note-aside");
        const { region } = written;
        assert.ok(region.wPct > 5 && region.hPct > 5 && region.xPct >= 0 && region.yPct >= 0 && region.xPct + region.wPct <= 100 && region.yPct + region.hPct <= 100, JSON.stringify(region));
        const shot = readJson(path.join(canvasDir, "shots", "remarks", "manifest.json")).shots.find((one) => one.screenId === "note-aside");
        assert.equal(written.shotHash, shot.hash, "the comment records the picture it was drawn on");
        const image = path.join(repo, written.image);
        assert.ok(existsSync(image), `${written.image} is written`);
        const bytes = readFileSync(image);
        assert.equal(bytes.subarray(1, 4).toString(), "PNG");
        assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [shot.w, shot.h], "the picture is the frame's, at its captured size");
        assert.deepEqual(errors, []);
        await context.close();
      });

      await t.test("every new part drawn on the way uses only the reference's values", () => {
        assert.deepEqual([...new Set(lint)], []);
      });
    } finally {
      await browser?.close();
      spawnSync(process.execPath, [SERVE, "--stop", "--project", repo], { cwd: repo, env: envFor(dir), encoding: "utf8", timeout: 30_000 });
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
