/**
 * design-canvas — the share page, seen beside its canvas before it is published.
 *
 * A share page is built from data (`review-build.mjs` fills `review/page.html`), and a build that wrote every file can still draw
 * the wrong thing: a section with no frames, a picture that does not decode, a flow that lost its arrows. So the build opens the
 * page it just wrote in a headless browser, served from the canvas's own server, and the canvas beside it, takes one screenshot of each,
 * and reads the page's own drawing: its sections, its frames, its arrows and whether each picture decodes. A page shows one view
 * of one canvas, so there is one drawing to read. Nothing is ready to publish until both screenshots exist and the drawing matches
 * the data the page was built from.
 *
 *   expectedShare(data)                  what the page must draw, from the data baked into it
 *   shareProblems(expected, measured)    every difference, as one line each (empty: the page draws what it was given)
 *   proveShare({ shareUrl, canvasUrl, outDir, data })   the browser pass: the two screenshots and the problems
 *
 * The browser is headless and closed however the run ends (`launchBrowser`). The canvas page's writes (a viewing report, a
 * first-visit mark) are refused in this browser, so a look before publishing changes nothing anyone sees.
 */
import { existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";

import { closeBrowser, launchBrowser } from "./browser-guards.mjs";

/** The two screenshots a share build leaves, inside `outDir`. */
export const PROOF_FILES = { share: "share.png", canvas: "canvas.png" };

/**
 * What the page must draw, from the data the build baked into it (`__CANVAS_DATA__`): a page of explorations draws its sections,
 * each frame a picture; a page of User Flows or of Grouped Screens (its one entry in `views`) draws each group as a section panel,
 * each node as a picture or an explanation card, each edge as one arrow.
 */
export function expectedShare(data) {
  const view = Array.isArray(data?.views) ? data.views[0] : undefined;
  if (view)
    return {
      title: view.title,
      panels: view.groups.length,
      frames: view.groups.flatMap((group) => group.nodes.filter((node) => !node.explain).map((node) => node.id)),
      explains: view.groups.reduce((sum, group) => sum + group.nodes.filter((node) => node.explain).length, 0),
      edges: view.groups.reduce((sum, group) => sum + (group.edges ?? []).length, 0),
    };
  const sections = Array.isArray(data?.sections) ? data.sections : [];
  return { title: "Explorations", panels: sections.length, frames: sections.flatMap((section) => section.frames.map((frame) => frame.id)), explains: 0, edges: 0 };
}

/** The canvas tab that shows what a page shows: its one view (`flows` or `kinds`), or the explorations. */
export const canvasTabOf = (data) => (Array.isArray(data?.views) && data.views[0]?.id ? data.views[0].id : "explore");

/**
 * Every way the drawn page differs from its data. `seen` is the page's reading (`MEASURE`); `pageErrors` the script errors the
 * page threw. A page with no frame at all is a problem even when the data had none, because a share page of nothing is never ready.
 */
export function shareProblems(expected, seen, pageErrors = []) {
  const problems = [];
  const where = "the share page";
  for (const error of pageErrors) problems.push(`${where} threw a script error: ${error}`);
  if (expected.frames.length === 0) problems.push(`${where} has no frame to draw`);
  if (!(seen.width > 0 && seen.height > 0)) problems.push(`${where} draws nothing: its surface is ${seen.width ?? 0} by ${seen.height ?? 0} pixels`);
  if (seen.panels !== expected.panels) problems.push(`${where} draws ${seen.panels} section(s), and its data has ${expected.panels}`);
  const drawn = new Set(seen.frames);
  const missing = expected.frames.filter((id) => !drawn.has(id));
  if (missing.length > 0) problems.push(`${where} does not draw ${missing.length} frame(s) of its data: ${missing.join(", ")}`);
  const wanted = new Set(expected.frames);
  const extra = seen.frames.filter((id) => !wanted.has(id));
  if (extra.length > 0) problems.push(`${where} draws ${extra.length} frame(s) its data does not have: ${extra.join(", ")}`);
  if (seen.broken.length > 0) problems.push(`${where} has ${seen.broken.length} picture(s) that do not load or decode: ${seen.broken.join(", ")}`);
  if (seen.edges !== expected.edges) problems.push(`${where} draws ${seen.edges} arrow(s), and its data has ${expected.edges}`);
  if (seen.explains !== expected.explains) problems.push(`${where} draws ${seen.explains} explanation card(s), and its data has ${expected.explains}`);
  return problems;
}

/**
 * The reading of the page, taken in it, in two steps.
 *
 * Load: every picture is asked to load now (a lazy picture off the fitted view would otherwise never load in a headless page),
 * each within its own limit. A busy machine serves a page of many pictures slower than any one of them takes, so a picture still
 * pending when its limit ran out is given one more limit, one picture at a time, before it counts as broken. A picture that fails
 * to load (an error, or no width once complete) counts as broken at once: a second try would not change it.
 *
 * Decode: Chrome caps how much decoded picture memory `img.decode()` may hold, and past a few dozen large pictures it rejects
 * further decodes with an EncodingError although each picture is fine. So each loaded picture is decoded through its own
 * short-lived copy (`new Image()` on the same address, released right after), a few at a time, each within its own limit. A copy
 * that fails or runs out of time is tried once more, alone, after every other copy is released; it counts as broken only when
 * that try fails too. The pictures that needed a second try, in either step, are named in `retried`.
 */
const MEASURE = async (limitMs) => {
  const world = document.getElementById("world");
  const boxes = [...document.querySelectorAll("#world [data-frame]")];
  const pictures = boxes.map((box) => box.querySelector("img"));
  for (const img of pictures) if (img) img.loading = "eager";
  const TIMED_OUT = "timed out";
  const BATCH = 4;
  const within = (promise) => {
    let timer;
    const limit = new Promise((done) => (timer = setTimeout(() => done(TIMED_OUT), limitMs)));
    return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
  };
  const load = (img) =>
    within(
      new Promise((done) => {
        if (img.complete) return done(img.naturalWidth > 0);
        img.addEventListener("load", () => done(img.naturalWidth > 0), { once: true });
        img.addEventListener("error", () => done(false), { once: true });
      }),
    );
  const decodeCopy = (src) => {
    const copy = new Image();
    copy.decoding = "async";
    copy.src = src;
    return within(copy.decode().then(() => copy.naturalWidth > 0, () => false)).finally(() => {
      copy.removeAttribute("src");
    });
  };
  const retried = new Set();

  const loaded = await Promise.all(pictures.map((img) => (img ? load(img) : false)));
  for (const [at, img] of pictures.entries()) {
    if (loaded[at] !== TIMED_OUT) continue;
    loaded[at] = (await load(img)) === true;
    if (loaded[at]) retried.add(at);
  }

  const decoded = pictures.map(() => false);
  const ready = pictures.map((img, at) => (loaded[at] === true ? at : -1)).filter((at) => at >= 0);
  for (let from = 0; from < ready.length; from += BATCH) {
    const batch = ready.slice(from, from + BATCH);
    const results = await Promise.all(batch.map((at) => decodeCopy(pictures[at].currentSrc || pictures[at].src)));
    batch.forEach((at, step) => (decoded[at] = results[step]));
  }
  for (const at of ready) {
    if (decoded[at] === true) continue;
    decoded[at] = (await decodeCopy(pictures[at].currentSrc || pictures[at].src)) === true;
    if (decoded[at]) retried.add(at);
  }

  return {
    width: world ? world.offsetWidth : 0,
    height: world ? world.offsetHeight : 0,
    panels: document.querySelectorAll("#world .section").length,
    frames: boxes.map((box) => box.dataset.frame),
    broken: boxes.filter((box, at) => decoded[at] !== true || !(pictures[at]?.naturalWidth > 0)).map((box) => box.dataset.frame),
    retried: [...retried].sort((a, b) => a - b).map((at) => boxes[at].dataset.frame),
    edges: document.querySelectorAll("#world svg.cedges > path").length,
    explains: document.querySelectorAll("#world .cexplain").length,
  };
};

/**
 * The browser pass. Opens `shareUrl` (the built page, served) and `canvasUrl` (its canvas, on the tab the page shows,
 * `canvasTabOf`) in one headless browser at the canvas's desktop size, screenshots each into `outDir` (`PROOF_FILES`), and reads
 * the share page's drawing. Any earlier screenshot is removed first, so a file on disk is always this run's. Returns `{ problems, share, canvas, retried }`: the screenshot paths (each null when
 * it was not taken), every problem found, a missing screenshot included, and the frames whose picture passed only on its second
 * try (`limitMs` is each picture's own limit, given twice at most).
 */
export async function proveShare({ shareUrl, canvasUrl, outDir, data, who = "review-build", viewport = { width: 1440, height: 900 }, limitMs = 20_000 }) {
  const share = path.join(outDir, PROOF_FILES.share);
  const canvas = path.join(outDir, PROOF_FILES.canvas);
  rmSync(share, { force: true });
  rmSync(canvas, { force: true });
  mkdirSync(outDir, { recursive: true });
  const expected = expectedShare(data);
  const problems = [];
  let retried = [];
  const { chromium } = await import("playwright");
  const browser = await launchBrowser(chromium, { who });
  try {
    const context = await browser.newContext({ viewport });
    /* The canvas page reports what is on screen and marks a first visit: in this browser those writes go nowhere. */
    await context.route(/\/api\/design-canvas\//, (route) => (route.request().method() === "GET" ? route.continue() : route.abort()));

    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(String(error?.message ?? error).split("\n")[0]));
    const response = await page.goto(shareUrl, { waitUntil: "load", timeout: 30_000 }).catch((error) => ({ failed: String(error?.message ?? error).split("\n")[0] }));
    if (!response || response.failed || !response.ok()) {
      problems.push(`the share page did not load at ${shareUrl} (${response?.failed ?? `status ${response?.status?.() ?? "none"}`})`);
    } else {
      const seen = await page.evaluate(MEASURE, limitMs);
      retried = seen.retried;
      /* The page as a viewer first sees it, its pictures in. */
      await page.screenshot({ path: share });
      problems.push(...shareProblems(expected, seen, pageErrors));
    }

    const beside = await context.newPage();
    const opened = await beside.goto(canvasUrl, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch((error) => ({ failed: String(error?.message ?? error).split("\n")[0] }));
    if (!opened || opened.failed || !opened.ok()) problems.push(`the canvas did not load at ${canvasUrl} (${opened?.failed ?? `status ${opened?.status?.() ?? "none"}`})`);
    else {
      /* The canvas on the tab the page shows, not the one it opens on, through the handle the oracle drives it with. */
      const tab = canvasTabOf(data);
      const onTab = await beside
        .waitForFunction(() => Boolean(window.__devCanvas), null, { timeout: 30_000 })
        .then(() => beside.evaluate((wanted) => window.__devCanvas.setView(wanted), tab))
        .then(() => beside.waitForFunction((wanted) => window.__devCanvas.view() === wanted, tab, { timeout: 10_000 }))
        .then(() => true, () => false);
      if (!onTab) problems.push(`the canvas at ${canvasUrl} did not open its ${tab} tab, the view the share page shows`);
      const framed = await beside.waitForSelector("[data-canvas-screen]", { timeout: 30_000 }).then(() => true, () => false);
      if (!framed) problems.push(`the canvas at ${canvasUrl} drew no frame in 30 seconds, so there is nothing to hold the share page against`);
      /* The pictures in view arrived or failed, as far as a short wait allows (a lazy picture off screen never loads in a headless
         page), and their fade-in is over. */
      await beside
        .waitForFunction(
          () => {
            const inView = [...document.querySelectorAll("[data-canvas-screen] img[data-canvas-shot]")].filter((img) => {
              const box = img.getBoundingClientRect();
              return box.right > 0 && box.bottom > 0 && box.left < innerWidth && box.top < innerHeight;
            });
            return inView.length > 0 && inView.every((img) => img.complete);
          },
          null,
          { timeout: 15_000 },
        )
        .catch(() => {});
      await beside.waitForTimeout(600);
      await beside.screenshot({ path: canvas });
    }
  } catch (error) {
    problems.push(`the browser pass stopped: ${String(error?.message ?? error).split("\n")[0]}`);
  } finally {
    await closeBrowser(browser);
  }
  const taken = { share: existsSync(share) ? share : null, canvas: existsSync(canvas) ? canvas : null };
  if (!taken.share) problems.push("there is no screenshot of the share page");
  if (!taken.canvas) problems.push("there is no screenshot of its canvas");
  return { problems: [...new Set(problems)], ...taken, retried };
}
