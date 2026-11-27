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

export async function renderCurrent({ port, out, only, extras = false }) {
  const project = sampleProject({ extras });
  try {
    return await render({
      port,
      out,
      only,
      name: "current",
      styles: { known: vocabulary(readStylesFile(REFERENCE_DIR)), marks: true },
      states: [...STATES, ...PART_STATES],
      start: async () => {
        const server = await startCanvas({ port, project });
        return {
          url: `${server.base}/design-canvas/sample`,
          reset: async () => project.resetComments(),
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
