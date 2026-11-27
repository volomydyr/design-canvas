/**
 * The canvas page's own chrome, read on the real page in every view it has: every control shows the toolbar's keyboard focus ring,
 * and every word on a control follows the one casing rule.
 *
 * The page is the skill's own canvas server over tool/app/dist/, on a copy of the current-schema sample
 * (tool/tests/fixtures/design-sample-current/) with three things the sample does not draw: a step that carries on in another
 * canvas (its card's Open Canvas), two evidence screenshots on an exploration option (their tiles and the large viewer with its
 * arrows), and the popup that the agent finished, with Not Now. It is walked through the design reference's states (Grouped Screens,
 * User Flows, Exploration, comment mode, a drawn box, an open note, a note under review, Hand Off, the canvas switcher, the Design
 * System and its side list, search, Cleanup, the parts' large viewer), and these: the review row on each of its queues, Send to
 * Agent's menu with Clear Unsent pressed once, Copy Prompt when no agent listens, the menu with an agent listening and after its
 * Copy Prompt, Needs Your Answers with its line and the menu's extra row, Agent Stopped with its menu, a device with no screens (the empty card with its request), a frame with no original, the evidence
 * viewer, the canvas index and the page for a canvas that does not exist.
 *
 * Focus: every control that takes keyboard focus (button, link, an element with a button role or a tab stop; a text field is
 * not a control) draws the toolbar's ring when the keyboard focuses it: white at 40 percent, one screen pixel wide at any zoom,
 * in the boundary card's own dark ink on that card's light surface. A press with the pointer draws none. The one stated exception
 * is the press badge on a User Flows arrow, whose stronger outline was designed with the flow selection: it is checked to show
 * that outline instead. A hint's wrapper around a control is no tab stop of its own: Tab goes from control to control, the hint
 * opens while the control has keyboard focus, and its words reach the control as its description.
 *
 * Casing: a visible label on a control is Title Case ("Approve & Next", "Send to Agent": the small words of the labels
 * already there stay lowercase inside); a hint (a title, a tooltip, a field's placeholder) and the accessible name of a control
 * without words are sentence case. A control with words whose accessible name says more holds its words in that name. Left
 * out, by kind and never by a list of strings:
 *   - a product's own words: anything the project's data names (screen, flow, group, part and canvas names, notes, routes,
 *     files, edge labels) and the words of a comment, read from the data the page itself loads;
 *   - a count or a status number ("2 of 5", "(3 left)", "43%", a pin's number);
 *   - quoted words, paths and addresses, which are the product's copy or a place, not the canvas's.
 * Inside a hint, a name of the canvas's own controls or views keeps its Title Case ("Clear Unsent empties them"). Clear Unsent's
 * one confirmation is a question naming what goes, in sentence case ("Clear 12 unsent comments?").
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/chrome-focus-and-labels.test.mjs
 */
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { browserSkip, withPort } from "./browser-port.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const HARNESS = path.join(SKILL, "tool", "design-ref");
const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");

/** The sample with a boundary card, two evidence screenshots and its declaration file's path, for the notice. */
function widen(project) {
  const flows = path.join(project.canvasDir, "project", "flows.ts");
  const source = readFileSync(flows, "utf8")
    .replace(
      '        {\n          id: "home",',
      '        {\n          id: "notes-next",\n          label: "Writing a note",\n          note: "Carries on in the notes canvas",\n          explain: "Writing a note carries on in the notes canvas",\n          explainKind: "canvas:notes",\n        },\n        {\n          id: "home",',
    )
    .replace('        { from: "welcome", to: "sign-in",', '        { from: "home", to: "notes-next", label: "Opens notes" },\n        { from: "welcome", to: "sign-in",')
    .replace(
      '          id: "list-cards",',
      '          id: "list-cards",\n          evidence: [\n            { file: "other-a.webp", w: 1440, h: 900, name: "Another list app", caption: "Its items as cards" },\n            { file: "other-b.webp", w: 1440, h: 900, name: "A third list app", caption: "Its items as rows" },\n          ],',
    );
  assert.ok(source.includes("notes-next") && source.includes("other-b.webp"), "the sample's declaration took the added screens");
  writeFileSync(flows, source);
  const evidence = path.join(project.canvasDir, "evidence", "sample");
  mkdirSync(evidence, { recursive: true });
  for (const name of ["other-a.webp", "other-b.webp"]) copyFileSync(path.join(project.canvasDir, "shots", "sample", "welcome.webp"), path.join(evidence, name));
  return flows;
}

const tab = (page, label) => page.locator("[data-canvas-toolbar] button", { hasText: new RegExp(`^${label}$`) }).click();
const call = (page, fn, ...args) => page.evaluate(([fn, args]) => window.__devCanvas[fn](...args), [fn, args]);

/**
 * The agent's state as the canvas's status address answers it, set for one state: what an agent listening, working or waiting
 * for answers puts on Send to Agent and its menu, with no agent process behind it.
 */
const agentSays = async (page, body) => {
  await page.route(/\/api\/design-canvas\/agent\?/, (route) =>
    route.fulfill({ json: { working: false, listening: false, startedAt: null, finishedAt: null, step: null, queued: 0, sessionEndedAt: null, questions: null, late: null, ...body } }),
  );
  await page.waitForTimeout(4500);
};
const openSendMenu = async (page) => {
  await page.locator('[data-canvas-toolbar] [aria-label="More send options"]').click();
  await page.waitForSelector("[data-canvas-send-menu][data-open='true']");
};

/** The states only this test walks, beside the design reference's. */
const EXTRA_STATES = [
  /* Send to Agent: no agent listening (Copy Prompt with the count, its line), one listening, its menu, Copy Prompt's Copied, and
     the agent waiting for answers while new comments wait (Needs Your Answers, the line, the menu's extra row). */
  {
    name: "send-copy-prompt",
    act: async (page, settle) => {
      await tab(page, "Grouped Screens");
      await settle();
      await agentSays(page, { listening: false });
      await page.waitForSelector("[data-canvas-handoff-send='copy']");
      await page.locator("[data-canvas-handoff-send]").focus();
    },
  },
  {
    name: "send-menu",
    act: async (page, settle) => {
      await tab(page, "Grouped Screens");
      await settle();
      await agentSays(page, { listening: true });
      await page.waitForSelector("[data-canvas-handoff-send='rest']");
      await openSendMenu(page);
    },
  },
  {
    name: "send-menu-copied",
    act: async (page, settle) => {
      await tab(page, "Grouped Screens");
      await settle();
      await agentSays(page, { listening: true });
      await openSendMenu(page);
      await page.locator("[data-canvas-send-copy]").click();
      await page.locator("[data-canvas-send-copy]", { hasText: /^Copied$/ }).waitFor();
    },
  },
  {
    name: "send-needs-answers",
    act: async (page, settle) => {
      await tab(page, "Grouped Screens");
      await settle();
      await agentSays(page, { working: true, startedAt: new Date(Date.now() - 5 * 60_000).toISOString(), questions: { ids: ["c1"], open: ["c1"], reminded: [], left: [] } });
      await page.waitForSelector("[data-canvas-handoff-send='answers']");
      await openSendMenu(page);
      await page.waitForSelector("[data-canvas-send-new]");
    },
  },
  {
    name: "send-agent-stopped",
    act: async (page, settle) => {
      await tab(page, "Grouped Screens");
      await settle();
      await agentSays(page, { startedAt: new Date(Date.now() - 10 * 60_000).toISOString(), sessionEndedAt: new Date().toISOString() });
      await page.waitForSelector("[data-canvas-handoff-send='stopped']");
      await page.locator("[data-canvas-handoff-send]").click();
      await page.waitForSelector("[data-canvas-send-menu][data-open='true']");
    },
  },
  /* The changed queue is the reference's own state (changed-queue), which serves a changed screen. */
  ...["comments", "new"].map((kind) => ({
    name: `review-${kind}`,
    act: async (page, settle) => {
      await tab(page, "Grouped Screens");
      await settle();
      const there = page.locator(`[data-canvas-review="${kind}"]`);
      if (!(await there.count())) await page.locator(`[data-canvas-review-kind="${kind}"]`).click();
      await page.waitForSelector(`[data-canvas-review="${kind}"]`);
    },
  })),
  {
    name: "handoff-armed",
    act: async (page, settle) => {
      /* The sample's notes predate the sent date, so they count as sent and Clear Unsent does not offer them: served here as
         notes the reviewer wrote and never sent (`handedOffAt: null`), as a fresh canvas's are. */
      await page.route(/\/api\/design-canvas\/comments\?/, async (route) => {
        if (route.request().method() !== "GET") return route.continue();
        const response = await route.fetch();
        const file = await response.json();
        file.comments = (file.comments ?? []).map((one) => (one.consumedAt ? one : { ...one, handedOffAt: null }));
        await route.fulfill({ response, json: file });
      });
      await page.reload();
      await page.waitForSelector("[data-canvas-handoff]");
      await settle();
      await tab(page, "Grouped Screens");
      await settle();
      await page.locator('[data-canvas-toolbar] [aria-label="More send options"]').click();
      await page.locator("[data-canvas-toolbar] button", { hasText: "Clear Unsent" }).click();
    },
  },
  {
    name: "empty-device",
    act: async (page) => {
      await call(page, "setDevice", "tablet");
      await page.waitForSelector("[data-canvas-empty] [data-canvas-request] button");
    },
  },
  {
    name: "no-original",
    act: async (page, settle) => {
      await tab(page, "Grouped Screens");
      await settle();
      await call(page, "goTo", "welcome");
      await settle();
      await page.locator('figure[data-canvas-screen="welcome"] [data-canvas-today-missing]').first().click();
      await page.waitForSelector('figure[data-canvas-screen="welcome"] [data-canvas-no-original] [data-canvas-request] button');
    },
  },
  {
    name: "evidence-large",
    act: async (page, settle) => {
      await tab(page, "Exploration");
      await settle();
      await call(page, "goTo", "list-cards");
      await settle();
      await page.locator("[data-canvas-evidence]").first().click();
      await page.waitForSelector("[data-canvas-evidence-large] img");
    },
  },
  {
    name: "index",
    act: async (page) => {
      await page.goto(page.url().replace(/\/design-canvas\/.*$/, "/design-canvas"));
      await page.waitForSelector("main a[href]");
    },
  },
  {
    name: "not-a-canvas",
    act: async (page) => {
      await page.goto(page.url().replace(/\/design-canvas\/.*$/, "/design-canvas/not-a-canvas"));
      await page.waitForSelector("main a[href]");
    },
  },
];

/** The keys of the project's data whose values are the product's own words. */
const PRODUCT_KEYS = ["id", "kind", "title", "label", "name", "note", "surface", "section", "route", "opens", "caption", "explain", "sticky", "origin", "source", "file", "url", "whatBelongs", "summary", "text", "answer", "options"];

/**
 * Reads one state: every control's words, every hint, the product's words in what the page loaded, and every control's look at rest
 * and under keyboard focus (once per distinct look: same tag, classes and place in the world).
 */
async function readState(page, looked) {
  return page.evaluate(
    async ({ looked, keys }) => {
      const frame = () => new Promise((done) => requestAnimationFrame(() => done()));
      const wait = (ms) => new Promise((done) => setTimeout(done, ms));
      const shown = (el) => {
        if (!el.getClientRects().length) return false;
        const style = getComputedStyle(el);
        return style.visibility !== "hidden" && style.display !== "none" && !el.closest("[aria-hidden='true']");
      };
      const words = (text) => (text ?? "").replace(/\s+/g, " ").trim();
      const where = (el) => {
        const data = [...el.attributes].filter((one) => one.name.startsWith("data-canvas-") && one.name !== "data-canvas-chrome").map((one) => `[${one.name}${one.value ? `=${one.value}` : ""}]`);
        return `${el.localName}${data.join("")}${el.closest("[data-canvas-world]") ? " (on the canvas)" : ""}`;
      };
      const FOCUSABLE = "button, a[href], [role='button'], [role='radio'], [tabindex]";
      const isField = (el) => el.matches("input, textarea, select");
      const controls = [...document.querySelectorAll(FOCUSABLE)].filter((el) => shown(el) && !el.disabled && el.tabIndex >= 0 && !isField(el));

      /* The product's words: the boot data and every answer the page loaded from the canvas's routes. */
      const product = new Set();
      const collect = (value, key, all) => {
        if (typeof value === "string") {
          if (all || keys.includes(key)) product.add(value);
        } else if (Array.isArray(value)) value.forEach((one) => collect(one, key, all));
        else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) collect(v, k, all);
      };
      try {
        collect(JSON.parse(document.getElementById("design-canvas-boot")?.textContent ?? "null"), "", false);
      } catch {}
      for (const [url, body] of window.__loaded ?? []) collect(body, "", /\/comments\?/.test(url));

      /* Words. */
      const texts = [];
      const add = (kind, text, el) => {
        const value = words(text);
        if (value) texts.push({ kind, text: value, where: where(el) });
      };
      for (const el of controls) {
        /* A home page card holds a canvas's name, shortened from the project's own title, and a line of facts under it: the name
           is the project's words and the line is sentence case, so each is judged as what it is rather than as one label. */
        if (el.matches("[data-canvas-home-card]")) {
          const [name, facts] = el.lastElementChild?.children ?? [];
          if (name) product.add(words(name.innerText));
          if (facts) add("hint", facts.innerText, el);
          continue;
        }
        const wraps = el.matches("[role='note']") && el.querySelector(FOCUSABLE);
        const own = words(el.innerText);
        if (own && !wraps) add("label", own, el);
        const name = el.getAttribute("aria-label");
        if (name && own && !wraps) texts.push({ kind: "named", text: words(name), label: own, where: where(el) });
        else if (name) add("name", name, el);
      }
      for (const el of document.querySelectorAll("[title]")) if (shown(el)) add("hint", el.getAttribute("title"), el);
      for (const el of document.querySelectorAll("[aria-label]"))
        if (shown(el) && !controls.includes(el)) add("name", el.getAttribute("aria-label"), el);
      for (const el of document.querySelectorAll("[placeholder]")) if (shown(el)) add("hint", el.getAttribute("placeholder"), el);
      /* A hint's words reach its control as the control's description. */
      for (const el of controls) {
        const ids = (el.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
        for (const id of ids) {
          const node = document.getElementById(id);
          if (node) add("hint", node.textContent, el);
        }
      }

      /* Focus: each look once. The ring is the toolbar's when the keyboard moved the focus (`:focus-visible`). */
      const RING = /rgba?\((\d+, \d+, \d+)(?:, 0\.4)?\) 0px 0px 0px (?!0px)([\d.]+)px/;
      const styleOf = (el) => {
        const s = getComputedStyle(el);
        return { shadow: s.boxShadow, outline: `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}` };
      };
      /* Nothing focused while the resting looks are read: a control pressed to reach this state still holds the focus. */
      document.activeElement?.blur?.();
      const focus = [];
      const wrappers = [];
      const rest = new Map(controls.map((el) => [el, styleOf(el.querySelector(":scope > [data-canvas-pin-disc]") ?? el)]));
      for (const el of controls) {
        if (el.matches("[role='note']") && el.querySelector(FOCUSABLE)) wrappers.push(where(el));
        const look = `${el.localName}|${el.getAttribute("class") ?? ""}|${el.getAttribute("role") ?? ""}|${Boolean(el.closest("[data-canvas-world]"))}`;
        if (looked.includes(look) || !el.isConnected) continue;
        looked.push(look);
        el.focus({ preventScroll: true });
        await frame();
        await frame();
        if (/box-shadow|all/.test(getComputedStyle(el).transitionProperty)) await wait(260);
        /* A control whose visible part is smaller than its press area (a comment pin) draws the ring on that part. */
        const drawn = el.querySelector(":scope > [data-canvas-pin-disc]") ?? el;
        const on = styleOf(drawn);
        const r = drawn.getBoundingClientRect();
        const scale = drawn.offsetWidth > 0 ? r.width / drawn.offsetWidth : 1;
        const tooltips = [...document.querySelectorAll("body > [role='tooltip']")].filter(shown).map((one) => one.innerText);
        focus.push({
          where: where(el),
          active: document.activeElement === el,
          visible: el.matches(":focus-visible"),
          badge: el.matches("[data-canvas-edge-label][role='button']"),
          rest: rest.get(el),
          on,
          ring: (on.shadow.match(RING) ?? [])[2] ?? null,
          scale,
          tooltips,
        });
        /* A hint's heading and its body are two hints. */
        for (const one of tooltips) for (const line of one.split(/\n+/)) add("hint", line, el);
      }
      document.activeElement?.blur?.();
      return { texts, focus, wrappers, product: [...product], looked };
    },
    { looked, keys: PRODUCT_KEYS },
  );
}

/* ---- The casing rule. ---- */

/** Small words that stay lowercase inside a Title Case label, as the labels already there have them. */
const SMALL = new Set(["a", "an", "and", "the", "to", "of", "on", "in", "at", "by", "for", "or"]);
const OUT = "◇";

/** The words left to judge: the product's own words, counts, quoted words, paths and addresses taken out. */
function judged(text, product) {
  let out = ` ${text} `;
  out = out.replace(/"[^"]*"|“[^”]*”|`[^`]*`/g, OUT);
  /* Whole words only, so a short name never eats into the canvas's own words. */
  for (const one of product)
    if (one.length > 2) out = out.replace(new RegExp(`(^|[^A-Za-z0-9])${one.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9])`, "g"), `$1${OUT}`);
  out = out
    .replace(/\S*[/\\]\S*/g, OUT)
    /* A file's name (a word, a dot, an extension). */
    .replace(/\S+\.[a-z]{2,4}\b/g, OUT)
    .replace(/\b\d+ of \d+\b/g, OUT)
    .replace(/\(\d+ left\)/g, OUT)
    .replace(/[+]?\d[\d,.]*%?/g, OUT);
  return out.trim();
}
const lettered = (word) => /[A-Za-z]/.test(word);
const bare = (word) => word.replace(/^[^A-Za-z]+|[^A-Za-z']+$/g, "");

function titleCaseBreaks(text) {
  const list = text.split(/\s+/).map(bare).filter(lettered);
  return list.filter((word, at) => {
    const small = SMALL.has(word.toLowerCase()) && at > 0 && at < list.length - 1;
    return small ? word !== word.toLowerCase() : !/^[A-Z]/.test(word);
  });
}

function sentenceCaseBreaks(text, ownNames) {
  let out = text;
  for (const name of ownNames) out = out.replace(new RegExp(`(^|[^A-Za-z])${name.replace(/[.*+?^${}()|[\]\\&]/g, "\\$&")}(?![A-Za-z])`, "g"), `$1${OUT}`);
  const broken = [];
  /* A new sentence starts after . ! ?; after a colon or a dot separator either case may follow. */
  for (const [index, part] of out.split(/(?<=[.!?:·])\s+/).entries()) {
    const list = part.split(/\s+/).filter(lettered);
    list.forEach((raw, at) => {
      const word = bare(raw);
      if (!word) return;
      const opens = at === 0 && part.trim().startsWith(raw);
      if (opens) {
        const after = index === 0 || /[.!?]$/.test(out.split(/(?<=[.!?:·])\s+/)[index - 1].trim());
        if (after && /^[a-z]/.test(word)) broken.push(word);
        return;
      }
      if (/^[A-Z]/.test(word) && !/^[A-Z0-9]{2,}s?$/.test(word) && word !== "I") broken.push(word);
    });
  }
  return broken;
}

test("the canvas chrome: the toolbar's focus ring on every control, and one casing rule for its words", { skip: browserSkip, timeout: 1_200_000 }, async (t) => {
  const { sampleProject, startCanvas, PART_STATES } = await import(pathToFileURL(path.join(HARNESS, "current.mjs")).href);
  const { STATES, settle } = await import(pathToFileURL(path.join(HARNESS, "render.mjs")).href);
  /* The reference's Copied state walks the menu before Send to Agent's rework; this test walks the new menu itself (EXTRA_STATES). */
  const reference = new Set(["review-hint-hover", "part-flash", "changed-switch", "device-step-comment", "comment-rounds-open", "handoff-paste"]);
  const states = [...STATES, ...PART_STATES.filter((one) => !reference.has(one.name)), ...EXTRA_STATES];

  const project = sampleProject();
  const flows = widen(project);
  const read = [];
  let pointerPress = null;
  let tabbing = null;
  let notice = null;
  await withPort(async (port) => {
    const canvas = await startCanvas({ port, project });
    const browser = await chromium.launch();
    try {
      const looked = [];
      for (const state of states) {
        const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: "en-US" });
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (error) => errors.push(String(error)));
        await page.addInitScript(() => {
          window.__loaded = [];
        });
        page.on("response", async (response) => {
          if (!/\/api\/design-canvas\//.test(response.url())) return;
          try {
            const body = await response.json();
            await page.evaluate(([url, body]) => window.__loaded?.push([url, body]), [response.url(), body]).catch(() => undefined);
          } catch {}
        });
        project.resetComments();
        try {
          await page.goto(`${canvas.base}/design-canvas/sample`);
          await page.waitForSelector("[data-canvas-toolbar]");
          await settle(page);
          await state.act(page, () => settle(page));
          await page.mouse.move(1596, 500);
          await settle(page).catch(() => undefined);
          /* A key press first, so focus moved from the page counts as the keyboard's, as Tab's does. */
          await page.keyboard.press("Shift");
          const one = await readState(page, looked);
          looked.splice(0, looked.length, ...one.looked);
          read.push({ state: state.name, ...one, errors });
        } catch (error) {
          read.push({ state: state.name, texts: [], focus: [], wrappers: [], product: [], errors: [...errors, `could not be reached: ${String(error.message ?? error).split("\n")[0]}`] });
          await context.close();
          continue;
        }

        if (state.name === "grouped") try {
          /* A press with the pointer focuses without the ring. */
          const zoom = page.locator("[data-canvas-zoombar] button.tabular-nums");
          await zoom.click();
          pointerPress = await zoom.evaluate((el) => ({ active: document.activeElement === el, visible: el.matches(":focus-visible"), shadow: getComputedStyle(el).boxShadow }));
        } catch (error) {
          pointerPress = { error: String(error.message ?? error).split("\n")[0] };
        }
        if (state.name === "grouped-frame") try {
          /* Tab from the original switch: control to control, the hint open on the focused control, its words its description. */
          await page.locator('figure[data-canvas-screen="item-list"] :is([data-canvas-today], [data-canvas-today-missing])').first().focus();
          await page.keyboard.press("Shift");
          const stops = [];
          for (let at = 0; at < 3; at += 1) {
            await page.keyboard.press("Tab");
            await page.waitForTimeout(250);
            stops.push(
              await page.evaluate(() => {
                const el = document.activeElement;
                const described = (el?.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean).map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
                return {
                  tag: el?.localName,
                  role: el?.getAttribute("role") ?? null,
                  name: el?.getAttribute("aria-label") ?? el?.textContent?.trim() ?? "",
                  described,
                  /* The message under the send button opens by itself and belongs to no focused control, so it is not read as a hint here. */
                  hint: [...document.querySelectorAll("body > [role='tooltip']:not([data-canvas-cut-hint])")].filter((one) => one.getAttribute("data-open") === "true").map((one) => one.innerText.trim()),
                };
              }),
            );
          }
          tabbing = stops;
        } catch (error) {
          tabbing = [{ error: String(error.message ?? error).split("\n")[0] }];
        }
        await context.close();
      }

      /* The popup that the agent finished, with Not Now: the agent starts work on the open page, changes the declaration on disk and
         finishes (tool/agent-status.mjs). The page is settled before the work starts, since the work ring turns for as long as
         it lasts. The pointer rests on the popup, which holds its countdown, while the state is read. */
      const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: "en-US" });
      const page = await context.newPage();
      try {
      const agentStatus = await import(pathToFileURL(path.join(SKILL, "tool", "agent-status.mjs")).href);
      await page.goto(`${canvas.base}/design-canvas/sample`);
      await page.waitForSelector("[data-canvas-toolbar]");
      await settle(page);
      agentStatus.startWork(project.canvasDir, "sample", { fresh: true });
      await page.waitForSelector("[data-canvas-work-ring]", { timeout: 30_000 });
      writeFileSync(flows, readFileSync(flows, "utf8").replace('note: "A small invented app', 'note: "A small invented app, changed'));
      /* The work ends as the waiter ends it (wait-handoff.mjs): the finished round is recorded as passed, so the page is served it. */
      const { passRound } = await import(pathToFileURL(path.join(SKILL, "tool", "passed-state.mjs")).href);
      await passRound({ canvasDir: project.canvasDir, slugs: ["sample"], ifFinished: true, covers: false });
      agentStatus.finishWork(project.canvasDir, "sample");
      await page.waitForSelector("[data-canvas-finished] [data-canvas-not-now]", { timeout: 30_000 });
      await page.hover("[data-canvas-finished]");
      await settle(page).catch(() => undefined);
      await page.keyboard.press("Shift");
      notice = await readState(page, []);
      read.push({ state: "agent-finished", ...notice, errors: [] });
      } catch (error) {
        read.push({ state: "agent-finished", texts: [], focus: [], wrappers: [], product: [], errors: [`could not be reached: ${String(error.message ?? error).split("\n")[0]}`] });
      }
      await context.close();
    } finally {
      await browser.close();
      await canvas.close();
      project.remove();
    }
  });

  await t.test("every state was reached and drew without a page error", () => {
    assert.deepEqual(read.filter((one) => one.errors.length).map((one) => `${one.state}: ${one.errors.join("; ")}`), []);
  });

  await t.test("every control takes the toolbar's focus ring from the keyboard, one screen pixel wide, and none from a pointer press", () => {
    const broken = [];
    let rings = 0;
    for (const { state, focus } of read)
      for (const one of focus) {
        if (!one.active || !one.visible) {
          broken.push(`${state}: ${one.where} cannot take keyboard focus (${one.active ? "not focus-visible" : "focus went elsewhere"})`);
          continue;
        }
        /* The stated exception: the press badge on an arrow keeps the stronger outline it was designed with. */
        if (one.badge) {
          if (!/^solid .*rgb\(255, 255, 255\)/.test(one.on.outline)) broken.push(`${state}: ${one.where}, a press badge, lost its own focus outline (${one.on.outline})`);
          continue;
        }
        if (one.ring === null || one.on.shadow === one.rest.shadow) {
          broken.push(`${state}: ${one.where} shows no focus ring (box-shadow ${one.on.shadow}; outline ${one.on.outline})`);
          continue;
        }
        const onScreen = Number(one.ring) * one.scale;
        if (Math.abs(onScreen - 1) > 0.2) broken.push(`${state}: ${one.where}'s ring is ${onScreen.toFixed(2)} screen pixels, not 1`);
        rings += 1;
      }
    assert.deepEqual(broken, []);
    assert.ok(rings > 40, `the walk reached the page's controls (${rings} looks with the ring)`);
    assert.ok(pointerPress?.active && !pointerPress.visible && !/0\.4\) 0px 0px 0px/.test(pointerPress.shadow), `a pointer press draws no ring: ${JSON.stringify(pointerPress)}`);
  });

  await t.test("a hint's wrapper is no tab stop of its own: Tab goes control to control and the hint opens on the focused control", () => {
    const stray = [...new Set(read.flatMap((one) => one.wrappers.map((where) => `${one.state}: ${where}`)))];
    assert.deepEqual(stray, [], "a wrapper around a control takes no focus");
    assert.ok(tabbing, "the Tab walk ran");
    for (const stop of tabbing) {
      assert.notEqual(stop.role, "note", `Tab landed on a control, not a hint's wrapper: ${JSON.stringify(stop)}`);
      assert.ok(["button", "a"].includes(stop.tag), `Tab landed on a control: ${JSON.stringify(stop)}`);
    }
    const hinted = tabbing.filter((stop) => stop.hint.length > 0);
    assert.ok(hinted.length > 0, `a hinted control opens its hint on keyboard focus: ${JSON.stringify(tabbing)}`);
    /* Every line of the open hint (its heading, its body) is in the control's name or description. */
    for (const stop of hinted)
      assert.ok(
        stop.hint.some((words) => words.split(/\n+/).every((line) => stop.described.includes(line.trim()) || stop.name.includes(line.trim()))),
        `the hint's words reach the control: ${JSON.stringify(stop)}`,
      );
  });

  await t.test("visible labels are Title Case; hints and the names of controls without words are sentence case", () => {
    const product = new Set(read.flatMap((one) => one.product));
    const ordered = [...product].sort((a, b) => b.length - a.length);
    /* The canvas's own names, as its controls show them: a hint may name one. */
    const ownNames = new Set();
    for (const { texts } of read)
      for (const one of texts) {
        if (one.kind !== "label") continue;
        const words = judged(one.text, ordered).replace(new RegExp(`${OUT}|[?!]`, "g"), "").trim();
        if (words && titleCaseBreaks(words).length === 0 && /[A-Z]/.test(words)) ownNames.add(words);
      }
    const names = [...ownNames].sort((a, b) => b.length - a.length);
    const broken = new Set();
    for (const { state, texts } of read)
      for (const one of texts) {
        if (one.kind === "named") {
          /* The visible words are inside the accessible name (WCAG's label in name), punctuation aside. */
          const plain = (text) => text.replace(/[?!.,:]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
          if (!plain(one.text).includes(plain(one.label))) broken.add(`${state}: ${one.where}: its name "${one.text}" does not hold its words "${one.label}"`);
          continue;
        }
        const words = judged(one.text, ordered);
        /* Clear Unsent's one confirmation is a question naming what goes ("Clear 12 unsent comments?"): sentence case. */
        const title = one.kind === "label" && !(one.where.includes("[data-canvas-send-clear]") && one.text.endsWith("?"));
        const wrong = title ? titleCaseBreaks(words) : sentenceCaseBreaks(words, names);
        if (wrong.length) broken.add(`${one.kind} "${one.text}" (${one.where}, ${state}): ${title ? "Title Case" : "sentence case"} breaks at ${wrong.join(", ")}`);
      }
    assert.deepEqual([...broken], []);
  });
});
