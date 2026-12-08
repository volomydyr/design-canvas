#!/usr/bin/env node
/**
 * Renders the canvas as the skill draws it today (tool/serve.mjs's server over tool/app/dist/) in the 15 reference states and the
 * states of the approved new parts (`PART_STATES`), over a copy of the current-schema sample
 * (tool/tests/fixtures/design-sample-current/), and records the same pictures and computed styles render.mjs records for the
 * reference. The design test (tool/tests/design-ui.test.mjs) holds the two side by side.
 *
 *   node tool/design-ref/current.mjs --port <a free port> --out <dir> [--only <state,...>] [--extras]
 *   node tool/design-ref/current.mjs --port <a free port> --part <approved part>    locks that part (see compare.mjs)
 *   node tool/design-ref/current.mjs --port <a free port> --part <approved part> --out <dir>    the same, into <dir>
 *
 * The copy is a throwaway project in the system's temp folder; the comments are put back before every state, and a viewer's
 * report of what it shows starts no recapture. The small picture copies, which the e5c39c8 viewer never had, are left out of
 * the copy unless `--extras` is given: the reference drew every frame from its full picture, and a resampled copy is a
 * different picture, not a different design. The design system's pictures stay: their tab is an approved part.
 */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { APPROVED_PARTS, APPROVED_PARTS_DIR, REFERENCE_DIR, readStylesFile, vocabulary } from "./compare.mjs";
import { openHandoffMenu, render, STATES } from "./render.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.resolve(HERE, "..", "..");
export const CURRENT_FIXTURE = path.join(SKILL, "tool", "tests", "fixtures", "design-sample-current", "design-canvas");

/** A throwaway project holding a copy of the sample's data. Returns its root and how to put its comments back. */
export function sampleProject({ fixture = CURRENT_FIXTURE, extras = false } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "design-ui-"));
  const canvasDir = path.join(root, "design-canvas");
  cpSync(fixture, canvasDir, { recursive: true });
  rmSync(path.join(canvasDir, "rounds"), { recursive: true, force: true });
  if (!extras) {
    rmSync(path.join(canvasDir, "shots", "sample", "small"), { recursive: true, force: true });
    const file = path.join(canvasDir, "shots", "sample", "manifest.json");
    const manifest = JSON.parse(readFileSync(file, "utf8"));
    for (const shot of manifest.shots) delete shot.small;
    writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
  }
  const resetComments = () => {
    rmSync(path.join(canvasDir, "comments"), { recursive: true, force: true });
    cpSync(path.join(fixture, "comments"), path.join(canvasDir, "comments"), { recursive: true });
  };
  return { root, canvasDir, resetComments, remove: () => rmSync(root, { recursive: true, force: true }) };
}

/** Starts the canvas server in this process for one sample project, on `port`. */
export async function startCanvas({ port, project }) {
  const { canvasApp, listen } = await import(pathToFileURL(path.join(SKILL, "tool", "server", "app.mjs")).href);
  const app = await canvasApp({ projectRoot: project.root, recapture: () => null });
  const close = await listen(app.handle, port);
  return {
    app,
    base: `http://127.0.0.1:${port}`,
    close: async () => {
      app.stop();
      await close();
    },
  };
}

/**
 * States only today's canvas has, for the approved new parts (tool/tests/design-reference/approved-parts/): reached the same way
 * as the reference's states, from a fresh page on the sample's comments.
 */
const tab = (page, label) => page.locator("[data-canvas-toolbar] button", { hasText: new RegExp(`^${label}$`) }).click();
const call = (page, fn, ...args) => page.evaluate(([fn, args]) => window.__devCanvas[fn](...args), [fn, args]);
/**
 * The sample's comments as served, with one more screen waiting as changed: what a recapture writes for a seen screen whose code
 * changed. One without comments of its own, which is the only kind that waits as changed.
 */
const withChanged = (page) =>
  page.route(/\/api\/design-canvas\/comments\?/, async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, waiting: { ...(body.waiting ?? {}), welcome: "changed" } } });
  });

/**
 * A setup cleanup on the Design System canvas, served to the Cleanup states alone: in the sample itself it would put a tab bar
 * on the Design System canvas of every other state. One item of each kind, from the sample's own parts and two copies cut out
 * of its screens (tool/design-ref/cleanup-sample/), with the screens Where it's used shows, as the server serves them.
 */
const CLEANUP_SAMPLE = path.join(HERE, "cleanup-sample");
const withCleanup = (page) =>
  page.route(/\/api\/design-canvas\/shots\?.*cleanup=/, async (route) => {
    const asked = new URL(route.request().url()).searchParams.get("cleanup") ?? "";
    if (asked === "1") return route.fulfill({ contentType: "application/json", body: readFileSync(path.join(CLEANUP_SAMPLE, "cleanup.json")) });
    if (!/^[\w.-]+\.png$/.test(asked)) return route.fulfill({ status: 404 });
    return route.fulfill({ contentType: "image/png", body: readFileSync(path.join(CLEANUP_SAMPLE, asked)) });
  });
/** The Design System canvas on its Cleanup tab, every picture on it loaded. */
const cleanupTab = async (page, settle) => {
  await withCleanup(page);
  await page.goto(page.url().replace(/\/design-canvas\/[^/?#]+.*$/, "/design-canvas/design-system"));
  await page.waitForSelector("[data-canvas-toolbar]");
  await settle();
  await page.locator("[data-canvas-toolbar] button", { hasText: /^Cleanup/ }).click();
  await page.waitForSelector("[data-canvas-cleanup-card]", { state: "attached" });
  await settle();
};

/**
 * The canvases home page (`/design-canvas/`, CanvasIndex in tool/canvas-page.tsx) over an invented project of up to 100 canvases
 * (tool/tests/fixtures/design-home/, made by its make-home.py): the page as the server sends it with that project's canvases in
 * its inline data beside the sample's own Design System, and the shots route's two home answers as core/shots-route.ts gives
 * them: `?home=1` (each canvas's first screen, its covers' versions, its comments and what waits) and a cover by `&cover=dark|light`,
 * or a first screen's picture by `&id=` for a canvas that has no cover yet. The declaration poll answers "unchanged", so the page
 * keeps the fixture's canvases. Every other request reaches the sample's server.
 */
const HOME_FIXTURE = path.join(SKILL, "tool", "tests", "fixtures", "design-home");
let homeRead;
const homeFixture = () => (homeRead ??= JSON.parse(readFileSync(path.join(HOME_FIXTURE, "canvases.json"), "utf8")));
/* JSON safe inside a <script> element, as tool/server/page.mjs writes the page's data. */
const inline = (value) =>
  JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
const BOOT = /(<script id="design-canvas-boot" type="application\/json">)([\s\S]*?)(<\/script>)/;

const withHome = async (page, count) => {
  const fixture = homeFixture();
  const slugs = fixture.order.slice(0, count);
  const shown = new Set(slugs);
  await page.route(
    (url) => url.pathname === "/design-canvas/",
    async (route) => {
      const response = await route.fetch();
      const html = await response.text();
      const boot = JSON.parse(html.match(BOOT)[2]);
      const system = Object.fromEntries(Object.entries(boot.canvases).filter(([, one]) => one.system));
      const canvases = { ...system, ...Object.fromEntries(slugs.map((slug) => [slug, fixture.registry[slug]])) };
      const body = html.replace(BOOT, (_, open, __, close) => `${open}${inline({ ...boot, stamp: `home-${count}`, canvases })}${close}`);
      await route.fulfill({ response, body });
    },
  );
  await page.route(/\/api\/design-canvas\/declaration(\?|$)/, (route) => route.fulfill({ status: 204 }));
  await page.route(/\/api\/design-canvas\/shots\?/, async (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get("home") === "1")
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ canvases: Object.fromEntries(slugs.map((slug) => [slug, fixture.home[slug]])) }) });
    const slug = params.get("canvas");
    if (!shown.has(slug)) return route.fallback();
    const pictures = fixture.pictures[slug];
    const theme = params.get("cover");
    if (theme === "dark" || theme === "light") {
      if (pictures.cover === null) return route.fulfill({ status: 404, body: "Not found" });
      const body = readFileSync(path.join(HOME_FIXTURE, "covers", `${pictures.cover}-${theme}.png`));
      return route.fulfill({ status: 200, headers: { "content-type": "image/png", "cache-control": "public, max-age=31536000, immutable" }, body });
    }
    if (params.get("id") === fixture.home[slug].shots[0].screenId)
      return route.fulfill({ status: 200, headers: { "content-type": "image/png", "cache-control": "no-cache" }, body: readFileSync(path.join(HOME_FIXTURE, "screens", `${pictures.screen}.png`)) });
    return route.fulfill({ status: 404, body: "Not found" });
  });
};

/**
 * The home page in `theme` over the first `count` canvases of the fixture, every card's picture loaded and the Design System's
 * count in the side list. The Settings menu's one-time row is marked seen, so it never depends on an earlier visit. The page is
 * marked as the approved part `home` here rather than in its code: no state of the e5c39c8 reference shows it, so it is held
 * only against its own lock.
 */
const homePage = async (page, settle, { count, theme }) => {
  await page.evaluate((theme) => {
    localStorage.setItem("design-canvas:theme", theme);
    localStorage.setItem("design-canvas:pammy-seen", "1");
  }, theme);
  await withHome(page, count);
  await page.goto(page.url().replace(/\/design-canvas\/.*$/, "/design-canvas/"));
  await page.waitForSelector("[data-canvas-home]");
  await page.waitForFunction(
    ({ count, theme }) => {
      const cards = [...document.querySelectorAll("[data-canvas-home-card]")];
      const pictured = cards.every((card) => {
        const img = card.querySelector("img");
        return img && img.complete && img.naturalWidth > 0 && !card.querySelector("span[aria-hidden]");
      });
      const system = document.querySelector('aside a[href="/design-canvas/design-system"] span.tabular-nums');
      return cards.length === count && pictured && Boolean(system) && document.querySelector("[data-canvas-home]").getAttribute("data-canvas-theme") === theme;
    },
    { count, theme },
  );
  await page.evaluate(() => document.querySelector("[data-canvas-home]").setAttribute("data-canvas-new", "home"));
  await settle();
};

/* ---------- Cover states: parts the sample alone never reaches, each served to its own states only ---------- */

const COVER_SAMPLE = path.join(HERE, "cover-sample");
const coverPicture = (name) => readFileSync(path.join(COVER_SAMPLE, name));
const THEMES = ["dark", "light"];

/** The canvas drawn in `theme` from here on: the choice the Settings menu keeps, read as the page loads. */
const inTheme = async (page, settle, theme) => {
  await page.evaluate((theme) => localStorage.setItem("design-canvas:theme", theme), theme);
  await page.reload();
  await page.waitForSelector("[data-canvas-toolbar]");
  await page.waitForFunction((theme) => document.querySelector("[data-canvas-theme]")?.getAttribute("data-canvas-theme") === theme, theme);
  await settle();
};

/**
 * Marks what a part covers, so the design test holds every element under it and every pixel inside their boxes to the lock
 * (`comparePart`). The mark is put on in the harness, in the part's own states only: in the canvas's code it would take the same
 * elements out of the reference's whole-picture check in every other state. Fails when nothing matches, so a part never locks empty.
 */
const markPart = async (page, part, selectors) => {
  const count = await page.evaluate(
    ([part, selectors]) => {
      let found = 0;
      for (const selector of selectors)
        for (const el of document.querySelectorAll(selector)) {
          el.setAttribute("data-canvas-new", part);
          found += 1;
        }
      return found;
    },
    [part, selectors],
  );
  if (count === 0) throw new Error(`${part}: nothing on the page matches ${selectors.join(", ")}`);
};

/**
 * Keeps a press's one confirmation on screen: Sent holds for `SENT_MS` (1500) and Prompt Copied for `COPIED_MS` (2000) in
 * core/canvas-handoff.tsx, shorter than a picture takes. Timers of exactly those lengths set from here on never fire.
 */
const HELD_CONFIRMATIONS = [1500, 2000];
const holdConfirmations = (page) =>
  page.evaluate((held) => {
    /* The main part's width at the press, which the confirmation keeps. */
    window.__pressedWidth = document.querySelector("[data-canvas-toolbar] [data-canvas-handoff-send]")?.getBoundingClientRect().width ?? null;
    const real = window.setTimeout.bind(window);
    window.setTimeout = (fn, ms, ...rest) => (held.includes(ms) ? 0 : real(fn, ms, ...rest));
  }, HELD_CONFIRMATIONS);

/**
 * Draws the Send button afresh: right after a press Chrome can keep a raster tile of its arrow from the pressed look, a few edge
 * pixels that differ from run to run. Taken out of the page for two frames and put back, it is rastered anew; nothing else changes.
 */
const rasterSendAfresh = (page) =>
  page.evaluate(async () => {
    const frame = () => new Promise((done) => requestAnimationFrame(() => done()));
    const pill = document.querySelector("[data-canvas-toolbar] [data-canvas-handoff]");
    pill.style.display = "none";
    await frame();
    await frame();
    pill.style.display = "";
    await frame();
    await frame();
  });

/* What the Send button and its menu cover. */
const SEND_PARTS = ["[data-canvas-handoff]", "[data-canvas-send-menu]"];

/**
 * The Send button's main part and what it holds: a confirmation keeps the width the press held, and its words fill it up to a
 * few pixels of slack (`send-fill` in compare.mjs).
 */
const sendFacts = (page) =>
  page.evaluate(() => {
    const main = document.querySelector("[data-canvas-toolbar] [data-canvas-handoff-send]");
    const box = main.getBoundingClientRect();
    const parts = [...main.children].filter((el) => !el.classList.contains("sr-only")).map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0);
    const style = getComputedStyle(main);
    return {
      rule: "send-fill",
      words: main.textContent,
      pressedWidth: window.__pressedWidth ?? null,
      left: box.left,
      right: box.right,
      width: box.width,
      contentLeft: Math.min(...parts.map((r) => r.left)),
      contentRight: Math.max(...parts.map((r) => r.right)),
      paddingLeft: Number.parseFloat(style.paddingLeft),
      paddingRight: Number.parseFloat(style.paddingRight),
    };
  });

/**
 * An agent listening on the canvas: the status poll says so, and a Send is answered as taken, without reaching the server's
 * record (so the sample's comments stay as they are for the next state).
 */
const withListening = async (page) => {
  await page.route(/\/api\/design-canvas\/agent\?/, (route) =>
    route.fulfill({ contentType: "application/json", body: JSON.stringify({ working: false, listening: true }) }),
  );
  await page.route(/\/api\/design-canvas\/comments\?/, async (route) => {
    const request = route.request();
    if (request.method() !== "POST" || !/"handoff":true/.test(request.postData() ?? "")) return route.fallback();
    return route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, listening: true }) });
  });
};

/**
 * The sample's exploration with what a round writes and the sample never has: each option a journey of three frames (the option
 * and two later steps, `under` it), and two reference pictures above each option, one at the frames' pixel size and one at
 * twice it, so the row of pictures is wider than the option's first frame and the width cap applies. The steps reuse the
 * sample's own pictures of the screens they stand for.
 */
const REFERENCES = [
  { file: "references/items/board.png", picture: "reference-board.png", w: 1440, h: 900, of: "Other product, boards" },
  { file: "references/items/board-dense.png", picture: "reference-board-dense.png", w: 2880, h: 1800, of: "Other product, the boards view on a dense screen with every column shown" },
];
const STEPS = {
  "list-cards": [
    { id: "list-cards-item", label: "Cards: item", note: "An item opened from a card", route: "/items/1", picture: "item-detail" },
    { id: "list-cards-edit", label: "Cards: edit", note: "Editing it from the card", route: "/items/1/edit", picture: "item-edit" },
  ],
  "list-compact": [
    { id: "list-compact-item", label: "Compact rows: item", note: "An item opened from a row", route: "/items/1", picture: "item-detail" },
    { id: "list-compact-edit", label: "Compact rows: edit", note: "Editing it from the row", route: "/items/1/edit", picture: "item-edit" },
  ],
};
/**
 * Each option's three frames (with their captions) and its reference pictures (with their names and the room above them), in
 * page pixels, for the `references-row` rule in compare.mjs: the pictures as tall as the frames, starting where the option's first
 * frame starts, spaced and captioned as the frames are, and the option's later frames at the frame gap, never pushed right by the
 * pictures above.
 */
const referenceFacts = (page) =>
  page.evaluate((steps) => {
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    };
    const frame = (id) => {
      const figure = document.querySelector(`[data-canvas-screen="${id}"]`);
      return { ...box(figure), caption: box(figure.querySelector("figcaption")) };
    };
    return {
      rule: "references-row",
      options: Object.entries(steps).map(([id, after]) => ({
        id,
        frames: [id, ...after.map((step) => step.id)].map(frame),
        references: [...document.querySelectorAll(`[data-canvas-references="${id}"] img`)].map((img) => ({
          ...box(img),
          name: box(img.previousElementSibling.firstElementChild),
        })),
      })),
    };
  }, STEPS);
/**
 * The exploration drawn by option: a second question shares the first one's two options, so each option is a section whose row
 * holds its frame from each question, and every frame has the two reference pictures above it.
 */
const BY_OPTION = [
  { id: "item-page", surface: "Item page", title: "How an item reads", note: "The item page in each list's style", round: 1, original: "item-detail" },
  {
    "list-cards": { id: "item-cards", label: "Cards", note: "The item as a large card", route: "/items/1", redesigns: "item-detail", picture: "item-detail" },
    "list-compact": { id: "item-compact", label: "Compact rows", note: "The item as dense rows", route: "/items/1", redesigns: "item-detail", picture: "item-detail" },
  },
];
/**
 * Each option's row in the by-option drawing: its frame from each question and every frame's reference pictures, in page pixels,
 * for the `by-option-row` rule in compare.mjs.
 */
const byOptionFacts = (page) =>
  page.evaluate((rows) => {
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    };
    return {
      rule: "by-option-row",
      options: rows.map((ids) => ({
        id: ids[0],
        frames: ids.map((id) => ({ ...box(document.querySelector(`[data-canvas-screen="${id}"]`)), references: [...document.querySelectorAll(`[data-canvas-references="${id}"] img`)].map(box) })),
      })),
    };
  }, Object.entries(BY_OPTION[1]).map(([id, one]) => [id, one.id]));
const STEP_PICTURE = Object.fromEntries([...Object.values(STEPS).flat(), ...Object.values(BY_OPTION[1])].map((step) => [step.id, step.picture]));
const REFERENCE_PICTURE = Object.fromEntries(REFERENCES.map((one) => [one.file, one.picture]));

/** The page's inline data with the sample's declaration changed by `change`, and the declaration poll answered "unchanged". */
const withDeclaration = async (page, change) => {
  await page.route(
    (url) => url.pathname === "/design-canvas/sample",
    async (route) => {
      const response = await route.fetch();
      const html = await response.text();
      const boot = JSON.parse(html.match(BOOT)[2]);
      const canvases = { ...boot.canvases, sample: change(structuredClone(boot.canvases.sample)) };
      const body = html.replace(BOOT, (_, open, __, close) => `${open}${inline({ ...boot, canvases })}${close}`);
      await route.fulfill({ response, body });
    },
  );
  await page.route(/\/api\/design-canvas\/declaration(\?|$)/, (route) => route.fulfill({ status: 204 }));
};

const withReferences = async (page, { byOption = false } = {}) => {
  const references = REFERENCES.map(({ picture, ...one }) => one);
  await withDeclaration(page, (sample) => {
    const exploration = sample.explorations[0];
    if (byOption) {
      const [question, screens] = BY_OPTION;
      const option = (screen) => ({ id: screen.id, label: screen.label });
      exploration.screens = exploration.screens.map((screen) => ({ ...screen, references, byOption: option(screen) }));
      sample.explorations.push({
        ...question,
        screens: exploration.screens.map((screen) => {
          const { picture, ...one } = screens[screen.id];
          return { ...one, state: screen.state, source: screen.source, references, byOption: option(screen) };
        }),
      });
      return sample;
    }
    exploration.screens = exploration.screens.flatMap((screen) => [
      { ...screen, references },
      ...(STEPS[screen.id] ?? []).map(({ picture, ...step }) => ({ ...step, under: screen.id, source: screen.source })),
    ]);
    return sample;
  });
  const shots = path.join(CURRENT_FIXTURE, "shots", "sample");
  await page.route(/\/api\/design-canvas\/shots\?/, async (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get("canvas") !== "sample") return route.fallback();
    const reference = params.get("reference");
    if (reference) return REFERENCE_PICTURE[reference] ? route.fulfill({ contentType: "image/png", body: coverPicture(REFERENCE_PICTURE[reference]) }) : route.fulfill({ status: 404 });
    const id = params.get("id");
    if (id && STEP_PICTURE[id]) return route.fulfill({ contentType: "image/webp", headers: { "cache-control": "no-cache" }, body: readFileSync(path.join(shots, `${STEP_PICTURE[id]}.webp`)) });
    if (id || [...params.keys()].some((key) => key !== "canvas")) return route.fallback();
    /* The manifest, with each step's shot as its picture's. */
    const response = await route.fetch();
    const manifest = await response.json();
    const byId = Object.fromEntries(manifest.shots.map((shot) => [shot.screenId, shot]));
    const added = Object.entries(STEP_PICTURE).map(([screenId, picture]) => ({ ...byId[picture], screenId, origins: undefined }));
    return route.fulfill({ response, json: { ...manifest, shots: [...manifest.shots, ...added] } });
  });
};

/**
 * The sample's comments as served, changed by `change` (a list of records in, a list out), with the pictures attached to any of
 * them served from tool/design-ref/cover-sample/.
 */
const withComments = async (page, change, pictures = {}) => {
  await page.route(/\/api\/design-canvas\/comments\?/, async (route) => {
    const request = route.request();
    const params = new URL(request.url()).searchParams;
    if (request.method() !== "GET" || params.get("canvas") !== "sample") return route.fallback();
    const attachment = params.get("attachment");
    if (attachment) return pictures[attachment] ? route.fulfill({ contentType: "image/png", body: coverPicture(pictures[attachment]) }) : route.fulfill({ status: 404 });
    const response = await route.fetch();
    const body = await response.json();
    if (!Array.isArray(body?.comments)) return route.fulfill({ response, json: body });
    await route.fulfill({ response, json: { ...body, comments: change(body.comments) } });
  });
};

/** Two pictures attached to the new comment on Home (c4), in the order they were pasted. */
const ATTACHED = { "c4-a1.png": "attachment-wide.png", "c4-a2.png": "attachment-tall.png" };
const withAttachments = (page) =>
  withComments(
    page,
    (comments) =>
      comments.map((one) =>
        one.id === "c4"
          ? {
              ...one,
              attachments: [
                { file: "design-canvas/comments/sample/c4-a1.png", name: "wide example.png", width: 800, height: 600, bytes: coverPicture(ATTACHED["c4-a1.png"]).length },
                { file: "design-canvas/comments/sample/c4-a2.png", name: "tall example.png", width: 480, height: 720, bytes: coverPicture(ATTACHED["c4-a2.png"]).length },
              ],
            }
          : one,
      ),
    ATTACHED,
  );

/**
 * The agent's question waiting in sent comments' boxes: `question` on the record with no reply, and the comment not marked worked
 * (the agent asked instead of working it). `ids` names which. Such a note waits on the reviewer's answer, so the review row counts
 * it among the comments, and Approve All never takes it.
 */
const withQuestions = (page, ids) =>
  withComments(page, (comments) =>
    comments.map((one) =>
      ids.includes(one.id)
        ? { ...one, consumedAt: null, answer: null, stale: undefined, question: { text: "Should the summary sit above the list or beside it?", at: "2026-09-23T09:00:00.000Z" } }
        : one,
    ),
  );

/**
 * A frame's Open answered by the canvas server's progress page in a new tab: the sample gets an app address (a port nothing
 * listens on, so the app never answers) for this state only, and the press opens the Home frame's Open. With `hold`, the page's
 * poll is never answered, so it stays on its first line; without it the page ends on the app not running.
 */
const DEAD_APP = "http://127.0.0.1:1";
const openProgress = async (page, settle, { project, theme, hold }) => {
  writeFileSync(path.join(project.canvasDir, "settings.json"), `${JSON.stringify({ appUrl: DEAD_APP })}\n`);
  await inTheme(page, settle, theme);
  await tab(page, "Grouped Screens");
  await settle();
  await call(page, "goTo", "home");
  await settle();
  if (hold) await page.context().route(/\/api\/design-canvas\/open-progress\?/, () => {});
  const [view] = await Promise.all([page.waitForEvent("popup"), page.locator('[data-canvas-screen="home"] [data-canvas-open]').first().click()]);
  /* The spinner turns for as long as the page waits; drawn still, as a reduced-motion browser draws it. */
  await view.emulateMedia({ reducedMotion: "reduce" });
  await view.waitForLoadState("load");
  if (!hold) await view.waitForFunction(() => document.getElementById("actions") && !document.getElementById("actions").hidden);
  await view.evaluate(() => document.body.setAttribute("data-canvas-new", "open-progress"));
  return { view };
};

/** The cover states, by part, each in both themes. `project` is the throwaway sample the server serves. */
const coverStates = (project) =>
  THEMES.flatMap((theme) => [
    {
      name: `exploration-references-${theme}`,
      part: "exploration-references",
      facts: referenceFacts,
      label: `Exploration, each option a journey of three frames with two reference pictures above it, ${theme}`,
      act: async (page, settle) => {
        await withReferences(page);
        await inTheme(page, settle, theme);
        await tab(page, "Exploration");
        await settle();
        await page.waitForFunction(() => [...document.querySelectorAll("[data-canvas-reference]")].every((img) => img.complete && img.naturalWidth > 0));
        await markPart(page, "exploration-references", ["[data-canvas-world]"]);
      },
    },
    {
      name: `exploration-by-option-${theme}`,
      part: "exploration-references",
      facts: byOptionFacts,
      label: `Exploration drawn by option, each option's row holding a frame from two questions, each with two reference pictures, ${theme}`,
      act: async (page, settle) => {
        await withReferences(page, { byOption: true });
        await inTheme(page, settle, theme);
        await tab(page, "Exploration");
        await settle();
        await page.waitForFunction(() => [...document.querySelectorAll("[data-canvas-reference]")].every((img) => img.complete && img.naturalWidth > 0));
        await markPart(page, "exploration-references", ["[data-canvas-world]"]);
      },
    },
    {
      name: `handoff-sent-${theme}`,
      part: "handoff-send",
      facts: sendFacts,
      label: `Send pressed with an agent listening: Sent to Claude and its count, ${theme}`,
      act: async (page, settle) => {
        await withListening(page);
        await inTheme(page, settle, theme);
        await tab(page, "Grouped Screens");
        await settle();
        await holdConfirmations(page);
        await page.locator('[data-canvas-toolbar] [data-canvas-handoff-send="rest"]').click();
        await page.waitForSelector('[data-canvas-toolbar] [data-canvas-handoff-send="sent"]');
        await settle();
        await rasterSendAfresh(page);
        await markPart(page, "handoff-send", SEND_PARTS);
      },
    },
    {
      name: `handoff-copied-${theme}`,
      part: "handoff-send",
      facts: sendFacts,
      label: `Copy Prompt pressed with no agent listening: Prompt Copied, ${theme}`,
      act: async (page, settle) => {
        await inTheme(page, settle, theme);
        await tab(page, "Grouped Screens");
        await settle();
        await holdConfirmations(page);
        await page.locator('[data-canvas-toolbar] [data-canvas-handoff-send="copy"]').click();
        await page.locator('[data-canvas-toolbar] [data-canvas-handoff-send="copy"]', { hasText: /^Prompt Copied$/ }).waitFor();
        await settle();
        await rasterSendAfresh(page);
        await markPart(page, "handoff-send", SEND_PARTS);
      },
    },
    {
      name: `open-progress-${theme}`,
      part: "open-progress",
      label: `A frame's Open in its new tab: the canvas server's progress page while the page loads, ${theme}`,
      act: (page, settle) => openProgress(page, settle, { project, theme, hold: true }),
    },
    {
      name: `open-failed-${theme}`,
      part: "open-progress",
      label: `A frame's Open in its new tab when the app is not running, ${theme}`,
      act: (page, settle) => openProgress(page, settle, { project, theme, hold: false }),
    },
    {
      name: `note-attachments-${theme}`,
      part: "note-attachments",
      label: `A new comment open with two pictures attached under its words, ${theme}`,
      act: async (page, settle) => {
        await withAttachments(page);
        await inTheme(page, settle, theme);
        await tab(page, "Grouped Screens");
        await settle();
        await call(page, "goTo", "home");
        await settle();
        await page.locator('[data-canvas-pin="c4"]').first().click();
        await page.waitForSelector('[data-canvas-new="note-attachments"] img');
        await settle();
        await page.waitForFunction(() => [...document.querySelectorAll('[data-canvas-new="note-attachments"] img')].every((img) => img.complete && img.naturalWidth > 0));
        await markPart(page, "note-attachments", ['[data-canvas-pin-open="c4"]']);
      },
    },
    {
      name: `note-attachments-edit-${theme}`,
      part: "note-attachments",
      label: `The same comment being edited: its pictures inside the text field, at its top, ${theme}`,
      act: async (page, settle) => {
        await withAttachments(page);
        await inTheme(page, settle, theme);
        await tab(page, "Grouped Screens");
        await settle();
        await call(page, "goTo", "home");
        await settle();
        await page.locator('[data-canvas-pin="c4"]').first().click();
        await page.waitForSelector('[data-canvas-pin-open="c4"]');
        await settle();
        await page.locator('[data-canvas-pin-open="c4"] button', { hasText: /^Edit$/ }).click();
        await page.waitForSelector("[data-canvas-picture-draft] img");
        await page.waitForFunction(() => [...document.querySelectorAll("[data-canvas-picture-draft] img")].every((img) => img.complete && img.naturalWidth > 0));
        await settle();
        await markPart(page, "note-attachments", ['[data-canvas-pin-open="c4"]']);
      },
    },
  ]);

/**
 * The review row in what the sample never shows: a question waiting, its count holding it, and the review stepped onto the comments
 * when every one waiting holds the agent's question, so Approve All has nothing to take.
 */
const reviewRowStates = () =>
  THEMES.flatMap((theme) => [
    {
      name: `review-question-${theme}`,
      part: "review-row",
      label: `The review row with comments waiting, one of them holding the agent's question, ${theme}`,
      act: async (page, settle) => {
        await withQuestions(page, ["c4"]);
        await inTheme(page, settle, theme);
        await tab(page, "Grouped Screens");
        await settle();
        await markPart(page, "review-row", ["[data-canvas-review-row]"]);
      },
    },
    {
      name: `review-mass-empty-${theme}`,
      part: "review-row",
      label: `The review row on the comments when each one waiting holds the agent's question: no Approve All, ${theme}`,
      act: async (page, settle) => {
        await withQuestions(page, ["c1", "c2", "c3", "c4"]);
        await inTheme(page, settle, theme);
        await tab(page, "Grouped Screens");
        await settle();
        await page.locator('[data-canvas-review-kind="comments"]').click();
        await settle();
        await markPart(page, "review-row", ["[data-canvas-review-row]"]);
      },
    },
  ]);

const HOME_COUNTS = [1, 8, 33, 100];
/* No title or address of the fixture holds this word. */
const HOME_NOTHING = "Warranty";
const HOME_STATES = ["dark", "light"].flatMap((theme) => [
  ...HOME_COUNTS.map((count) => ({
    name: `home-${count}-${theme}`,
    label: `The canvases home page, ${count === 1 ? "one canvas" : `${count} canvases`}, ${theme}`,
    act: (page, settle) => homePage(page, settle, { count, theme }),
  })),
  {
    name: `home-nothing-${theme}`,
    label: `The canvases home page, a search that matches no canvas, ${theme}`,
    act: async (page, settle) => {
      await homePage(page, settle, { count: 33, theme });
      await page.locator("[data-canvas-index-search]").click();
      await page.keyboard.type(HOME_NOTHING);
      await page.waitForSelector("[data-canvas-home-nothing]");
    },
  },
]);

export const PART_STATES = [
  {
    name: "comment-rounds",
    label: "A dismissed comment open: one tab per round, the newest shown",
    act: async (page, settle) => {
      await tab(page, "Grouped Screens");
      await settle();
      await call(page, "goTo", "item-edit");
      await settle();
      await page.locator('[data-canvas-pin="c5"]').first().click();
      await page.waitForSelector("[data-canvas-round-tab]");
      await settle();
    },
  },
  {
    name: "comment-rounds-open",
    label: "A dismissed comment open on its first round's tab",
    act: async (page, settle) => {
      await tab(page, "Grouped Screens");
      await settle();
      await call(page, "goTo", "item-edit");
      await settle();
      /* The comment is fitted into view as it opens; a click that lands while the camera still moves can close it again, so the
         state is reached again until the open comment shows its first round once everything is at rest. */
      for (let attempt = 1; ; attempt += 1) {
        if ((await page.locator('[data-canvas-pin-open="c5"]').count()) === 0) await page.locator('[data-canvas-pin="c5"]').first().click();
        await page.waitForSelector('[data-canvas-pin-open="c5"] [data-canvas-round-tab="1"]');
        await settle();
        await page.locator('[data-canvas-pin-open="c5"] [data-canvas-round-tab="1"]').click();
        await settle();
        if ((await page.locator('[data-canvas-pin-open="c5"] [data-canvas-round-tab="1"][aria-selected="true"]').count()) > 0) break;
        if (attempt >= 3) throw new Error("comment-rounds-open: the comment did not stay open on its first round");
      }
    },
  },
  {
    name: "handoff-paste",
    label: "Hand Off open after Copy: the button says Copied",
    act: async (page, settle) => {
      await tab(page, "Grouped Screens");
      await settle();
      await openHandoffMenu(page);
      await page.locator("[data-canvas-toolbar] [data-canvas-send-copy]", { hasText: /^Copy Prompt$/ }).click();
      await page.locator("[data-canvas-toolbar] [data-canvas-send-copy]", { hasText: /^Copied$/ }).waitFor();
    },
  },
  {
    name: "part-uses",
    label: "The Design System canvas, a part's screens open large from \"Where it's used\": its count on top, the part outlined",
    act: async (page, settle) => {
      await page.goto(page.url().replace(/\/design-canvas\/[^/?#]+.*$/, "/design-canvas/design-system"));
      await page.waitForSelector('[data-canvas-part-uses="button"]');
      await settle();
      await page.locator('[data-canvas-part-uses="button"]').click();
      await page.waitForSelector("[data-canvas-evidence-large] img");
      await page.waitForFunction(() => {
        const img = document.querySelector("[data-canvas-evidence-large] img");
        return img && img.complete && img.naturalWidth > 0;
      });
      await settle();
    },
  },
  {
    name: "part-flash",
    label: "The Design System canvas opened from a screen's chip: the part's card outlined, held at its start",
    act: async (page, settle) => {
      await page.goto(page.url().replace(/\/design-canvas\/[^/?#]+.*$/, "/design-canvas/design-system#part-button"));
      await page.waitForSelector('[data-canvas-new="part-flash"]');
      /* The outline fades on its own, and the render finishes every animation: its fade is taken off, so it is drawn whole. */
      await page.addStyleTag({ content: '[data-canvas-new="part-flash"]{animation:none!important}' });
      await settle();
    },
  },
  {
    name: "changed-switch",
    label: "Grouped Screens, a changed screen waiting: its switch beside the new screens",
    act: async (page, settle) => {
      await withChanged(page);
      await page.reload();
      await page.waitForSelector("[data-canvas-toolbar]");
      await settle();
      await tab(page, "Grouped Screens");
    },
  },
  {
    name: "changed-queue",
    label: "Grouped Screens, stepped to the changed screen: its bar and its edge",
    act: async (page, settle) => {
      await withChanged(page);
      await page.reload();
      await page.waitForSelector("[data-canvas-toolbar]");
      await settle();
      await tab(page, "Grouped Screens");
      await settle();
      await page.locator('[data-canvas-review-kind="changed"]').click();
    },
  },
  {
    name: "device-step",
    label: "Grouped Screens on the phone, the review row's current item pressed: the queue's new screen is on the desktop, so the desktop opens on it",
    act: async (page, settle) => {
      await tab(page, "Grouped Screens");
      await settle();
      await page.locator('[data-canvas-device="phone"]').click();
      await settle();
      await page.locator('[data-canvas-review] button[title="Go to this one"]').click();
      await page.waitForSelector('[data-canvas-device="desktop"][aria-pressed="true"]');
      await settle();
    },
  },
  {
    name: "device-step-comment",
    label: "Grouped Screens on the phone, the comments kind pressed on the review row: the first comment is on the desktop, so the desktop opens on it",
    act: async (page, settle) => {
      await tab(page, "Grouped Screens");
      await settle();
      await page.locator('[data-canvas-device="phone"]').click();
      await settle();
      await page.locator('[data-canvas-review-kind="comments"]').click();
      await page.waitForSelector('[data-canvas-device="desktop"][aria-pressed="true"]');
      await settle();
    },
  },
  {
    name: "review-hint-hover",
    label: "Grouped Screens, the pointer on a kind of the review row: its hint names the kind",
    pointer: "kept",
    act: async (page, settle) => {
      await tab(page, "Grouped Screens");
      await settle();
      await page.locator("[data-canvas-review-kind]").first().hover();
    },
  },
  {
    name: "design-system",
    label: "The Design System: the shared Button and IconButton, cards only",
    /* The project's own Design System canvas: the Design System is never a tab of a feature's canvas. */
    act: async (page, settle) => {
      await page.goto(page.url().replace(/\/design-canvas\/[^/?#]+/, "/design-canvas/design-system"));
      await page.waitForSelector("[data-canvas-toolbar]");
      await settle();
    },
  },
  {
    name: "system-outline",
    label: "The Design System canvas with its side list shown: the search at its top, each group with its count and its parts",
    act: async (page, settle) => {
      await page.goto(page.url().replace(/\/design-canvas\/[^/?#]+/, "/design-canvas/design-system"));
      /* The list starts hidden: its show icon brings it out. */
      await page.locator("[data-canvas-outline-show]").click();
      await page.waitForSelector("[data-canvas-outline]");
      await settle();
    },
  },
  {
    name: "search-open",
    label: "Grouped Screens, the search open on a query",
    act: async (page, settle) => {
      await page.locator("[data-canvas-toolbar] button", { hasText: /^Grouped Screens$/ }).click();
      await settle();
      await page.keyboard.press("ControlOrMeta+f");
      await page.locator("[data-canvas-search-field] input").waitFor();
      await page.keyboard.type("item");
    },
  },
  {
    name: "cleanup",
    label: "The Design System canvas's Cleanup tab: a section per kind, each item a card with its pictures, Where it's used and the verdicts",
    act: cleanupTab,
  },
  {
    name: "cleanup-uses",
    label: "The Cleanup tab, a copies item's screens open large from Where it's used: the item on top, its copies outlined",
    act: async (page, settle) => {
      await cleanupTab(page, settle);
      await page.locator('[data-canvas-part-uses="copies-sample"]').click();
      await page.waitForSelector("[data-canvas-evidence-large] img");
      await page.waitForFunction(() => {
        const img = document.querySelector("[data-canvas-evidence-large] img");
        return img && img.complete && img.naturalWidth > 0;
      });
      await settle();
    },
  },
  ...HOME_STATES,
];

/**
 * Hand Off open, reached on its tab (in `theme` where given) with the menu opened by a click on the arrow that no pointer makes,
 * and marked only once the menu is open and still. A pointer click leaves the pointer on the arrow until the state is drawn; still
 * there when the menu opens, it leaves three edge pixels of the button's corner rastered differently. A mark put on while the menu
 * was still on its way in took it into the part in some runs and not in others, renumbering the button's elements: the menu is
 * waited for until it reports itself open and every animation on the page has finished, so the button and the menu are always
 * marked together.
 */
const handoffOpen = (label, theme) => async (page, settle) => {
  if (theme) await inTheme(page, settle, theme);
  await tab(page, label);
  await settle();
  await page.locator('[data-canvas-toolbar] [aria-label="More send options"]').evaluate((arrow) => arrow.click());
  await page.waitForSelector('[data-canvas-toolbar] [data-canvas-send-menu][data-open="true"]');
  await settle();
};

/** Hand Off open in the light theme: the reference draws it in dark only. */
const HANDOFF_LIGHT_STATES = [
  { name: "handoff-light", label: "Hand Off open, light", act: handoffOpen("Grouped Screens", "light") },
  { name: "exploration-handoff-light", label: "Exploration, Hand Off open, light", act: handoffOpen("Exploration", "light") },
];

/**
 * Reference states that also show an approved part, and what of each is that part's: marked after the state is reached, as the
 * cover states mark theirs (`markPart`). `act`, where given, reaches the state in place of the reference's own steps.
 */
const PART_MARKS = {
  handoff: { part: "handoff-send", selectors: SEND_PARTS, act: handoffOpen("Grouped Screens") },
  "exploration-handoff": { part: "handoff-send", selectors: SEND_PARTS, act: handoffOpen("Exploration") },
  "handoff-light": { part: "handoff-send", selectors: SEND_PARTS },
  "exploration-handoff-light": { part: "handoff-send", selectors: SEND_PARTS },
  "handoff-paste": { part: "handoff-send", selectors: SEND_PARTS },
};
const withMarks = (state) => {
  const marks = PART_MARKS[state.name];
  if (!marks) return state;
  return {
    ...state,
    act: async (page, settle) => {
      await (marks.act ?? state.act)(page, settle);
      await markPart(page, marks.part, marks.selectors);
    },
  };
};

/** Every state today's canvas is rendered in: the reference's, the approved parts', and the cover states. */
export const currentStates = (project) => [...[...STATES, ...PART_STATES, ...HANDOFF_LIGHT_STATES].map(withMarks), ...coverStates(project), ...reviewRowStates()];

export async function renderCurrent({ port, out, only, extras = false }) {
  const project = sampleProject({ extras });
  try {
    return await render({
      port,
      out,
      only,
      name: "current",
      styles: { known: vocabulary(readStylesFile(REFERENCE_DIR)), marks: true },
      states: currentStates(project),
      start: async () => {
        const server = await startCanvas({ port, project });
        return {
          url: `${server.base}/design-canvas/sample`,
          /* The comments as the sample has them, and no app address (only the Open states give the sample one). */
          reset: async () => {
            project.resetComments();
            rmSync(path.join(project.canvasDir, "settings.json"), { force: true });
          },
          close: server.close,
        };
      },
    });
  } finally {
    project.remove();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (name) => {
    const at = process.argv.indexOf(name);
    return at > 0 ? process.argv[at + 1] : undefined;
  };
  const port = Number(arg("--port"));
  const out = arg("--out");
  if (!port || (!out && !arg("--part"))) {
    console.error("current: pass --port <a free port> --out <dir>");
    process.exit(1);
  }
  const part = arg("--part");
  if (part && !APPROVED_PARTS[part]) {
    console.error(`current: --part is one of ${Object.keys(APPROVED_PARTS).join(", ")}`);
    process.exit(1);
  }
  /* --part <name> locks an approved new part: its states, and of their elements only the part's own. With --out as well, the
     same files go into that folder instead, to look at a part before it is locked. */
  const into = path.resolve(out ?? path.join(APPROVED_PARTS_DIR, part));
  const result = await renderCurrent({
    port,
    out: into,
    only: part ? APPROVED_PARTS[part] : arg("--only")?.split(","),
    extras: process.argv.includes("--extras"),
  });
  if (part) {
    for (const state of Object.values(result.states))
      state.elements = Object.fromEntries(Object.entries(state.elements).filter(([, element]) => element.part === part));
    writeFileSync(path.join(into, "styles.json"), `${JSON.stringify(result, null, 1)}\n`);
  }
}
