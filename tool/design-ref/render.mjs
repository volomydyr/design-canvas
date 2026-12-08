#!/usr/bin/env node
/**
 * Renders the reference viewer over the sample fixture and records the design reference: one picture per state and,
 * for every visible element of the canvas, its computed type, color, box and spacing.
 *
 *   node tool/design-ref/build.mjs
 *   node tool/design-ref/render.mjs --port <a free port> [--out <dir>] [--name e5c39c8] [--only <state,...>]
 *
 * Writes <out>/<state>.png and <out>/styles.json (default out: tool/tests/design-reference/). One browser, closed at
 * the end; the server runs in this process on the given port and stops with it. Two runs on the same machine give
 * byte-identical output (tool/tests/design-reference.test.mjs).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright";

import { serve } from "./serve.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at > 0 ? process.argv[at + 1] : fallback;
};

const WIDE = { w: 1600, h: 1000 };

/** A tab of the toolbar, by its label. */
const tab = (page, label) => page.locator("[data-canvas-toolbar] button", { hasText: new RegExp(`^${label}$`) }).click();
/**
 * User Flows, reached from Exploration as the reference viewer reached it, which opened there. Its zoom variables keep the last
 * value that moved by more than 0.001, so the line widths drawn at rest depend on the zoom the camera glided from.
 */
const intoFlows = async (page, settle) => {
  await tab(page, "Exploration");
  await settle();
  await tab(page, "User Flows");
};
/* Every step waits for the last one to come to rest: the camera eases per frame from wherever it is, so a step taken
   mid-flight would start the next move from a timing-dependent place (and leave the zoom label on a different value). */
const call = (page, fn, ...args) => page.evaluate(([fn, args]) => window.__devCanvas[fn](...args), [fn, args]);

/** Opens the Hand Off menu: by its arrow where Hand Off is a split button (today's canvas), else by Hand Off itself (the reference). */
export const openHandoffMenu = async (page) => {
  const arrow = page.locator('[data-canvas-toolbar] [aria-label="More send options"]');
  if (await arrow.count()) await arrow.click();
  else await page.locator("[data-canvas-toolbar] button", { hasText: "Hand Off" }).click();
};

/**
 * The states, in the order the contact sheet shows them. Each starts from a fresh page on the fixture's comments; a
 * state is reached through the viewer's own controls, and `goTo` (the viewer's test hook) only where a close look at
 * one frame is the point.
 */
export const STATES = [
  { name: "exploration", label: "Exploration tab, as it opens", act: async (page) => tab(page, "Exploration") },
  {
    name: "exploration-today",
    label: "Exploration, an option switched to today's screen",
    act: async (page, settle) => {
      await tab(page, "Exploration");
      await settle();
      await call(page, "goTo", "list-cards");
      await settle();
      await page.locator('[data-canvas-screen="list-cards"] [data-canvas-today]').click();
    },
  },
  {
    name: "exploration-handoff",
    label: "Exploration, Hand Off open",
    act: async (page, settle) => {
      await tab(page, "Exploration");
      await settle();
      await openHandoffMenu(page);
    },
  },
  { name: "grouped", label: "Grouped Screens", act: async (page) => tab(page, "Grouped Screens") },
  {
    name: "grouped-frame",
    label: "Grouped Screens, one frame up close",
    act: async (page, settle) => {
      await tab(page, "Grouped Screens");
      await settle();
      await call(page, "goTo", "item-list");
    },
  },
  {
    name: "grouped-phone",
    label: "Phone screens",
    act: async (page, settle) => {
      await tab(page, "Grouped Screens");
      await settle();
      await page.locator('[data-canvas-device="phone"]').click();
    },
  },
  { name: "flows", label: "User Flows", act: async (page, settle) => intoFlows(page, settle) },
  {
    name: "flows-highlights",
    label: "User Flows, press highlights on",
    act: async (page, settle) => {
      await intoFlows(page, settle);
      await settle();
      await page.locator("[data-canvas-origins-toggle]").click();
    },
  },
  {
    name: "comment-mode",
    label: "Comment mode",
    act: async (page, settle) => {
      await tab(page, "Grouped Screens");
      await settle();
      await page.locator("[data-canvas-toolbar] button", { hasText: "Comment" }).click();
    },
  },
  {
    name: "comment-draft",
    label: "Comment mode, a box drawn",
    act: async (page, settle) => {
      await tab(page, "Grouped Screens");
      await settle();
      await call(page, "goTo", "home");
      await settle();
      await page.locator("[data-canvas-toolbar] button", { hasText: "Comment" }).click();
      const box = await page.locator('[data-canvas-screen="home"]').first().boundingBox();
      await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.42);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.6, { steps: 8 });
      await page.mouse.up();
    },
  },
  {
    name: "comment-open",
    label: "A new comment open",
    act: async (page, settle) => {
      await tab(page, "Grouped Screens");
      await settle();
      await call(page, "goTo", "home");
      await settle();
      await page.locator('[data-canvas-pin="c4"]').first().click();
    },
  },
  {
    name: "comment-review",
    label: "Reviewing a worked comment with an answer",
    act: async (page, settle) => {
      await tab(page, "Grouped Screens");
      await settle();
      await page.locator('[data-canvas-review-kind="comments"]').click();
    },
  },
  {
    name: "handoff",
    label: "Hand Off open",
    act: async (page, settle) => {
      await tab(page, "Grouped Screens");
      await settle();
      await openHandoffMenu(page);
    },
  },
  {
    name: "switcher",
    label: "The canvas switcher open",
    act: async (page, settle) => {
      await tab(page, "Grouped Screens");
      await settle();
      await page.locator("[data-canvas-switcher] button").click();
      /* Off the button once it is open: a pointer resting on it draws its text a shade differently from one run to the next. */
      await page.mouse.move(800, 990);
    },
  },
  { name: "grouped-1920", label: "Grouped Screens at 1920 by 1080", viewport: { w: 1920, h: 1080 }, act: async (page) => tab(page, "Grouped Screens") },
];

/** Waits until nothing on the page moves: fonts loaded, visible pictures decoded, no animation or transition running, the world's transform still. */
export async function settle(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const frame = () => new Promise((done) => requestAnimationFrame(() => done()));
    const deadline = performance.now() + 15000;
    let still = 0;
    let last = "";
    while (still < 12) {
      if (performance.now() > deadline) {
        /* Says what kept it from settling: the moving animations' targets, the pictures still loading, a moving camera. */
        const what = (el) => `${el?.tagName?.toLowerCase() ?? "?"}${el?.getAttribute?.("data-canvas-screen") ? `[${el.getAttribute("data-canvas-screen")}]` : ""}.${String(el?.className ?? "").slice(0, 40)}`;
        const moving = document.getAnimations().filter((one) => one.playState === "running" || one.playState === "pending").map((one) => `${one.animationName ?? one.transitionProperty ?? "animation"} on ${what(one.effect?.target)} in ${what(one.effect?.target?.closest?.("figure"))}`);
        const waiting = [...document.images].filter((img) => !(img.complete && img.naturalWidth > 0)).map((img) => img.src.slice(-60));
        throw new Error(`design-ref: the page never settled (${JSON.stringify({ moving: moving.slice(0, 6), loading: waiting.slice(0, 6) })})`);
      }
      await frame();
      const world = document.querySelector("[data-canvas-world]");
      const now = world ? world.style.transform : "";
      const pictures = [...document.images].filter((img) => {
        const r = img.getBoundingClientRect();
        return r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth && r.width > 0;
      });
      const loaded = pictures.every((img) => img.complete && img.naturalWidth > 0);
      /* On screen only, as the pictures are: a placeholder pulsing for a frame out of view changes nothing in the picture. */
      const inView = (el) => {
        const r = el?.getBoundingClientRect?.();
        return !r || (r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth);
      };
      const moving = document.getAnimations().some((one) => (one.playState === "running" || one.playState === "pending") && inView(one.effect?.target));
      still = now === last && loaded && !moving ? still + 1 : 0;
      last = now;
    }
  });
}

/**
 * Every visible element under the canvas root and the tooltip portals, keyed by its place in the DOM.
 * `options.known`, when given, is the list of data-canvas attributes a key may name (the reference's): an attribute outside it
 * is keyed like a plain element, so a part added since keeps the keys of everything around it. `options.marks` records, for
 * each element, the new part it belongs to (`data-canvas-new` on it or an ancestor), the comparison's own field.
 */
export async function readStyles(page, client, options = {}) {
  const elements = await page.evaluate(({ known, marks }) => {
    /* The canvas's root; a page of the canvas server without one (the Open progress page) is read from its body. */
    const root = document.querySelector("#root > div") ?? document.body;
    /* The tooltips and a picture opened large are drawn on the body, outside the canvas's root, and are read with it. */
    const roots = [root, ...document.querySelectorAll("body > [role='tooltip'], body > [data-canvas-evidence-large]")].filter(Boolean);
    const own = (el) =>
      [...el.childNodes]
        .filter((node) => node.nodeType === 3)
        .map((node) => node.textContent)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
    const step = (el) => {
      const data = [...el.attributes].find(
        (one) => one.name.startsWith("data-canvas-") && one.name !== "data-canvas-chrome" && (!known || known.includes(one.name)),
      );
      if (data) return `${el.localName}[${data.name}${data.value ? `=${data.value}` : ""}]`;
      /* A new part does not count among its siblings, so adding one never renumbers the elements beside it. */
      const same = [...(el.parentElement?.children ?? [])].filter((one) => one.localName === el.localName && (one === el || !one.hasAttribute("data-canvas-new")));
      return same.length > 1 ? `${el.localName}:${same.indexOf(el) + 1}` : el.localName;
    };
    const keyOf = (el, top) => {
      const parts = [];
      for (let at = el; at && at !== top.parentElement; at = at.parentElement) parts.unshift(step(at));
      return parts.join(" > ");
    };
    const round = (n) => Math.round(n * 100) / 100;
    const out = [];
    let index = 0;
    for (const top of roots) {
      for (const el of [top, ...top.querySelectorAll("*")]) {
        if (el.closest("svg") && el.localName !== "svg") continue;
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (r.bottom <= 0 || r.right <= 0 || r.top >= innerHeight || r.left >= innerWidth) continue;
        const s = getComputedStyle(el);
        if (s.visibility === "hidden" || s.display === "none") continue;
        const text = own(el).slice(0, 80);
        el.setAttribute("data-ref-i", String(index));
        out.push({
          i: index++,
          key: keyOf(el, top),
          tag: el.localName,
          text,
          role: el.getAttribute("role") ?? undefined,
          label: el.getAttribute("aria-label") ?? el.getAttribute("title") ?? undefined,
          ...(marks ? { part: el.closest("[data-canvas-new]")?.getAttribute("data-canvas-new") ?? undefined, margin: s.margin } : {}),
          box: { x: round(r.x), y: round(r.y), w: round(r.width), h: round(r.height) },
          style: {
            fontFamily: s.fontFamily,
            fontSize: s.fontSize,
            fontWeight: s.fontWeight,
            lineHeight: s.lineHeight,
            letterSpacing: s.letterSpacing,
            color: s.color,
            backgroundColor: s.backgroundColor,
            backgroundImage: s.backgroundImage,
            borderWidth: s.borderWidth,
            borderStyle: s.borderStyle,
            borderColor: s.borderColor,
            borderRadius: s.borderRadius,
            padding: s.padding,
            gap: `${s.rowGap} ${s.columnGap}`,
            boxShadow: s.boxShadow,
            opacity: s.opacity,
            transform: s.transform,
            fontSmoothing: s.webkitFontSmoothing,
            textRendering: s.textRendering,
            fontFeatureSettings: s.fontFeatureSettings,
            fontVariationSettings: s.fontVariationSettings,
            textTransform: s.textTransform,
            whiteSpace: s.whiteSpace,
          },
        });
      }
    }
    return out;
  }, options);

  /* The face the text was actually drawn in, which the font-family stack alone does not say. */
  /* A node the page replaced between the query and the read (a late re-render) makes the whole read start over, so every
     element still gets its face and the record stays the same from run to run. */
  const readFaces = async () => {
    const { root } = await client.send("DOM.getDocument", { depth: -1 });
    const { nodeIds } = await client.send("DOM.querySelectorAll", { nodeId: root.nodeId, selector: "[data-ref-i]" });
    const faces = new Map();
    for (const nodeId of nodeIds) {
      const { attributes } = await client.send("DOM.getAttributes", { nodeId });
      const i = Number(attributes[attributes.indexOf("data-ref-i") + 1]);
      const element = elements.find((one) => one.i === i);
      if (!element?.text) continue;
      const { fonts } = await client.send("CSS.getPlatformFontsForNode", { nodeId });
      faces.set(i, fonts.map((one) => one.familyName).join(", "));
    }
    return faces;
  };
  let faceOf;
  for (let attempt = 1; ; attempt += 1) {
    try {
      faceOf = await readFaces();
      break;
    } catch (error) {
      if (attempt >= 3 || !/Could not find node/.test(String(error?.message))) throw error;
      await page.waitForTimeout(300);
    }
  }
  await page.evaluate(() => document.querySelectorAll("[data-ref-i]").forEach((el) => el.removeAttribute("data-ref-i")));

  const keyed = {};
  for (const element of elements) {
    let key = element.key + (element.text ? ` "${element.text.slice(0, 40)}"` : "");
    while (keyed[key]) key += " +";
    const { i, key: _key, ...rest } = element;
    keyed[key] = faceOf.has(i) ? { ...rest, drawnIn: faceOf.get(i) } : rest;
  }
  return Object.fromEntries(Object.keys(keyed).sort().map((key) => [key, keyed[key]]));
}

/**
 * `states` replaces the reference's states (current.mjs adds the states of the approved new parts).
 * `start`, when given, serves another viewer instead of the reference build: it resolves to `{ url, reset, close }`, where `url` is
 * the sample canvas's address and `reset()` puts the sample's comments back before each state (tool/design-ref/current.mjs).
 */
/**
 * The browser the reference is drawn in: Playwright's full Chromium (channel "chromium"), in software raster and one color profile
 * (GPU rasterization can leave single edge pixels of small icons differing between runs). The skill's install puts only the
 * capture's headless shell in place, so a missing full Chromium is said plainly, with the command that installs it.
 */
export async function launchReferenceBrowser(chromium) {
  try {
    return await chromium.launch({ channel: "chromium", args: ["--disable-gpu", "--disable-gpu-rasterization", "--force-color-profile=srgb"] });
  } catch (error) {
    if (!/Executable doesn't exist/i.test(String(error?.message))) throw error;
    const cli = path.join(path.dirname(createRequire(import.meta.url).resolve("playwright")), "cli.js");
    throw new Error(
      `render.mjs draws with Playwright's full Chromium, and the skill's install puts only the capture's headless shell in place: ` +
        `run node ${JSON.stringify(cli)} install --no-shell chromium, then this again`,
    );
  }
}

export async function render({ port, out, name = "e5c39c8", only, start, styles, states = STATES }) {
  mkdirSync(out, { recursive: true });
  const server = start
    ? await start()
    : await (async () => {
        const reference = await serve({ port, name });
        return {
          url: `http://127.0.0.1:${port}/design-canvas/sample`,
          reset: (page) => page.request.get(`http://127.0.0.1:${port}/__reset`),
          close: () => reference.close(),
        };
      })();
  const browser = await launchReferenceBrowser(chromium);
  const result = { reference: name, browser: browser.version(), states: {} };
  try {
    for (const state of states.filter((one) => !only || only.includes(one.name))) {
      const viewport = state.viewport ?? WIDE;
      const context = await browser.newContext({
        viewport: { width: viewport.w, height: viewport.h },
        deviceScaleFactor: 1,
        locale: "en-US",
        timezoneId: "UTC",
        colorScheme: "light",
        reducedMotion: "no-preference",
      });
      let page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(String(error)));
      await server.reset(page);
      await page.goto(server.url);
      await page.waitForSelector("[data-canvas-toolbar]");
      await settle(page);
      /* A state may end on another tab of the same browser (Open's new tab): its act returns that page, which is the one drawn. */
      const opened = await state.act(page, () => settle(page));
      if (opened?.view) {
        page = opened.view;
        page.on("pageerror", (error) => errors.push(String(error)));
      }
      /* Parked at the window's edge, unless the state is about where the pointer rests (`pointer: "kept"`: a hover). */
      if (state.pointer !== "kept") await page.mouse.move(viewport.w - 4, Math.round(viewport.h / 2));
      await settle(page);
      /* The world layer keeps raster tiles from the positions the camera passed through, and the open canvas switcher leaves
         stale corner pixels on its button, so a picture can differ between runs by a few edge pixels. Taking each layer out of
         the page for a frame and putting it back makes Chrome raster it afresh; nothing else about the page changes. */
      await page.evaluate(async () => {
        const frame = () => new Promise((done) => requestAnimationFrame(() => done()));
        for (const layer of [document.querySelector("[data-canvas-world]"), document.querySelector("[data-canvas-switcher]")]) {
          if (!layer) continue;
          layer.style.display = "none";
          await frame();
          await frame();
          layer.style.display = "";
          await frame();
          await frame();
        }
      });
      await settle(page);
      /* The note that no session is listening shows by itself for a few seconds after the page loads; every picture is taken
         once it has gone, so a state never depends on how fast it was reached. */
      await page.waitForFunction(() => !document.body.innerText.includes("is not listening on this canvas"), null, { timeout: 10_000 }).catch(() => {});
      await settle(page);
      if (errors.length) throw new Error(`${state.name}: ${errors.join("; ")}`);
      await page.screenshot({ path: path.join(out, `${state.name}.png`), animations: "disabled", caret: "hide" });
      const client = await context.newCDPSession(page);
      await client.send("DOM.enable");
      await client.send("CSS.enable");
      /* A text the page re-rendered between the style read and the face read has no face; the read is taken again then, so the
         record holds a face for every text and does not depend on when a late re-render happened. */
      let elements;
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        elements = await readStyles(page, client, styles);
        if (Object.values(elements).every((one) => !one.text || one.drawnIn)) break;
        await settle(page);
      }
      /* What a state measures of its own drawing, for the design test's rules on it (`FACT_RULES` in compare.mjs). */
      const facts = state.facts ? await state.facts(page) : undefined;
      result.states[state.name] = { label: state.label, viewport, elements, ...(facts ? { facts } : {}) };
      await context.close();
      console.log(`${state.name}: ${Object.keys(result.states[state.name].elements).length} elements`);
    }
  } finally {
    await browser.close();
    await server.close();
  }
  writeFileSync(path.join(out, "styles.json"), `${JSON.stringify(result, null, 1)}\n`);
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(arg("--port"));
  if (!port) {
    console.error("render: pass --port <a free port>");
    process.exit(1);
  }
  const only = arg("--only")?.split(",");
  await render({ port, out: path.resolve(arg("--out", path.join(HERE, "..", "tests", "design-reference"))), name: arg("--name"), only });
}
