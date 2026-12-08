#!/usr/bin/env node
/**
 * design-canvas — the explorer: the canvas found from the running app, not written by hand.
 *
 *   node <skill>/tool/explore.mjs --canvas product                 # every page it can find, every state it can press to
 *   node <skill>/tool/explore.mjs --canvas product --routes /,/settings --depth 2 --lanes 4
 *   node <skill>/tool/explore.mjs --canvas settings --routes /settings --depth 4 --skip "Sign out,Delete account"   left out on request
 *   node <skill>/tool/explore.mjs --canvas editor --routes /documents --ready 'css=.row' --start '[{"click":"Edit"}]'
 *   node <skill>/tool/explore.mjs --canvas tasks --routes /tasks/7,/tasks/9 --phone 390x844   both tasks, desktop and phone
 *   node <skill>/tool/explore.mjs --canvas tasks --routes /tasks/7 --tablet --phone   desktop, tablet (1024x768) and phone
 *   node <skill>/tool/explore.mjs --canvas tasks --routes /tasks/7 --no-tablet --no-phone --load-seconds 90   a slow dev server, desktop only
 *   node <skill>/tool/explore.mjs --canvas tasks --routes /tasks/7 --depth 1 --presses 5 --per-page 10   a short, bounded proof run
 *
 * The caps, each a flag: `--depth` (presses deep from a page, 2), `--presses` (controls tried per state, 30), `--per-page` (states
 * kept per page and device, 40), `--pages` (pages, 60), `--data` (reads per page given loading, empty and failed frames, 4),
 * `--lanes` (pages at once, 6; at least 12 tabs on a one-page app), `--load-seconds` (how long a page may take to load, 60). A page still showing only that it is
 * loading after that fails with "it never finished loading" (references/traps.md); a placeholder that outlasts the capture's
 * budget is said once and the page explored as it shows. The cache and the output are written after every page, so a stopped
 * run keeps what it explored and the same command run again takes it from the cache (`--all` explores everything again).
 *
 * A headless browser opens each page, lists what a person can press there (buttons, tabs, menu items, toggles, fields that
 * search, controls with a tooltip), presses each one in turn, and keeps every state it has not seen before as a frame: the
 * presses that reach it (`steps`), the control pressed (`origin`, so every arrow is highlighted), and the words that prove it
 * (`expect`). A state is identified by what it shows, its visible words and its open surfaces, so a dialog reached two ways is
 * one frame. Every save is aborted, as in the capture. A press that leaves the page is a page found, never a state.
 *
 * Pages come from the framework's route files where there are any (a Next app or pages folder) and from every same-site link
 * met while exploring, so an app with neither still gets explored from its start page. A link found this way is explored once
 * per template (`/tasks/7` stands for every task); every address named in `--routes` is explored, records of one template
 * included.
 *
 * The tablet and the phone: with `--tablet` or `--phone` (`--tablet 768x1024`, `--phone 402x874` for a size), or when a canvas
 * declares `devices.tablet` or `devices.phone`, each page that canvas draws is explored at that device's size too, and its states
 * are written as that device's screens (`device: "tablet"`, ids ending in `--tablet`; `device: "phone"`, ids ending in `--phone`,
 * which no desktop id can; the page at rest the desktop's `twin`), with the sizes in the output's `devices`. `--no-tablet` and
 * `--no-phone` leave a device out. A tablet and a phone have no pointer to rest on a control, so neither records a tooltip.
 *
 * The pages read as a person's browser (`navigator.webdriver` is false), so an app shows the explorer what it shows people: an
 * app that lets automated browsers past a gate is explored behind it, as its visitors meet it. A phone or tablet visit is made by
 * touch when the settings say so (`devices.phone.touch`), as a phone-only app's phone always is.
 *
 * A phone-only app: when the project's settings say so (`devices.phone.only`) or its platform adapter does
 * (`capabilities.phoneOnly`, a value or a function of `{ root, settings, stack }`), every page is explored at the phone, by
 * touch, at the size `--phone WxH`, the canvas's own phone or the default phone gives; the desktop gets each page only as it
 * first shows a desktop visitor (often a page saying the app is made for phones), never the app's phone screens, and the tablet
 * nothing. The phone's screens keep the ids a desktop-and-phone run gives them. `--no-phone` is refused there.
 *
 * A one-page app (no route files, at most one address named, no cap given): one address holds the whole app, so its caps are the
 * app's: 8 presses deep, 300 states, 60 controls a state. Then too: every kind of row in a long list is opened (two of each kind,
 * a kind being the row's own look), an element with a press handler of its own is pressed (a story that turns on a tap), timers
 * of 3 seconds or more are held so content that turns on its own (a story's cards) is kept card by card (each such state is
 * `fleeting`), and a confirmation a destructive control opened is never confirmed, except one that erases everything, once,
 * since that is the way to the app's first run. A control whose name starts with Undo is never pressed there.
 *
 * Other web stacks (`platformOf` in stack.mjs): under a hash router (`stack.router` is "hash") a page is its path and its `#/`
 * route (`/#/settings`), and every try on it starts from a fresh load; the stack's dev overlays are never pressed and its dev
 * server's own files and sockets are never read as the page's data. A build-step app's `prepare` command runs first when it is
 * due (prepare.mjs).
 *
 * The overlays declared in design-canvas/dismiss.json are dismissed after every load, as in the capture.
 * A notice the app shows over every page (an update banner, a cookie bar) is found on the first pages before exploring, dismissed
 * the same way from then on and written to dismiss.json; the run's last lines name it (dismiss-notices.mjs).
 *
 * It writes design-canvas/generated/<slug>.json: `{ generatedAt, appUrl, pages, scope, flows }`, the flows in the declaration's own
 * shape (one flow per page, its states and the presses between them), `scope` the pages and narrowing flags this run was given
 * (`SCOPE`), which a later snap of the canvas explores within again. The project's screen list takes them in with one line:
 *
 *   import explored from "../generated/product.json";
 *   export const CANVAS: CanvasDeclaration = { ...,  flows: [...(explored.flows as CanvasFlow[]), ...handWritten] };
 *
 * Then the capture photographs them as it does any frame. What the explorer cannot reach is what the coverage check lists.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { chromium } from "playwright";

import { desktopViewport, pageBrowser } from "./page-engine.mjs";
import { coveringNotices, declaredClaims, NOTICES_IN_PAGE, noticeWatch } from "./dismiss-notices.mjs";

import { clickDismissals, closeBrowser, deadRedirectLine, die, failurePicture, guardWrites, hmrSocketPattern, launchBrowser, loadDismissals, onSignInRoute, openContext, requireStorageState, seedDismissals, signedOutLine } from "./browser-guards.mjs";
import { requireAppAnswers } from "./app-reachable.mjs";
import { applyNetwork, brokenImageLines, foreignHost, imageFault, mergeNetwork, operationsOf, QUIET_CAP_MS, QUIET_MS, readsChangeLookOnly, readVerdict } from "./network.mjs";
import { appAddress, loadSettings, requireAppUrl } from "./project-settings.mjs";
import { projectFrom } from "./project-root.mjs";
import { momentText, movedLines, steadyClaims, steadyName } from "./moment-words.mjs";
import { cachedJobs, datedText, deviceFlag, devicePlan, DEVICE_VIEWPORTS, devicePlans, emptied, jobKey, missingProof, OTHER_DEVICES, routeFiles, routeOfKey, routeTable, sourceOf, templateOf, twinsOf } from "./explore-pages.mjs";
import { adapterFor } from "./platforms/index.mjs";
import { globalInputs } from "./live-pass.mjs";
import { prepareProject } from "./prepare.mjs";
import { textLength } from "./shot-guard.mjs";
import { drawnPartsOptions, frameClock, frameStorage, touchContext, touchOf } from "./runtime-bundle.mjs";
import { parseClock } from "./runtime/canvas-runtime.js";
import { brokenLoads, watchLoads } from "./load-failures.mjs";
import { armHold, frameStamp, freezeTime, settle as settleShot, FREEZE_TIME, handOverDir, HOLD_SLOW_TIMERS, measureOrigins, nearlyEmpty, otherStates, pictureParts, QUICK_MOTION, pageLength, shootFrame, shotEntry, SLOW_TIMER_MS, THAW, WATCH_CHANGES, writeHandOverIndex, writeHandOverPicture } from "./shoot.mjs";
import { whatOpened } from "./explore-doors.mjs";
import { decideWholePage, keepsPointer, MAX_STEPS, measurePage, PLACEHOLDERS, pointerAway, readClaims, readSurfaceText, runSteps, scrollStepFor } from "./steps.mjs";
import { markGone, matchedFrom, missingFrom, readLedger, recordShapes, renameResult, stableIds, writeLedger } from "./explore-ids.mjs";
import { writeExplored } from "./explorer-removals.mjs";
import { allDropped, DATA_CLAIM_PLACES, dataClaimLines, dataStateOf, dataStatesLine, droppedNow, pageFilesStamp, ruleKeyOf } from "./data-states.mjs";
import { filesReachedFrom } from "./closure.mjs";
import { routeStaticFiles } from "./static-files.mjs";
import { checkAppHealth, stopClause } from "./app-health.mjs";
import { devCommand } from "./dev-server.mjs";
import { browserEnd, closedUnder, leftoverBrowsers, lostBrowserCause, markProject } from "./browser-lifecycle.mjs";
import { serverBack, serverDrop, SERVER_BACK_MS } from "./production-app.mjs";
import { capOf, keptInProgress, keptStates, pageDone, serverPart, spoken, watchRun } from "./explore-watch.mjs";

/*
 * Before anything is read or reached: `--help` prints the usage, and a run that names neither its canvas nor its pages is refused,
 * since the bare defaults explore every page of the app and overwrite the canvas "product".
 */
{
  const args = process.argv.slice(2);
  const usage =
    "Usage:\n" +
    "  node <skill>/tool/explore.mjs --canvas <slug>                     every page it can find, written to generated/<slug>.json\n" +
    "  node <skill>/tool/explore.mjs --canvas <slug> --routes /a,/b      only those pages\n" +
    "  options: --depth 2 --presses 30 --per-page 40 --pages 60 --lanes 6 --load-seconds 60 --skip \"Sign out\" --ready <target>\n" +
    "           --start '<steps JSON>' --anchor <target> --tablet [WxH] --phone [WxH] --no-tablet --no-phone --url <address> --all\n" +
    "           --max-seconds 600 (a run given --depth, --presses or --per-page stops after ten minutes unless this says otherwise)\n" +
    "  a phone-only app (devices.phone.only in settings, or its adapter) is explored at the phone alone";
  if (args.includes("--help") || args.includes("-h")) {
    console.log(`explore: finds the canvas from the running app. ${usage}`);
    process.exit(0);
  }
  if (!args.includes("--canvas") && !args.includes("--routes")) {
    console.error(`explore: name the canvas to write (--canvas <slug>) or the pages to explore (--routes /a,/b). ${usage}`);
    process.exit(2);
  }
}

const { root: ROOT, canvasDir: CANVAS_DIR } = projectFrom();
const argv = process.argv.slice(2);
const argOf = (name) => {
  const at = argv.indexOf(`--${name}`);
  return at === -1 ? null : argv[at + 1];
};
const numberOf = (name, fallback) => {
  const value = Number(argOf(name));
  return Number.isFinite(value) && value > 0 ? value : fallback;
};

const slug = argOf("canvas") ?? "product";
if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) {
  console.error(`explore: refusing --canvas "${slug}": a canvas slug is lowercase letters, digits and dashes`);
  process.exit(2);
}
const settings = loadSettings(CANVAS_DIR, "explore");
const base = appAddress(argOf("url"), settings) ?? requireAppUrl(settings, "explore").replace(/\/+$/, "");
const storageState = settings.storageState ?? undefined;
requireStorageState("explore", storageState, base);

/**
 * A one-page app: no route files, at most one address named, and no cap given on the command line. Its one address holds the
 * whole app, so the caps below are the app's (`APP_CAPS`), not a page's.
 */
/** The project's platform adapter (tool/platforms/), for its web stack, its route files and what it says of the app; null when none is found. */
const ADAPTER = await adapterFor(ROOT, { settings }).catch(() => null);
/** The web stack record (`platformOf` in stack.mjs), or null: a Next app's and a phone app's explorer is today's. */
const STACK = ADAPTER?.platform === "web" ? ADAPTER.stack : null;
const OTHER_STACK = Boolean(STACK) && STACK.kind !== "next";
/** The app's route files: the adapter's when it reads them (a plain app's served pages), else the Next folders as before. */
const ROUTE_FILES = routeFiles(ROOT, { adapter: ADAPTER });
const NAMED_ROUTES = (argOf("routes") ?? "").split(",").map((one) => one.trim()).filter(Boolean);
const WHOLE_APP =
  STACK?.kind !== "next" && !["depth", "per-page", "presses"].some((name) => argv.includes(`--${name}`)) && NAMED_ROUTES.length <= 1 && ROUTE_FILES.length <= 1;
/* Twelve presses deep, the most a frame's steps may hold (`MAX_STEPS`): a four-digit code typed twice is eleven. */
const APP_CAPS = { depth: 12, states: 300, presses: 60, tabs: 12 };
/** How deep presses go from a page's first state, how many states one page may hold, how many pages, how many at once. */
const DEPTH = numberOf("depth", WHOLE_APP ? APP_CAPS.depth : 2);
const PER_PAGE = numberOf("per-page", WHOLE_APP ? APP_CAPS.states : 40);
const MAX_PAGES = numberOf("pages", 60);
/* A one-page app's tabs wait on the app far more than they work (its timers, its settling), so it gets at least twelve. */
const LANES = WHOLE_APP ? Math.max(numberOf("lanes", APP_CAPS.tabs), APP_CAPS.tabs) : numberOf("lanes", 6);
/* The tabs open at once now: LANES, lowered when this Mac runs short of memory (`easeLanes`), for the rest of the run. */
let laneLimit = LANES;
/** Open fewer pages at once on a machine short of memory: half as many tabs, at least one. Null when one is all that is left. */
const easeLanes = () => {
  if (laneLimit <= 1) return null;
  const from = laneLimit;
  laneLimit = Math.max(1, Math.floor(laneLimit / 2));
  return `pages open at once lowered from ${from} to ${laneLimit}`;
};
/**
 * Every app is explored in a fixed order whatever the tabs' speed (`drainOrdered`): the pages are explored side by side and each
 * is written in their listed order, whichever finished first; in a page every press starts from a fresh load and the state's own
 * presses, the tabs press side by side, and what each press found is decided one press at a time in the page's order (a state's
 * place, then the control's), level by level, so two runs of an unchanged app keep the same states.
 */
const ORDERED = true;
/**
 * How long a page may take to finish loading (`STILL_LOADING`) before it is reported as never loading: long, because a dev
 * server compiles a page on its first visit and its data may come seconds later (`--load-seconds`). A press gets the capture's
 * budget for its claims.
 */
const LOAD_MS = numberOf("load-seconds", 60) * 1000;
/** How long a state the two quick reaches missed is watched on its last reach (`reachState`) before it is given up. */
const AGAIN_MS = 4000;
/** How long a press may take on its last try (`runTicket`), where the first two had a second and a half. */
const PRESS_AGAIN_MS = 6000;
/** Why a press of the app's order was not made, as the closing note says it. */
const LOST_WHY = {
  notAgain: "its state did not show again",
  notPressed: "the browser could not press it",
  notReached: "what it opened did not show again by its own presses",
  cap: "past the cap of controls a state",
};
const PRESS_LOAD_MS = 25_000;
/** How many controls of one state are tried. */
const PRESSES = numberOf("presses", WHOLE_APP ? APP_CAPS.presses : 30);
/**
 * Controls never pressed, by their name (`--skip "Sign out,Delete account"`, case ignored, a name that starts with one counts),
 * so the states behind a part of the product left out on request are not explored at all.
 */
const SKIP = (argOf("skip") ?? "").split(",").map((one) => one.trim().toLowerCase()).filter(Boolean);
/**
 * A page that starts slowly (a camera, a canvas, a map): `--ready <target>` names what is there once it has, a selector
 * (`css=...`) or a control's name. Every load waits for it, and every frame written starts with that wait, so the capture and
 * Open wait the same way.
 */
const READY = argOf("ready");
/**
 * Where the part to explore opens, when it is not a page of its own (an editor opened from a list): `--start '<steps>'`, the
 * presses that open it, as the declaration writes steps. Exploring starts there, and every frame's steps start with them.
 */
let START = [];
try {
  START = JSON.parse(argOf("start") ?? "[]");
} catch {
  console.error("explore: --start takes the steps as JSON, like '[{\"click\": \"Edit Image\"}]'");
  process.exit(2);
}
const READY_STEPS = [...(READY ? [{ waitFor: READY, seconds: 120 }] : []), ...START];
/**
 * What shows that the opened part is still open: `--anchor <target>`, else the last thing `--start` waits for. A press that
 * loses it has left the part.
 */
const ANCHOR = argOf("anchor") ?? [...START].reverse().find((one) => one && typeof one.waitFor === "string")?.waitFor ?? null;
/**
 * Whether the anchor shows: any of its matches visible, since the same words often stand first in a part no one sees (a closed
 * menu's item, a title kept for screen readers).
 */
const anchorShown = async (page) => {
  const found = ANCHOR.startsWith("css=") ? page.locator(ANCHOR.slice(4)) : page.getByText(ANCHOR, { exact: true });
  const count = Math.min(await found.count().catch(() => 0), 20);
  for (let at = 0; at < count; at += 1) if (await found.nth(at).isVisible().catch(() => false)) return true;
  return false;
};
/**
 * The scope this run explores within, kept in its output (`scope`), so a later snap of the canvas that names none explores the same
 * part again rather than the whole page (`scopeFor` in snap.mjs): the pages named and the narrowing flags with their values, the
 * same list and order as snap's `EXPLORER_FLAGS`.
 */
const SCOPE_FLAGS = ["start", "ready", "skip", "anchor", "depth", "presses", "per-page", "load-seconds"];
const SCOPE = {
  routes: NAMED_ROUTES.length > 0 ? NAMED_ROUTES.join(",") : null,
  flags: SCOPE_FLAGS.flatMap((name) => (argOf(name) === null ? [] : [`--${name}`, argOf(name)])),
};
/* The ids every earlier run gave this canvas's states (`explore-ids.mjs`): a state keeps its id from run to run, `--all` too. */
const LEDGER = readLedger(CANVAS_DIR, slug, { readySteps: READY_STEPS.length });
/* The id a state kept again from an earlier run has until its earlier id is given back (`stableIds`): never one a run makes. */
const KEPT_AGAIN = "earlier:";
const skipped = (name) => SKIP.some((one) => String(name ?? "").trim().toLowerCase().startsWith(one));
/* The desktop page size: a Tauri app's window (page-engine.mjs), else 1440 by 900. */
const VIEWPORT = (({ w, h }) => ({ width: w, height: h }))(desktopViewport(ROOT));


/**
 * Why the app is made only for phones, or null: the settings say so (`devices.phone.only`, which wins either way), else its
 * adapter (`capabilities.phoneOnly`, a value or a function of the project).
 */
async function phoneOnlyWhy() {
  const said = settings.devices?.phone?.only;
  if (said === true) return "design-canvas/settings.json says so in devices.phone.only";
  if (said === false) return null;
  const own = ADAPTER?.capabilities?.phoneOnly;
  const answer = typeof own === "function" ? await own({ root: ROOT, settings, stack: STACK }) : own;
  return answer === true ? `its ${ADAPTER.id} adapter says so` : null;
}
const PHONE_ONLY = await phoneOnlyWhy().catch(() => null);
if (PHONE_ONLY && argv.includes("--no-phone")) {
  console.error(`explore: this app is made only for phones (${PHONE_ONLY}), so --no-phone would leave nothing to explore: run it without --no-phone`);
  process.exit(2);
}

/**
 * In a person's browser `navigator.webdriver` is false; an automated one says true, and some apps let it past a gate a person
 * meets (a phone-only app's big-screen page). Every explorer page reads as a person's.
 */
const AS_A_PERSON = () => {
  try {
    Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false, configurable: true });
  } catch {
    /* Already defined by the page: left as it is. */
  }
};

/**
 * Every change to a document stamped (`__canvasChangedAt`), for the settle's two reads alike, on a page the explorer does not
 * photograph; a photographed one has the capture's own stamp (`WATCH_CHANGES` in shoot.mjs). Self-contained.
 */
const CHANGE_STAMP = () => {
  if (window.__canvasChangedAt !== undefined) return;
  window.__canvasChangedAt = performance.now();
  new MutationObserver(() => {
    window.__canvasChangedAt = performance.now();
  }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
};
/**
 * How long words that read alike may wait for the page under them to stop changing (a number counting up, frame by frame):
 * longer than such a count lasts, and short enough that a page that never stops costs it once per tab.
 */
const MOVING_MS = 1500;

/** What a frame's `scroll` step does to its control (steps.mjs): brought to the top of what scrolls it, at once. */
const SCROLL_STEP = (el) => el.scrollIntoView({ block: "start", inline: "nearest", behavior: "instant" });
const heldTimers = (page) => page.evaluate(() => window.__canvasSlowHeld ?? 0).catch(() => 0);
/**
 * A tab's own copy of the page's storage, taken as the page loads (after the seed and the first load's storage are planted): reads and
 * writes stay in this tab, so one tab's saves never reach another tab's app. Writes are counted as `COUNT_WRITES` counts them.
 * Self-contained.
 */
const OWN_STORAGE = () => {
  for (const name of ["localStorage", "sessionStorage"]) {
    let real = null;
    try {
      real = window[name];
    } catch {
      continue;
    }
    if (!real || real.__canvasOwn) continue;
    const data = new Map();
    for (let at = 0; at < real.length; at += 1) data.set(real.key(at), real.getItem(real.key(at)));
    const wrote = () => {
      window.__canvasWrites = (window.__canvasWrites ?? 0) + 1;
    };
    const methods = {
      __canvasOwn: true,
      getItem: (key) => (data.has(String(key)) ? data.get(String(key)) : null),
      setItem: (key, value) => {
        wrote();
        data.set(String(key), String(value));
      },
      removeItem: (key) => {
        wrote();
        data.delete(String(key));
      },
      clear: () => {
        wrote();
        data.clear();
      },
      key: (at) => [...data.keys()][at] ?? null,
    };
    const own = new Proxy(methods, {
      get: (target, key) => (key === "length" ? data.size : key in target ? target[key] : typeof key === "string" ? (data.get(key) ?? undefined) : undefined),
      set: (target, key, value) => {
        methods.setItem(key, value);
        return true;
      },
      deleteProperty: (target, key) => {
        methods.removeItem(key);
        return true;
      },
      has: (target, key) => key in target || data.has(String(key)),
      ownKeys: () => [...data.keys()],
      getOwnPropertyDescriptor: (target, key) => (data.has(String(key)) ? { value: data.get(String(key)), enumerable: true, configurable: true, writable: true } : undefined),
    });
    try {
      Object.defineProperty(window, name, { configurable: true, get: () => own });
    } catch {
      /* A page that fixed its storage keeps the browser's. */
    }
  }
};
/** A one-page app's writes to its own storage, counted (`__canvasWrites`): a press that wrote saved something. */
const COUNT_WRITES = () => {
  if (window.__canvasWrites !== undefined) return;
  window.__canvasWrites = 0;
  for (const name of ["setItem", "removeItem", "clear"]) {
    const real = Storage.prototype[name];
    Storage.prototype[name] = function (...args) {
      window.__canvasWrites += 1;
      return real.apply(this, args);
    };
  }
};
const writesOf = (page) => page.evaluate(() => window.__canvasWrites ?? 0).catch(() => 0);

/**
 * A one-page app is photographed while it is explored: the moment a tab stands on a state it has not kept before, it takes that
 * state's picture with the capture's own shutter (`shootFrame` in shoot.mjs), so the capture adopts the picture and visits nothing
 * again (`readHandOver`). The page has already held still for the explorer's reads, so the shutter's waits are short ones: a settle
 * of 100 ms after the window grows to the page, 50 ms before the shutter, 120 ms between the two shots that must come out
 * identical. `--no-pictures` explores without taking any.
 */
const PICTURE_SCALE = settings.pictureScale ?? 1;
const QUICK_SHOT = { quietMs: 100, pauseMs: 50, gapMs: 120, claimMs: 300, probe: true };
/** How long one picture may take in the explorer: past it, the capture takes that frame. */
const PHOTO_LIMIT_MS = 20_000;
/** A retake with the capture's own waits: the capture's claim budget, with room for the rest of its shutter. */
const RETAKE_LIMIT_MS = 45_000;
/** A proving aid: every one-pass picture's first try is refused, so each is taken again on the spot (`CANVAS_EXPLORE_RETAKE_ALL`). */
const RETAKE_ALL = process.env.CANVAS_EXPLORE_RETAKE_ALL === "1";
/** A debugging aid: the decisions on every press whose result shows these words are printed (`CANVAS_EXPLORE_TRACE`). */
const TRACE = process.env.CANVAS_EXPLORE_TRACE || null;
/** A measuring aid: every kept state's own lines (its open surface's, else the page's), written to this file at the end (`CANVAS_EXPLORE_LINES`). */
const LINES_FILE = process.env.CANVAS_EXPLORE_LINES || null;
const LINES = new Map();
/** A measuring aid: every press of a one-page app and what became of it, written to this file at the end (`CANVAS_EXPLORE_DECISIONS`). */
const DECISIONS_FILE = process.env.CANVAS_EXPLORE_DECISIONS || null;
const DECISIONS = [];
const RUN_AT = Date.now();
const decided = (state, control, what, to = null) => {
  if (DECISIONS_FILE) DECISIONS.push(`${((Date.now() - RUN_AT) / 1000).toFixed(1)}\t${state.id}\t${control.kind} ${control.role} ${control.name}\t${what}${to ? `\t${to}` : ""}`);
};
/** The shutter's phases, summed over every picture, for the time line (`photo:<phase>`). */
const shotLap = () => {
  let at = Date.now();
  return (name) => {
    const now = Date.now();
    PHASES.set(`photo:${name}`, (PHASES.get(`photo:${name}`) ?? 0) + now - at);
    at = now;
  };
};
/**
 * One pass (`--one-pass`, chosen by snap for a web run): an app of several pages is photographed while it is explored too, where a
 * tab stands on a state reached by a fresh load and that state's own presses. Only the pictures are added: what is explored, how it
 * is listed, which states are kept and where their arrows start stay exactly as without pictures (`PICTURE_LED` is the one-page
 * app's way, where the pictures also decide those).
 */
const ONE_PASS = argv.includes("--one-pass");
const PHOTOGRAPH = (WHOLE_APP || ONE_PASS) && !argv.includes("--no-pictures");
const PICTURE_LED = PHOTOGRAPH && WHOLE_APP;
/** What each picture records it draws, read as the capture reads it. */
const PARTS = PHOTOGRAPH ? await pictureParts({ root: ROOT, canvasDir: CANVAS_DIR, settings, say: (line) => console.log(line) }) : null;

/**
 * Where the run's time goes, by phase, summed over every tab (they run side by side, so the sum can pass the wall time):
 * `load` a page loaded and settled, `path` a state reached again by the explorer's own presses, `replay` by its steps, `again` a
 * state the two quick reaches missed, reached once more by its steps and watched until it holds still, `press` a control pressed and settled,
 * `read` a state read, `wait` a new state watched until it holds still, `back` the way back to the state a try started from.
 * Printed with the summary.
 */
const PHASES = new Map();
const COUNTS = new Map();
const timed = async (name, run, slowWhat = null) => {
  const at = Date.now();
  try {
    return await run();
  } finally {
    if (DECISIONS_FILE && Date.now() - at > 1500) DECISIONS.push(`${((Date.now() - RUN_AT) / 1000).toFixed(1)}\tslow\t${name}\t${Date.now() - at}ms\t${slowWhat ?? ""}`);
    PHASES.set(name, (PHASES.get(name) ?? 0) + Date.now() - at);
    COUNTS.set(name, (COUNTS.get(name) ?? 0) + 1);
  }
};
/** The way back to a state pressed in place, from a state on the way to it, instead of a fresh load (`goBack`). */
let backInPlace = 0;

/**
 * The time the rest of the run will take, projected from what it has measured, said once as soon as the first measurements exist
 * (`triedOne`) and again in the watch's "still working" line. A try is one press in the page's order with the load that reaches
 * its state. `armed` is when exploring started, `firstAt` when the first try was decided, `tries` how many were, `starts` how long
 * each page took from its start to its first try (its first load and listing), `finished` the tries of each page finished, and
 * `toGo` counts the pages found and not yet started (set where the pages are queued).
 */
const COST = { armed: 0, firstAt: 0, tries: 0, said: false, starts: [], finished: [], toGo: () => 0 };
/**
 * The projection from a run's measurements, or null before they exist: until 30 seconds have passed, a page load and a press have
 * been timed, and two tries were decided after the first, there is nothing measured to project from. `m`: `sinceMs` since
 * exploring started; `windowMs` and `windowTries`, the wall time and the tries decided since the first try was, so the wall time
 * one try takes with the tabs side by side leaves the first load and listing out; `phases` and `counts`, tab time and counts by
 * phase summed over the tabs (`PHASES`, `COUNTS`); `open`, the pages being explored (`{ shown, tried, left }`); `finished`, the
 * tries each finished page took; `starts`, each page's first load and listing; `toGo`, the pages found and not yet started.
 * The rest is the tries left on the open pages, then each page to go at a page's start and a finished page's tries (else what the
 * open pages come to so far). Past ten minutes it names the part that costs most. Returns `{ restMs, most, line, short }`.
 */
function projectRest(m) {
  const ms = (name) => m.phases[name] ?? 0;
  const count = (name) => m.counts[name] ?? 0;
  if (m.sinceMs < 30_000 || m.windowTries < 2 || m.windowMs <= 0 || count("load") < 1 || count("press") < 1) return null;
  const mean = (list) => (list.length > 0 ? list.reduce((sum, one) => sum + one, 0) / list.length : 0);
  const perTry = m.windowMs / m.windowTries;
  const perLoad = ms("load") / count("load");
  const work = ["path", "replay", "press", "settle", "timers", "data", "read", "wait", "back", "quiet", "photo"].reduce((sum, name) => sum + ms(name), 0);
  const perPress = work / count("press");
  const left = m.open.reduce((sum, one) => sum + one.left, 0);
  const perPage = mean(m.finished.length > 0 ? m.finished : m.open.map((one) => one.tried + one.left));
  const startMs = mean(m.starts);
  const pageMs = startMs + perPage * perTry;
  const restMs = left * perTry + m.toGo * pageMs;
  const secs = (one) => `${(one / 1000).toFixed(1)}s`;
  const where = [
    m.open.length > 0 ? `${Math.round(left)} press(es) left on ${m.open.map((one) => one.shown).join(", ")}` : "",
    m.toGo > 0 ? `${m.toGo} page(s) found and still to go at about ${spoken(pageMs)} each (its first load and listing ${secs(startMs)}, then about ${Math.round(perPage)} press(es))` : "",
  ]
    .filter(Boolean)
    .join(", then ");
  let most = null;
  if (restMs > 10 * 60_000) {
    const part = [
      ["load", ms("load")],
      ["turn", ms("turn")],
      ["press", work],
    ].sort((a, b) => b[1] - a[1])[0][0];
    most =
      part === "load"
        ? `most of it is slow page loads: each takes ${secs(perLoad)}, and every press starts from a fresh load, about ${Math.round(perPage)} a page`
        : part === "turn"
          ? `most of it is tabs waiting their turn: presses are decided in a fixed order, so a tab whose press came back waits for the presses before it, ${secs(ms("turn") / Math.max(1, count("turn")))} a wait on average`
          : `most of it is the many presses a page: about ${Math.round(perPage)} a page, each ${secs(perPress)} on top of its load`;
  }
  const short = `about ${spoken(restMs)} left by what was measured${where ? ` (${where})` : ""}${most ? `; ${most}` : ""}`;
  return {
    restMs,
    most,
    short,
    line: `explore: measured over the first ${spoken(m.sinceMs)}: a page load takes ${secs(perLoad)}, a press ${secs(perPress)} on top of its load, and with the tabs side by side a press is decided every ${secs(perTry)}; ${short}`,
  };
}
/** The projection from the run as it stands, or null (`projectRest`). */
const projectNow = () => {
  if (!COST.armed || COST.tries < 3) return null;
  const now = Date.now();
  return projectRest({
    sinceMs: now - COST.armed,
    windowMs: now - COST.firstAt,
    windowTries: COST.tries - 1,
    phases: Object.fromEntries(PHASES),
    counts: Object.fromEntries(COUNTS),
    open: [...beingExplored].filter((job) => job.tries).map((job) => ({ shown: job.shown, ...job.tries() })),
    finished: COST.finished,
    starts: COST.starts,
    toGo: COST.toGo(),
  });
};
/** One try decided: the first projection is said as soon as there is one. */
const triedOne = () => {
  COST.tries += 1;
  if (COST.tries === 1) COST.firstAt = Date.now();
  if (COST.said || !COST.armed || Date.now() - COST.armed < 30_000) return;
  const out = projectNow();
  if (!out) return;
  COST.said = true;
  console.log(out.line);
};

/**
 * What the capture plants in every frame's browser, from the settings, read the same way (tool/runtime-bundle.mjs in the
 * capture): `storage` (`local` and `session`, a value or a file's text), planted before the app's scripts on every load so each
 * state starts from the seed; `clock`, Playwright's clock installed at that moment (the page's timers still run); a phone or
 * tablet by touch (`devices.<device>.touch`) as that device's browser: a touch screen, its viewport rules and its user agent.
 */
const SEED = (() => {
  const seed = frameStorage({}, settings, ROOT);
  return seed && Object.keys(seed.local).length + Object.keys(seed.session).length > 0 ? seed : null;
})();
const PLANT = (seed) => {
  try {
    for (const [key, value] of Object.entries(seed.local)) localStorage.setItem(key, value);
    for (const [key, value] of Object.entries(seed.session)) sessionStorage.setItem(key, value);
  } catch {
    /* A page without storage keeps none. */
  }
};
/** The clock as the capture reads it (`frameClock`, `parseClock`): a day alone is its midnight, anything else as JavaScript reads the time. */
const CLOCK = (() => {
  const text = frameClock({}, settings);
  if (typeof text !== "string") return null;
  const at = parseClock(text);
  return Number.isNaN(at) ? null : at;
})();

/**
 * A one-page app's look, beyond its words, read from the visible elements of the open surface (the top dialog, else the page): each
 * element by tag, classes and the states a control shows (pressed, checked, selected, expanded, disabled, a field filled or empty).
 * Returned twice, as letters only (so `wordsOf`, which folds numbers, keeps two apart):
 * - `look`, the elements counted, kept with the state as a line that starts with `PICKED` (never claimed): two states with the
 *   same words and another look (a check mark moved, a list opened, a dot filled) are two states;
 * - `structure`, which kinds of element are there at all, counts left out, a list's items by themselves alone and notices passing
 *   over the page left out too: what a person sees apart from the data. Two states of one structure differ by their data alone (another record in the same sheet, a longer
 *   list); one that shows an element the other lacks (a note filled in, an error, a date row) has a look of its own.
 * Self-contained.
 */
const LOOK_OF_SURFACE = () => {
  const shown = (el) => {
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0;
  };
  const top = [...document.querySelectorAll("[role=dialog],[role=alertdialog],[aria-modal=true]")].filter((one) => {
    const box = one.getBoundingClientRect();
    return box.width > 4 && box.height > 4 && getComputedStyle(one).visibility !== "hidden";
  }).at(-1) ?? document.body;
  const NOTICE = "[role=status],[role=alert],[aria-live]:not([aria-live=off]),[data-sonner-toast],[data-sonner-toaster]";
  const FILLABLE = new Set(["text", "search", "email", "number", "tel", "url", "password", "date", "time", "datetime-local", "month", "week", ""]);
  const counts = new Map();
  const kinds = new Set();
  /* The items of a list (three or more siblings alike: a history's rows, a keypad's keys, a picker's pictures) are its data: in the
     structure each counts as itself, never by what it holds, so a list with a row of another kind is the same structure. */
  const sign = (el) => `${el.tagName}.${[...el.classList].sort().join(".")}`;
  const items = new Set();
  for (const el of [top, ...top.querySelectorAll("*")]) {
    if (el.children.length < 3) continue;
    const alike = new Map();
    for (const child of el.children) alike.set(sign(child), [...(alike.get(sign(child)) ?? []), child]);
    for (const group of alike.values()) if (group.length >= 3) for (const child of group) items.add(child);
  }
  const insideItem = (el) => {
    for (let at = el.parentElement; at && at !== top; at = at.parentElement) if (items.has(at)) return true;
    return false;
  };
  let n = 0;
  for (const el of top.querySelectorAll("*")) {
    if (n++ > 4000) break;
    if (!shown(el)) continue;
    const flags = ["aria-pressed", "aria-checked", "aria-selected", "aria-expanded", "aria-disabled"].map((name) => (el.getAttribute(name) === "true" ? name[5] : "")).join("");
    const field = el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && FILLABLE.has(el.type ?? ""));
    const state = `${el.disabled ? ":d" : ""}${field && el.value !== "" ? ":v" : ""}${el.tagName === "INPUT" && el.checked ? ":c" : ""}`;
    const one = `${el.tagName}.${[...el.classList].sort().join(".")}${flags ? `:${flags}` : ""}${state}`;
    counts.set(one, (counts.get(one) ?? 0) + 1);
    if (!(top === document.body && el.closest(NOTICE)) && !insideItem(el)) kinds.add(one);
  }
  const letters = (text) => {
    let hash = 2166136261;
    for (let i = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619) >>> 0;
    return hash.toString(26).replace(/[0-9]/g, (d) => "qrstuvwxyz"[Number(d)]);
  };
  /* The top surface's title, as `SURFACE_TITLE` reads it: a press that puts up another title opened another sheet in its place. */
  const labelled = top === document.body ? null : top.getAttribute("aria-labelledby");
  const title = top === document.body ? null : ((labelled && document.getElementById(labelled)?.innerText) || top.getAttribute("aria-label") || top.querySelector("h1,h2,h3,[role=heading]")?.innerText || String(top.innerText ?? "").trim().split("\n")[0] || "").replace(/\s+/g, " ").trim().slice(0, 48);
  return { look: letters([...counts].sort().map(([one, count]) => `${one}*${count}`).join("|")), structure: letters([...kinds].sort().join("|")), kinds: [...kinds].map(letters).sort(), title };
};

/**
 * A one-page app's destructive controls: one that opens a confirmation is pressed, the confirmation itself never is, except one
 * that erases everything, once in a run, since it leads to the app's first run. A control named Undo acts at once, so never.
 */
const DESTRUCTIVE = /^(erase|delete|remove|discard|wipe|reset|clear all|destroy|undo)\b/i;
const WHOLE_RESET = /\b(everything|all data|start over|whole app)\b/i;
let resetPressed = false;

/**
 * Under a hash router a page is named by its path and its `#/` route (`/#/settings`), so each route is a page of its own; `#/`
 * alone, and a hash that is no route, leave the path's own page. Every other router keeps the path, as today.
 */
const HASH_ROUTES = STACK?.router === "hash";
const addressOf = (url) => (HASH_ROUTES && /^#!?\/./.test(url.hash) ? `${url.pathname}${url.hash}` : url.pathname);

/** The dev overlays never pressed: Next's portal always, and the stack's own (Vite's error overlay, webpack's client overlay). */
const OVERLAYS = ["nextjs-portal", ...(OTHER_STACK ? (STACK.devOverlays ?? []) : [])].join(", ");
/**
 * Requests that are the dev server's own, never the page's data: Next's files always, and for another stack its dev server's
 * files (Vite's `/@vite/`, `/@fs/`, `/@id/`, `/node_modules/.vite/`) and its hot-reload sockets (`stack.hmrSockets`, matched on
 * the path and query). A pattern the settings wrote that does not parse is left out.
 */
const NEXT_DEV_FILES = /\/_next\/|__nextjs|hot-update|\/design-canvas/;
const STACK_DEV_FILES = OTHER_STACK
  ? [
      ...(STACK.bundler === "vite" ? [/^\/(?:@vite|@fs|@id)\/|\/node_modules\/\.vite\//] : []),
      ...(STACK.hmrSockets ?? []).flatMap((one) => {
        try {
          return [one instanceof RegExp ? one : new RegExp(one)];
        } catch {
          return [];
        }
      }),
    ]
  : [];
/**
 * A control as the state before it is compared by: its selector, and in a one-page app its name too, since one sheet showing its
 * next level puts new controls where the last level's were. A press handler of the surface itself (a story that turns on a tap)
 * is offered on every card.
 */
const controlKey = (one) => (WHOLE_APP ? `${one.kind} ${one.css} ${one.name}` : `${one.kind} ${one.css}`);
const devFile = (url) => NEXT_DEV_FILES.test(url.pathname) || STACK_DEV_FILES.some((one) => one.test(`${url.pathname}${url.search}`));

/**
 * The first-visit and promotion overlays the project declared (`design-canvas/dismiss.json`), handled as the capture and the
 * check handle them: seeds planted before the app's scripts, clicks after every load and every replay. Without them an overlay
 * the capture never shows is explored as the page's states.
 */
const DISMISSALS = loadDismissals(CANVAS_DIR, slug, "explore");
const dismissedCount = new Map();
/* An app-wide notice (an update banner, a cookie bar) found on the first pages before exploring is dismissed as a declared one is,
   and written to dismiss.json for the capture; each page's first load is read for the run's closing lines (dismiss-notices.mjs). */
const NOTICES = noticeWatch({ canvasDir: CANVAS_DIR, dismissals: DISMISSALS, claims: () => declaredClaims(CANVAS_DIR) });
/** Click the declared overlays showing now; returns how many were. */
const dismissNow = async (page) => {
  if (DISMISSALS.clicks.length === 0) return 0;
  const fired = await clickDismissals(page, DISMISSALS.clicks);
  for (const name of fired) dismissedCount.set(name, (dismissedCount.get(name) ?? 0) + 1);
  return fired.length;
};

/**
 * Every declared canvas's device sizes and addresses (`devicePlan` in explore-pages.mjs decides from them). The capture lays a
 * tablet or phone screen out at the size its canvas declares, so the size explored is that one.
 */
async function declaredCanvases() {
  try {
    const { loadDeclarations, slugsOf } = await import("./declarations.mjs");
    const loaded = await loadDeclarations(CANVAS_DIR);
    return slugsOf(loaded).map((one) => {
      const declaration = loaded.registry ? loaded.registry[one] : loaded.bare;
      const screens = [...(declaration?.flows ?? []), ...(declaration?.explorations ?? [])].flatMap((group) => group.screens ?? []);
      return { slug: one, devices: declaration?.devices ?? {}, routes: screens.map((screen) => screen.route) };
    });
  } catch {
    /* No declaration yet, or one that does not load: no canvas asks for a tablet or a phone. */
    return [];
  }
}
const CANVASES_DECLARED = OTHER_DEVICES.every((one) => argv.includes(`--no-${one}`)) ? [] : await declaredCanvases();
/**
 * Each device beside the desktop: its plan (`{ viewport, all, templates }`), or null when the run leaves it out. A phone-only app
 * has the phone, for every page, and no tablet.
 */
const PLANS = PHONE_ONLY
  ? { tablet: null, phone: devicePlan({ device: "phone", flag: deviceFlag(argv, "phone") ?? true, slug, canvases: CANVASES_DECLARED }) }
  : devicePlans(argv, { slug, canvases: CANVASES_DECLARED });
/** The devices beside the desktop a page is explored at, in the canvas's order. */
const devicesFor = (route) => OTHER_DEVICES.filter((one) => PLANS[one] && (PLANS[one].all || PLANS[one].templates.has(templateOf(route))));

/* ------------------------------------------------------------------ in the page */

/**
 * What can be pressed on the open surface (the top dialog or menu when one is open, else the page), as
 * `{ kind, css, name, role, href }`. Self-contained: it runs in the page. A selector is built per control (its id, its test id,
 * or its position under the nearest one), so a step finds exactly that control again.
 */
const CONTROLS_IN_SURFACE = ({ overlays = "nextjs-portal", wholeApp = false } = {}) => {
  /* The dev overlays never pressed, as one selector; one that does not parse leaves Next's alone. */
  const devOverlay = (() => {
    try {
      document.querySelector(overlays);
      return overlays;
    } catch {
      return "nextjs-portal";
    }
  })();
  /* A dialog bounds what can be pressed only when it is modal: it says so, or the page outside it is hidden or inert. A panel
     that opens beside the page (a side sheet, a tool panel) leaves the page in play. */
  const modal = (el) => {
    if (el.getAttribute("role") !== "dialog" || el.getAttribute("aria-modal") === "true") return true;
    return [...document.body.children].some((one) => !one.contains(el) && (one.getAttribute("aria-hidden") === "true" || one.hasAttribute("inert") || one.hasAttribute("data-aria-hidden")));
  };
  const SURFACES = "[role=dialog],[role=alertdialog],[role=menu],[role=listbox],[aria-modal=true]";
  const open = [...document.querySelectorAll(SURFACES)].filter((one) => {
    const box = one.getBoundingClientRect();
    return box.width > 4 && box.height > 4 && getComputedStyle(one).visibility !== "hidden" && modal(one);
  });
  /* The surface is what is in front: a dialog with no aria-modal of its own drawn over the modal one (an editor opened from a
     viewer), or filling the window over the page, bounds the presses in its place. */
  const inFront = (current) => {
    const box = current?.getBoundingClientRect();
    const hit = box ? document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) : document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
    const over = hit?.closest(SURFACES);
    if (!over || over === current || over.contains(current) || current?.contains(over)) return current;
    const own = over.getBoundingClientRect();
    if (getComputedStyle(over).visibility === "hidden" || own.width <= 4 || own.height <= 4) return current;
    return current || (own.width >= window.innerWidth * 0.9 && own.height >= window.innerHeight * 0.9) ? over : current;
  };
  const scope = inFront(open.at(-1) ?? null) ?? document.body;
  const esc = (value) => (window.CSS?.escape ? CSS.escape(value) : value.replace(/[^\w-]/g, (c) => `\\${c}`));
  const unique = (selector) => {
    try {
      return document.querySelectorAll(selector).length === 1;
    } catch {
      return false;
    }
  };
  /* An id a library generated on this load (React's useId, Radix, Base UI, Headless UI) is different on the next one. */
  const steadyId = (id) => Boolean(id) && !/(^|[-_:])r[_:]?[0-9a-z]{1,4}[_:]?$|^:r|^radix-|^base-ui-|^headlessui-|^react-aria|^mui-|\d{4,}|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-/.test(id);
  const cssOf = (el) => {
    if (steadyId(el.id) && unique(`#${esc(el.id)}`)) return `#${esc(el.id)}`;
    for (const attr of ["data-testid", "data-test", "data-cy", "aria-label", "name"]) {
      const value = el.getAttribute(attr);
      if (value) {
        const selector = `${el.tagName.toLowerCase()}[${attr}="${value.replace(/"/g, '\\"')}"]`;
        if (unique(selector)) return selector;
      }
    }
    return pathOf(el);
  };
  /* Inside an open menu or dialog the path starts at it: the overlay containers it sits in are numbered by the order they
     mounted, which changes between loads. */
  const surfaceRole = scope === document.body ? null : scope.getAttribute("role");
  const anchor = surfaceRole && unique(`[role="${surfaceRole}"]`) ? `[role="${surfaceRole}"]` : scope.getAttribute("aria-modal") === "true" && unique('[aria-modal="true"]') ? '[aria-modal="true"]' : null;
  /* The control's place: tags numbered among their siblings, from the open surface, the nearest steady id, or the body. */
  const pathOf = (el) => {
    const parts = [];
    for (let at = el; at && at !== document.body && !(anchor && at === scope); at = at.parentElement) {
      if (at !== el && steadyId(at.id) && unique(`#${esc(at.id)}`)) {
        parts.unshift(`#${esc(at.id)}`);
        break;
      }
      const tag = at.tagName.toLowerCase();
      const same = [...(at.parentElement?.children ?? [])].filter((one) => one.tagName === at.tagName);
      parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(at) + 1})` : tag);
    }
    const selector = parts[0]?.startsWith("#") ? parts.join(" > ") : `${anchor ?? "body"} > ${parts.join(" > ")}`;
    return unique(selector) ? selector : null;
  };
  /* Words with a number in them (a count, an amount, a date, a time) are data the next load may show changed. */
  const live = (value) => /\d/.test(value);
  /*
   * What a recorded step can find the control by on a later load, where its words or its place may differ (`stepFor` picks and
   * proves one): `attr`, an attribute that names it alone and holds no data (a test id, an id, a label without a number); `within`,
   * the dialog, menu or panel it sits in, by a selector that names that one surface; `base`, its tag and the role it states; and
   * `path`, its place, when its selector (`cssOf`) is an attribute that holds data.
   */
  const steadyOf = (el, css) => {
    const tag = el.tagName.toLowerCase();
    let attr = null;
    if (steadyId(el.id) && unique(`#${esc(el.id)}`)) attr = `#${esc(el.id)}`;
    for (const name of ["data-testid", "data-test", "data-cy", "aria-label", "name", "title", "placeholder"]) {
      if (attr) break;
      const value = el.getAttribute(name);
      if (!value || (name.startsWith("data-") ? !steadyId(value) || /\d{3,}/.test(value) : live(value))) continue;
      const selector = `${tag}[${name}="${value.replace(/["\\]/g, (c) => `\\${c}`)}"]`;
      if (unique(selector)) attr = selector;
    }
    const box = el.closest("[role=dialog],[role=alertdialog],[role=menu],[role=listbox],[aria-modal=true]");
    let within = null;
    if (box) {
      const role = box.getAttribute("role");
      const label = box.getAttribute("aria-label");
      within =
        [
          steadyId(box.id) ? `#${esc(box.id)}` : null,
          role ? `[role="${role}"]` : null,
          role && label && !live(label) ? `[role="${role}"][aria-label="${label.replace(/["\\]/g, (c) => `\\${c}`)}"]` : null,
          box.getAttribute("aria-modal") === "true" ? '[aria-modal="true"]' : null,
        ].find((one) => one && unique(one) && document.querySelector(one) === box) ?? null;
    }
    const ownRole = el.getAttribute("role");
    const dataInCss = /\[[\w-]+="[^"]*\d[^"]*"\]/.test(css) && !css.includes(" > ");
    return { attr, within, base: `${tag}${ownRole ? `[role="${ownRole.replace(/["\\]/g, "")}"]` : ""}`, ...(dataInCss ? { path: pathOf(el) } : {}) };
  };
  const shown = (el) => {
    const box = el.getBoundingClientRect();
    if (box.width < 4 || box.height < 4) return false;
    if (!wholeApp && (box.bottom < 0 || box.top > window.innerHeight * 3)) return false;
    const style = getComputedStyle(el);
    return style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity) > 0.05;
  };
  const wholeNameOf = (el) =>
    (el.getAttribute("aria-label") || el.innerText || el.getAttribute("title") || el.getAttribute("placeholder") || el.value || "")
      .replace(/\s+/g, " ")
      .trim();
  const nameOf = (el) => wholeNameOf(el).slice(0, 60);
  /* What the frame's picture shows: the whole page when the page itself scrolls (the capture shoots it whole), else one window.
     A control the picture cannot show is not pressed, since the arrow from it would start at nothing. */
  const pageScrolls = document.documentElement.scrollHeight > window.innerHeight + 10;
  /* In a one-page app every control of the surface is pressed, the ones out of view too: a control the window or a box that
     scrolls inside the surface hides (`below`) is brought into view by a scroll step first, so the capture can show it. */
  const outOfView = (el) => {
    const box = el.getBoundingClientRect();
    if (box.top >= window.innerHeight || box.bottom <= 0) return !(scope === document.body && pageScrolls && !el.closest("[role=dialog],[aria-modal=true]"));
    for (let at = el.parentElement; at && at !== document.documentElement; at = at.parentElement) {
      const style = getComputedStyle(at);
      if (!/(auto|scroll)/.test(style.overflowY) || at.scrollHeight <= at.clientHeight) continue;
      const room = at.getBoundingClientRect();
      if (box.top >= room.bottom || box.bottom <= room.top) return true;
    }
    return false;
  };
  const inPicture = (el) => {
    if (wholeApp) return true;
    const box = el.getBoundingClientRect();
    if (box.bottom <= 0) return false;
    if (box.top < window.innerHeight) return true;
    return scope === document.body && pageScrolls && !el.closest("[role=dialog],[aria-modal=true]");
  };
  /* A row's own look: its tag and classes and the classes inside it, so rows of one list that look different are told apart. */
  const lookOf = (el) => `${el.tagName}.${[...el.classList].sort().join(".")}|${[...new Set([...el.querySelectorAll("*")].map((one) => `${one.tagName}.${[...one.classList].sort().join(".")}`))].sort().join(",")}`;
  /* The boxes a control sits in, by their tags and classes up to the open surface: the items of one list share it, even where each
     has a selector of its own (a label, an id). */
  const groupOf = (el) => {
    const parts = [];
    for (let at = el.parentElement; at && at !== scope && at !== document.body; at = at.parentElement) parts.push(`${at.tagName}.${[...at.classList].sort().join(".")}`);
    return parts.join("<");
  };
  const out = [];
  const seen = new Set();
  const PRESSABLE =
    'button, [role=button], [role=tab], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=switch], [role=checkbox], [role=radio], [role=combobox], [role=option], summary, [aria-haspopup], input[type=checkbox], input[type=radio], select, a[href]';
  for (const el of scope.querySelectorAll(PRESSABLE)) {
    if (!shown(el) || !inPicture(el) || el.closest("[disabled],[aria-disabled=true],[inert]") || el.matches(":disabled")) continue;
    if (el.closest(devOverlay)) continue;
    const css = cssOf(el);
    if (!css || seen.has(css)) continue;
    seen.add(css);
    const role = el.getAttribute("role") || (el.tagName === "A" ? "link" : el.tagName === "SELECT" ? "combobox" : el.tagName === "SUMMARY" ? "button" : el.type === "checkbox" ? "checkbox" : el.type === "radio" ? "radio" : "button");
    const href = el.tagName === "A" ? el.getAttribute("href") : null;
    const name = nameOf(el);
    /* Outside the page's main area: the app's frame (navigation, account menu, theme), the same on every page. */
    const frame = scope === document.body && Boolean(document.querySelector("main")) && !el.closest("main");
    /* A menu item that opens a submenu opens it under the pointer: a hover, which the capture also keeps the pointer for. */
    const submenu = role === "menuitem" && el.hasAttribute("aria-haspopup");
    /* A name cut short is found by its whole one (`wholeName`), as the capture's step names it. */
    const wholeName = wholeNameOf(el);
    const steady = steadyOf(el, css);
    out.push({ kind: submenu ? "hover" : "click", css, name, role, href, frame, steady, ...(wholeName.length > name.length && wholeName.length <= 200 ? { wholeName } : {}), ...(wholeApp ? { look: lookOf(el), group: groupOf(el), below: outOfView(el) } : {}) });
    if (submenu) continue;
    /* A control with no words of its own usually explains itself in a tooltip: its hover is a state too. */
    if (!href && (el.getAttribute("title") || el.getAttribute("aria-describedby") || (!el.innerText.trim() && el.getAttribute("aria-label"))))
      out.push({ kind: "hover", css, name, role, href: null, frame, steady });
  }
  /* A box an app made pressable without saying so (a div with a click handler): the outermost element with a pointer cursor
     and words of its own, inside no control already listed. */
  const pointer = (el) => getComputedStyle(el).cursor === "pointer";
  let extra = 0;
  for (const el of scope.querySelectorAll("div, span, li, label, img, svg")) {
    if (extra >= 30) break;
    if (!pointer(el) || (el.parentElement && pointer(el.parentElement)) || el.closest(PRESSABLE) || !shown(el) || !inPicture(el)) continue;
    if (el.closest(`[disabled],[aria-disabled=true],[inert],${devOverlay}`)) continue;
    /* No words of its own (an icon, a shutter): named by its test id or title, else as the icon it draws. */
    const testId = el.getAttribute("data-testid") ?? el.querySelector("[data-testid]")?.getAttribute("data-testid");
    const name = nameOf(el) || el.getAttribute("title") || (testId ? testId.replace(/[-_]+/g, " ").replace(/\b(trigger|button|btn)\b/gi, "").trim() : "") || (el.querySelector("svg") || el.tagName === "svg" ? "Icon" : "");
    if (!name || name.length > 40) continue;
    const css = cssOf(el);
    if (!css || seen.has(css)) continue;
    seen.add(css);
    extra += 1;
    out.push({ kind: "click", css, name, role: "button", href: null, frame: scope === document.body && Boolean(document.querySelector("main")) && !el.closest("main"), steady: steadyOf(el, css) });
  }
  /* In a one-page app, an element with a press handler of its own that nothing above named (a story that turns on a tap), the open
     surface itself included: pressed at its middle, as a tap. */
  if (wholeApp)
    for (const el of [scope, ...scope.querySelectorAll("div, section, span, li, img, svg, canvas")]) {
      if (!(el.onclick || el.onpointerup || el.onpointerdown || el.onmouseup || el.ontouchend) || el.closest(PRESSABLE) || !shown(el) || el === document.body) continue;
      if (el.closest(`[disabled],[aria-disabled=true],[inert],${devOverlay}`)) continue;
      const css = cssOf(el) ?? (el.id ? `#${esc(el.id)}` : null);
      if (!css || seen.has(css)) continue;
      seen.add(css);
      const name = el.getAttribute("aria-label") || (el === scope ? "" : nameOf(el)) || "Tap";
      out.push({ kind: "click", css, name: name.slice(0, 40), role: el.getAttribute("role") || "button", href: null, frame: false, look: lookOf(el), group: groupOf(el), handler: true, steady: steadyOf(el, css) });
    }
  for (const el of scope.querySelectorAll('input[type=search], input[placeholder*="earch" i], input[aria-label*="earch" i]')) {
    if (!shown(el) || el.matches(":disabled")) continue;
    const css = cssOf(el);
    if (css && !seen.has(`fill ${css}`)) {
      seen.add(`fill ${css}`);
      out.push({ kind: "fill", css, name: nameOf(el) || "Search", role: "searchbox", href: null, steady: steadyOf(el, css) });
    }
  }
  return out;
};

/** The open menus, dialogs, lists and tooltips, and the top one's words. Self-contained. */
const OPEN_SURFACE = () => {
  /* A dialog bounds what can be pressed only when it is modal: it says so, or the page outside it is hidden or inert. A panel
     that opens beside the page (a side sheet, a tool panel) leaves the page in play. */
  const modal = (el) => {
    if (el.getAttribute("role") !== "dialog" || el.getAttribute("aria-modal") === "true") return true;
    return [...document.body.children].some((one) => !one.contains(el) && (one.getAttribute("aria-hidden") === "true" || one.hasAttribute("inert") || one.hasAttribute("data-aria-hidden")));
  };
  const SURFACES = "[role=dialog],[role=alertdialog],[aria-modal=true],[role=menu],[role=listbox],[role=tooltip]";
  const open = [...document.querySelectorAll(SURFACES)].filter((one) => {
    const box = one.getBoundingClientRect();
    return box.width > 4 && box.height > 4 && getComputedStyle(one).visibility !== "hidden" && modal(one);
  });
  /* The surface is what is in front: a dialog with no aria-modal of its own drawn over the modal one (an editor opened from a
     viewer), or filling the window over the page, bounds the presses in its place. */
  const inFront = (current) => {
    const box = current?.getBoundingClientRect();
    const hit = box ? document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) : document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
    const over = hit?.closest(SURFACES);
    if (!over || over === current || over.contains(current) || current?.contains(over)) return current;
    const own = over.getBoundingClientRect();
    if (getComputedStyle(over).visibility === "hidden" || own.width <= 4 || own.height <= 4) return current;
    return current || (own.width >= window.innerWidth * 0.9 && own.height >= window.innerHeight * 0.9) ? over : current;
  };
  const top = inFront(open.at(-1) ?? null) ?? undefined;
  if (top && !open.includes(top)) open.push(top);
  /* A panel that opens beside or over the page and leaves it in play (a filter popover, a side sheet): not a surface that bounds
     the presses, but what a press opened all the same. */
  const panels = [...document.querySelectorAll("[role=dialog]")].filter((one) => {
    const box = one.getBoundingClientRect();
    return box.width > 4 && box.height > 4 && getComputedStyle(one).visibility !== "hidden" && !modal(one) && one !== top;
  }).length;
  /* What the top surface is, for the section its state goes in: a dialog, a menu or list, a tooltip. */
  const role = !top ? null : top.matches("[role=menu],[role=listbox]") ? "menu" : top.matches("[role=tooltip]") ? "tooltip" : "dialog";
  return { count: open.length, text: top?.innerText ?? "", role, panels };
};

/**
 * In a one-page app what is picked shows a state too, where no words change (a switch turned on, a day chosen, a tab of a
 * segmented control): the open surface's pressed, checked and selected controls by name, kept as lines that start with `PICKED`.
 * They tell states apart and are never claimed (`claimable`), since the capture reads words only. Self-contained.
 */
/**
 * What floats over the page outside any dialog: an element placed fixed or absolute, under half the window, with words in it (a
 * popover with no role, a menu drawn by hand). With `mark`, the ones showing now are remembered and nothing is returned; without,
 * the words of each one showing now that was not showing when they were remembered. Self-contained.
 */
const FLOATING = (mark) => {
  const area = window.innerWidth * window.innerHeight;
  const found = [];
  for (const el of document.body?.querySelectorAll("*") ?? []) {
    const style = getComputedStyle(el);
    if (style.position !== "fixed" && style.position !== "absolute") continue;
    if (style.visibility === "hidden" || el.closest("[role=dialog],[role=alertdialog],[aria-modal=true]")) continue;
    const box = el.getBoundingClientRect();
    if (box.width < 24 || box.height < 16 || box.width * box.height > area * 0.5) continue;
    if (!String(el.innerText ?? "").trim()) continue;
    found.push(el);
  }
  if (mark) {
    window.__canvasFloating = new WeakSet(found);
    return [];
  }
  const was = window.__canvasFloating ?? new WeakSet();
  return found.filter((el) => !was.has(el)).map((el) => el.innerText);
};

const PICKED = "◉ ";
const claimable = (line) => !line.startsWith(PICKED);
const PICKED_IN_SURFACE = () => {
  const shown = (el) => {
    const box = el.getBoundingClientRect();
    return box.width > 4 && box.height > 4 && getComputedStyle(el).visibility !== "hidden";
  };
  const top = [...document.querySelectorAll("[role=dialog],[role=alertdialog],[aria-modal=true]")].filter(shown).at(-1) ?? document.body;
  return [...top.querySelectorAll('[aria-pressed="true"],[aria-checked="true"],[aria-selected="true"]')]
    .filter(shown)
    .map((el) => (el.getAttribute("aria-label") || el.innerText || "").replace(/\s+/g, " ").trim().slice(0, 40))
    .filter(Boolean);
};

/** The capture's placeholders (`PLACEHOLDERS`), and a progress bar that names no progress. */
const LOADING_MARKS = `${PLACEHOLDERS},[role=progressbar]:not([aria-valuenow])`;

/**
 * What still shows the page loading, or null once it has loaded, as `{ why, empty }`. `empty` is a page with nothing real on it
 * yet: no words, or a line that only says it is loading ("Loading...", "Fetching products…"). The rest is softer, and only
 * checked when `strict`: the document or its fonts not ready, or a placeholder the capture also waits out (a skeleton,
 * `aria-busy`, a pulse, a progress bar) at least 24px on one side, so a pulsing status dot is no placeholder. Self-contained.
 */
const STILL_LOADING = ({ selector, strict, baseline = null }) => {
  const text = document.body?.innerText ?? "";
  if (!text.trim()) return { why: "it shows no words", empty: true };
  const lines = text
    .split("\n")
    .map((one) => one.replace(/\s+/g, " ").trim())
    .filter((one) => /^(loading|fetching|please wait)\b[^.!?]{0,40}(\.{2,3}|…)$|^loading$/i.test(one));
  /* After a press, only what the press brought counts: a placeholder or a loading line already there before it is the page's. */
  const line = lines.find((one) => !baseline?.lines.includes(one));
  if (line) return { why: `it says "${line}"`, empty: true };
  if (!strict) return null;
  if (document.readyState !== "complete") return { why: "the document is still loading", empty: false };
  if (document.fonts && document.fonts.status !== "loaded") return { why: "its fonts are still loading", empty: false };
  /* A placeholder an open dialog covers is the page under it, not the surface still loading. */
  const covered = (el, box) => {
    const at = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    const over = at && !el.contains(at) ? at.closest("[role=dialog],[role=alertdialog],[aria-modal=true]") : null;
    return Boolean(over && !over.contains(el));
  };
  const placeholder = (el) => {
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return (box.width >= 24 || box.height >= 24) && box.width > 0 && box.height > 0 && style.visibility !== "hidden" && style.display !== "none" && !covered(el, box);
  };
  const marks = [...document.querySelectorAll(selector)].filter(placeholder).length - (baseline?.marks ?? 0);
  return marks > 0 ? { why: `${marks} loading placeholder(s) on screen`, empty: false } : null;
};

/** What already shows loading on a loaded page, before a press: the baseline `STILL_LOADING` measures a press against. */
const LOADING_NOW = (selector) => {
  const lines = (document.body?.innerText ?? "")
    .split("\n")
    .map((one) => one.replace(/\s+/g, " ").trim())
    .filter((one) => /^(loading|fetching|please wait)\b[^.!?]{0,40}(\.{2,3}|…)$|^loading$/i.test(one));
  /* Counted as `STILL_LOADING` counts them: one an open dialog covers is not the surface's. */
  const covered = (el, box) => {
    const at = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    const over = at && !el.contains(at) ? at.closest("[role=dialog],[role=alertdialog],[aria-modal=true]") : null;
    return Boolean(over && !over.contains(el));
  };
  const marks = [...document.querySelectorAll(selector)].filter((el) => {
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return (box.width >= 24 || box.height >= 24) && box.width > 0 && box.height > 0 && style.visibility !== "hidden" && style.display !== "none" && !covered(el, box);
  }).length;
  return { lines, marks };
};

/**
 * Wait until the page has loaded (`STILL_LOADING` says nothing), for at most `ms`. Returns null once loaded, else what still
 * showed it loading when the time ran out.
 */
async function untilLoaded(page, ms, { strict = true, baseline = null } = {}) {
  const args = { selector: LOADING_MARKS, strict, baseline };
  const loaded = await page
    /* A one-page app is loaded again for most tries, from files already in the browser: looked at more often. */
    .waitForFunction(`(${STILL_LOADING.toString()})(${JSON.stringify(args)}) === null`, null, { timeout: ms, polling: WHOLE_APP ? 50 : 250 })
    .then(() => true, () => false);
  return loaded ? null : ((await page.evaluate(STILL_LOADING, args).catch(() => null)) ?? { why: "it did not finish loading", empty: false });
}

/** The page's own name for itself: its first heading, else its title. Self-contained. */
const PAGE_NAME = () => {
  const heading = document.querySelector("main h1, h1, [role=heading][aria-level='1'], main h2, h2");
  /* A title like "Dashboard | Acme" names the page first and the product after. */
  const title = (document.title || "").split(/\s[|\u2013\u2014-]\s/)[0];
  return ((heading?.innerText || title || "").replace(/\s+/g, " ").trim()).slice(0, 48);
};

/**
 * A one-page app's own name, for its canvas: its document title, the product's part of one that names a page too ("Budget | Ledger"),
 * else its first heading. Self-contained.
 */
const APP_NAME = () => {
  const parts = (document.title || "").split(/\s[|\u2013\u2014-]\s/).map((one) => one.replace(/\s+/g, " ").trim()).filter(Boolean);
  const heading = document.querySelector("h1")?.innerText ?? "";
  return (parts.at(-1) || heading.replace(/\s+/g, " ").trim()).slice(0, 48);
};

/**
 * The tab a one-page app shows, by the name its tab bar gives it: the picked tab of a tab list, or the current entry of a navigation,
 * outside any open dialog or menu; the app's frame (outside its main area) before one inside the page. Null when none is picked.
 * Self-contained.
 */
const TAB_NAME = () => {
  const picked = [...document.querySelectorAll("[role=tablist] [role=tab][aria-selected=true], nav [aria-current=page], [role=navigation] [aria-current=page]")].filter(
    (one) => !one.closest("[role=dialog],[role=alertdialog],[aria-modal=true],[role=menu],[role=listbox]"),
  );
  const one = picked.find((el) => !el.closest("main")) ?? picked[0];
  const name = one ? one.getAttribute("aria-label") || one.innerText || one.textContent || "" : "";
  return name.replace(/\s+/g, " ").trim().slice(0, 48) || null;
};

/**
 * The heading of the list or group a pressed control sits under ("Everyday spending" over a category's row, "Goals" over a goal's
 * tile), for the canvas to name the kind of sheet that list's rows open (`page-canvases.mjs`): the closest heading before the
 * control inside one of its boxes, below the page's main area or the open sheet, whose own titles name the page, not a group.
 * Null when there is none. Self-contained.
 */
const GROUP_NAME = (css) => {
  let el = null;
  try {
    el = document.querySelector(css);
  } catch {
    return null;
  }
  for (let at = el?.parentElement; at && at !== document.body; at = at.parentElement) {
    if (at.matches("main,[role=main],[role=dialog],[role=alertdialog],[aria-modal=true]")) return null;
    const before = [...at.querySelectorAll("h1,h2,h3,h4,h5,h6,[role=heading],legend")].filter((one) => !one.contains(el) && one.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
    const text = (before.at(-1)?.innerText ?? "").replace(/\s+/g, " ").trim();
    if (text) return text.slice(0, 48);
  }
  return null;
};

/**
 * Which surface a state shows, for the section it goes in: the top open dialog, menu, list or panel beside the page, by its own
 * title, else its first line. Two states showing one title are versions of one surface. Null when nothing is open.
 * Self-contained.
 */
const SURFACE_TITLE = () => {
  const open = [...document.querySelectorAll("[role=dialog],[role=alertdialog],[aria-modal=true],[role=menu],[role=listbox]")].filter((one) => {
    const box = one.getBoundingClientRect();
    return box.width > 4 && box.height > 4 && getComputedStyle(one).visibility !== "hidden";
  }).at(-1);
  if (!open) return null;
  const labelled = open.getAttribute("aria-labelledby");
  const title = (labelled && document.getElementById(labelled)?.innerText) || open.getAttribute("aria-label") || open.querySelector("h1,h2,h3,[role=heading]")?.innerText || String(open.innerText ?? "").trim().split("\n")[0];
  return title ? title.replace(/\s+/g, " ").trim().slice(0, 48) : null;
};

/** The open surface's own name: a dialog's title or heading, a menu's label. Null when nothing is open. Self-contained. */
const SURFACE_NAME = () => {
  const open = [...document.querySelectorAll('[role=dialog],[role=alertdialog],[aria-modal=true],[role=menu],[role=listbox]')].at(-1);
  if (!open) return null;
  const labelled = open.getAttribute("aria-labelledby");
  const title = (labelled && document.getElementById(labelled)?.innerText) || open.getAttribute("aria-label") || open.querySelector("h1,h2,h3,[role=heading]")?.innerText;
  return title ? title.replace(/\s+/g, " ").trim().slice(0, 48) : null;
};

/**
 * How many places on the page read exactly these words, counted as the capture finds an arrow's origin by its text: the
 * innermost visible elements whose text is exactly it. Self-contained.
 */
const TEXT_PLACES = (text) => {
  const visible = (el) => {
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(el).visibility !== "hidden";
  };
  const all = [...document.querySelectorAll("*")].filter((el) => visible(el) && (el.innerText ?? "").trim() === text && el.children.length < 12);
  return all.filter((el) => !all.some((other) => other !== el && el.contains(other))).length;
};

/* ------------------------------------------------------------------ states */

/** What a state shows, as a set of its short lines: two states with the same lines are the same state. */
const linesOf = (text) =>
  new Set(
    String(text ?? "")
      .split("\n")
      .map((line) => line.replace(/\s+/g, " ").trim())
      .filter((line) => line.length > 0 && line.length <= 120),
  );
/** A line as it reads with its numbers taken out: a different count or date is the same copy. */
const wordsOf = (line) => line.replace(/\d+([.,:]\d+)*/g, "#");
const keyOf = (lines, surfaces) => `${surfaces}|${[...lines].sort().join("\n")}`;
/** A one-page app's state as a person sees it apart from its data: how many surfaces are open and the structure of the top one. */
const structureOf = (read) => `${read.surfaces}|${read.structure ?? ""}`;
/**
 * What a press changed in what a person sees, apart from the data (`structure` in `LOOK_OF_SURFACE`): the surface it opened, closed
 * or put up in another's place (another title), whole; else the kinds of element it brought and took away. Two presses of one control that change the same (a digit typed
 * on two keypads, a picture picker opened from two editors) show the same look with other data; one that brings an element the
 * other did not (an over-budget question, a date row) shows a look of its own.
 */
export function deltaOf(before, after) {
  if (before.surfaces !== after.surfaces || (before.title ?? null) !== (after.title ?? null)) return `open ${structureOf(after)}`;
  const was = new Set(before.kinds ?? []);
  const now = new Set(after.kinds ?? []);
  return `${[...now].filter((one) => !was.has(one)).join(",")}/${[...was].filter((one) => !now.has(one)).join(",")}`;
}
/** A control as a press is compared by: what it is and its words, numbers aside (the same key on two keypads). */
const pressOf = (control) => `${control.kind}|${control.role}|${datesOut(String(control.name ?? ""))}`;
/** Words with their numbers, days and months taken out: a date is data. */
const MONTHS_AND_DAYS = /\b(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sept?(ember)?|oct(ober)?|nov(ember)?|dec(ember)?|mon(day)?|tue(sday)?|wed(nesday)?|thu(rsday)?|fri(day)?|sat(urday)?|sun(day)?)\b/gi;
/** How alike two pages must be (their kinds of element and their lines, numbers out, each shared over all) for a press that closed a
    surface or saved to have left the same page. */
const SAME_PAGE = 0.8;
/** How many of each page's dropped files its last picture was judged with: only a file dropped since then spoils a picture. */
const droppedSeen = new WeakMap();
/** How many of a page's own stylesheets, scripts and fonts (its origin's, never another site's) failed to load so far (`watchLoads`). */
const ownDropped = (page) => {
  const home = (() => {
    try {
      return new URL(page.url()).origin;
    } catch {
      return null;
    }
  })();
  return brokenLoads(page).filter((one) => {
    try {
      return new URL(one.url).origin === home;
    } catch {
      return false;
    }
  }).length;
};
const datesOut = (text) => text.replace(/\d+([.,:]\d+)*/g, "#").replace(MONTHS_AND_DAYS, "~");
/**
 * Whether a state comes before another in the app (`rank`): the places of the presses that reach it, compared one by one, the
 * nearer state first. Twins press what their first one presses, so which twin goes first never depends on the tabs' order.
 */
export function rankBefore(a, b) {
  for (let at = 0; at < Math.min(a.length, b.length); at += 1) if (a[at] !== b[at]) return a[at] < b[at];
  return a.length < b.length;
}

const idPart = (text) =>
  String(text ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32) || "item";
const titled = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

/**
 * Whether a one-page app's state, as the page shows it now, asks for the whole page. One with a dialog, sheet, menu or popover
 * open does not: the capture photographs it one screen tall whatever it asks (`wholePageOf`, by this same open-surface test), so
 * asking would only make the capture note that. A page that cannot be read asks, as every state did before.
 */
const asksWholePage = async (page) => !(await measurePage(page, page.viewportSize()?.height ?? 0))?.surfaceOpen;

/** An arrow's words: a verb, then the control's own name whole (its role when it has none). */
export function edgeLabel(control) {
  const verb = control.kind === "hover" ? "Points" : control.kind === "fill" ? "Searches" : control.role === "tab" ? "Opens" : "Presses";
  const role = { tab: "Tab", link: "Link", checkbox: "Box", switch: "Switch", combobox: "Menu", radio: "Option" }[control.role] ?? "Button";
  const name = titled(control.name);
  return `${verb} ${name || role}`;
}

/**
 * Whether a control's words hold live data: a number in them (a count, an amount, a date, a time) that a later load may show
 * changed. One or two digits alone (a keypad key, a page number) are the control's own name.
 */
const liveName = (name) => /\d/.test(name ?? "") && !/^\d{1,2}$/.test(String(name).trim());
const MONTH_OR_DAY = new RegExp(`^(${MONTHS_AND_DAYS.source.replace(/\\b/g, "")})$`, "i");
/**
 * A live name's steady words: its runs of words with no number or date in them, in reading order, each with three letters or more
 * ("credits" of "745 credits"; "Groceries", then "left this week of", of a row that holds amounts). At most three.
 */
const steadyWords = (name) => {
  const runs = [[]];
  for (const word of String(name ?? "").split(/\s+/).filter(Boolean)) {
    if (/\d/.test(word) || MONTH_OR_DAY.test(word.replace(/[^\p{L}]/gu, ""))) runs.push([]);
    else runs.at(-1).push(word);
  }
  return runs
    .map((one) => one.join(" ").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
    .filter((one) => (one.match(/\p{L}/gu) ?? []).length >= 3)
    .slice(0, 3);
};
/** The visible controls a step finds, as steps.mjs finds them: inside its `within`, by its selector or by its role and exact name. */
async function stepMatches(page, step) {
  const target = step.click ?? step.hover ?? step.fill;
  const scope = step.within ? page.locator(step.within).first() : page;
  const all = target.startsWith("css=") ? scope.locator(target) : scope.getByRole(step.role, { name: target, exact: true });
  const count = await all.count().catch(() => 0);
  const found = [];
  for (let at = 0; at < Math.min(count, 20); at += 1) if (await all.nth(at).isVisible().catch(() => false)) found.push(all.nth(at));
  return found;
}
/** Where `element` is among what a step finds (-1 when it is not there), and how many the step finds. */
async function placeOf(page, step, element) {
  const found = await stepMatches(page, step);
  for (const [at, one] of found.entries()) if (await one.evaluate((el, wanted) => el === wanted, element).catch(() => false)) return { at, of: found.length };
  return { at: -1, of: found.length };
}

/**
 * The step that presses a control again on a later load: by its role and name when that names one control on the page and holds
 * no live data (as a person would find it, and steady when the data around it changes). A name that holds live data, a position
 * path into a dialog, menu or panel, and a selector that holds data each give way to the steadiest handle that finds exactly this
 * control now: an attribute that holds no data, its name (or its words without the number) inside the surface it sits in, then,
 * inside a surface, its place among the controls there that share those words. When none does, the step is what it was: the
 * name, or the selector (its position path when the selector holds data). A position path on the page itself (a list's row)
 * stays as it was.
 */
async function stepFor(page, control) {
  const name = control.wholeName ?? control.name;
  const as = (target, more = {}) => (control.kind === "hover" ? { hover: target, ...more } : control.kind === "fill" ? { fill: target, with: "a", ...more } : { click: target, ...more });
  const live = liveName(name);
  const named = Boolean(name) && (await page.getByRole(control.role, { name, exact: true }).count().catch(() => 0)) === 1;
  if (named && !live) return as(name, { role: control.role });
  const steady = control.steady ?? {};
  const dataInCss = steady.path !== undefined;
  const byCss = as(`css=${steady.path || control.css}`);
  const positional = control.css.includes(" > ") && !/^[a-z][\w-]*\[[\w-]+="/i.test(control.css);
  if (!named && !dataInCss && !(positional && steady.within)) return byCss;
  const within = steady.within ? { within: steady.within } : {};
  const tries = [];
  if ((live || dataInCss) && steady.attr) tries.push(as(`css=${steady.attr}`));
  if (name && !live && steady.within) tries.push(as(name, { role: control.role, ...within }));
  const words = live && control.kind !== "fill" && steady.base ? steadyWords(name) : [];
  for (const one of words) tries.push(as(`css=${steady.base}:has-text("${one.replace(/["\\]/g, (c) => `\\${c}`)}")`, within));
  if (tries.length > 0) {
    /* Each handle is proven on the page as it stands: it finds this very element, and nothing else that is showing. */
    /* The control was just listed, so it is there: the wait only covers a slow browser, whose answer must not change the step. */
    const element = await page.locator(`css=${control.css}`).first().elementHandle({ timeout: 5000 }).catch(() => null);
    if (element)
      try {
        const several = [];
        for (const step of tries) {
          const { at, of } = await placeOf(page, step, element);
          if (at >= 0 && of === 1) return step;
          /* Several share the words: the n-th of them, inside a surface only (a page's list rows keep their place in the list). */
          if (at >= 0 && step.within && control.kind !== "fill") several.push({ ...step, nth: at });
        }
        for (const step of several) if ((await placeOf(page, step, element)).at === step.nth) return step;
      } finally {
        await element.dispose().catch(() => undefined);
      }
  }
  return named ? as(name, { role: control.role }) : byCss;
}
/**
 * Where an arrow starts on its state's picture: the control's words when they name one place there and hold no live data; for
 * live words, the selector its step found it by (`step`) when that names it alone, else its selector (its position path when the
 * selector holds the same data).
 */
const originFor = (control, step, byText) => {
  if (!liveName(control.wholeName ?? control.name)) return byText ? control.name : `css=${control.css}`;
  const target = step.click ?? step.hover ?? step.fill;
  if (target.startsWith("css=") && step.nth === undefined) return step.within ? `css=${step.within} ${target.slice(4)}` : target;
  return `css=${control.steady?.path || control.css}`;
};

/** How many of a page's data requests get their loading, empty and failed frames. */
const DATA_PER_PAGE = numberOf("data", 4);

const holdsList = (value) => Array.isArray(value) ? value.length > 0 : value && typeof value === "object" ? Object.values(value).some(holdsList) : false;

/** The page's data reads, as rule targets with a sample answer: a GraphQL query by name, any other read by its path. */
function watchReads(page, origin, reads = new Map()) {
  page.on("response", async (response) => {
    const request = response.request();
    if (!["fetch", "xhr"].includes(request.resourceType())) return;
    let url;
    try {
      url = new URL(request.url());
    } catch {
      return;
    }
    if (devFile(url)) return;
    const operations = operationsOf(request);
    let target = null;
    if (operations.length === 1 && operations[0].type === "query" && operations[0].name) target = operations[0].name;
    else if (operations.length === 0 && request.method() === "GET" && url.origin === origin) target = url.pathname;
    if (!target || reads.has(target)) return;
    if (!/json/.test(response.headers()["content-type"] ?? "")) return;
    const body = await response.json().catch(() => undefined);
    if (body === undefined) return;
    const graph = operations.length === 1;
    reads.set(target, { target, graph, sample: graph ? body?.data : body });
  });
  return reads;
}

/** Controls that end the session: never pressed. Saves are aborted anyway; a sign-out also clears what the browser holds. */
const SIGN_OUT = /\b(log ?out|sign ?out|log off|sign off|disconnect account)\b/i;
/**
 * The same for a page: opening it ends the session for every lane that shares the browser. A sign-in page counts too when the
 * explorer runs signed in, since many apps clear the session as their sign-in page opens.
 */
const SIGN_OUT_ROUTE = new RegExp(
  `(^|\\/)(log-?out|sign-?out|log-?off|sign-?off${storageState ? "|log-?in|sign-?in" : ""})(\\/|$)${settings.loginRoute ? `|^${settings.loginRoute.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\/|$)` : ""}`,
  "i",
);
/**
 * A page's id, the prefix of its screens' ids: its address in words, an id segment cut to six characters
 * (`/boards/7a1c2d3e-…/edit` is `boards-7a1c2d-edit`), and never another page's (a number after it), so two addresses are
 * never one id. Given once per address, before any lane can race for it.
 */
/** The pictures taken while exploring (`photograph`), by state id: the hand-over to the capture is made from them at the end. */
const PHOTOS = new Map();
/** The files a page is made of, hashed when its first picture was taken: a page whose code changed during the run hands nothing over. */
const SOURCES_AT_START = new Map();
const sourcesOf = (route) => {
  const source = sourceOf(routeTable(ROOT, { adapter: ADAPTER }), route);
  return JSON.stringify(frameStamp({ id: "page", route, url: route, ...(source ? { source: [source] } : {}) }, { root: ROOT, declaration: null, settings, globalInputs: globalInputs(ROOT) }).sources);
};

/**
 * The pictures handed to the capture (`writeHandOverIndex`): every state photographed whole and true, under the stamp the capture
 * will give its frame, read from this run's output as snap declares it (`dump-screens.mjs`: the address, the device's size, the
 * claims, the arrows' origins). A picture whose frame came out otherwise (another id, a claim dropped, an arrow from a control the
 * picture does not show) is left out, and the capture takes that frame itself.
 */
function handOver(flows) {
  /* The last run's index goes first: a run stopped while this one writes its pictures leaves no index naming a picture it replaced. */
  rmSync(path.join(handOverDir(CANVAS_DIR, slug), "index.json"), { force: true });
  const shots = {};
  const context = { root: ROOT, declaration: null, settings, globalInputs: globalInputs(ROOT) };
  const sizes = { desktop: { w: VIEWPORT.width, h: VIEWPORT.height }, ...Object.fromEntries(OTHER_DEVICES.filter((one) => PLANS[one]).map((one) => [one, PLANS[one].viewport])) };
  const changed = new Set([...SOURCES_AT_START].filter(([route, was]) => sourcesOf(route) !== was).map(([route]) => route));
  /* Why a state's picture is left to the capture, counted for the run's line: every reason here is one the capture's own visit
     settles, so a one-pass run that hands little over says why. */
  const left = new Map();
  const leave = (why) => left.set(why, (left.get(why) ?? 0) + 1);
  /* One pass: two states of different pages whose pictures came out the same bytes are the capture's to judge (`notLoadedWhy`: a
     loading or error screen served to both). */
  const sameBytes = new Map();
  if (!PICTURE_LED)
    for (const flow of flows)
      for (const screen of flow.screens) {
        const photo = PHOTOS.get(screen.id);
        if (photo) sameBytes.set(photo.entry.hash, [...(sameBytes.get(photo.entry.hash) ?? []), { ...screen, url: screen.route }]);
      }
  const twinned = (screen) => (sameBytes.get(PHOTOS.get(screen.id)?.entry.hash) ?? []).some((other) => other.id !== screen.id && otherStates({ ...screen, url: screen.route }, other));
  for (const flow of flows)
    for (const screen of flow.screens) {
      const photo = PHOTOS.get(screen.id);
      if (screen.network?.length && (!photo?.network || JSON.stringify(photo.network) !== JSON.stringify(screen.network) || JSON.stringify(photo.expectMissing ?? []) !== JSON.stringify(screen.expectMissing ?? []))) {
        leave(photo ? "data state taken under other rules or claims" : "data state not photographed");
        continue;
      }
      if (!photo) {
        leave("no picture kept while exploring");
        continue;
      }
      if (photo.route !== screen.route || photo.device !== (screen.device ?? "desktop")) {
        leave("another page or device");
        continue;
      }
      if (changed.has(screen.route)) {
        leave("its page's code changed during the run");
        continue;
      }
      if (twinned(screen)) {
        leave("same picture as another page's state");
        continue;
      }
      const expect = screen.expect ?? [];
      if (!expect.every((claim) => photo.claimOf.has(claim))) {
        leave("its claims changed after the picture");
        continue;
      }
      const origins = (flow.edges ?? []).filter((edge) => edge.from === screen.id && edge.origin).map((edge) => ({ to: edge.to, origin: edge.origin }));
      const boxes = photo.record?.originBoxes ?? new Map();
      if (!origins.every((one) => boxes.has(one.origin))) {
        leave("an arrow's control is not in its picture");
        continue;
      }
      const declared = { ...screen, url: screen.route, deviceViewport: sizes[screen.device ?? "desktop"], network: screen.network ?? [], origins };
      const { entry } = photo;
      writeHandOverPicture(CANVAS_DIR, slug, screen.id, photo.picture);
      shots[screen.id] = {
        chars: photo.chars,
        /* Every control pressed from this state, measured on this picture: the arrows a journey's repeats of the frame gather onto
           it later (`dump-screens.mjs`) take their boxes from here, so the capture adopts the picture instead of taking it again. */
        ...(boxes.size > 0 ? { boxes: [...boxes.values()].map(({ origin, x, y, w, h }) => ({ origin, x, y, w, h })) } : {}),
        entry: {
          ...entry,
          screenId: screen.id,
          file: `${screen.id}.webp`,
          url: declared.url,
          claims: [...expect.map((claim) => photo.claimOf.get(claim)), ...photo.others],
          stamp: frameStamp(declared, context),
          ...(origins.length > 0 ? { origins: origins.map((one) => ({ ...boxes.get(one.origin), to: one.to })) } : {}),
        },
      };
    }
  /* Every state of a one-page app was explored with its long timers held and its motion done at once (`held`): a frame the capture
     takes itself is taken the same way, so it holds still as the explorer's pictures did. */
  const held = WHOLE_APP ? flows.flatMap((flow) => flow.screens.map((one) => one.id)) : [];
  writeHandOverIndex(CANVAS_DIR, slug, { base, scale: PICTURE_SCALE, at: new Date().toISOString(), shots, ...(held.length > 0 ? { held } : {}) });
  console.log(`photographed ${Object.keys(shots).length} state(s) for the capture to adopt (${path.relative(ROOT, handOverDir(CANVAS_DIR, slug))})${left.size > 0 ? `; left to the capture: ${[...left].map(([why, count]) => `${count} ${why}`).join(", ")}` : ""}`);
}
const pageIds = new Map();
function pageIdOf(route) {
  if (pageIds.has(route)) return pageIds.get(route);
  const words = route === "/" ? "home" : route.split("/").filter(Boolean).map((part) => (/^[0-9a-f-]{12,}$|^\d{4,}$|^[A-Za-z0-9_-]{20,}$/i.test(part) ? part.replace(/-/g, "").slice(0, 6) : part)).join("-");
  const base = idPart(words).slice(0, 40).replace(/-+$/, "") || "page";
  let id = base;
  for (let n = 2; [...pageIds.values()].includes(id); n += 1) id = `${base}-${n}`;
  pageIds.set(route, id);
  return id;
}

/** The pages being explored right now, each with its queue: a lane with no page left helps the one with the most waiting. */
const beingExplored = new Set();
/** The reads already drawn held back (a loading frame), across every page. */
const loadingSeen = new Set();
/** The data states each page explored this run left out, by page, as reason keys (`DATA_LEFT_OUT`): a page explored again replaces its own. */
const dataLeftOut = new Map();
/** Pages already explored, by what they first show, with their address. */
const pagesSeen = new Map();
/** Open menus and dialogs already kept, by what they show, with the page that kept them. */
const surfacesSeen = new Map();
/**
 * Controls of the app's frame already pressed, by kind, role and name, with the page that pressed them and where they led: on
 * every later page the same control opens the same menu or the same page, so it is not pressed again.
 */
const framePressed = new Map();
/**
 * In the app's order the pages are explored side by side, so what one page found is never read while another is at work: each page
 * reads only what was known before any of them started (`FROZEN`: the last run's records, then the first page's, which is explored
 * first and alone), keeps what it finds for itself, and its share of the app's frame (a menu or dialog every page opens, a page that
 * shows another's content, a loading frame) is settled when it is written, page by page in the pages' listed order (`finish`).
 */
let FROZEN = { surfaces: new Map(), frame: new Map(), pages: new Map() };
const freeze = () => {
  FROZEN = { surfaces: new Map(surfacesSeen), frame: new Map(framePressed), pages: new Map(pagesSeen) };
};
const frameKey = (control) => (control.name ? `${control.kind}|${control.role}|${control.name}` : null);

/* ------------------------------------------------------------------ one page */

/**
 * Explore one page: its first state, then every press from it, breadth first to `DEPTH`. Each try starts from a fresh load of
 * the page and replays the presses that reach the state it starts from, so no try depends on what the previous one left behind.
 * Returns `{ route, name, screens, edges, links }`.
 */
let pagesRunning = 0;
async function explorePage(route, device = "desktop") {
  pagesRunning += 1;
  try {
    return await explorePageNow(route, device);
  } finally {
    pagesRunning -= 1;
    pageDone(shownPage(route, device));
  }
}
/** A page as the progress lines name it: its route, and its device when not the desktop. */
const shownPage = (route, device) => `${route}${device !== "desktop" ? ` (${device})` : ""}`;
async function explorePageNow(route, device = "desktop") {
  const pageStarted = Date.now();
  /* A tablet or phone visit keeps its own ids, and its own record of what was already seen: the same menu on a phone is a phone
     frame. Both are touch devices: nothing rests a pointer on a control there. */
  const touch = device !== "desktop";
  const scoped = (key) => (touch ? `${device}|${key}` : key);
  /* A desktop id never holds two dashes in a row (`idPart` collapses them), so `--tablet` or `--phone` never names a desktop state. */
  const idOf = (base) => (touch ? `${base}--${device}` : base);
  /* Every page in its own context, holding only the saved session: a choice one page made and the app saved (a language, a
     time zone) would otherwise show on every page explored after it. */
  const viewport = touch ? { width: PLANS[device].viewport.w, height: PLANS[device].viewport.h } : VIEWPORT;
  /* A phone or tablet visit by touch when the settings say so, as a phone-only app's phone visit always is. */
  const touchDevice = touch ? (touchOf({ device }, settings) ?? (PHONE_ONLY && device === "phone" ? "phone" : null)) : null;
  /* A one-page app's pages are photographed as they are explored (`photograph`): laid out and drawn as the capture's are, at the
     picture's scale, with the capture's own marks (`__designCanvasCapture`, every change stamped for the settle). */
  const context = await openContext(browser, { viewport, ...(PHOTOGRAPH ? { deviceScaleFactor: PICTURE_SCALE } : {}), ...(touchDevice ? touchContext(touchDevice) : {}) }, { who: "explore", storageState, origin: base, reopens: true });
  /* Every other host the page reaches, with what it asks there (`outsideKinds`), and its pictures from there that never draw. */
  context.on("request", (request) => noteOutside(request));
  forgetBroken(route);
  context.on("response", (response) => noteBrokenImage(route, response.request(), response));
  context.on("requestfailed", (request) => noteBrokenImage(route, request));
  /* The clock first: the timers held below are the clock's own. */
  if (CLOCK !== null) await context.clock.install({ time: CLOCK });
  /* After the clock, so stopping the page's time once it has settled stops that clock's too (`FREEZE_TIME` in shoot.mjs). */
  await context.addInitScript(FREEZE_TIME);
  /* The capture's own mark on every page, photographed here or not: an app that leaves something out of its pictures (a row
     that never finishes loading) is explored as the capture will photograph it. */
  await context.addInitScript(() => {
    window.__designCanvasCapture = true;
  });
  if (PHOTOGRAPH) {
    await context.addInitScript(WATCH_CHANGES);
    if (OTHER_STACK && hmrSocketPattern(STACK)) await context.routeWebSocket(hmrSocketPattern(STACK), (socket) => socket.close());
  } else await context.addInitScript(CHANGE_STAMP);
  await context.addInitScript(AS_A_PERSON);
  if (SEED) await context.addInitScript(PLANT, SEED);
  /* Every page's long timers held: content that moves on by itself (a story's next card, a carousel's next slide, a countdown) is
     read as one state, where the presses left it. A one-page app's from the start; any other page's only once it has settled, so a
     splash that shows the content after a few seconds still does. */
  if (WHOLE_APP) await context.addInitScript(HOLD_SLOW_TIMERS, SLOW_TIMER_MS);
  else await context.addInitScript(HOLD_SLOW_TIMERS, { minMs: SLOW_TIMER_MS, fromSettle: true });
  if (WHOLE_APP) await context.addInitScript(QUICK_MOTION);
  if (WHOLE_APP) await context.addInitScript(COUNT_WRITES);
  await guardWrites(context, { who: "explore", log: () => undefined });
  /* After the guard: the app's static files from memory, every other request through the guard (static-files.mjs). */
  await routeStaticFiles(context, { base, stack: STACK, timeoutMs: LOAD_MS });
  await seedDismissals(context, DISMISSALS.seeds);
  const page = await context.newPage();
  watchLoads(page);
  const links = new Set();
  /* What this page found of the app's frame, settled when it is written (`FROZEN`, `finish`). */
  const ownSurfaces = new Map();
  const ownFrame = new Map();
  const frameOf = new Map();
  /* Each state says itself as it is kept (`explore-watch.mjs`), so a long page shows where it is. */
  const screens = keptStates({ shown: shownPage(route, device), perPage: PER_PAGE, startedAt: started });
  const edges = [];
  /* The page's own states by what they show; an open menu or dialog is looked up across every page (`surfacesSeen`), because the
     app's frame (an account menu, a language picker) is the same on each one. */
  const seen = new Map();
  /* The surfaces already opened from an item of a list (a photo's viewer, a row's menu), by the list and the surface's name:
     the same viewer opened from the next photo is the same state with other data, never a screen of its own. */
  /* Each list key with the state it was opened from. */
  const listOpened = new Map();
  /**
   * Wait for the page to finish loading (`untilLoaded`). Returns what still shows it loading when it has nothing real on it yet,
   * else null. A placeholder that outlasts the wait (a skeleton class kept on loaded content, a long upload bar) is said once and
   * the page explored as it is, as the capture goes on past it; later waits on this page no longer count placeholders.
   */
  let softLoaded = false;
  const loadedEnough = async (page, ms, baseline = null) => {
    /* Placeholders get the capture's budget at most; words saying it is loading, or none, get the whole wait. */
    const strictMs = Math.min(ms, PRESS_LOAD_MS);
    if (!softLoaded) {
      const still = await untilLoaded(page, strictMs, { strict: true, baseline });
      if (!still) return null;
      if (!still.empty) {
        /* Said once a page, though several of its tabs may have waited it out side by side. */
        if (!softLoaded) console.log(`note ${route}${touch ? ` (${device})` : ""}: ${still.why} after ${strictMs / 1000}s; explored as it shows`);
        softLoaded = true;
        return null;
      }
      if (ms <= strictMs) return still;
    }
    return untilLoaded(page, softLoaded ? ms : ms - strictMs, { strict: false, baseline });
  };
  /* What one tab needs to load, settle and read the page; the page's own tab and every tab that helps it have one each. */
  /* The page's data reads, as every tab of the page meets them (`watchReads`), so which reads a page has never depends on which tab
     made which press. */
  const reads = new Map();
  const makeWorker = (page) => {
    watchReads(page, new URL(base).origin, reads);
    /* Settled when the open surface reads the same twice in a row. Never "the network is quiet": a dev server's live reload and an
       app's polling keep it busy forever, and that wait cost seconds on every press. */
    /* Set once this tab saw a page keep changing through a whole `MOVING_MS`: from then on two reads alike settle a page at once,
       whatever it changes, so a page in endless motion costs that wait once. */
    let endlessMotion = false;
    const settle = async (most = 10, dismissed = 0) => {
      /* The page's time runs while it settles, and stands still once it reads the same twice (`FREEZE_TIME`). */
      await freezeTime(page, false);
      /* A one-page app is settled once its own short timeouts have fired (a sheet hides a moment after it closes): read from the
         page, a second and a half at most. */
      if (WHOLE_APP || ORDERED)
        await timed("timers", async () => {
          for (const until = Date.now() + 1500; Date.now() < until; ) {
            if (((await page.evaluate(() => window.__canvasPending?.() ?? 0).catch(() => 0)) ?? 0) === 0) break;
            await page.waitForTimeout(40);
          }
        });
      /* Animations first: a menu read while it slides in reads as a different, half-filled state. */
      await page.waitForFunction(() => document.getAnimations().every((one) => one.playState !== "running" || one.effect?.getTiming?.().iterations === Infinity), null, { timeout: 1200 }).catch(() => undefined);
      /* Two reads alike count only when nothing in the page changed between them (`__canvasChangedAt`, `CHANGE_STAMP`): a number
         a script counts up frame by frame can read alike twice on its way to its last value, and stopping the page's time then
         would keep that passing value for good, since every later frame is given the same stopped time. The capture settles on
         no change at all (`settle` in shoot.mjs), so both end on the value the page comes to rest at. */
      const changedAt = () => page.evaluate(() => window.__canvasChangedAt ?? null).catch(() => null);
      let before = await readSurfaceText(page).catch(() => "");
      let changedBefore = await changedAt();
      /* While the page keeps changing, the reads go on past `most`, for `MOVING_MS` at most. */
      const movingUntil = Date.now() + (endlessMotion ? 0 : MOVING_MS);
      let moving = false;
      let alike = false;
      let settled = false;
      for (let tries = 0; tries < most || (moving && Date.now() < movingUntil); tries += 1) {
        /* A one-page app's motion is instant (`QUICK_MOTION`), so its reads can come closer together. */
        await page.waitForTimeout(WHOLE_APP ? 60 : 120);
        const now = await readSurfaceText(page).catch(() => "");
        const changedNow = await changedAt();
        moving = changedNow !== changedBefore;
        alike = now === before && Boolean(now.trim());
        if (alike && (!moving || endlessMotion)) {
          settled = true;
          await freezeTime(page, true);
          break;
        }
        before = now;
        changedBefore = changedNow;
      }
      if (!settled && moving && !endlessMotion) {
        /* A page that kept changing through the whole wait (a ticker, a looping banner): this tab no longer waits on its motion. */
        endlessMotion = true;
        /* Its words alike at the end, its time is stopped, as two reads alike always stopped it. */
        if (alike) await freezeTime(page, true);
      }
      /* Loaded and settled: the slow timers set from here on are held (`HOLD_SLOW_TIMERS`). */
      await armHold(page);
      /* A declared overlay that came up while the page settled (a promotion shown a moment after load) is closed, and the page
         settled again, so it is never read as a state. Bounded: an overlay that keeps coming back is the capture's to report. */
      if (dismissed < 3 && (await dismissNow(page)) > 0) await settle(most, dismissed + 1);
    };
    /* What the state shows: the top open surface's words when one is open (a menu over any page is the same menu), else the page's. */
    const read = () => timed("read", () => readNow());
    const readNow = async () => {
      if ((await dismissNow(page)) > 0) await settle();
      const open = await page.evaluate(OPEN_SURFACE).catch(() => ({ count: 0, text: "", role: null, panels: 0 }));
      const text = open.count > 0 ? open.text : await readSurfaceText(page).catch(() => "");
      /* A toast or a status line announces itself and goes: it never makes a state, and never proves one. */
      /* In a one-page app a live region inside the open dialog is that dialog's content (a story's card), not a notice passing over. */
      const passing = linesOf(
        await page
          .evaluate((wholeApp) => {
            const shown = (el) => {
              const box = el.getBoundingClientRect();
              return box.width > 4 && box.height > 4 && getComputedStyle(el).visibility !== "hidden";
            };
            const top = wholeApp ? [...document.querySelectorAll("[role=dialog],[role=alertdialog],[aria-modal=true]")].filter(shown).at(-1) : null;
            return [...document.querySelectorAll('[role=status],[role=alert],[aria-live]:not([aria-live=off]),[data-sonner-toast],[data-sonner-toaster]')]
              /* A hidden notice (inside a closed sheet) shows nothing, though its text can still be read. */
              .filter((one) => !(top && top.contains(one)) && (!wholeApp || shown(one)))
              .map((one) => one.innerText)
              .join("\n");
          }, WHOLE_APP)
          .catch(() => ""),
      );
      if (!WHOLE_APP) return { lines: new Set([...linesOf(text)].filter((line) => !passing.has(line))), surfaces: open.count, role: open.role, panels: open.panels ?? 0, notices: new Set() };
      /* A one-page app: a notice is what a press may show and nothing else (a toast), so it is kept, and told apart (`notices`). */
      const picked = await page.evaluate(PICKED_IN_SURFACE).catch(() => []);
      const { look, structure, kinds, title } = await page.evaluate(LOOK_OF_SURFACE).catch(() => ({ look: "", structure: "", kinds: [], title: null }));
      const own = [...linesOf(text)].filter((line) => !passing.has(line));
      return { lines: new Set([...own, ...passing, ...picked.map((name) => `${PICKED}${name}`), `${PICKED}look ${look}`]), surfaces: open.count, role: open.role, panels: open.panels ?? 0, notices: passing, structure, kinds, title };
    };
    /**
     * Load the page, then reach `target`: a list of steps, or a state. A one-page app's state is reached by the presses the
     * explorer itself made (`path`, each control's own selector), quick and exact; when the page then does not read as the state,
     * its steps (the capture's) are replayed instead.
     */
    const open = async (target) => {
      await timed("load", () => load());
      worker.trail = [];
      const steps = Array.isArray(target) ? target : target.steps;
      if (steps.length === 0) return;
      if (!Array.isArray(target) && WHOLE_APP && target.path) {
        if (await timed("path", () => pressPath(target.path, target.key), target.id)) {
          worker.trail = [...target.path];
          return;
        }
        await timed("load", () => load());
      }
      worker.trail = null;
      /* A one-page app's page has loaded whole before its steps: a step that has not found its control in a few seconds never will
         (the app the tab left behind shows something else), so the try ends there rather than at the steps' long first wait. */
      let timer = null;
      await timed("replay", () => (WHOLE_APP ? Promise.race([replay(steps), new Promise((_, reject) => (timer = setTimeout(() => reject(new Error("its steps did not replay")), 12_000)))]).finally(() => clearTimeout(timer)) : replay(steps)), Array.isArray(target) ? "steps" : target.id);
    };
    /** Press `path` (`{ kind, css }` each) as the explorer pressed it; true when the page then reads as `key`. */
    const pressPath = async (path, key) => {
      try {
        /* Each press waits only for its control to be there and still (the browser's own check); the page settles once, at the end. */
        for (const one of path) {
          const target = page.locator(`css=${one.css}`).first();
          if (one.below) await target.evaluate(SCROLL_STEP, null, { timeout: 1500 });
          if (one.kind === "hover") await target.hover({ timeout: 1500 });
          else if (one.kind === "fill") await target.fill("a", { timeout: 1500 });
          else await target.click({ timeout: 1500 });
          /* A press that starts a short timer (a code's fourth digit moving on to its next screen a moment later) is let finish it
             before the next press, as when the explorer pressed them one by one: else the next press lands on the screen leaving. */
          if (ORDERED && WHOLE_APP && one !== path.at(-1))
            for (const until = Date.now() + 1500; Date.now() < until; ) {
              if (((await page.evaluate(() => window.__canvasPending?.() ?? 0).catch(() => 0)) ?? 0) === 0) break;
              await page.waitForTimeout(30);
            }
        }
        if (path.at(-1)?.kind !== "hover") await pointerAway(page);
        await settle(4);
        /* What settles a moment later (a number counting up on a story's card) is given a second and a half to hold still. */
        const numbersOut = (one) => one.split("\n").map(wordsOf).join("\n");
        for (const until = Date.now() + 1500; ; ) {
          const now = await read();
          const reached = keyOf(now.lines, now.surfaces);
          if (reached === key) return true;
          if (Date.now() >= until || numbersOut(reached) !== numbersOut(key)) return false;
          await page.waitForTimeout(150);
        }
      } catch {
        return false;
      }
    };
    const load = async () => {
      /* Under a hash router, loading the address the tab already shows only moves within the page: a blank page first makes it a
         fresh load, as every try needs. */
      if (HASH_ROUTES && page.url() !== "about:blank") await page.goto("about:blank").catch(() => undefined);
      const leaving = new Set(inFlight);
      const response = await openApp(page, base + route, { waitUntil: "domcontentloaded", timeout: 60_000 });
      forgetLeftBehind(leaving, response?.request());
      /* An address that answers with an image or data (a tracking pixel, a feed) is not a page a person sees. */
      if (response && !/html/.test(response.headers()["content-type"] ?? "html")) throw Object.assign(new Error("answers with a file, not a page"), { notPage: true });
      /* An address the server answers with an error (a missing file's "not found" page) is the server's page, not the app's. */
      if (response && response.status() >= 400) throw Object.assign(new Error(`answers with the server's error ${response.status()}, not a page`), { notPage: true });
      /* Nothing is read or pressed on a page still loading: its skeleton would be keyed as the page, and two records of one page
         would read as one. `--ready` names what loaded means, so with it the wait is short and the ready target decides. */
      const loading = await loadedEnough(page, READY_STEPS.length > 0 ? 5_000 : LOAD_MS);
      /* A page that never showed a word for the whole wait is `blank`: kept across runs, so one that can never load here is not
         waited for again while its code stays as it was (`blankSkips`). */
      if (loading && READY_STEPS.length === 0) throw Object.assign(new Error(`it never finished loading in ${LOAD_MS / 1000}s (${loading.why})`), { loading: true, blank: loading.why === "it shows no words" });
      await settle();
      /* Data still on its way when the page first read still (an answer that takes a moment) is waited for, three seconds at most, so
         the page is read as it ends up whatever the speed of the machine or the server: two reads alike can come before it lands. */
      if (ORDERED && inFlight.size > 0) {
        await timed("data", async () => {
          for (const until = Date.now() + 3000; inFlight.size > 0 && Date.now() < until; ) await page.waitForTimeout(50);
        });
        if (DECISIONS_FILE && inFlight.size > 0) DECISIONS.push(`${((Date.now() - RUN_AT) / 1000).toFixed(1)}\tin-flight\t${[...inFlight].map((one) => `${one.resourceType()} ${one.url().slice(0, 120)}`).join(" ; ")}`);
        await settle();
      }
      /* Overlays to click come up a moment after load: given that moment, as the check gives it, before anything is pressed. */
      if (DISMISSALS.clicks.length > 0) {
        await page.waitForTimeout(400);
        await settle();
      }
      if (!touch) await NOTICES.note(page, route);
      if (READY_STEPS.length > 0) {
        await runSteps(page, READY_STEPS, { dismissals: DISMISSALS });
        if (!keepsPointer(READY_STEPS)) await pointerAway(page);
        await untilLoaded(page, 5_000, { strict: false });
        await settle();
      }
    };
    const replay = async (steps) => {
      {
        const baseline = await page.evaluate(LOADING_NOW, LOADING_MARKS).catch(() => null);
        await runSteps(page, steps, { dismissals: DISMISSALS });
        /* As the capture photographs it: the pointer off the page unless the last step points at something. */
        if (!keepsPointer(steps)) await pointerAway(page);
        const after = await loadedEnough(page, PRESS_LOAD_MS, baseline);
        if (after) throw Object.assign(new Error(`its presses leave it loading (${after.why})`), { loading: true });
        await settle();
      }
    };
      /* The page's requests still on their way (a status waiting on its answer), for `waitStill`; media streams and sockets never end. */
      const inFlight = new Set();
      /* When the last of them started or ended, for a picture's quiet wait (`quietFor`). */
      let netMoved = Date.now();
      const ended = (request) => {
        if (inFlight.delete(request)) netMoved = Date.now();
      };
      page.on("request", (request) => {
        if (["media", "websocket", "eventsource", "manifest", "other"].includes(request.resourceType())) return;
        inFlight.add(request);
        netMoved = Date.now();
      });
      page.on("requestfinished", ended);
      page.on("requestfailed", ended);
      /**
       * Once a fresh load has its new document, the requests that brought it there are no longer on its way: every request of
       * the document it left (`leaving`, the set as the load began) and every navigation of the tab's own window up to now, the
       * one that brought the new document (`brought`) included, since that document is in. The browser does not always say so:
       * a navigation whose connection the app's server reset can stay "in flight" for good, and every later data wait and quiet
       * wait in this tab would sit out its whole limit for it.
       */
      const forgetLeftBehind = (leaving, brought) => {
        for (const request of [...inFlight]) {
          let navigation = false;
          try {
            navigation = request.isNavigationRequest() && request.frame() === page.mainFrame();
          } catch {
            navigation = false;
          }
          if (!leaving.has(request) && !navigation) continue;
          inFlight.delete(request);
          if (DECISIONS_FILE) DECISIONS.push(`${((Date.now() - RUN_AT) / 1000).toFixed(1)}\t${request === brought ? "forgot-own" : "forgot"}\t${request.resourceType()} ${request.url().slice(0, 120)}`);
        }
      };
      /* A save the guard refused: what the page shows next is its reaction to a refusal no person meets, so it is not a state. */
      let refusedCount = 0;
      /* Only a write to where the app's data lives is a save: the app itself, or a host the canvas reads its data from (another
         app, this machine, a host in `allowReads`, as `readVerdict` lets reads through). A blocked beacon to a third party (error
         reporting, analytics) changes nothing the person sees. */
      page.on("requestfailed", (request) => {
        let own = false;
        try {
          own = new URL(request.url()).origin === new URL(base).origin || !readVerdict({ url: () => request.url(), resourceType: () => "fetch" }, { origins: [base] }).refuse;
        } catch {
          own = false;
        }
        if (own && /BLOCKED_BY_CLIENT/i.test(request.failure()?.errorText ?? "")) refusedCount += 1;
      });
    /* `trail`: every press since the tab's last load, while the tab knows them (null after it closed something with Escape or
       replayed steps): a state is what its frame's steps give only when the tab came to it by exactly its own presses, since the
       app remembers what else was pressed (a save, a filter, the sheet a sheet was opened from); see `pressOne`. */
    const worker = { page, settle, read, open, replay, pressPath, trail: [], refused: () => refusedCount, inFlight: () => inFlight.size, quietFor: () => (inFlight.size > 0 ? 0 : Date.now() - netMoved) };
    return worker;
  };
  const owner = makeWorker(page);
  const { settle, read, open } = owner;
  /**
   * The picture of the state a tab stands on (`PHOTOGRAPH`), taken with the capture's shutter, and with it what the state offers to
   * press (`list`, read before the window grows for a full-length picture, kept as the state's work) and where each control's arrow
   * starts in the picture (`originOf`, `originBoxes`): its words when they name one place, else its selector, measured on the page
   * as the shutter left it. The page is thawed and laid out at the device's size again afterwards. Kept for the capture only when
   * every claim showed and the two shots came out identical.
   */
  /* `control`: the network rules a data state's tab was opened with (`probe`), which its picture is taken under, as the capture
     takes it; `store` false hands the picture back instead of keeping it under the state's id (a data state's id comes later). */
  const photograph = async (w, screen, record = null, list = null, { control = null, store = true } = {}) => {
    if (!PHOTOGRAPH) return null;
    if (!SOURCES_AT_START.has(route)) SOURCES_AT_START.set(route, sourcesOf(route));
    const size = { w: viewport.width, h: viewport.height };
    /* Where the window stands: a full-length picture grows the window, which scrolls it to the top; put back afterwards. */
    const scrolled = await w.page.evaluate(() => [window.scrollX, window.scrollY]).catch(() => null);
    let candidates = [];
    let shot = null;
    /* A try still holding the tab after its time ran out: waited for before the page is used again. */
    let late = null;
    const putBack = async () => {
      for (const frame of w.page.frames()) await frame.evaluate(THAW).catch(() => undefined);
      const now = w.page.viewportSize();
      if (!now || now.width !== size.w || now.height !== size.h) await w.page.setViewportSize({ width: size.w, height: size.h }).catch(() => undefined);
      if (scrolled) await w.page.evaluate(([x, y]) => window.scrollTo({ left: x, top: y, behavior: "instant" }), scrolled).catch(() => undefined);
    };
    try {
      if (record && list) {
        record.tasks = await list(w.page, record);
        record.next = 0;
        decided(record, { kind: "list", role: "", name: "" }, "listed", record.tasks.map((one) => one.name).join(" ; ").slice(0, 400));
        record.originOf = new Map();
        for (const control of record.tasks) {
          const byText = control.name && (await w.page.evaluate(TEXT_PLACES, control.name).catch(() => 0)) === 1;
          record.originOf.set(controlKey(control), originFor(control, liveName(control.wholeName ?? control.name) ? await stepFor(w.page, control) : null, byText));
        }
        candidates = [...new Set(record.originOf.values())].map((origin) => ({ to: "", origin }));
      } else if (record && !PICTURE_LED && Array.isArray(record.tasks)) {
        /* One pass: the arrows keep the origins their presses give them (`pressOrigin`), so each listed control's origin is read the
           same way here and measured on the picture; the arrows themselves are not changed. */
        const origins = new Set();
        for (const control of record.tasks) {
          if (control.href) continue;
          const byText = control.name && (await w.page.evaluate(TEXT_PLACES, control.name).catch(() => 0)) === 1;
          origins.add(originFor(control, liveName(control.wholeName ?? control.name) ? await stepFor(w.page, control) : null, byText));
        }
        candidates = [...origins].map((origin) => ({ to: "", origin }));
      }
      const shotScreen = { id: screen.id, route, url: route, steps: screen.steps ?? [], expect: screen.expect ?? [], ...(screen.expectMissing?.length ? { expectMissing: screen.expectMissing } : {}), ...(screen.fullPage ? { fullPage: true } : {}), ...(screen.fleeting ? { fleeting: true } : {}), ...(touch ? { device } : {}) };
      /* One pass: the page's own requests are let finish first, as the capture's quiet wait lets them (`QUIET_MS`, within its cap); a
         page still asking at the cap is the capture's to take. Under network rules, by the rules' own tracker, as the capture waits. */
      if (control) {
        const quiet = await timed("quiet", () => control.tracker.quiet({ quietMs: QUIET_MS, capMs: QUIET_CAP_MS }));
        if (!quiet.quiet) return null;
      } else if (!PICTURE_LED && w.quietFor() < QUIET_MS) {
        const quietBy = Date.now() + QUIET_CAP_MS;
        await timed("quiet", async () => {
          while (Date.now() < quietBy && w.quietFor() < QUIET_MS) await w.page.waitForTimeout(50);
        });
        if (w.quietFor() < QUIET_MS) return null;
      }
      /* Bounded: a picture that cannot be taken in its time is the capture's to take, and never holds the run. */
      const shootOnce = (quick, limitMs) => {
        let timer = null;
        const taking = shootFrame(w.page, context, shotScreen, { shotViewport: size, scale: PICTURE_SCALE, mobile: Boolean(touchDevice), stack: STACK, partNames: PARTS, drawnOptions: drawnPartsOptions(ADAPTER, ROOT, route), dismiss: dismissNow, notes: [], quick, release: true, lap: shotLap(), control });
        return timed("photo", () =>
          Promise.race([
            taking,
            new Promise((_, reject) =>
              (timer = setTimeout(() => {
                late = taking.catch(() => undefined);
                reject(new Error("the picture took too long"));
              }, limitMs)),
            ),
          ]).finally(() => clearTimeout(timer)),
          screen.id,
        );
      };
      /* A picture kept for the capture: arrived, every claim met, still, no loading mark drawn in it and not nearly empty where
         another picture of its page is full (`nearlyEmpty`, the capture's own refusals of a page that had not loaded). */
      const keeps = (one, entry) => {
        if (!entry.stable || one.neverLoaded || entry.claims.some((claim) => !claim.met)) return false;
        if (PICTURE_LED) return true;
        /* A loading state's placeholders are its picture (`loadingState`), as the capture judges it. */
        if (one.declaredLoading) return true;
        if (one.loading) return false;
        const siblings = [...PHOTOS].filter(([id, photo]) => id !== screen.id && photo.route === route && photo.device === device).map(([id, photo]) => ({ id, flat: photo.entry.flat, w: photo.entry.w, h: photo.entry.h }));
        return !nearlyEmpty({ flat: one.flat, w: one.w, h: one.h, words: one.words, siblings });
      };
      /* The tries: the explorer's quick waits, then (one pass) the capture's own waits, on the page as it stands. */
      const tries = PICTURE_LED ? [[QUICK_SHOT, PHOTO_LIMIT_MS]] : [[QUICK_SHOT, PHOTO_LIMIT_MS], [null, RETAKE_LIMIT_MS]];
      for (const [at, [quick, limitMs]] of tries.entries()) {
        if (at > 0) {
          await putBack();
          await (w.settle ? w.settle() : settleShot(w.page));
        }
        /* A page that lost one of its own stylesheets, scripts or fonts (a server dropping connections under load) draws without it:
           its picture is never kept. The state is opened again and taken once more; failing again, the capture takes it. */
        const before = droppedSeen.get(w.page) ?? 0;
        try {
          shot = await shootOnce(quick, limitMs);
        } catch {
          return null;
        }
        droppedSeen.set(w.page, ownDropped(w.page));
        if (shot.focusTaken) return null;
        if (ownDropped(w.page) > before) {
          if (!w.open || !(await w.open(screen.steps ?? []).then(() => true, () => false))) return null;
          const again = ownDropped(w.page);
          shot = await shootOnce(quick, limitMs);
          droppedSeen.set(w.page, ownDropped(w.page));
          if (shot.focusTaken || ownDropped(w.page) > again) return null;
        }
        if (record && candidates.length > 0) {
          const measured = await measureOrigins(w.page, candidates, { view: shot.view, width: size.w, height: shot.shotH, wholePage: shot.wholePage });
          record.originBoxes = new Map(measured.origins.map((one) => [one.origin, one]));
        }
        /* The notices over the content, read as the capture reads them while the page is still as photographed. */
        const notices = await w.page.evaluate(NOTICES_IN_PAGE).catch(() => []);
        const entry = { ...shotEntry(shotScreen, shot, { scale: PICTURE_SCALE, network: control ? control.report() : null }), ...pageLength(shotScreen, shot, size.h), ...coveringNotices(notices) };
        if (!keeps(shot, entry) || (RETAKE_ALL && !PICTURE_LED && at === 0)) {
          if (at > 0) COUNTS.set("photo-refused", (COUNTS.get("photo-refused") ?? 0) + 1);
          continue;
        }
        if (at > 0) COUNTS.set("photo-retaken", (COUNTS.get("photo-retaken") ?? 0) + 1);
        /* Written under the state's final id once the page is done (`handOver`): the id it has now may still change (`stableIds`). */
        const photo = { route, device, entry, picture: { image: shot.image, small: shot.small }, chars: textLength(shot.wholeText), claimOf: new Map(shotScreen.expect.map((claim, n) => [claim, entry.claims[n]])), others: entry.claims.slice(shotScreen.expect.length), record, network: screen.network ?? null, expectMissing: shotScreen.expectMissing ?? [] };
        if (store) PHOTOS.set(screen.id, photo);
        return photo;
      }
      return null;
    } catch {
      /* No picture: the capture takes this frame itself. */
      return null;
    } finally {
      if (late) await late;
      if (record && record.tasks === undefined) record.claimed = false;
      await putBack();
    }
  };
  try {
    await open([]);
    /* An address that sends the visitor on is not a page: where it lands is, and is explored under its own address. */
    /* By the page's address alone: a route named with its query (a pin that opens a dialog) is that page, kept with its query. */
    const landed = addressOf(new URL(page.url())).replace(/\/+$/, "") || "/";
    if (landed !== (addressOf(new URL(base + route)).replace(/\/+$/, "") || "/")) return { route, device, name: route, screens: [], edges: [], links: [...links, landed], redirect: landed };
    const initial = await page.evaluate(() => Object.fromEntries(Object.entries(localStorage))).catch(() => null);
    if (initial)
      await context.addInitScript((saved) => {
        try {
          localStorage.clear();
          for (const [key, value] of Object.entries(saved)) localStorage.setItem(key, value);
        } catch {
          /* A page without storage keeps none. */
        }
      }, initial);
    /* The tabs of one page share the browser's storage: a save one tab's press makes (a password set) would show in another tab's
       app mid-press. In the app's order each tab keeps its own copy from its load on (`OWN_STORAGE`), as a fresh load has it. */
    if (ORDERED) await context.addInitScript(OWN_STORAGE);
    const name = titled((await page.evaluate(PAGE_NAME).catch(() => "")) || route);
    let first = await read();
    /* A slow page gets a few seconds to say something; one that never does (a redirect still on its way, a blank hand-off)
       has nothing to draw. */
    for (let tries = 0; tries < 20 && first.lines.size === 0; tries += 1) {
      await page.waitForTimeout(250);
      first = await read();
    }
    if (first.lines.size === 0) throw Object.assign(new Error("shows nothing"), { notPage: true });
    /* The same page under another address (an alias, a page that draws another's content): explored once, under the first. */
    const pageKey = scoped(keyOf(first.lines, first.surfaces));
    const pagesKnown = ORDERED ? FROZEN.pages : pagesSeen;
    if (pagesKnown.has(pageKey) && pagesKnown.get(pageKey) !== route) return { route, device, name: route, screens: [], edges: [], links: [...links], alias: pagesKnown.get(pageKey) };
    if (!ORDERED) pagesSeen.set(pageKey, route);
    const pageId = pageIdOf(route);
    const rootId = idOf(pageId);
    seen.set(keyOf(first.lines, first.surfaces), rootId);
    /* What each state's fresh id is made of and what it shows, for the ids kept from run to run (`stableIds`). */
    const baseOfId = new Map([[rootId, pageId]]);
    const keyOfId = new Map([[rootId, keyOf(first.lines, first.surfaces)]]);
    /* States kept again from an earlier run (`missingFrom`): their earlier ids, the arrows owed to them, and the ones gone. */
    const pinnedOf = new Map();
    /* Each kept state's structure (`structureOf`), for telling a new state from a look-alike of one the canvas already holds. */
    const lookOfId = new Map();
    const arrowsOwed = [];
    const goneNow = [];
    /* How many presses each kept state is from the page: an arrow only goes deeper, never back to an earlier state. */
    const depthOf = new Map([[rootId, 0]]);
    /* Every line a kept state of this page shows. A press past the first shows something new only when it adds a line, so two
       independent tab rows pressed in turn, or the same panel over another date range, are not states of their own. */
    const shownWords = new Set();
    const shownLines = new Set();
    const idsTaken = new Set();
    /* What each kept state shows picked (a switch on, a day chosen), for telling apart states whose pictures came out alike. */
    const pickedOf = new Map();
    /* The controls a one-page app pressed, by the look of the state they were pressed from (`twin`): the twin that presses them
       (`{ id, rank }`) and, once pressed, whether the control is a door and the structures it opened (`outcome`). */
    const pressedFrom = new Map();
    /* What each press of a kept state changed (`deltaOf`, by `pressOf`), and what each list's door opened (`listFolds`, by list key). */
    const changesKept = new Set();
    const listFolds = new Map();
    /* The page at rest names the app's records (a category, its picture): in a sheet's words they are its data (`namesOut`). */
    const restNames = WHOLE_APP ? [...first.lines].filter((line) => claimable(line) && line.length <= 40 && /\p{L}|\p{Extended_Pictographic}/u.test(line)).sort((a, b) => b.length - a.length) : [];
    /* What a state's words say apart from its data, its records' names, numbers and dates taken out: two states of one look are twins
       only when these match, so a sheet whose words differ ("Make Savings the main goal?", "Savings gets what is left") is a look
       of its own, whichever a tab met first. */
    const wordsApart = (state) => {
      if (state.wordsApart === undefined) state.wordsApart = [...new Set([...state.lines].filter((line) => claimable(line)).map(namesOut))].sort().join("\n");
      return state.wordsApart;
    };
    const namesOut = (line) => {
      let text = line;
      for (const one of restNames) if (text.includes(one)) text = text.split(one).join("@");
      return datesOut(text);
    };
    /* Sheets kept, by their look apart from the data (`sheetLook`), and the notices kept over a page, the same way. */
    const sheetLooks = new Set();
    const noticesKept = new Set();
    /* The state each kept state was first reached from, and the versions of a surface that kept a sheet of their own (`versionOf`). */
    const keptFrom = new Map();
    const versionsKept = new Set();
    const versions = new Set();
    /* The pages a toast may show over: every kept state as it reads under its notices and its look. */
    /* In a one-page app the page under a toast is told by its words, numbers aside, and its structure: a save that only moved
       numbers (a category paid, an amount spent) leaves the page as it was explored. */
    const underKey = (read) =>
      WHOLE_APP
        ? `${structureOf(read)}|${[...new Set([...read.lines].filter((line) => !read.notices?.has(line) && !line.startsWith(PICKED)).map(wordsOf))].sort().join("\n")}`
        : keyOf(new Set([...read.lines].filter((line) => !read.notices?.has(line) && !line.startsWith(`${PICKED}look `))), read.surfaces);
    const seenUnder = new Set([underKey(first)]);
    /* The pages kept (no surface open), by their structure and their lines with numbers out, the looks of controls aside: a press that
       closes a surface or saves and leaves one of them with a mark moved or a number changed has left that page (`returned-fold`). */
    const pageLines = (read) => new Set([...read.lines].filter((line) => !read.notices?.has(line) && !line.startsWith(`${PICKED}look `)).map(wordsOf));
    const pagesKept = [];
    /* Alike: the kinds of element it shows (a mark's class moved aside) and its lines, each shared over all at `SAME_PAGE` or more. */
    const alikeSets = (a, b) => {
      const shared = [...a].filter((one) => b.has(one)).length;
      return shared / (a.size + b.size - shared || 1) >= SAME_PAGE;
    };
    const nearPage = (read) => {
      const lines = pageLines(read);
      const kinds = new Set(read.kinds ?? []);
      return pagesKept.find((one) => alikeSets(kinds, one.kinds) && alikeSets(lines, one.lines));
    };
    /* Returns what to take back should the state turn out not to be one (`undo` in `pressOne`). */
    const show = (lines) => {
      const added = [[...lines].filter((line) => !shownLines.has(line)), [...new Set([...lines].map(wordsOf))].filter((words) => !shownWords.has(words))];
      for (const line of lines) shownLines.add(line);
      for (const line of lines) shownWords.add(wordsOf(line));
      return () => {
        for (const line of added[0]) shownLines.delete(line);
        for (const words of added[1]) shownWords.delete(words);
      };
    };
    show(first.lines);
    /**
     * What kind of state a press reached, for the section it goes in on its page's canvas (`page-canvases.mjs`): what it opened
     * (a dialog, a menu or list, a tooltip), else what the control is (a search, a tab, a choice), else the page itself in
     * another arrangement. A press inside an open dialog or menu stays with it.
     */
    const SELECTION = new Set(["checkbox", "switch", "radio", "option", "menuitemradio", "menuitemcheckbox"]);
    const stateKindOf = (control, before, after) => {
      if (after.surfaces > before.surfaces) return after.role ?? "dialog";
      if (before.surfaces > 0 && after.surfaces >= before.surfaces) return screens.find((one) => one.id === before.id)?.stateKind ?? "dialog";
      /* A panel that opened over the page goes with the menus, and what is pressed inside it stays with it. */
      if (after.panels > (before.panels ?? 0)) return "menu";
      if ((before.panels ?? 0) > 0 && after.panels >= before.panels) return screens.find((one) => one.id === before.id)?.stateKind ?? "menu";
      if (control.kind === "hover") return "tooltip";
      if (control.kind === "fill") return "search";
      if (control.role === "tab") return "tab";
      if (SELECTION.has(control.role)) return "selection";
      return "page";
    };
    /* A one-page app's tabs are its pages: the page at rest names the app (`appName`) and every state the tab it shows (`tab`), so
       its canvas is grouped by tab (`page-canvases.mjs`). */
    const appName = WHOLE_APP ? titled(await page.evaluate(APP_NAME).catch(() => "")) || name || route : null;
    const restTab = WHOLE_APP ? await page.evaluate(TAB_NAME).catch(() => null) : null;
    /* What may prove a state, kept whole for each one: the lines two loads disagree on are taken out once the page is done (`moved`). */
    const claimPool = new Map();
    const rootClaims = steadyClaims([...first.lines].filter((line) => claimable(line) && line.length <= 60 && !datedText(line)));
    claimPool.set(rootId, rootClaims);
    screens.push({ id: rootId, label: name || route, note: `The page at ${route}`, route, kind: name || route, stateKind: "page", expect: rootClaims.slice(0, 2), steps: [], ...(WHOLE_APP && (await asksWholePage(page)) ? { fullPage: true } : {}), ...(WHOLE_APP ? { appName } : {}), ...(restTab ? { tab: restTab } : {}) });
    /* A phone-only app's desktop visit: the page as a desktop visitor first meets it, and nothing pressed from it. */
    if (PHONE_ONLY && device === "desktop") {
      await photograph(owner, screens[0]);
      return { route, device, name, screens, edges, links: [...links] };
    }
    const queue = [{ id: rootId, rank: [], structure: structureOf(first), kinds: first.kinds, title: first.title ?? null, door: "", steps: [], path: [], lines: first.lines, key: keyOf(first.lines, first.surfaces), depth: 0, surfaces: first.surfaces, panels: first.panels, parent: null, surfaceName: WHOLE_APP ? null : await page.evaluate(SURFACE_NAME).catch(() => null) }];
    /** Every state queued, by its key too: a one-page app's tab works on from the state a press left it on (`drainWhole`). */
    const records = [queue[0]];
    if (WHOLE_APP && first.surfaces === 0) pagesKept.push({ id: rootId, kinds: new Set(first.kinds ?? []), lines: pageLines(first) });
    const recordByKey = new Map([[queue[0].key, queue[0]]]);
    const enqueueState = (record) => {
      queue.push(record);
      records.push(record);
      if (!recordByKey.has(record.key)) recordByKey.set(record.key, record);
    };
    /**
     * One state, on one tab: load it (unless the tab already shows it), press every control it offers, keep what is new. The
     * page's own tab and any tab that helps it (a lane with no page left) run this on the page's one queue.
     */
    /**
     * Back to the state a try started from: Escape closes what the press opened. When that lands on a state on the way to it
     * (in a one-page app a sheet that showed its next level closes whole), the rest of the way is pressed again in place, with no
     * reload, and kept only when the page then reads exactly as the state did; anything else is a fresh load and replay.
     */
    const goBack = (w, state) =>
      timed("back", async () => {
        await w.page.keyboard.press("Escape").catch(() => undefined);
        w.trail = null;
        /* In a one-page app the surface is let close all the way (its slide out, its hiding), so the page under it reads as itself. */
        if (WHOLE_APP) await w.settle();
        else await w.page.waitForTimeout(150);
        const back = await w.read();
        const key = keyOf(back.lines, back.surfaces);
        if (key === state.key) return;
        const via = WHOLE_APP && state.path ? [...(state.chain ?? [])].reverse().find((one) => one.key === key) : null;
        if (via && (await timed("path", () => w.pressPath(state.path.slice(via.n), state.key)))) {
          backInPlace += 1;
          return;
        }
        await w.open(state).catch(() => undefined);
      });
    /** A new state watched until it holds still: two reads alike and no request of the page on its way, three seconds at most. */
    const waitStill = (w, from) =>
      timed("wait", async () => {
        const until = Date.now() + 3000;
        let last = from;
        let alike = 0;
        for (;;) {
          await w.page.waitForTimeout(WHOLE_APP ? 60 : 100);
          const now = await w.read();
          alike = keyOf(now.lines, now.surfaces) === keyOf(last.lines, last.surfaces) ? alike + 1 : 0;
          last = now;
          if ((alike >= 2 && w.inFlight() === 0) || Date.now() >= until) return now;
        }
      });
    /** In the app's order: the tab brought to `record` by a fresh load and the state's own presses, and checked to show it; twice at most. */
    const reachState = async (w, record) => {
      /* Another load of the state that reads otherwise in a few lines (a reading measured again): those lines name and prove nothing.
         One that differs only in its readings (`momentText`), with their numbers out the same, is the state itself. */
      /* `last`: a read the page has settled into, whose differing lines are kept as lines two loads disagree on (`moved`); a read
         taken while the page may still be filling in keeps none unless it shows the state. */
      const shows = (now, last = true) => {
        if (keyOf(now.lines, now.surfaces) === record.key) return true;
        if (!record.lines) return false;
        const differ = movedLines(record.lines, now.lines);
        const words = (lines) => [...lines].map(wordsOf).sort().join("\n");
        const same = now.surfaces === record.surfaces && differ.length > 0 && differ.every(momentText) && words(now.lines) === words(record.lines);
        if (same || last) for (const line of differ) moved.add(line);
        return same;
      };
      /* Reached from a fresh load by the state's own presses, its path or its steps (a code typed key by key that the quick path
         outruns, which the steps' waits do not): the tab stands where the capture's replay will, so what it finds next is the
         state's own (`trail`). */
      const reached = () => {
        if (record.path) w.trail = [...record.path];
        return true;
      };
      for (let tries = 0; tries < 2; tries += 1) {
        try {
          await w.open(record);
          if (shows(await w.read())) return reached();
        } catch {
          /* Tried once more from a fresh load. */
        }
      }
      /* Before the state is given up, its steps are replayed once more from a fresh load and the page is watched until it holds
         still with nothing on its way, as the press that found it was (`watchSettling`), a few seconds at most: content that lands
         a moment after the presses (data still coming back, a timer on a busy machine) is the state itself. Paid only by a state
         the two quick reaches missed (`again`). */
      return timed("again", async () => {
        try {
          await w.open(record.steps);
          for (const until = Date.now() + AGAIN_MS; ; ) {
            const now = await waitStill(w, await w.read());
            const last = Date.now() >= until;
            if (shows(now, last)) return reached();
            if (last) break;
            await w.settle();
          }
        } catch {
          /* Its steps did not replay: not reached. */
        }
        return false;
      }, record.id);
    };
    /** The lines two loads of one state disagreed on (`reachState`), never a claim. */
    const moved = new Set();
    /* Every press of the app's order that was not made, by state, each with why (`LOST_WHY`), so the closing note names every one:
       a press is either made or said, never dropped in silence. `notAgain` holds the states a fresh load and their own presses did
       not show again (the app showed something else that time). */
    const lostPresses = new Map();
    const notAgain = new Set();
    const lostFrom = (record, names, why) => {
      const lost = lostPresses.get(record.id) ?? new Map();
      lostPresses.set(record.id, lost);
      for (const one of names) if (one && !lost.has(one)) lost.set(one, why);
      if (why === LOST_WHY.notAgain) notAgain.add(record.id);
    };
    /** A state the capture cannot reach either (its presses do not replay on a fresh load): not kept. */
    const unreachable = (state) => {
      const at = screens.findIndex((one) => one.id === state.id);
      if (at > 0) screens.splice(at, 1);
      for (let i = edges.length - 1; i >= 0; i -= 1) if (edges[i].to === state.id || edges[i].from === state.id) edges.splice(i, 1);
    };
    const work = async (w, state, loaded) => {
      try {
        if (!loaded) await w.open(state);
      } catch {
        unreachable(state);
        return;
      }
      for (const control of await listControls(w.page, state)) {
        if (screens.length >= PER_PAGE) break;
        await pressOne(w, state, control, true);
      }
    };
    /** What the open state offers to press, in the order they are pressed (`state.controls` is kept for the states it leads to). */
    const listControls = async (page, state) => {
      const all = await page.evaluate(CONTROLS_IN_SURFACE, { overlays: OVERLAYS, wholeApp: WHOLE_APP }).catch(() => []);
      state.controls = new Set(all.map(controlKey));
      /* A state on the page itself (a tab switched, a panel opened) offers the controls it shares with the state before it a
         second time: only the ones it brought are pressed. A menu or dialog offers only its own anyway. */
      /* A state in the same surface as the one before it (the page, or one editor that fills the screen) offers only the
         controls it brought; a menu or dialog it opened offers all of its own. */
      /* In a one-page app the control that reached a state is offered again there: a key of a code typed one digit at a time, the
         next card of a story. */
      /* Inside an open sheet of a one-page app, a state reached by a key of a long set (a keypad's digit) offers every control
         again: what was typed changes what its buttons do (Spent with an amount and no note). */
      const offered =
        state.parent && state.surfaces <= state.parentSurfaces && !(WHOLE_APP && state.surfaces > 0 && state.typed)
          ? all.filter((one) => one.handler || (WHOLE_APP && controlKey(one) === state.via) || !state.parent.has(controlKey(one)))
          : all;
      /* A long open list of choices (languages, time zones, countries) shows the same page with another value: two of them
         are enough to see what a choice does. Tabs and radios on the page itself are all pressed. */
      /* A link is no press: it costs no load, so every one is kept, whatever its role and however many share its list (a section's
         menu of sub-pages, a list of records). Records of one template are explored once where the pages are queued. */
      const CHOICE = new Set(["option", "menuitemradio", "radio"]);
      const choices = offered.filter((one) => CHOICE.has(one.role) && !one.href);
      let sampled = state.surfaces > 0 && choices.length > 8 ? offered.filter((one) => one.href || !CHOICE.has(one.role) || choices.indexOf(one) < 2) : offered;
      /* The same for a list of plain buttons (more than eight under one parent, an open menu's items or a grid of photos on the
         page): two of them. */
      {
        /* Items of one list share their selector once the positions are taken out, wrapped or not; in a one-page app, and their look,
           so every kind of row in a list is opened. */
        const parentOf = (one) => (WHOLE_APP && one.group !== undefined ? `${one.role} ${one.group} ${one.look ?? ""}` : `${one.role} ${one.css.replace(/:nth-of-type\(\d+\)/g, "")}`);
        const count = new Map();
        for (const one of sampled) if (!one.href) count.set(parentOf(one), (count.get(parentOf(one)) ?? 0) + 1);
        const taken = new Map();
        sampled = sampled.filter((one) => {
          if (one.href || (count.get(parentOf(one)) ?? 0) <= 8) return true;
          one.ofMany = true;
          taken.set(parentOf(one), (taken.get(parentOf(one)) ?? 0) + 1);
          return taken.get(parentOf(one)) <= 2;
        });
      }
      /* The page's own controls before the app's frame (a sidebar, a top bar), which every page shares: the presses a state
         may take go to what is particular to it first. */
      /* Each control keeps its place in the list (`at`): a state's rank among its twins is the places of the presses that reach it.
         Only presses count against the cap; the links stay in their places. */
      let presses = PRESSES * 2;
      const listed = [...sampled.filter((one) => !one.frame), ...sampled.filter((one) => one.frame)];
      const kept = listed.filter((one) => one.href || presses-- > 0);
      if (ORDERED && kept.length < listed.length) lostFrom(state, listed.filter((one) => !kept.includes(one)).map((one) => one.name), LOST_WHY.cap);
      return kept.map((one, at) => ({ ...one, at }));
    };
    /**
     * Press one control of `state`, the page standing on it, and keep what it reached. With `stay` (every app but a one-page
     * one) the page is brought back to `state` afterwards, as before; without, it returns the state the page now stands on
     * (`{ at }`, a queued state, or null for a page that is no state worth working), so the tab works on from there. With a
     * `ticket` (`drainOrdered`) the press is made and read at once, and decided when its turn in the app's order comes.
     */
    const pressOne = async (w, state, control, stay, ticket = null) => {
      const { page, settle, read, open } = w;
      const here = { at: state };
      const restore = async () => {
        if (!stay) return { at: null };
        await open(state).catch(() => undefined);
        return here;
      };
      /* The state this press kept, when it is new (`newState` below). */
      let created = null;
      /* What keeping it recorded, taken back when its own presses do not reach it again. */
      const undo = [];
      const addOnce = (set, value) => {
        if (set.has(value)) return;
        set.add(value);
        undo.push(() => set.delete(value));
      };
      const back = async (key) => {
        if (!stay) {
          const at = (key && recordByKey.get(key)) ?? null;
          return { at };
        }
        await goBack(w, state);
        return here;
      };
      {
        /* In the app's order a link found, and a page a press left for, are taken in the press's turn, so the pages found come in
           one order every run. */
        if (control.href) {
          if (ticket) await ticket.enter();
          try {
            const target = new URL(control.href, base + route);
            const address = addressOf(target);
            if (target.origin === new URL(base).origin && !target.pathname.startsWith("/api/") && !target.pathname.startsWith("/design-canvas") && !SIGN_OUT_ROUTE.test(address)) links.add(address);
          } catch {
            /* An address that does not parse is no page. */
          }
          return here;
        }
        /* Ending the session would leave every later state signed out. */
        if (SIGN_OUT.test(control.name) || skipped(control.name)) return here;
        /* A tablet or phone has no pointer to rest on a control: its tooltips are no state a person sees. A submenu still opens. */
        if (touch && control.kind === "hover" && control.role !== "menuitem") return here;
        /* A one-page app's destructive controls (see `DESTRUCTIVE`): a confirmation is answered only when it erases everything, once.
           In the app's order (`ticket.reset`, given as the presses are handed out), so the same confirmation is answered every run. */
        if (WHOLE_APP && DESTRUCTIVE.test(control.name ?? "")) {
          if (/^undo\b/i.test(control.name)) return here;
          if (state.confirming) {
            if (ticket ? !ticket.reset : resetPressed || !WHOLE_RESET.test(control.name)) return here;
            if (!ticket) resetPressed = true;
          }
        }
        /* A one-page app: a control of a state with the same look as another (another record's sheet) is pressed on one of them, the
           twin that comes first in the app (`rank`), whichever a tab met first, so what it shows never depends on the order the tabs
           went. A twin presses it too when, there, it opened another surface (a sheet's next level, another tab): what it opens
           from this twin is kept only when its structure is new for that door (`foldInto`), so a goal with a date reaches its own
           Edit while another record's same Edit stays folded. A surface's own tap is always pressed, since each story keeps its cards.
           In the app's order (`ticket`) the twins are decided once the press has come back, when its turn comes: the twin first in
           the app has always come back by then. */
        let twin = null;
        let foldInto = null;
        const twinCheck = () => {
          if (!(WHOLE_APP && !control.handler && controlKey(control) !== state.via && state.depth > 0)) return null;
          twin = `${[...state.lines].find((line) => line.startsWith(`${PICKED}look `)) ?? ""}|${wordsApart(state)}|${control.kind}|${control.role}|${control.name}|${control.look ?? ""}`;
          const claim = pressedFrom.get(twin);
          if (!claim) pressedFrom.set(twin, { id: state.id, rank: state.rank ?? [], depth: state.depth, door: state.door ?? "", outcome: null });
          else if (claim.id !== state.id) {
            if (control.ofMany && (claim.door ?? "") !== (state.door ?? "") && !versionsKept.has(state.id)) {
              /* The same list reached through another door of the app (the categories from Settings): one of its rows is opened from
                 here too, so that door's part of the canvas has the way in (`versionOf` below). */
              foldInto = null;
            } else if (claim.outcome && (state.depth < claim.depth || (state.depth === claim.depth && rankBefore(state.rank ?? [], claim.rank ?? [])))) {
              /* A twin nearer the page (the tab's own list, met after a record's list), or first in the app at the same depth (`rank`,
                 whichever a tab met first): it presses the control too, and keeps what that shows apart from the data. */
              claim.rank = state.rank ?? [];
              claim.id = state.id;
              claim.depth = state.depth;
              claim.door = state.door ?? "";
              foldInto = claim.outcome;
            } else if (!claim.outcome) {
              /* The first twin's press has not come back yet: asked again once this state's other controls are pressed. */
              if (!ticket && !control.deferred && Array.isArray(state.tasks)) {
                state.tasks.push({ ...control, deferred: true });
                decided(state, control, "twin-wait", claim.id);
                return "wait";
              }
              /* Still unknown: pressed here too; what it shows is kept only when it is a look of its own (`sheetLook`, `deltaOf`). */
            } else if (claim.outcome.door) foldInto = claim.outcome;
            else {
              decided(state, control, "twin-skip", claim.id);
              return "skip";
            }
          }
          return null;
        };
        if (!ticket && twinCheck()) return here;
        /* This press is the twins' own (`claim`), whose outcome tells the other twins whether it is a door. */
        const ownClaim = () => (twin && pressedFrom.get(twin)?.id === state.id ? pressedFrom.get(twin) : null);
        const known = frameKey(control) ? scoped(frameKey(control)) : null;
        const before = known ? (ORDERED ? FROZEN.frame : framePressed).get(known) : undefined;
        if (before && before.route !== route) {
          if (ticket) await ticket.enter();
          if (before.landed) links.add(before.landed);
          return here;
        }
        /* What a press found outside the page, recorded in its turn when the press has one (`ticket`). */
        const afterTurn = [];
        const inTurn = (record) => (ticket && !ticket.entered ? afterTurn.push(record) : record());
        const remember = (outcome) => {
          const frames = ORDERED ? ownFrame : framePressed;
          if (known && (control.frame || outcome.shared) && !frames.has(known)) frames.set(known, { route, ...outcome });
        };
        /* The press and what it shows, read from the page alone; the decisions on it come after (`ticket.enter`). */
        let heldBefore = 0;
        let writesBefore = 0;
        let refusedBefore = 0;
        let baseline = null;
        let step = null;
        let byText = false;
        let pressOrigin = null;
        let after = null;
        let fleeting = false;
        let firstKey = null;
        /* In the app's order, what a press that changed the page settles into is watched before its turn (`settled`), as it would
           have been at once: the wait for the turn must not change what it shows. */
        let settled = null;
        const watchSettling = async (from) => {
          /* Watched until it holds still (two reads alike, nothing on its way), never a fixed pause: a notice that goes on a short
             timer has already gone (`settle` waits out the page's short timers). */
          if (!WHOLE_APP) return { after: from, later: await waitStill(w, from) };
          let now = from;
          let later = await waitStill(w, now);
          for (let tries = 0; tries < 6 && [...later.lines].some((line) => claimable(line) && !now.lines.has(line)); tries += 1) {
            now = later;
            await page.waitForTimeout(600);
            later = await read();
          }
          return { after: now, later };
        };
        const observe = async () => {
          heldBefore = WHOLE_APP ? await heldTimers(page) : 0;
          writesBefore = WHOLE_APP ? await writesOf(page) : 0;
          refusedBefore = w.refused();
          baseline = await page.evaluate(LOADING_NOW, LOADING_MARKS).catch(() => null);
          step = await stepFor(page, control);
          /* The arrow starts at the control: by its words when they name one place on the page, else by its selector. */
          byText = control.name && (await page.evaluate(TEXT_PLACES, control.name).catch(() => 0)) === 1;
          pressOrigin = originFor(control, step, byText);
          try {
            /* What floats over the page before the press, so a popover the press opens is told from it (`FLOATING`). */
            if (WHOLE_APP && state.surfaces === 0) await page.evaluate(FLOATING, true).catch(() => undefined);
            /* Pressed directly, with a short wait: the control was just found on this surface. The step is what the capture replays. */
            const target = page.locator(`css=${control.css}`).first();
            /* A control out of view is brought in as the frame's `scroll` step brings it (steps.mjs), so the page stands where the
               capture's will. */
            const timeout = ticket?.patient ? PRESS_AGAIN_MS : 1500;
            if (control.below) await target.evaluate(SCROLL_STEP, null, { timeout });
            await timed("press", async () => {
              if (control.kind === "hover") await target.hover({ timeout });
              else if (control.kind === "fill") await target.fill("a", { timeout });
              else await target.click({ timeout });
            });
            if (control.kind !== "hover") await pointerAway(page);
            if (w.trail) w.trail.push({ kind: control.kind, css: control.css, ...(control.below ? { below: true } : {}) });
          } catch {
            /* Not pressed after all: a twin state may still press it. In the app's order the press is tried once more (`runTicket`). */
            if (ownClaim() && !ownClaim().outcome) pressedFrom.delete(twin);
            if (ticket) ticket.notPressed = true;
            return "restore";
          }
          await timed("settle", () => settle());
          /* What a press fetched (a dialog filled from the server) is read once it has come, three seconds at most, whatever the
             speed of the machine or the server. */
          if (ORDERED && w.inFlight() > 0) {
            await timed("data", async () => {
              for (const until = Date.now() + 3000; w.inFlight() > 0 && Date.now() < until; ) await page.waitForTimeout(50);
            });
            await timed("settle", () => settle());
          }
          const landed = new URL(page.url());
          /* Out of the opened part (an editor's Back to its list) is out of the area explored, like leaving the page. */
          const anchorGone = ANCHOR ? !(await anchorShown(page)) : false;
          if (anchorGone) return "restore";
          if (addressOf(landed) !== addressOf(new URL(base + route))) {
            const left = SIGN_OUT_ROUTE.test(addressOf(landed)) ? null : addressOf(landed);
            inTurn(() => {
              if (left) links.add(left);
              remember({ landed: left });
            });
            return "restore";
          }
          /* A refused save is no state, and waits for nothing: what it shows ("Saving...") would never end. */
          if (w.refused() > refusedBefore) return "restore";
          /* What a press opened is read once it has loaded (only what it brought counts, so a loaded page waits for nothing); one
             still saying it is loading after the capture's budget is not kept. */
          if (await loadedEnough(page, PRESS_LOAD_MS, baseline)) return "restore";
          after = await read();
          /* A press that started a held timer reached content that would turn on its own: the state is fleeting. */
          fleeting = WHOLE_APP && (await heldTimers(page)) > heldBefore;
          firstKey = keyOf(after.lines, after.surfaces);
          settled = ticket && firstKey !== state.key ? await watchSettling(after) : null;
          return null;
        };
        if ((await observe()) === "restore") {
          /* A press the browser did not make is not decided here: it is made again before its turn (`runTicket`). */
          if (ticket && !ticket.notPressed) {
            await ticket.enter();
            for (const record of afterTurn) record();
          }
          return restore();
        }
        if (ticket) {
          await ticket.enter();
          /* The page's cap is filled in the app's order: what a later press found is not kept. */
          if (screens.length >= PER_PAGE) return here;
          /* A page that moved on while the press waited for its turn (a notice gone) is pressed again from a fresh load, so what the
             decisions read from the page is what the press showed. */
          if (settled) {
            const now = await read();
            if (keyOf(now.lines, now.surfaces) !== keyOf(settled.later.lines, settled.later.surfaces)) {
              if (!(await reachState(w, state))) return here;
              if ((await observe()) === "restore") return restore();
            }
          }
          if (twinCheck() === "skip") return here;
        }
        /* What a new state is proved by: the words still there a moment later. Read only for a press that would make a new
           state: one already kept, or one that says nothing new, costs no wait. */
        let stays = null;
        /* A surface's own tap turns a card: a card is told by its words and its numbers, so each story keeps its cards. */
        /* The control that reached this state, pressed again, goes on when the look moves on (a code's next dot under its own title),
           though no single line is new. */
        const lookLine = (lines) => [...lines].find((line) => line.startsWith(`${PICKED}look `));
        const again = WHOLE_APP && controlKey(control) === state.via;
        /* New words say something new (numbers aside), and in a one-page app so does a structure no kept state shows (`structureOf`:
           an error under a form, a note filled in): the count of a look's elements (a longer list, a second row ticked) is data. */
        /* New, in a one-page app: words never shown (numbers aside); words this control has not shown yet, though another one did (a
           second form's empty answer); a change of structure this control has not made yet (`deltaOf`: an element it brings, never
           how many rows are ticked); a key of a long set typed into a sheet of a structure of its own (what the sheet's buttons do
           next depends on it); the control that reached the state moving its look on (a code's next dot). */
        const saysNew = (lines, read) =>
          [...lines].some((line) => (control.handler ? !shownLines.has(line) : !(WHOLE_APP && line.startsWith(`${PICKED}look `)) && !shownWords.has(wordsOf(line)))) ||
          (WHOLE_APP && !control.handler && read.surfaces === state.surfaces && [...lines].some((line) => claimable(line) && !state.lines.has(line) && !(momentText(line) && [...state.lines].some((one) => wordsOf(one) === wordsOf(line))) && !changesKept.has(`${pressOf(control)}|${wordsOf(line)}`))) ||
          (WHOLE_APP && !control.handler && !changesKept.has(`${pressOf(control)}|${deltaOf(state, read)}`)) ||
          (WHOLE_APP && control.ofMany && read.surfaces > 0 && !changesKept.has(`typed|${structureOf(read)}`)) ||
          (again && lookLine(lines) !== lookLine(state.lines) && !seen.has(keyOf(lines, after.surfaces)));
        const mayBeNew = !seen.has(firstKey) && (after.surfaces > state.surfaces || saysNew(after.lines, after));
        if (mayBeNew && firstKey !== state.key) {
          let later;
          if (settled) ({ after, later } = settled);
          else if (WHOLE_APP) {
            later = await waitStill(w, after);
            /* In a one-page app, what is still changing (a status on its way to its answer) is read again until it holds still. */
            for (let tries = 0; tries < 6 && [...later.lines].some((line) => claimable(line) && !after.lines.has(line)); tries += 1) {
              after = later;
              await page.waitForTimeout(600);
              later = await read();
            }
          } else {
            await page.waitForTimeout(after.surfaces === state.surfaces ? 1200 : 600);
            later = await read();
          }
          stays = later.lines;
          /* A change in place may be a toast on its way out: only what stayed is the state. */
          if (after.surfaces === state.surfaces) after = { ...after, lines: new Set([...after.lines].filter((line) => stays.has(line))) };
          if (later.surfaces === after.surfaces) after = { ...after, structure: later.structure, kinds: later.kinds, title: later.title };
        }
        const key = keyOf(after.lines, after.surfaces);
        /* Pressed on a twin, what the press changed the twins' presses already changed: the same look with other data (`folded`). */
        const delta = WHOLE_APP ? deltaOf(state, after) : "";
        const folded = Boolean(foldInto?.structures.has(delta));
        /* The twins' own press tells them whether the control is a door: it opened or closed a surface, or put another one up. */
        const claimed = ownClaim();
        if (claimed) {
          const title = after.surfaces > 0 ? await page.evaluate(SURFACE_TITLE).catch(() => null) : null;
          claimed.outcome ??= { door: false, structures: new Set() };
          if (after.surfaces > 0 && title !== (state.surfaceTitle ?? null)) claimed.outcome.door = true;
          addOnce(claimed.outcome.structures, delta);
        } else if (foldInto && !folded) addOnce(foldInto.structures, delta);
        /* A one-page app: a press that changed nothing leaves the page as the state was, so the next control is pressed right here. */
        if (WHOLE_APP && key === state.key) {
          /* Nothing shown changed, but the app may still hold what the press did (a story marked watched, an entry picked, a
             value kept for later): the tab's presses are no longer a way any fresh load takes (`trail`), so what it reaches next is
             checked from a fresh load before it is kept or drawn. */
          w.trail = null;
          decided(state, control, "unchanged");
          return here;
        }
        if (folded) {
          decided(state, control, "twin-fold", pressedFrom.get(twin)?.id);
          return back(key);
        }
        /* A control out of view is brought into it first, as the capture will need to (`below`). */
        const steps = [...state.steps, ...(control.below ? [scrollStepFor(step)] : []), step];
        if (steps.length > MAX_STEPS) {
          return restore();
        }
        if (w.refused() > refusedBefore) {
          return restore();
        }
        const elsewhere = ORDERED ? FROZEN.surfaces : surfacesSeen;
        if (after.surfaces > 0 && elsewhere.has(scoped(key)) && elsewhere.get(scoped(key)) !== route) {
          remember({ shared: true });
          decided(state, control, "surface-elsewhere");
          return back(key);
        }
        const surfacesHere = ORDERED ? ownSurfaces : surfacesSeen;
        if (after.surfaces > 0 && !surfacesHere.has(scoped(key))) {
          surfacesHere.set(scoped(key), route);
          undo.push(() => surfacesHere.delete(scoped(key)));
        }
        remember({});
        let to = seen.get(key);
        /* New only when it opens something or says something new: a slider step that only moves a number is the same state. */
        const adds = after.surfaces > state.surfaces || saysNew(after.lines, after);
        const traced = TRACE && [...after.lines].some((line) => line.includes(TRACE));
        if (traced) console.log(`trace: ${state.id} + ${control.name} -> ${to ?? "new"} adds=${adds} fleeting=${fleeting} trail=${Boolean(w.trail)}`);
        /* A sheet opened deeper than the page at rest (each of whose records' sheets is kept) shows a look already kept when its title,
           its structure and its words match one, the records' names and every number and date aside: another record's same sheet. */
        const sheetLook =
          WHOLE_APP && state.depth > 0 && !fleeting && after.surfaces > 0 && after.title && delta.startsWith("open ")
            ? `${namesOut(after.title)}|${structureOf(after)}|${[...new Set([...after.lines].filter((line) => !line.startsWith(`${PICKED}look `) && !after.notices?.has(line)).map(namesOut))].sort().join("\n")}`
            : null;
        if (!to && sheetLook && sheetLooks.has(sheetLook)) {
          decided(state, control, "look-fold");
          return back(key);
        }
        /* Taken at once, before any wait: another tab opening the same look meanwhile folds into this one. */
        if (!to && sheetLook) addOnce(sheetLooks, sheetLook);
        /* A press that saved (it wrote the app's storage) and left a page that differs from one kept by its data alone (numbers moved, a
           record somewhere else) is that page: folded, unless it brings a notice of a kind not kept yet. The tab's app now holds the
           saved data, so what it shows next is checked from a fresh load. */
        const noticeLook = WHOLE_APP ? [...(after.notices ?? [])].map(namesOut).sort().join("\n") : "";
        const wrote = !to && WHOLE_APP && after.surfaces === 0 && (await writesOf(page)) > writesBefore;
        if (wrote) {
          w.trail = null;
          if (seenUnder.has(underKey(after)) && (!noticeLook || noticesKept.has(noticeLook))) {
            decided(state, control, "saved-fold");
            return { at: null };
          }
        }
        /* A press that closed a surface or saved, back on a page already kept but for a mark moved or a number changed (a story
           watched, a total updated): it leads to that page, which stays the one state, unless it brings a notice not kept yet. */
        if (!to && WHOLE_APP && after.surfaces === 0 && (state.surfaces > 0 || wrote) && (!noticeLook || noticesKept.has(noticeLook))) {
          const near = nearPage(after);
          if (near) {
            decided(state, control, "returned-fold", near.id);
            return wrote ? { at: null } : back(key);
          }
        }
        if (wrote && noticeLook) addOnce(noticesKept, noticeLook);
        if (!to && !adds) {
          decided(state, control, "adds-nothing", [...after.lines].filter((line) => !state.lines.has(line)).map((line) => `${line}${shownWords.has(wordsOf(line)) ? "" : "*"}`).join(" ~ ").slice(0, 300));
          return back(key);
        }
        const short = [...after.lines].filter((line) => line.length <= 60);
        if (!to && short.length === 0) {
          return restore();
        }
        let label = "";
        /* What a press to a surface with no name of its own opened (`whatOpened`): it tells one list's rows from controls that only
           share a name. */
        let doorOpened = "";
        /* The state this press kept, when it is new. */
        let newState = null;
        if (!to) {
          undo.push(show(after.lines));
          /* In a one-page app a sheet keeps its last title while it is hidden: the title is the visible surface's, or none. */
          let surface = WHOLE_APP ? (after.surfaces > 0 ? await page.evaluate(SURFACE_TITLE).catch(() => null) : null) : await page.evaluate(SURFACE_NAME).catch(() => null);
          /* Still inside the surface the press started in (a full-screen editor is one dialog): the press names the state. */
          if (surface && surface === state.surfaceName) surface = null;
          const roleWord = { tab: "Tab", menuitem: "Menu Item", checkbox: "Option", switch: "Switch", combobox: "Menu", link: "Link" }[control.role] ?? "Control";
          /* A control named only as an icon names nothing: the first words the state adds say what it is. */
          const added = [...after.lines].find((line) => claimable(line) && !state.lines.has(line) && line.length <= 40 && !datedText(line) && !momentText(line));
          /* A surface's own tap (a story's next card) is named by what the card adds. */
          if (control.handler) surface = null;
          /* A reading in a name ("CLS 0.108 Needs improvement", "621 ms") is the moment's, not the state's: the words around it name it
             (`steadyName`), and a name that is nothing but readings gives way to the next one. */
          const pressedName = control.name && control.name !== "Icon" && !control.handler && !datedText(control.name) ? steadyName(control.name) : "";
          label = titled((surface ? steadyName(surface) : "") || pressedName || added || `${name} ${roleWord}`).split(" ").slice(0, 6).join(" ");
          if (!surface) doorOpened = whatOpened(state.lines, [...after.lines].filter((line) => !line.startsWith(PICKED)));
          /* Another tab may have kept this very state while this one was reading it. */
          to = seen.get(key);
        }
        /* One list's items share their selector once positions are taken out, or their name once its data is (an SKU, a number). */
        /* A surface's own press handler is no list item: each tap on a story is its next card. */
        const listKeys = to || control.handler || (WHOLE_APP && controlKey(control) === state.via)
          ? []
          : [
              ...(control.css ? [`css ${control.role} ${control.css.replace(/:nth-of-type\(\d+\)/g, "")}|${label}${doorOpened ? `|${doorOpened}` : ""}`] : []),
              ...(/\d/.test(control.name ?? "") ? [`name ${control.role} ${String(control.name).replace(/\S*\d\S*/g, "#")}|${label}${doorOpened ? `|${doorOpened}` : ""}`] : []),
              /* In a one-page app one sheet shows many surfaces in turn: a list is one surface's, by its title; and each kind of row
                 (its own look: a row with a note, money got back) is a door of its own. */
            ].map((one) => (WHOLE_APP ? `${one}|${state.surfaceTitle ?? ""}|${control.look ?? ""}` : one));
        /* In a one-page app two doors of one state to alike surfaces (two stories) are two doors; the same door again from
           another state (a record's History from each record's sheet) is one list. */
        /* A door that starts content turning on its own (a story, `fleeting`) is never one list with another: each story's cards
           are its own, whichever view (the quarter's, the half-year's) shows its circle. In a one-page app the door nearest the page
           is the list's, whichever a tab met first: one opened from a state fewer presses deep opens it again, so what it leads to
           (the trends' Earlier, met first from a story closed back to them) never depends on the order the tabs went. */
        /* In a one-page app a list's door opens again only what it has not opened yet: another record's sheet of the same structure is
           the same look with other data, whichever state or row a tab met first; a sheet with an element the others lack (a note, a
           date row, an error) is a look of its own. */
        const opened = (one) => listOpened.get(one);
        const shut = listKeys.some((one) => listOpened.has(one) && !(WHOLE_APP && (opened(one).id === state.id || opened(one).depth > state.depth)));
        if (!fleeting && shut) {
          if (traced) console.log(`trace: dropped as a list door already opened: ${listKeys.join(" ; ")}`);
          decided(state, control, "list-door", listKeys.join(" ; "));
          return back(key);
        }
        for (const one of listKeys) if (!listOpened.has(one) || (WHOLE_APP && opened(one).depth > state.depth)) listOpened.set(one, { id: state.id, depth: state.depth });
        for (const one of listKeys) {
          if (!listFolds.has(one)) listFolds.set(one, new Set());
          addOnce(listFolds.get(one), deltaOf(state, after));
        }
        /* A state already kept takes nothing from this press (a shorter way in, an arrow) unless the state's own presses and this
           one reach it from a fresh load, as the capture and Open will press them: a tab that came here another way (working on
           from where a press left it) holds what earlier presses left in the app (an entry selected, a story watched), so what this
           press showed there is no part of the state's way. Reached again from a load, it counts; else the press is tried once more
           from the state's own presses. */
        /* A way in replaces a kept state's when it is shorter, or as short and first in the app (`rank`): which tab met the state
           first never decides its steps. */
        const ownRank = [...(state.rank ?? []), control.at ?? PRESSES * 2];
        const betterWay = (kept) => {
          if (kept.steps.length !== steps.length) return kept.steps.length > steps.length;
          const record = WHOLE_APP ? recordByKey.get(key) : null;
          return Boolean(record && record.id === kept.id && record.rank && rankBefore(ownRank, record.rank));
        };
        if (to && WHOLE_APP && state.path && to !== state.id) {
          const path = [...state.path, { kind: control.kind, css: control.css, ...(control.below ? { below: true } : {}) }];
          const came = Boolean(w.trail) && w.trail.length === path.length && w.trail.every((one, at) => one.kind === path[at].kind && one.css === path[at].css);
          const kept = screens.find((one) => one.id === to);
          const takes = (kept && !kept.network && betterWay(kept)) || ((depthOf.get(to) ?? 0) > state.depth && !edges.some((one) => one.from === state.id && one.to === to));
          if (takes && !came) {
            let again = false;
            try {
              await w.open([]);
              again = await timed("path", () => w.pressPath(path, key));
              if (!again) {
                const now = await waitStill(w, await w.read());
                again = keyOf(now.lines, now.surfaces) === key;
              }
              w.trail = again ? [...path] : null;
            } catch {
              again = false;
            }
            if (!again) {
              if (traced) console.log(`trace: ${state.id} + ${control.name} -> ${to} not taken: its own presses do not reach it`);
              decided(state, control, "known-unreachable", to);
              for (const one of undo.reverse()) one();
              if (!control.retried) {
                try {
                  await w.open(state);
                } catch {
                  return { at: null };
                }
                if (w.trail && w.trail.length === (state.path?.length ?? -1)) return pressOne(w, state, { ...control, retried: true }, stay, ticket);
              }
              return { at: null };
            }
          }
        }
        /* A state another tab reached through more presses (one tab works a deeper state while another still works the page) is
           kept with the shortest way to it, and its arrow comes from the nearer state. */
        const reached = to ? screens.find((one) => one.id === to) : null;
        /* A row's sheet kept through another door of the app keeps that door's way in: this door gets a sheet of its own (`versions`). */
        const otherDoor = WHOLE_APP && control.ofMany && reached && (keptFrom.get(to)?.door ?? "") !== (state.door ?? "");
        if (reached && !reached.network && !otherDoor && betterWay(reached)) {
          const shorter = reached.steps.length > steps.length;
          reached.steps = steps;
          if (WHOLE_APP && recordByKey.get(key)?.id === to) recordByKey.get(key).rank = ownRank;
          /* Its controls were listed as the state it came from left them (the ones that state shared were left out): listed again
             from this nearer one, so the tab's own list presses what a record's list already had (This week, All time). */
          const record = recordByKey.get(key);
          if (WHOLE_APP && record && record.id === to) record.depth = Math.min(record.depth, state.depth + 1);
          if (shorter && WHOLE_APP && record && record.id === to && record.parent !== state.controls) {
            record.parent = state.controls;
            record.parentSurfaces = state.surfaces;
            record.relist = true;
          }
          if (shorter) {
            depthOf.set(to, state.depth + 1);
            for (let i = edges.length - 1; i >= 0; i -= 1) if (edges[i].to === to && (depthOf.get(edges[i].from) ?? 0) > state.depth) edges.splice(i, 1);
          }
        }
        if (!to) {
          to = idOf(`${pageId}-${idPart(label)}`);
          /* Taken at once, before any wait: two tabs naming a state alike never share an id. */
          for (let n = 2; screens.some((one) => one.id === to) || idsTaken.has(to); n += 1) to = idOf(`${pageId}-${idPart(label)}-${n}`);
          idsTaken.add(to);
          seen.set(key, to);
          baseOfId.set(to, `${pageId}-${idPart(label)}`);
          lookOfId.set(to, structureOf(after));
          keyOfId.set(to, key);
          const kept = to;
          undo.push(() => {
            if (seen.get(key) === kept) seen.delete(key);
            idsTaken.delete(kept);
            if (recordByKey.get(key)?.id === kept) recordByKey.delete(key);
          });
          /* Words that are gone a moment later (a toast) prove nothing the capture can read: claims keep the ones that stay. */
          if (!stays && settled) stays = settled.later.lines;
          else if (!stays) {
            await page.waitForTimeout(600);
            stays = (await read()).lines;
          }
          const added = steadyClaims([...after.lines].filter((line) => claimable(line) && !state.lines.has(line) && line.length <= 60 && stays.has(line) && !datedText(line)));
          const own = steadyClaims([...after.lines].filter((line) => claimable(line) && line.length <= 60 && stays.has(line) && !datedText(line)));
          /* A claim is a line the capture reads where its picture shows it (`readClaims`): a line below a sheet's fold, in a sheet
             that scrolls inside itself, or under a bar fixed to the window's bottom, is in the page and in no picture. */
          /* A toast over a page already kept (`toastOnly`) is what this state adds: it is framed as the screen shows it, never the
             whole long page under it, so the picture shows the toast and not one more copy of the page. */
          const toastOnly = WHOLE_APP && after.notices.size > 0 && seenUnder.has(underKey(after));
          /* The same for a menu or popover opened over the page itself, which stays as it was under it: a menu or a tooltip, a panel
             that leaves the page in play, or something floating that holds every word the press added and hides none of the page's. */
          let overOnly = false;
          if (WHOLE_APP && !fleeting && state.surfaces === 0) {
            if (after.surfaces > state.surfaces) overOnly = after.role === "menu" || after.role === "tooltip";
            else if ((after.panels ?? 0) > (state.panels ?? 0)) overOnly = true;
            else {
              const floating = new Set((await page.evaluate(FLOATING, false).catch(() => [])).flatMap((text) => [...linesOf(text)]));
              const words = (lines) => [...lines].filter((line) => claimable(line));
              overOnly = floating.size > 0 && words(after.lines).every((line) => state.lines.has(line) || floating.has(line)) && words(state.lines).every((line) => after.lines.has(line));
            }
          }
          const atScreen = toastOnly || overOnly;
          /* In every run, not only a one-page app's: outside one, a state asks for no `fullPage`, so its picture is one screenful. */
          const wholeShot = WHOLE_APP && !atScreen && (await decideWholePage(page, { fullPage: true }));
          const shown = (await readClaims(page, { claims: own, wholePage: wholeShot }).catch(() => null))?.seen ?? null;
          const readable = (lines) => (shown ? lines.filter((line) => shown.has(line)) : lines);
          const fresh = readable(added);
          const stateKind = stateKindOf(control, state, after);
          const surface = stateKind === "dialog" || stateKind === "menu" || stateKind === "tooltip" ? await page.evaluate(SURFACE_TITLE).catch(() => null) : null;
          /* Where a one-page app's state belongs on its canvas (`page-canvases.mjs`): the tab it shows, a press in the app's frame
             (a door beside the tabs, such as Settings), the first run that confirming an erase of everything leads to, and the
             heading of the list the pressed row sits under. */
          const tab = WHOLE_APP ? await page.evaluate(TAB_NAME).catch(() => null) : null;
          const firstRun = WHOLE_APP && Boolean(state.confirming) && DESTRUCTIVE.test(control.name ?? "") && WHOLE_RESET.test(control.name ?? "");
          const group = WHOLE_APP && control.css ? await page.evaluate(GROUP_NAME, control.css).catch(() => null) : null;
          /* A state that shows a message (a toast, a banner) is one screenful, as the person sees it, even when the action also
             changed the page under it: the message is the point of the state, never one more copy of the long page. */
          const whole = WHOLE_APP && !atScreen && after.notices.size === 0 && (await asksWholePage(page));
          screens.push({
            id: to,
            label: label.slice(0, 48),
            /* A control named by its whole card ("Export Report. Downloads this month as a PDF") is named by its first sentence. */
            note: `${control.kind === "hover" ? "Pointing at" : "After pressing"} ${titled(control.name).split(/[.!?]\s/)[0].replace(/[.!?]$/, "") || "a control"}`,
            route,
            kind: name || route,
            stateKind,
            ...(surface ? { surface } : {}),
            steps,
            /* What proves it: the lines it adds, else its own short lines, so every state claims something. */
            expect: (fresh.length > 0 ? fresh : readable(own)).slice(0, 2),
            ...(fleeting ? { fleeting: true } : {}),
            /* The message it shows over the page (a toast, a banner): what names a page a press left behind. */
            ...(WHOLE_APP && after.notices.size > 0 ? { notice: String([...after.notices][0]).slice(0, 60) } : {}),
            /* A one-page app's state is photographed whole when the page itself is what it shows: not a toast or a menu over a
               page already kept, nor a state with a dialog, sheet, menu or popover open (`asksWholePage`). */
            ...(whole ? { fullPage: true } : {}),
            ...(tab ? { tab } : {}),
            ...(WHOLE_APP && control.frame ? { frame: true } : {}),
            ...(firstRun ? { firstRun: true } : {}),
            ...(group ? { group } : {}),
          });
          claimPool.set(to, [...new Set([...fresh, ...readable(own)])]);
          depthOf.set(to, state.depth + 1);
          newState = screens.at(-1);
          /* A state the app's frame opened (a control outside the page's main area), settled when the page is written (`finish`). */
          if (known && control.frame) frameOf.set(to, known);
          created = to;
          if (LINES_FILE) LINES.set(to, [...after.lines]);
          pickedOf.set(to, [...after.lines].filter((line) => line.startsWith(PICKED) && !line.startsWith(`${PICKED}look `)).sort().join("\n"));
          /* A destructive press that put up a surface of another title (the visible one's) opened a confirmation. */
          const surfaceTitle = WHOLE_APP ? await page.evaluate(SURFACE_TITLE).catch(() => null) : null;
          const confirming = WHOLE_APP && DESTRUCTIVE.test(control.name ?? "") && surfaceTitle !== null && surfaceTitle !== state.surfaceTitle;
          /* A toast over a page already kept is kept, and nothing is pressed under it: the page is the one already explored. */
          addOnce(seenUnder, underKey(after));
          if (WHOLE_APP && after.surfaces === 0 && after.notices.size === 0) {
            const kept = { id: to, kinds: new Set(after.kinds ?? []), lines: pageLines(after) };
            pagesKept.push(kept);
            undo.push(() => pagesKept.splice(pagesKept.indexOf(kept), 1));
          }
          if (WHOLE_APP) {
            for (const line of after.lines) if (claimable(line) && !state.lines.has(line)) addOnce(changesKept, `${pressOf(control)}|${wordsOf(line)}`);
            addOnce(changesKept, `${pressOf(control)}|${deltaOf(state, after)}`);
            if (control.ofMany && after.surfaces > 0) addOnce(changesKept, `typed|${structureOf(after)}`);
            if (sheetLook) addOnce(sheetLooks, sheetLook);
            if (noticeLook) addOnce(noticesKept, noticeLook);
          }
          keptFrom.set(to, state);
          if (state.depth + 1 < DEPTH && !toastOnly) enqueueState({ ...(PICTURE_LED ? { claimed: true } : {}), id: to, rank: [...(state.rank ?? []), control.at ?? PRESSES * 2], structure: structureOf(after), kinds: after.kinds, title: after.title ?? null, door: state.depth === 0 ? (control.frame ? control.name : "") : (state.door ?? ""), via: controlKey(control), typed: Boolean(control.ofMany) && after.surfaces > 0, steps, path: state.path ? [...state.path, { kind: control.kind, css: control.css, ...(control.below ? { below: true } : {}) }] : null, chain: [...(state.chain ?? []), { key: state.key, n: state.path?.length ?? 0 }], lines: after.lines, key, depth: state.depth + 1, surfaces: after.surfaces, panels: after.panels, parentSurfaces: state.surfaces, parent: state.controls, surfaceName: WHOLE_APP ? surfaceTitle : ((await page.evaluate(SURFACE_NAME).catch(() => null)) ?? state.surfaceName), surfaceTitle, confirming });
        }
        const arrowFor = to !== state.id && (depthOf.get(to) ?? 0) > state.depth && !edges.some((one) => one.from === state.id && one.to === to);
        /* The arrow starts at the control: where the state's picture shows it (`photograph`), else by its words or its selector. An arrow
           whose control the picture does not show (below a sheet's fold) starts at the frame. */
        if (arrowFor && !edges.some((one) => one.from === state.id && one.to === to)) {
          const pictured = state.originOf?.get(controlKey(control));
          const origin = state.originOf ? (pictured && state.originBoxes?.has(pictured) ? pictured : null) : pressOrigin;
          edges.push({ from: state.id, to, label: edgeLabel(control), ...(origin ? { origin } : {}) });
        }
        /* A sheet already kept, opened again from another version of the surface it was opened from, reached through another door of
           the app (the categories reached from Settings, with their way back to Settings, beside the ones reached from the page): one
           of the sheets it opens is kept from this version too, so that door's part of the canvas shows the way in and the way back.
           Once per version; not explored further. */
        const from = to && !newState ? keptFrom.get(to) : null;
        const ownWay = state.path ? [...state.path, { kind: control.kind, css: control.css, ...(control.below ? { below: true } : {}) }] : null;
        const onOwnWay = Boolean(w.trail && ownWay) && w.trail.length === ownWay.length && w.trail.every((one, at) => one.kind === ownWay[at].kind && one.css === ownWay[at].css);
        if (WHOLE_APP && control.ofMany && from && from.id !== state.id && after.surfaces > 0 && state.surfaceTitle && from.surfaceTitle === state.surfaceTitle && (from.door ?? "") !== (state.door ?? "") && !versionsKept.has(state.id)) {
          versionsKept.add(state.id);
          /* Its picture is taken where its own presses lead from a fresh load. */
          let there = onOwnWay;
          if (!there && ownWay) {
            try {
              await w.open([]);
              there = await timed("path", () => w.pressPath(ownWay, key));
              w.trail = there ? [...ownWay] : null;
            } catch {
              there = false;
            }
          }
          if (!there) return { at: null };
          const original = screens.find((one) => one.id === to);
          const title = original ? await page.evaluate(SURFACE_TITLE).catch(() => null) : null;
          if (original && title !== state.surfaceTitle) {
            let id = idOf(`${pageId}-${idPart(original.label)}`);
            for (let n = 2; screens.some((one) => one.id === id) || idsTaken.has(id); n += 1) id = idOf(`${pageId}-${idPart(original.label)}-${n}`);
            idsTaken.add(id);
            baseOfId.set(id, `${pageId}-${idPart(original.label)}`);
            keyOfId.set(id, key);
            const tab = await page.evaluate(TAB_NAME).catch(() => null);
            const { id: _id, steps: _steps, tab: _tab, frame: _frame, firstRun: _first, ...rest } = original;
            const version = { ...rest, id, steps, ...(tab ? { tab } : {}) };
            screens.push(version);
            versions.add(id);
            depthOf.set(id, state.depth + 1);
            if (LINES_FILE) LINES.set(id, [...after.lines]);
            const pictured = state.originOf?.get(controlKey(control));
            const origin = state.originOf ? (pictured && state.originBoxes?.has(pictured) ? pictured : null) : pressOrigin;
            edges.push({ from: state.id, to: id, label: edgeLabel(control), ...(origin ? { origin } : {}) });
            decided(state, control, "version", id);
            /* Decided: the next press in the app's order goes on while this picture is taken. */
            ticket?.leave();
            if (PHOTOGRAPH) await photograph(w, version);
            return { at: null };
          }
        }
        /* A new state is what its frame's steps give only when the tab came to it by exactly its own presses since a load (`trail`):
           the app remembers anything else pressed on the way (a save, a filter, the sheet a sheet was opened from), which no capture
           or Open ever has. Any other is reached again from a load by its own presses, and one that does not come back is dropped. */
        const ownPath = state.path ? [...state.path, { kind: control.kind, css: control.css, ...(control.below ? { below: true } : {}) }] : null;
        const byOwnPresses = Boolean(w.trail && ownPath) && w.trail.length === ownPath.length && w.trail.every((one, at) => one.kind === ownPath[at].kind && one.css === ownPath[at].css);
        if (newState && WHOLE_APP && ownPath && !byOwnPresses) {
          const path = ownPath;
          let again = false;
          try {
            await w.open([]);
            again = await timed("path", () => w.pressPath(path, key));
            /* What settles a moment later (a number counting up on a story's card) is read once it holds still, as it was found. */
            if (!again) {
              const now = await waitStill(w, await w.read());
              again = keyOf(now.lines, now.surfaces) === key;
            }
            w.trail = again ? [...path] : null;
          } catch {
            again = false;
          }
          if (!again) {
            if (traced) console.log(`trace: ${to} dropped: its own presses do not reach it again`);
            const record = recordByKey.get(key);
            if (record?.id === to) record.dropped = true;
            unreachable({ id: to });
            decided(state, control, "dropped-unreachable", to);
            /* What the tab saw was what earlier presses on it left behind (a currency switched, a filter set): the press is tried
               once more from a fresh load, where it reaches what it truly opens. */
            for (const one of undo.reverse()) one();
            if (!control.retried) {
              try {
                await w.open(state);
              } catch {
                return { at: null };
              }
              if (w.trail && w.trail.length === (state.path?.length ?? -1)) return pressOne(w, state, { ...control, retried: true }, stay, ticket);
            }
            if (ORDERED && ticket) lostFrom(state, [control.name], LOST_WHY.notReached);
            return { at: null };
          }
        }
        decided(state, control, newState ? "new" : "known", `${to}${twin ? ` twin ${foldInto ? "fold-into" : "own"} ${delta.slice(0, 40)}` : ""}`);
        /* A state kept just now is photographed where the tab stands; a picture that moved the page on (a blur that closed a list)
           leaves the tab where the page now is. */
        ticket?.leave();
        /* In the app's order a new state's controls are listed where the tab stands, the state reached by its own presses: its
           presses come in the next level (`drainOrdered`). */
        if (newState && ticket && !PICTURE_LED && recordByKey.get(key)?.id === to && recordByKey.get(key).tasks === undefined) {
          const record = recordByKey.get(key);
          record.tasks = await listControls(page, record);
          record.next = 0;
        }
        /* One pass: the tab stands on the new state, reached by a fresh load and its own presses (`trail`), so its picture is taken
           here, after its controls were listed as above; the arrows from it are measured on the picture. */
        if (newState && PHOTOGRAPH && !PICTURE_LED) {
          if (onOwnWay || byOwnPresses) await photograph(w, newState, recordByKey.get(key)?.id === to ? recordByKey.get(key) : null);
          return back(key);
        }
        if (newState && PHOTOGRAPH) {
          await photograph(w, newState, recordByKey.get(key)?.id === to ? recordByKey.get(key) : null, listControls);
          const now = await read();
          const nowKey = keyOf(now.lines, now.surfaces);
          if (nowKey !== key) return { at: recordByKey.get(nowKey) ?? null };
        }
        /* Back to the state this try started from: Escape closes most surfaces, a fresh load closes the rest. */
        return back(key);
      }
    };
    /* The page's one queue, worked by its own tab and any that help: a state is taken by one tab, and the page is done when
       the queue is empty and no tab is still working a state. */
    let busy = 0;
    const drain = async (w, firstLoaded = false) => {
      let loaded = firstLoaded;
      while (screens.length < PER_PAGE) {
        const state = queue.shift();
        if (!state) {
          if (busy === 0) return;
          await new Promise((done) => setTimeout(done, 100));
          continue;
        }
        busy += 1;
        try {
          await work(w, state, loaded);
        } finally {
          busy -= 1;
          loaded = false;
        }
      }
    };
    /**
     * A one-page app's tabs: each works where it stands. A state's controls are listed when a tab first stands on it, and are
     * pressed one by one by whichever tab stands there; a press that leaves the tab on another state with controls to press
     * goes on there, with no way back. A tab with nothing to press where it stands closes what is open (Escape) when that lands
     * on a state with work, else goes to the nearest state with work (a fresh load and that state's own presses, checked).
     */
    const hasWork = (record) => !record.dropped && (record.tasks === undefined ? !record.claimed : record.relist || record.next < record.tasks.length);
    const nearestWork = () => records.filter(hasWork).sort((a, b) => a.depth - b.depth)[0] ?? null;
    /**
     * From the state the tab stands on (`from`, known by its key), the way to a state with work by presses alone, no reload: the
     * state pressed from last when it has work and `from` is on its way, else the nearest such state. Null when none is.
     */
    const inPlaceTo = async (w, from, last) => {
      const via = (record) => (record === from ? record.path.length : (record.chain ?? []).find((one) => one.key === from.key)?.n);
      const reachable = (record) => hasWork(record) && record.path && via(record) !== undefined;
      const target = last && reachable(last) ? last : records.filter(reachable).sort((a, b) => a.depth - b.depth)[0];
      if (!target) return null;
      if (target === from) return target;
      if (target.tasks === undefined) target.claimed = true;
      const suffix = target.path.slice(via(target));
      const ok = await timed("path", () => w.pressPath(suffix, target.key));
      w.trail = ok && w.trail ? [...w.trail, ...suffix] : null;
      if (target.tasks === undefined) target.claimed = false;
      if (ok) backInPlace += 1;
      return ok ? target : null;
    };
    const drainWhole = async (w, startAt = null) => {
      let at = startAt;
      let closed = false;
      let last = null;
      for (;;) {
        if (screens.length >= PER_PAGE) return;
        if (at && hasWork(at)) {
          busy += 1;
          try {
            if (at.tasks === undefined) {
              at.claimed = true;
              at.tasks = await listControls(w.page, at);
              at.next = 0;
              decided(at, { kind: "list", role: "", name: "" }, "listed", at.tasks.map((one) => one.name).join(" ; ").slice(0, 400));
            } else if (at.relist) {
              at.relist = false;
              const listed = new Set(at.tasks.map(controlKey));
              for (const one of await listControls(w.page, at)) if (!listed.has(controlKey(one))) at.tasks.push(one);
            }
            const control = at.tasks[at.next];
            at.next += 1;
            if (control) {
              last = at;
              at = (await pressOne(w, at, control, false)).at;
              closed = false;
            }
          } finally {
            busy -= 1;
          }
          continue;
        }
        /* Nothing to press here: what is open closes (once a press), and the page under it may have work. A tab that has not
           loaded the app yet (a helper's blank tab) goes straight to a state with work. */
        if (w.page.url() !== "about:blank" && !closed) {
          closed = true;
          busy += 1;
          try {
            /* From here first, then from under what is open. */
            const onward = at ? await inPlaceTo(w, at, last) : null;
            if (onward) {
              at = onward;
              continue;
            }
            await w.page.keyboard.press("Escape").catch(() => undefined);
            w.trail = null;
            await w.settle();
            const now = await w.read();
            const under = recordByKey.get(keyOf(now.lines, now.surfaces));
            if (under) {
              const next = await inPlaceTo(w, under, last);
              if (next) {
                at = next;
                continue;
              }
            }
          } finally {
            busy -= 1;
          }
        }
        const target = nearestWork();
        if (!target) {
          if (busy === 0) return;
          await new Promise((done) => setTimeout(done, 100));
          continue;
        }
        if (target.tasks === undefined) target.claimed = true;
        busy += 1;
        let there = false;
        try {
          await w.open(target);
          const now = await w.read();
          there = keyOf(now.lines, now.surfaces) === target.key;
        } catch {
          there = false;
        } finally {
          busy -= 1;
        }
        closed = false;
        if (there) {
          if (target.tasks === undefined) target.claimed = false;
          at = target;
          continue;
        }
        at = null;
        target.misses = (target.misses ?? 0) + 1;
        decided(target, { kind: "open", role: "", name: "" }, "open-miss", String(target.misses));
        if (target.tasks === undefined || target.misses >= 2) {
          target.dropped = true;
          if (target.tasks === undefined) unreachable(target);
        }
      }
    };
    /**
     * A one-page app in the app's order (`ORDERED`): level by level (how many presses from the page), each level's states in the
     * order they were kept, each state's controls in the order they were listed. The tabs take the presses in that order and make
     * them side by side, each from a fresh load and the state's own presses; a press is decided (kept, folded, left out, counted
     * against the cap) only once every press before it has been (`enter`), so what a run keeps never depends on which tab was
     * faster. A state's controls are listed where the press that kept it left the tab (`photograph`), else from a fresh load before
     * its level starts.
     */
    /* For the projection (`COST`): `tried` counts the page's tries decided, `finished` those of the level being pressed, and
       `startSaid` whether the page's start (its first load and listing, up to its first try) was recorded. */
    const order = { phase: "list", level: [records[0]], depth: 0, jobs: [], issued: 0, open: 0, turn: 0, done: false, started: false, tried: 0, finished: 0, startSaid: false };
    const pause = (ms) => new Promise((done) => setTimeout(done, ms));
    const ticketFor = (record, control, n) => {
      const ticket = { n, record, control, reset: false, entered: false, left: false, notPressed: false };
      /* The one erase of everything a run confirms: the first such confirmation in the app's order. */
      if (record.confirming && DESTRUCTIVE.test(control.name ?? "") && WHOLE_RESET.test(control.name ?? "") && !resetPressed) {
        resetPressed = true;
        ticket.reset = true;
      }
      ticket.enter = async () => {
        if (!ticket.entered && order.turn !== ticket.n) await timed("turn", async () => {
          while (order.turn !== ticket.n) await pause(10);
        });
        ticket.entered = true;
      };
      ticket.leave = () => {
        if (!ticket.entered || ticket.left) return;
        ticket.left = true;
        order.turn += 1;
      };
      return ticket;
    };
    /* The next phase once every job of this one has finished: the level's presses after its listing, the next level after them. */
    const advance = () => {
      if (order.phase === "list") {
        order.phase = "press";
        order.turn = 0;
        order.finished = 0;
        order.jobs = [];
        if (screens.length < PER_PAGE)
          for (const record of order.level)
            if (!record.dropped && Array.isArray(record.tasks)) for (const control of record.tasks) order.jobs.push(ticketFor(record, control, order.jobs.length));
        order.issued = 0;
        return;
      }
      const next = records.filter((one) => one.depth === order.depth + 1 && !one.dropped);
      order.depth += 1;
      if (next.length === 0 || screens.length >= PER_PAGE) {
        order.done = true;
        return;
      }
      order.phase = "list";
      order.level = next;
      /* A state whose picture did not come out (a busy machine, a shot that moved) is photographed once more first: the arrows its
         presses draw start where its picture shows each control, so they must not depend on whether the first picture came out. */
      order.jobs = next.filter((one) => one.tasks === undefined || one.relist || (PICTURE_LED && !PHOTOS.has(one.id))).map((record) => ({ list: true, record }));
      order.issued = 0;
    };
    const takeOrdered = () => {
      /* The page at rest is listed by its picture (`photograph`), else from a fresh load first. */
      if (!order.started) {
        order.started = true;
        if (records[0].tasks === undefined) order.jobs = [{ list: true, record: records[0] }];
      }
      for (;;) {
        if (order.done) return "done";
        if (order.issued < order.jobs.length) {
          if (order.phase === "press" && !order.startSaid) {
            order.startSaid = true;
            COST.starts.push(Date.now() - pageStarted);
          }
          order.issued += 1;
          order.open += 1;
          return order.jobs[order.issued - 1];
        }
        if (order.open > 0) return null;
        advance();
      }
    };
    /* A state not shown again before its presses were made: they are named from its list, or, never listed, from the same sheet
       as the last reach showed it (its title and its layers alike). */
    const missed = async (w, record) => {
      let names = (record.tasks ?? []).map((one) => one.name);
      if (record.tasks === undefined) {
        const now = await w.read().catch(() => null);
        if (now && now.surfaces === record.surfaces && (now.title ?? null) === (record.title ?? null))
          names = (await w.page.evaluate(CONTROLS_IN_SURFACE, { overlays: OVERLAYS, wholeApp: WHOLE_APP }).catch(() => [])).map((one) => one.name);
      }
      lostFrom(record, names, LOST_WHY.notAgain);
    };
    /* A state's controls, listed from a fresh load; one its own presses no longer reach is dropped, as `drainWhole` drops it. */
    const listOrdered = async (w, record) => {
      if (!(await reachState(w, record))) {
        await missed(w, record);
        record.dropped = true;
        decided(record, { kind: "open", role: "", name: "" }, "open-miss", "2");
        if (record.tasks === undefined) unreachable(record);
        return;
      }
      const screen = PICTURE_LED && !PHOTOS.has(record.id) ? screens.find((one) => one.id === record.id) : null;
      if (screen) {
        /* Its controls are listed again with the picture, from the state as it is now reached. */
        await photograph(w, screen, record, listControls);
        if (record.tasks !== undefined) record.relist = false;
        if (record.tasks === undefined && !(await reachState(w, record))) {
          await missed(w, record);
          return;
        }
      }
      if (record.tasks === undefined) {
        record.tasks = await listControls(w.page, record);
        record.next = 0;
        decided(record, { kind: "list", role: "", name: "" }, "listed", record.tasks.map((one) => one.name).join(" ; ").slice(0, 400));
      } else if (record.relist) {
        record.relist = false;
        const listed = new Set(record.tasks.map(controlKey));
        for (const one of await listControls(w.page, record)) if (!listed.has(controlKey(one))) record.tasks.push(one);
      }
      /* One pass: a state listed from a fresh load (the page at rest) is photographed there, once listed. */
      if (PHOTOGRAPH && !PICTURE_LED && !PHOTOS.has(record.id)) {
        const screen = screens.find((one) => one.id === record.id);
        if (screen) await photograph(w, screen, record);
      }
    };
    /* One press in the app's order: the state reached, the control pressed and read, then decided in its turn. A press the browser
       did not make (a click that timed out on a busy machine) is made once more from a fresh load before its turn. */
    const runTicket = async (w, ticket) => {
      try {
        /* A link, or a control never pressed, needs no page: taken in its turn. */
        const { control } = ticket;
        if (control.href || SIGN_OUT.test(control.name) || skipped(control.name) || (touch && control.kind === "hover" && control.role !== "menuitem")) {
          await pressOne(w, ticket.record, control, false, ticket);
          return;
        }
        /* A press the browser did not make twice is made a third time with longer waits (`PRESS_AGAIN_MS`); one it still does not
           make is named in the closing note. */
        for (let tries = 0; tries < 3; tries += 1) {
          ticket.notPressed = false;
          ticket.patient = tries === 2;
          if (!(await reachState(w, ticket.record))) {
            lostFrom(ticket.record, [ticket.control.name], LOST_WHY.notAgain);
            decided(ticket.record, ticket.control, "open-miss", String(tries + 1));
            return;
          }
          await (ticket.patient ? timed("again", () => pressOne(w, ticket.record, ticket.control, false, ticket), ticket.record.id) : pressOne(w, ticket.record, ticket.control, false, ticket));
          if (!ticket.notPressed) return;
          if (ticket.entered) break;
        }
        lostFrom(ticket.record, [ticket.control.name], LOST_WHY.notPressed);
        decided(ticket.record, ticket.control, "not-pressed");
      } finally {
        await ticket.enter();
        ticket.leave();
      }
    };
    const drainOrdered = async (w) => {
      for (;;) {
        const job = takeOrdered();
        if (job === "done") return;
        if (!job) {
          await timed("idle", () => pause(25));
          continue;
        }
        busy += 1;
        try {
          if (job.list) await listOrdered(w, job.record);
          else await runTicket(w, job);
        } catch {
          /* A job that broke keeps nothing; its turn is passed on (`runTicket`). */
        } finally {
          busy -= 1;
          order.open -= 1;
          if (!job.list) {
            order.tried += 1;
            order.finished += 1;
            triedOne();
          }
        }
      }
    };
    const job = {
      waiting: () => (ORDERED ? (order.done ? 0 : order.jobs.length - order.issued) : WHOLE_APP ? records.filter(hasWork).length : queue.length),
      shown: shownPage(route, device),
      /* The page's tries decided and left, for the projection (`COST`): the level being pressed counts its tries not yet decided,
         a state still to be pressed counts its listed controls, and one not listed yet the controls a listed state has had on
         average, so the count grows as states are found. */
      tries: () => {
        if (order.done) return { tried: order.tried, left: 0 };
        const listed = records.filter((one) => Array.isArray(one.tasks));
        const perState = listed.length > 0 ? listed.reduce((sum, one) => sum + one.tasks.length, 0) / listed.length : 0;
        const pressing = order.phase === "press";
        let left = pressing ? Math.max(0, order.jobs.length - order.finished) : 0;
        if (screens.length < PER_PAGE)
          for (const one of records)
            if (!one.dropped && (one.depth > order.depth || (!pressing && one.depth === order.depth))) left += Array.isArray(one.tasks) ? one.tasks.length : perState;
        return { tried: order.tried, left: Math.round(left) };
      },
      /* A helping tab: its own page in this page's context, working the same queue until it is empty. */
      help: async () => {
        const extra = await context.newPage().catch(() => null);
        if (!extra) return;
        watchLoads(extra);
        try {
          await (ORDERED ? drainOrdered(makeWorker(extra)) : WHOLE_APP ? drainWhole(makeWorker(extra)) : drain(makeWorker(extra)));
        } finally {
          await extra.close().catch(() => undefined);
        }
      },
    };
    beingExplored.add(job);
    /* A one-page app is one long visit: a line every ten seconds says it is moving. */
    const progress = WHOLE_APP
      ? setInterval(() => console.log(`... ${route}${touch ? ` (${device})` : ""}: ${screens.length} state(s), ${job.waiting()} with work left, ${busy} tab(s) at work, ${COUNTS.get("press") ?? 0} press(es)`), 10_000)
      : null;
    try {
      /* The first state is the page as just loaded: no second load for it. */
      if (PICTURE_LED) {
        queue[0].claimed = true;
        await photograph(owner, screens[0], queue[0], listControls);
      }
      await (ORDERED ? drainOrdered(owner) : WHOLE_APP ? drainWhole(owner, queue[0]) : drain(owner, true));
      /* A helping tab may still be finishing a state when the page reaches its limit: its arrow belongs to the page too. */
      while (busy > 0) await new Promise((done) => setTimeout(done, 100));
      /* Two states whose pictures came out identical, and that show the same things picked, are one state to a person (their
         difference is in no picture and in nothing chosen): the one with the fewest presses is kept, and the arrows of the other go
         to it. */
      if (PICTURE_LED) {
        const byPicture = new Map();
        for (const one of [...screens].sort((a, b) => a.steps.length - b.steps.length)) {
          /* A sheet kept for another door's way in (`versions`) is that door's, though its picture is the other's. */
          const hash = PHOTOS.get(one.id) && !versions.has(one.id) ? `${PHOTOS.get(one.id).entry.hash}|${pickedOf.get(one.id) ?? ""}` : null;
          if (!hash) continue;
          const kept = byPicture.get(hash);
          if (!kept) {
            byPicture.set(hash, one.id);
            continue;
          }
          screens.splice(screens.indexOf(one), 1);
          PHOTOS.delete(one.id);
          for (let i = edges.length - 1; i >= 0; i -= 1) {
            const edge = edges[i];
            if (edge.to === one.id) edge.to = kept;
            if (edge.from === one.id) edge.from = kept;
            if (edge.from === edge.to || edges.some((other, at) => at !== i && other.from === edge.from && other.to === edge.to)) edges.splice(i, 1);
          }
        }
      }
      /* Every state an earlier run kept that this run did not reach (`missingFrom`) is pressed again from a fresh load by its own
         steps, as the capture will press them: one that still shows a state no kept state shows is kept under its id, whatever
         this run's look-alike and order decisions folded, so a state stays on the canvas while it exists. One whose steps no
         longer reach anything new is marked gone. A step through a control the run must not press (`--skip`, signing out) is
         never pressed for it. */
      const missing = missingFrom(
        screens.map((one) => ({ id: one.id, key: keyOfId.get(one.id) ?? null, steps: one.steps, network: one.network, label: one.label })),
        { route, device, ledger: LEDGER },
      ).filter((entry) => !entry.steps.some((step) => ["click", "fill", "hover"].some((verb) => step[verb] !== undefined && (SIGN_OUT.test(String(step[verb])) || skipped(String(step[verb]))))));
      if (missing.length > 0) {
        /* Each earlier state is pressed again side by side, and decided in their own order (`missingFrom`), whichever tab came back
           first: of two that reach one state, the first in that order keeps it. */
        const waiting = missing.map((entry, n) => ({ entry, n }));
        let turn = 0;
        const keepAgain = async (w) => {
          for (let item = waiting.shift(); item; item = waiting.shift()) {
            const { entry, n } = item;
            let now = null;
            try {
              await w.open(entry.steps);
              now = await waitStill(w, await w.read());
            } catch {
              now = null;
            }
            while (turn !== n) await new Promise((done) => setTimeout(done, 10));
            try {
              await keepOne(w, entry, now);
            } finally {
              turn += 1;
            }
          }
        };
        const keepOne = async (w, entry, now) => {
          {
            const key = now ? keyOf(now.lines, now.surfaces) : null;
            const own = now ? steadyClaims([...now.lines].filter((line) => claimable(line) && line.length <= 60 && !datedText(line))) : [];
            if (!key || seen.has(key) || own.length === 0) {
              goneNow.push(entry.id);
              decided({ id: entry.id }, { kind: "revisit", role: "", name: "" }, "earlier-gone", key ? (seen.get(key) ?? "nothing to claim") : "steps do not replay");
              return;
            }
            const earlier = entry.screen ?? { label: entry.label, note: "Kept from an earlier run", kind: name || route, stateKind: "page", ...(WHOLE_APP ? { fullPage: true } : {}) };
            /* An earlier run asked for the whole page on every state; one with a surface open no longer asks (`asksWholePage`). */
            const { fullPage: _asked, ...oneScreen } = earlier;
            const shape = WHOLE_APP && earlier.fullPage && !(await asksWholePage(w.page)) ? oneScreen : earlier;
            const shown = WHOLE_APP ? (await readClaims(w.page, { claims: own, wholePage: await decideWholePage(w.page, { fullPage: shape.fullPage === true }) }).catch(() => null))?.seen : null;
            const readable = shown ? own.filter((line) => shown.has(line)) : own;
            const expect = [...(shape.expect ?? []).filter((line) => readable.includes(line)), ...readable.filter((line) => !(shape.expect ?? []).includes(line))].slice(0, 2);
            const id = `${KEPT_AGAIN}${entry.id}`;
            seen.set(key, id);
            keyOfId.set(id, key);
            baseOfId.set(id, entry.id);
            pinnedOf.set(id, entry.id);
            lookOfId.set(id, structureOf(now));
            arrowsOwed.push({ to: entry.id, entry });
            if (LINES_FILE) LINES.set(id, [...now.lines]);
            claimPool.set(id, readable);
            screens.push({ ...shape, ...(shape.label ? { label: steadyName(shape.label) || shape.label } : {}), id, route, steps: entry.steps, expect });
            decided({ id }, { kind: "revisit", role: "", name: "" }, "earlier-kept", entry.id);
          }
        };
        const workers = [owner];
        for (let more = Math.min(laneLimit - 1, missing.length - 1); more > 0; more -= 1) {
          const extra = await context.newPage().catch(() => null);
          if (extra) watchLoads(extra);
          if (extra) workers.push(makeWorker(extra));
        }
        await timed("revisit", () => Promise.all(workers.map((w) => keepAgain(w))));
        for (const w of workers) if (w !== owner) await w.page.close().catch(() => undefined);
      }
      /* A state new to the canvas that is a look-alike of one it already holds (the same structure and the same words, the app's
         records' names, numbers and dates aside: another record's same sheet) is not kept, with the new states reached through it:
         of each look, the one the canvas showed first stays, whichever record this run's tabs happened to open. A version kept for
         another door's way in (`versions`) stays. */
      if (WHOLE_APP) {
        const states = screens.map((one) => ({ id: one.id, key: keyOfId.get(one.id) ?? null, steps: one.steps, network: one.network, label: one.label, ...(pinnedOf.has(one.id) ? { pin: pinnedOf.get(one.id) } : {}) }));
        const before = matchedFrom(states, { route, device, ledger: LEDGER });
        const lookOf = (id) => {
          const key = keyOfId.get(id);
          if (!key || !lookOfId.has(id)) return null;
          const lines = key.slice(key.indexOf("|") + 1).split("\n").filter((line) => claimable(line));
          return `${key.slice(0, key.indexOf("|"))}|${lookOfId.get(id)}|${[...new Set(lines.map(namesOut))].sort().join("\n")}`;
        };
        const held = new Set(screens.filter((one) => before.has(one.id)).map((one) => lookOf(one.id)).filter(Boolean));
        const fresh = screens.filter((one) => !before.has(one.id) && one.steps.length > 0 && !one.network && !versions.has(one.id));
        /* Only where the explorer folds look-alikes itself: a press made deeper than the page (a row's sheet on the page is each
           row's own, so a new row is always new). */
        const dropped = fresh.filter((one) => one.steps.length >= 2 && held.has(lookOf(one.id)));
        const under = (one, top) => one.steps.length > top.steps.length && JSON.stringify(one.steps.slice(0, top.steps.length)) === JSON.stringify(top.steps);
        const gone = new Set([...dropped, ...fresh.filter((one) => dropped.some((top) => under(one, top)))].map((one) => one.id));
        for (const id of gone) {
          decided({ id }, { kind: "look", role: "", name: "" }, "earlier-look");
          unreachable({ id });
        }
      }
      /* Every press not made is said, by state in the app's order, with why: what lies behind it is missing from the canvas this run.
         A state that a fresh load and its own presses did not show again is said too: what the app shows changes from one visit to
         the next there (a random pick, the time, data an earlier visit saved), so that part of the canvas can differ from run to run. */
      if (ORDERED && lostPresses.size > 0) {
        const where = (id) => {
          const screen = screens.find((one) => one.id === id);
          const via = screen?.steps.at(-1);
          return `"${screen?.label ?? id}"${via ? ` (after ${Object.values(via)[0]})` : ""}`;
        };
        const inOrder = [...records.map((one) => one.id).filter((id) => lostPresses.has(id)), ...[...lostPresses.keys()].filter((id) => !records.some((one) => one.id === id))];
        const named = inOrder
          .map((id) => {
            const lost = lostPresses.get(id);
            return `${where(id)}: ${lost.size > 0 ? [...lost].map(([name, why]) => `"${name}" (${why})`).join(", ") : "its presses were never listed"}`;
          })
          .join("; ");
        const count = [...lostPresses.values()].reduce((sum, one) => sum + one.size, 0);
        const again = notAgain.size > 0 ? `; ${notAgain.size} state(s) did not show again when reached by their own presses from a fresh load, even watched a few seconds longer: the app shows something else on another visit there, so what was found from them can differ from run to run` : "";
        console.log(`note ${route}${touch ? ` (${device})` : ""}: ${count} press(es) were not made, so what lies behind them is missing (${named})${again}`);
      }
      /* A page that filled its cap is said, with what filled it, so a cap that cut the app short is never silent. */
      if (screens.length >= PER_PAGE) {
        const most = new Map();
        for (const one of screens) most.set(one.label, (most.get(one.label) ?? 0) + 1);
        const named = [...most].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([label, count]) => `"${label}" x${count}`).join(", ");
        console.log(`note ${route}${touch ? ` (${device})` : ""}: it reached its cap of ${PER_PAGE} states with work left (--per-page raises it); the most kept: ${named}`);
      }
    } finally {
      beingExplored.delete(job);
      if (progress) clearInterval(progress);
    }
    COST.finished.push(order.tried);
    /* The data states: each list the page reads, held (loading), answered with nothing (empty), and failed. A variant that shows
       nothing new is not kept: it would be the page twice (one with no words of its own is judged by its picture, in the capture). */
    const variants = [
      ["Loading", "Data Is Loading", (read) => ({ hold: read.target }), "While its data is still loading"],
      ["Empty", "When Data Is Empty", (read) => ({ answer: read.target, data: emptied(read.sample) }), "When its data comes back with nothing in it"],
      ["Failed", "When Data Fails", (read) => ({ fail: read.target }), "When its data fails to load"],
    ];
    /* In the reads' own order (by name), never the order their answers came in. */
    const lists = [...reads.values()].sort((a, b) => (a.target < b.target ? -1 : a.target > b.target ? 1 : 0)).filter((one) => holdsList(one.sample)).slice(0, DATA_PER_PAGE);
    /* Each variant on its own page, all of one page's at once: they share nothing but the server. */
    const probe = async (read, [word, condition, ruleOf, note]) => {
      const rule = ruleOf(read);
      const tab = await context.newPage();
      watchLoads(tab);
      let control = null;
      try {
        control = await applyNetwork(tab, mergeNetwork([], [rule]));
        await openApp(tab, base + route, { waitUntil: "domcontentloaded", timeout: 45_000 });
        await tab.waitForTimeout(word === "Loading" ? 900 : 300);
        await dismissNow(tab);
        /* Read once the page has held still for a second, as the capture reads it: a word the page shows for a moment on
           its way to the state is not a word of the state. */
        let before = "";
        let still = 0;
        for (let tries = 0; tries < 40 && still < 4; tries += 1) {
          const now = await readSurfaceText(tab).catch(() => "");
          still = now === before && now.trim() ? still + 1 : 0;
          before = now;
          await tab.waitForTimeout(250);
        }
        const text = await readSurfaceText(tab).catch(() => "");
        const lines = linesOf(text);
        const hit = (control.hits.get(rule.hold ?? rule.answer ?? rule.fail) ?? 0) > 0;
        /* Data that sends the page elsewhere (a failed read that redirects) shows that other page, not a state of this one. */
        if (addressOf(new URL(tab.url())) !== addressOf(new URL(base + route))) return { left: "elsewhere" };
        /* A blank page is no state: a frame of nothing tells the person nothing. */
        if (!(hit && [...lines].some((line) => line.length <= 60))) return { left: "blank" };
        /* The words it may claim are its own: not the page's at rest, not an app-wide notice's, and none pinned to the window or
           covered, which a capture at another height reads as hidden (`dataClaimLines`). */
        const fresh = [...lines].filter((line) => line.length <= 60 && !first.lines.has(line));
        const places = fresh.length > 0 ? await tab.evaluate(DATA_CLAIM_PLACES, fresh).catch(() => ({})) : {};
        const notices = fresh.length > 0 ? ((await tab.evaluate(NOTICES_IN_PAGE).catch(() => [])) ?? []).map((one) => one?.text ?? "") : [];
        const own = dataClaimLines(fresh, { atRest: first.lines, notices, places });
        /* One pass: the tab stands on the data state, opened fresh under its rule as the capture opens it, so its picture is taken
           here, with the claims it will be given below (`finish`); it is kept under the state's id once the state is kept. */
        let photo = null;
        if (PHOTOGRAPH && !PICTURE_LED) {
          const missing = word === "Empty" ? missingProof([...first.lines].filter(claimable), text) : [];
          const expect = word === "Empty" && missing.length === 0 ? [] : steadyClaims(own.filter((line) => !datedText(line))).slice(0, 2);
          photo = await photograph({ page: tab }, { id: `data ${word} ${read.target}`, steps: [], expect, ...(missing.length > 0 ? { expectMissing: missing } : {}), network: [rule] }, null, null, { control, store: false });
        }
        return { read, word, condition, note, rule, lines, text, own, photo };
      } catch {
        /* A variant that cannot be shown is simply not drawn; the coverage check names what is missing. */
        return { left: "unopened" };
      } finally {
        await control?.dispose?.().catch?.(() => undefined);
        await tab.close().catch(() => undefined);
      }
    };
    /* A data state the capture or the check dropped (it showed nothing of its own: data-states.mjs) is not tried again while the
       page's files are as they were then. */
    const stillDropped = (read, [, , ruleOf]) => droppedNow(DROPPED, { route, device, rule: ruleKeyOf(ruleOf(read)), stamp: stampOf(route) });
    const shown = await Promise.all(lists.flatMap((read) => variants.map((variant) => (stillDropped(read, variant) ? { left: "earlier" } : probe(read, variant)))));
    /*
     * What depends on the other pages, settled when this page is written, in the pages' listed order: a page that shows what an
     * earlier page shows is that page (`alias`); a state of a menu or dialog an earlier page kept, or opened by a control of the
     * app's frame an earlier page pressed, is left to that page, with every state reached through it; then this page's own share of
     * them is recorded, and the loading frames are taken. Synchronous: nothing else runs while it settles.
     */
    const finish = () => {
    if (ORDERED) {
      if (pagesSeen.has(pageKey) && pagesSeen.get(pageKey) !== route) {
        dataLeftOut.delete(`${device}|${route}`);
        return { route, device, name: route, screens: [], edges: [], links: [...links], alias: pagesSeen.get(pageKey) };
      }
      pagesSeen.set(pageKey, route);
      const theirs = new Set(
        screens
          .filter((one) => one.id !== rootId)
          .filter((one) => {
            const frame = frameOf.get(one.id);
            if (frame && framePressed.has(frame) && framePressed.get(frame).route !== route) return true;
            const key = keyOfId.get(one.id);
            return Boolean(key) && !key.startsWith("0|") && surfacesSeen.has(scoped(key)) && surfacesSeen.get(scoped(key)) !== route;
          })
          .map((one) => one.id),
      );
      const top = screens.filter((one) => theirs.has(one.id));
      const under = (one) => top.some((at) => one.steps.length > at.steps.length && JSON.stringify(one.steps.slice(0, at.steps.length)) === JSON.stringify(at.steps));
      for (const one of screens) if (under(one)) theirs.add(one.id);
      for (const id of theirs) {
        decided({ id }, { kind: "page", role: "", name: "" }, "frame-elsewhere");
        unreachable({ id });
      }
      for (const one of screens) {
        const key = keyOfId.get(one.id);
        if (key && !key.startsWith("0|") && !surfacesSeen.has(scoped(key))) surfacesSeen.set(scoped(key), route);
      }
      for (const [key, one] of ownFrame) if (!framePressed.has(key)) framePressed.set(key, one);
    }
    /* One loading frame per page, and per held read across the run: two reads held back, or one read held on two pages of a
       family, draw the same loading page. Each variant left out is counted with its reason, for the run's closing lines. */
    let loading = false;
    const leftOut = [];
    for (const one of shown) {
      if (!one) continue;
      if (one.left) {
        leftOut.push(one.left);
        continue;
      }
      if (screens.length >= PER_PAGE) {
        leftOut.push("cap");
        continue;
      }
      if (one.word === "Loading" && (loading || loadingSeen.has(scoped(one.read.target)))) {
        leftOut.push("repeat");
        continue;
      }
      /* The words it claims are its own. A state with none (only the list goes, only an icon changes) claims nothing: it is still
         made, and the capture proves it by its picture against the page at rest, dropping it when the two are one picture. */
      const added = steadyClaims(one.own.filter((line) => !datedText(line)));
      /* An empty state proves itself by what the rows drew and it does not show (`expectMissing`). Rows with no words to name (an
         image grid) leave nothing to tell it from rows that failed to draw by words, so it claims nothing and the capture proves it
         by its picture, as above (the preflight's empty-state rule lets such a frame of the explorer's pass). */
      const missing = one.word === "Empty" ? missingProof([...first.lines].filter(claimable), one.text) : [];
      const claims = one.word === "Empty" && missing.length === 0 ? [] : added.slice(0, 2);
      if (one.word === "Loading") {
        loading = true;
        loadingSeen.add(scoped(one.read.target));
      }
      /* The same words as a state the page has is that state, for a state with words of its own; one with none may differ from
         it only in its picture, which the capture judges. */
      const key = keyOf(one.lines, 0);
      if (seen.has(key) && added.length > 0) {
        leftOut.push("same");
        continue;
      }
      let id = idOf(`${pageId}-${one.word.toLowerCase()}-${idPart(one.read.target)}`);
      for (let n = 2; screens.some((other) => other.id === id); n += 1) id = idOf(`${pageId}-${one.word.toLowerCase()}-${idPart(one.read.target)}-${n}`);
      if (!seen.has(key)) seen.set(key, id);
      baseOfId.set(id, `${pageId}-${one.word.toLowerCase()}-${idPart(one.read.target)}`);
      keyOfId.set(id, key);
      const label = lists.length > 1 ? `${name} ${one.word}, ${one.read.target.split("/").filter(Boolean).at(-1) ?? one.read.target}` : `${name} ${one.word}`;
      screens.push({ id, label: label.slice(0, 48), note: one.note, route, kind: name || route, stateKind: "page", dataState: one.word.toLowerCase(), steps: [], network: [one.rule], expect: claims, ...(missing.length > 0 ? { expectMissing: missing } : {}) });
      if (one.photo) PHOTOS.set(id, one.photo);
      edges.push({ from: rootId, to: id, label: one.condition.startsWith("When") ? one.condition : `When ${one.condition}` });
    }
    dataLeftOut.set(`${device}|${route}`, leftOut);
    /* The ids kept from run to run: each state takes the id the earlier runs gave it, never one numbered by the order this run met
       its states in (`stableIds`). */
    const renames = stableIds(
      screens.map((one) => ({ id: one.id, base: baseOfId.get(one.id) ?? one.id, key: keyOfId.get(one.id) ?? null, steps: one.steps, network: one.network, label: one.label, ...(pinnedOf.has(one.id) ? { pin: pinnedOf.get(one.id) } : {}) })),
      { route, device, ledger: LEDGER, idOf },
    );
    /* The decisions name states by the ids they had while the page was explored: each one's final id is said once. */
    if (DECISIONS_FILE) for (const [from, to] of renames) if (from !== to) DECISIONS.push(`renamed\t${from}\t${to}`);
    for (const store of [PHOTOS, LINES]) {
      const moved = [...renames].filter(([from]) => store.has(from)).map(([from, to]) => [to, store.get(from)]);
      for (const [from] of renames) store.delete(from);
      for (const [to, value] of moved) store.set(to, value);
    }
    /* The claims, with every line a second load read otherwise taken out, from what each state could claim. */
    if (moved.size > 0)
      for (const one of screens) if (Array.isArray(one.expect) && one.expect.some((line) => moved.has(line))) one.expect = steadyClaims(claimPool.get(one.id) ?? one.expect, moved).slice(0, 2);
    const result = renameResult({ route, device, name, screens, edges, links: [...links] }, renames);
    /* A state kept again gets its arrow: from the state the earlier arrow came from when this run has it, else from the state its
       steps less the last one reach. */
    for (const { to, entry } of arrowsOwed) {
      const kept = new Set(result.screens.map((one) => one.id));
      const parentSteps = JSON.stringify(entry.steps.slice(0, -1));
      const from = entry.arrow && kept.has(entry.arrow.from) && entry.arrow.from !== to ? entry.arrow.from : result.screens.find((one) => one.id !== to && JSON.stringify(one.steps) === parentSteps)?.id;
      if (!from || result.edges.some((one) => one.from === from && one.to === to)) continue;
      const last = entry.steps.at(-1) ?? {};
      const label = entry.arrow?.label ?? edgeLabel({ kind: last.hover !== undefined ? "hover" : last.fill !== undefined ? "fill" : "click", role: last.role, name: String(last.click ?? last.fill ?? last.hover ?? "").replace(/^css=.*/, "") });
      result.edges.push({ from, to, label, ...(entry.arrow?.origin && entry.arrow.from === from ? { origin: entry.arrow.origin } : {}) });
    }
    recordShapes(LEDGER, result);
    markGone(LEDGER, goneNow);
    return result;
    };
    return ORDERED ? { finish } : finish();
  } catch (error) {
    /* Sent to an address where nothing answers (a sign-in on another port): every page would fail the same way. */
    const dead = deadRedirectLine(error, base);
    if (dead) die("explore", dead);
    const message = String(error?.message ?? error).split("\n")[0];
    /* A short link that sends the visitor to another site, an image or a blank address is not a page of this app. */
    if (error?.notPage || /ERR_NAME_NOT_RESOLVED|Download is starting/.test(message) || (/^https?:/.test(page.url()) && !page.url().startsWith(base))) return { route, device, name: route, screens: [], edges: [], links: [...links], offsite: error?.notPage ? message : /Download is starting/.test(message) ? "is a file to download, not a page" : "leads to another site" };
    /* What the page showed when it failed, where the capture keeps a failed step's picture, for whoever fixes what blocked it. */
    const picture = page.isClosed() ? null : await failurePicture(page, path.join(CANVAS_DIR, "rounds", slug, "failed", `explore-${idOf(pageIdOf(route))}.webp`), { scale: PICTURE_SCALE, mobile: Boolean(touchDevice) });
    return { route, device, name: route, screens, edges, links: [...links], error: picture ? `${message}. What the page showed is in ${path.relative(ROOT, picture)}` : message, ...(error?.blank && screens.length === 0 ? { blank: true } : {}) };
  } finally {
    await context.close().catch(() => undefined);
  }
}

/* ------------------------------------------------------------------ the run */

const started = Date.now();
/* A build-step app's served files are rebuilt from its sources first, when they changed (prepare.mjs); a phone app's are not. */
if (!ADAPTER || ADAPTER.platform === "web") {
  const prepared = await prepareProject({ root: ROOT, settings });
  if (prepared.error) die("explore", `the app could not be prepared: ${prepared.error}`);
  if (prepared.rebuilt) console.log(`prepared the app: ${prepared.why}`);
}
await requireAppAnswers("explore", base);
/* A machine short of memory makes every press crawl: one look now, before a browser opens, and the same look every minute while
   the run works (`explore-watch.mjs`), which first opens fewer pages at once (`easeLanes`). The server's size is said, once, and
   never stops the run: a dev server grows while it compiles pages. */
const healthFix = (found) => `${stopClause(found)} and ${devCommand(ROOT).command ? `start a fresh dev server with \`${devCommand(ROOT).command}\`` : "start the app's server again"}`;
let serverSaid = false;
const lookAtMemory = async () => {
  const memory = await checkAppHealth({ appUrl: base, fix: healthFix, ease: easeLanes });
  if (memory.problem) return memory;
  if (memory.serverNote && !serverSaid) {
    serverSaid = true;
    console.log(`explore: ${memory.serverNote}`);
  }
  if (memory.relief) console.log(`explore: ${memory.relief}`);
  return memory;
};
{
  const memory = await checkAppHealth({ appUrl: base, fix: healthFix });
  if (memory.problem) die("explore", memory.problem);
  if (memory.serverNote) serverSaid = true;
  if (memory.line) console.log(memory.line);
}
/* Browsers an earlier canvas run of this project left behind (`leftoverBrowsers`): ended when they carry this project's mark and
   the run that opened them is gone, else named and left alone. */
markProject(ROOT);
for (const line of leftoverBrowsers({ reap: true }).lines) console.log(line);
if (PHONE_ONLY) {
  const { w, h } = PLANS.phone.viewport;
  console.log(`this app is made only for phones (${PHONE_ONLY}): every page is explored at the phone's ${w} by ${h} by touch, and at the desktop's only as a desktop visitor first meets it`);
}
if (WHOLE_APP)
  console.log(`one page holds the whole app, so its caps are the app's: ${DEPTH} presses deep, ${PER_PAGE} states, ${PRESSES} controls a state, ${LANES} tabs (--depth, --per-page and --presses set them)`);
const named = NAMED_ROUTES;
/**
 * What is left to explore: a page at one device each, `{ route, device }`. A page the tablet or phone covers is queued for each
 * right after its desktop visit, so all share the lanes and the page cap.
 */
const pending = [];
const enqueue = (route) => {
  pending.push({ route, device: "desktop" });
  for (const device of devicesFor(route)) pending.push({ route, device });
};
for (const route of (named.length > 0 ? [...named] : [...new Set(["/", ...ROUTE_FILES])]).filter((one) => !SIGN_OUT_ROUTE.test(one))) enqueue(route);
const done = new Map();
/* The page cap counts pages, not visits: a page explored on several devices is one page. */
const pagesDone = () => new Set([...done.keys()].map(routeOfKey)).size;
/** A device's plan as the cache's options hold it: its templates sorted, so the same plan always reads the same. */
const planKey = (device) => PLANS[device] && { ...PLANS[device], templates: [...PLANS[device].templates].sort() };

/**
 * A run after the first explores only what changed. Each page is kept with a stamp of the code it is made of (its page file and
 * everything that imports, design-canvas/ aside), in design-canvas/rounds/explore-<slug>.json; a page whose stamp holds is
 * taken from there, the rest is explored, with every visit that failed to open (`failed`). A run with other options, or `--all`,
 * explores everything; a run that only waits longer or opens more tabs keeps what it can. What the page's data holds is not in
 * the stamp: a change there needs `--all`.
 */
const CACHE = path.join(CANVAS_DIR, "rounds", `explore-${slug}.json`);
/**
 * What in design-canvas/settings.json changes what a page shows, part of the options a cache is kept under, so a run after one of
 * them changed explores every page again: the requests the write guard lets through (`allowWrites`) and the hosts pages may send
 * to (`allowReads`), the saved session's file, the storage planted on every load, the clock, the sign-in route, the browser, and
 * the build's variables. The storage and the build's variables are kept as a hash: their values can be secrets, and the cache is
 * a file in the project. A setting that is not set is left out, so a cache kept before this record existed still holds for a
 * project that sets none.
 */
const SHOWN = (() => {
  const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);
  const listed = (list) => (Array.isArray(list) && list.length > 0 ? [...list].map(String).sort() : undefined);
  const all = {
    allowWrites: listed(settings.allowWrites),
    allowReads: listed(settings.allowReads),
    storageState: storageState ? path.relative(ROOT, storageState) || storageState : undefined,
    storage: SEED ? hash(SEED) : undefined,
    clock: CLOCK ?? undefined,
    loginRoute: settings.loginRoute ?? undefined,
    browserEngine: settings.browserEngine ?? undefined,
    browserChannel: settings.browserChannel ?? undefined,
    buildEnv: settings.buildEnv && Object.keys(settings.buildEnv).length > 0 ? hash(settings.buildEnv) : undefined,
  };
  return Object.fromEntries(Object.entries(all).filter(([, value]) => value !== undefined));
})();
/* Before the cache's options are read: a notice adopted here changes what every page shows, so a visit kept without it is
   explored again. A one-page app has no second page to tell a notice from its content. */
if (!WHOLE_APP) {
  const firstRoutes = [...new Set(pending.filter((one) => one.device === "desktop").map((one) => one.route))].filter((one) => !/[[\]:*]/.test(one));
  if (firstRoutes.length === 1 && firstRoutes[0] !== "/") firstRoutes.push("/");
  if (firstRoutes.length >= 2) {
    const probeBrowser = await launchBrowser(await pageBrowser(ROOT, settings), { who: "explore", channel: settings.browserChannel, storageState, cameraFeed: settings.cameraFeed });
    try {
      await NOTICES.probe({
        browser: probeBrowser,
        base,
        routes: firstRoutes,
        openContext: async (one) => {
          const context = await openContext(one, { viewport: VIEWPORT }, { who: "explore", storageState, origin: base });
          if (SEED) await context.addInitScript(PLANT, SEED);
          await guardWrites(context, { who: "explore", log: () => undefined });
          return context;
        },
        log: (line) => console.log(line),
      });
    } finally {
      await closeBrowser(probeBrowser);
    }
  }
}
const OPTIONS = JSON.stringify({
  /* The explorer's own rules that change what a visit records: a cache kept under older ones is explored again. */
  /* 5: pages read as a person's browser. 6: two doors that share a name are two when they open different surfaces. */
  RULES: 6,
  /* Only where they apply. */
  ...(PHONE_ONLY ? { PHONE_ONLY: true } : {}),
  ...(WHOLE_APP ? { WHOLE_APP: true } : {}),
  ...(HASH_ROUTES ? { HASH_ROUTES: true } : {}),
  ...(OTHER_STACK && (OVERLAYS !== "nextjs-portal" || STACK_DEV_FILES.length > 0) ? { DEV_SKIPS: [OVERLAYS, STACK_DEV_FILES.map(String)] } : {}),
  /* How long the run waits (`--load-seconds`, `--lanes`, `--pages`, `--max-seconds`) is not here: it decides whether a page opens in
     time, never what a page that opened shows, so a run given more time keeps every page explored fine (`PATIENCE`). */
  base, DEPTH, PER_PAGE, PRESSES, SKIP, READY, START, ANCHOR, named, DATA_PER_PAGE,
  DISMISSALS: [DISMISSALS.seeds, DISMISSALS.clicks],
  /* The tablet only when explored, so a cache kept before the tablet existed still holds for a run without one. */
  PHONE: planKey("phone"),
  ...(PLANS.tablet ? { TABLET: planKey("tablet") } : {}),
  ...(Object.keys(SHOWN).length > 0 ? { SHOWN } : {}),
});
const stampTable = routeTable(ROOT, { adapter: ADAPTER });
/* The same stamp the capture and the check record a dropped data state with (data-states.mjs). */
const pageStamp = (route) => pageFilesStamp(ROOT, stampTable, route);
/**
 * The stamp a cached visit is kept under: its page's (`pageStamp`), else, for an address no page file draws (one the app rewrites
 * or answers in its middleware), the code of every page file together, so it is taken from the cache while none of that changes
 * rather than explored on every run. Null for an app with no page files: such a visit is always explored.
 */
let appStamp;
const wholeAppStamp = () => {
  if (appStamp !== undefined) return appStamp;
  const files = [...new Set(stampTable.map((one) => one.file).filter(Boolean))];
  if (files.length === 0) return (appStamp = null);
  const hash = createHash("sha256");
  for (const file of filesReachedFrom(files, ROOT).filter((one) => !one.startsWith("design-canvas/")).sort()) {
    try {
      hash.update(file).update(readFileSync(path.join(ROOT, file)));
    } catch {
      hash.update(`${file}:missing`);
    }
  }
  return (appStamp = `app-${hash.digest("hex").slice(0, 16)}`);
};
const cacheStamps = new Map();
const cacheStamp = (route) => {
  if (!cacheStamps.has(route)) cacheStamps.set(route, pageStamp(route) ?? wholeAppStamp());
  return cacheStamps.get(route);
};
/* The data states dropped from any canvas of this project, read once (data-states.mjs). */
const DROPPED = allDropped(CANVAS_DIR);
/**
 * Every other host the pages reached, `allowReads` aside (`foreignHost`), with the request types sent there: kept with the cache, so
 * a later change of `allowReads` that only lets pictures or fonts load explores nothing again (`readsChangeLookOnly`). The last
 * run's record is carried over, as its pages may be taken from the cache without being visited.
 */
const outsideKinds = new Map();
const noteOutside = (request) => {
  try {
    const host = foreignHost(request.url(), [base]);
    if (!host) return;
    if (!outsideKinds.has(host)) outsideKinds.set(host, new Set());
    outsideKinds.get(host).add(request.resourceType());
  } catch {
    /* A request with no readable address reaches no host. */
  }
};
/**
 * The pictures from other hosts that never draw, by address: `{ url, host, how, detail, routes }` (`imageFault`), said as soon as
 * exploring ends (`brokenImageLines`), and kept with the cache so the next run says the ones still cut by the read guard before it
 * starts. A page explored again is forgotten from them first, so what it shows now is what counts. `brokenSeen` is this run's.
 */
const brokenOutside = new Map();
const brokenSeen = new Set();
const forgetBroken = (route) => {
  for (const [url, one] of brokenOutside) {
    one.routes = one.routes.filter((other) => other !== route);
    if (one.routes.length === 0) brokenOutside.delete(url);
  }
};
const noteBrokenImage = async (route, request, response = null) => {
  try {
    if (request.resourceType() !== "image") return;
    const host = foreignHost(request.url(), [base]);
    if (!host) return;
    let fault;
    if (response) {
      const body = await response.body().catch(() => null);
      fault = imageFault({ status: response.status(), contentType: response.headers()["content-type"] ?? "", bytes: body ? body.length : null });
    } else {
      const failed = request.failure()?.errorText ?? "failed";
      /* A load cut short by the page itself (a press that navigates, a tab that closes) says nothing about the host. */
      if (/ERR_ABORTED|closed/i.test(failed)) return;
      fault = imageFault({ failed });
    }
    if (!fault) return;
    const url = request.url();
    const one = brokenOutside.get(url) ?? { url, host, ...fault, routes: [] };
    if (!one.routes.includes(route)) one.routes.push(route);
    brokenOutside.set(url, one);
    brokenSeen.add(url);
  } catch {
    /* A page that went away with its request: nothing to learn. */
  }
};
/** The options without `allowReads`, which `readsChangeLookOnly` judges on its own. */
const withoutReads = (options) => {
  const parsed = JSON.parse(options) ?? {};
  if (parsed.SHOWN) {
    delete parsed.SHOWN.allowReads;
    if (Object.keys(parsed.SHOWN).length === 0) delete parsed.SHOWN;
  }
  return JSON.stringify(parsed);
};
/** The options' keys that only set how long the run waits: a cache kept before they were left out of `OPTIONS` holds them. */
const PATIENCE = ["LOAD_MS"];
const withoutPatience = (options) => {
  const parsed = JSON.parse(options) ?? {};
  for (const key of PATIENCE) delete parsed[key];
  return JSON.stringify(parsed);
};
let previous = null;
if (!argv.includes("--all") && existsSync(CACHE))
  try {
    const cached = JSON.parse(readFileSync(CACHE, "utf8"));
    cached.options = withoutPatience(cached.options);
    const kept = JSON.parse(cached.options) ?? {};
    const reads = cached.options === OPTIONS ? null : withoutReads(cached.options) === withoutReads(OPTIONS) ? readsChangeLookOnly(kept.SHOWN?.allowReads, SHOWN.allowReads, cached.outsideKinds ?? null) : null;
    if (cached.options === OPTIONS) previous = cached;
    else if (reads?.lookOnly) {
      /* Only whether a picture or a font loads changed: every state and press stands; the capture takes the pictures again. */
      previous = cached;
      console.log(
        `explore: "allowReads" in design-canvas/settings.json changed only for hosts the pages load pictures or fonts from (${reads.entries.join(", ")}): no page is explored again for it, and the capture photographs again the frames whose pictures it reaches`,
      );
    } else {
      /* A cache kept under other settings: said, by the settings' names, since the run takes longer for it. */
      const before = kept.SHOWN ?? {};
      const changed = [...new Set([...Object.keys(before), ...Object.keys(SHOWN)])].filter((name) => JSON.stringify(before[name]) !== JSON.stringify(SHOWN[name]));
      if (changed.length > 0)
        console.log(
          kept.SHOWN
            ?`explore: design-canvas/settings.json changed what a page shows since the last run (${changed.join(", ")}): every page is explored again, none taken from that run`
            : `explore: the last run kept no record of the settings that change what a page shows (${changed.join(", ")} set now): every page is explored again, none taken from that run`,
        );
    }
  } catch {
    previous = null;
  }
/** Is an address the explorer landed on a sign-in page (`onSignInRoute`, with the project's `loginRoute`)? */
const signInAddress = (address) => {
  try {
    return onSignInRoute(new URL(address, base).href, settings.loginRoute);
  } catch {
    return false;
  }
};
/* The pages whose code changed since: explored again, and what they owned in the shared maps forgotten. With a saved session, a
   page the last run saw go to the sign-in page is explored again too: the session may have been refreshed since, and a file
   refreshed in place keeps its name. */
const sentToSignIn = new Set(
  storageState && previous ? Object.entries(previous.results).filter(([, one]) => one.result?.redirect && signInAddress(one.result.redirect)).map(([key]) => routeOfKey(key)) : [],
);
if (sentToSignIn.size > 0) console.log(`explore: ${sentToSignIn.size} page(s) the last run saw go to the sign-in page are explored again, since a saved session is set`);
const stale = new Set(previous ? Object.entries(previous.results).filter(([key, one]) => !one.stamp || one.stamp !== cacheStamp(routeOfKey(key)) || sentToSignIn.has(routeOfKey(key))).map(([key]) => routeOfKey(key)) : []);
let reused = 0;
/* The visits that opened onto a page with no words for the whole wait in the last two runs or more, the code under them unchanged
   since (`blank` in the cache): such a page can never load here (a sign-on that needs an outside provider), so it is not waited for
   again. It stays on the list of pages the explorer could not open; naming it (--routes), --all or a change to its code opens it. */
const blankBefore = previous?.blank ?? {};
const blankSkips = new Map(Object.entries(blankBefore).filter(([key, one]) => (one?.runs ?? 0) >= 2 && one.stamp === cacheStamp(routeOfKey(key))));
const blankSkipped = new Set();
if (previous) {
  for (const [host, kinds] of Object.entries(previous.outsideKinds ?? {})) outsideKinds.set(host, new Set(kinds));
  for (const one of previous.brokenOutside ?? []) if (one?.url && Array.isArray(one.routes)) brokenOutside.set(one.url, { ...one, routes: one.routes.filter((route) => !stale.has(route)) });
  /* The pictures the read guard cut in the last run whose host "allowReads" still does not list: said before anything is explored. */
  for (const line of brokenImageLines([...brokenOutside.values()].filter((one) => one.how === "cut" && one.routes.length > 0), { allowed: settings.allowReads ?? [], prefix: "explore: ", earlier: true }))
    if (!line.includes("answered with")) console.log(line);
  for (const [route, id] of previous.pageIds ?? []) pageIds.set(route, id);
  for (const [key, route] of previous.surfaces ?? []) if (!stale.has(route)) surfacesSeen.set(key, route);
  for (const [key, one] of previous.framePressed ?? []) if (!stale.has(one.route)) framePressed.set(key, one);
  for (const [key, route] of previous.pagesSeen ?? []) if (!stale.has(route)) pagesSeen.set(key, route);
  for (const target of previous.loadingSeen ?? []) loadingSeen.add(target);
  /* Every page the last run found, links included, is visited again: reused or explored, each desktop visit before its devices'.
     The visits that failed to open (`failed`) are explored again, whether or not a kept page still links to them. */
  const failedBefore = (previous.failed ?? []).filter((key) => !previous.results[key]);
  for (const job of cachedJobs([...Object.keys(previous.results), ...failedBefore]))
    if (!pending.some((one) => one.route === job.route && one.device === job.device)) pending.push(job);
  /* What this run takes from the last one and what it explores again, in one line. */
  const keys = Object.keys(previous.results);
  const keptVisits = keys.filter((key) => !stale.has(routeOfKey(key))).length;
  const signIn = keys.filter((key) => sentToSignIn.has(routeOfKey(key))).length;
  const changed = keys.length - keptVisits - signIn;
  const why = [
    ...(failedBefore.length > 0 ? [`${failedBefore.length} that failed to open`] : []),
    ...(changed > 0 ? [`${changed} whose code changed`] : []),
    ...(signIn > 0 ? [`${signIn} that went to the sign-in page`] : []),
  ];
  console.log(`explore: ${keptVisits} page visit(s) explored fine in the last run are kept; ${failedBefore.length + changed + signIn} explored again${why.length > 0 ? ` (${why.join(", ")})` : ""}`);
}
/* What the first page reads of the app's frame: the last run's records of pages not explored again (`FROZEN`). */
freeze();
/* A page's stamp, read once per run: it walks the page's code. */
const stamps = new Map();
const stampOf = (route) => {
  if (!stamps.has(route)) stamps.set(route, pageStamp(route));
  return stamps.get(route);
};

/**
 * Write what the run has so far: the cache the next run reuses (every visit as explored, before the steps and sources below are
 * added, with its stamp; a visit the last run kept and this one has not reached yet stays in it), and the canvas's output. Run
 * after every visit, so a run that is stopped keeps what it explored and the next run takes it from the cache.
 *
 * The output is one flow per page, as the declaration rules want it, the page's desktop, tablet and phone visits together (the canvas's
 * device switch shows each device's screens of it). Every screen names the page file that draws it (`source`), so the coverage
 * check knows its area. A page of one screen, or one whose screens differ only by their data (no press between them), is a set
 * to compare, not a journey: those go to the grouped view (`groupedOnly`), the single pages together as "Pages". An id met twice
 * is renamed and said, never dropped. Returns what the summary needs.
 */
/**
 * The visits that showed no words for their whole wait, `{ [key]: { stamp, runs } }`: `runs` in a row with the code under them at
 * `stamp`. One this run did not reach (skipped, or not reached yet) keeps its record; one it opened, or that failed another way, has
 * none; one blank again under the same code counts one more run, and under changed code starts again at one.
 */
function blankRecord() {
  const out = {};
  for (const [key, one] of Object.entries(blankBefore)) if (!done.get(key)) out[key] = one;
  for (const [key, result] of done) {
    if (!result?.error || !result.blank) continue;
    const stamp = cacheStamp(routeOfKey(key));
    const before = blankBefore[key];
    out[key] = { stamp, runs: before && before.stamp === stamp ? (before.runs ?? 0) + 1 : 1 };
  }
  return out;
}

function writeOutputs({ final = false } = {}) {
  const finished = [...done].filter(([, result]) => result && !result.error);
  const carried = previous ? Object.entries(previous.results).filter(([key]) => !done.has(key) && !stale.has(routeOfKey(key))) : [];
  /* The visits that failed to open, this run's and the last run's not reached yet, so the next run explores them again. */
  const failed = [...new Set([...(previous?.failed ?? []).filter((key) => !done.get(key)), ...[...done].filter(([, result]) => result?.error).map(([key]) => key)])];
  mkdirSync(path.dirname(CACHE), { recursive: true });
  writeFileSync(
    CACHE,
    `${JSON.stringify({
      options: OPTIONS,
      results: Object.fromEntries([...carried, ...finished.map(([key, result]) => [key, { stamp: cacheStamp(routeOfKey(key)), result }])]),
      failed,
      blank: blankRecord(),
      pageIds: [...pageIds],
      surfaces: [...surfacesSeen],
      framePressed: [...framePressed],
      pagesSeen: [...pagesSeen],
      loadingSeen: [...loadingSeen],
      brokenOutside: [...brokenOutside.values()].filter((one) => one.routes.length > 0).sort((a, b) => (a.url < b.url ? -1 : 1)),
      outsideKinds: Object.fromEntries([...outsideKinds].sort(([a], [b]) => (a < b ? -1 : 1)).map(([host, kinds]) => [host, [...kinds].sort()])),
    })}\n`,
  );
  writeLedger(CANVAS_DIR, slug, LEDGER);
  const table = routeTable(ROOT, { adapter: ADAPTER });
  const results = structuredClone([...done.values()].filter((one) => one && one.screens.length > 0));
  /* A page taken from the last run still holds the data states dropped since (data-states.mjs): left out while its files stay. */
  for (const result of results) {
    const gone = new Set(
      result.screens
        .filter((one) => {
          const mark = dataStateOf(one);
          return mark && droppedNow(DROPPED, { route: result.route, device: result.device ?? "desktop", rule: mark.rule, stamp: stampOf(result.route) });
        })
        .map((one) => one.id),
    );
    if (gone.size === 0) continue;
    result.screens = result.screens.filter((one) => !gone.has(one.id));
    result.edges = result.edges.filter((one) => !gone.has(one.from) && !gone.has(one.to));
  }
  const ids = new Set();
  const flows = [];
  const singles = [];
  const byRoute = new Map();
  for (const result of results) {
    if (!byRoute.has(result.route)) byRoute.set(result.route, []);
    byRoute.get(result.route).push(result);
  }
  /* A page's visits in the canvas's order of devices: desktop, tablet, phone. */
  const DEVICE_ORDER = ["desktop", ...OTHER_DEVICES];
  const deviceOf = (result) => result.device ?? "desktop";
  for (const [route, visits] of byRoute) {
    const source = sourceOf(table, route);
    visits.sort((a, b) => DEVICE_ORDER.indexOf(deviceOf(a)) - DEVICE_ORDER.indexOf(deviceOf(b)));
    const perDevice = visits.map((result) => {
      const renamed = new Map();
      for (const one of result.screens) {
        if (!ids.has(one.id)) {
          ids.add(one.id);
          continue;
        }
        let id = `${one.id}-2`;
        for (let n = 3; ids.has(id); n += 1) id = `${one.id}-${n}`;
        if (final) console.log(`note: the id "${one.id}" was met twice; the ${deviceOf(result) === "desktop" ? "" : `${deviceOf(result)} `}state of ${route} is "${id}"`);
        renamed.set(one.id, id);
        ids.add(id);
        one.id = id;
      }
      const edges = result.edges.map((one) => ({ ...one, from: renamed.get(one.from) ?? one.from, to: renamed.get(one.to) ?? one.to }));
      for (const one of result.screens) {
        if (source) one.source = [source];
        /* A date moves with the clock, and a reading with the moment: a state kept from an earlier run drops a claim of either. */
        if (Array.isArray(one.expect)) one.expect = steadyClaims(one.expect.filter((line) => !datedText(line)));
        if (typeof one.label === "string") one.label = steadyName(one.label) || one.label;
        if (READY_STEPS.length > 0) one.steps = [...READY_STEPS, ...one.steps];
        if (deviceOf(result) !== "desktop") one.device = deviceOf(result);
      }
      return { result, screens: result.screens, edges };
    });
    /* Each other device's states name their desktop twins; the canvas reads twins both ways and through the desktop one. */
    const desktop = perDevice.find((one) => deviceOf(one.result) === "desktop");
    for (const other of perDevice)
      if (desktop && other !== desktop)
        for (const [from, to] of twinsOf(desktop.screens, other.screens)) other.screens.find((one) => one.id === from).twin = to;
    const screens = perDevice.flatMap((one) => one.screens);
    if (screens.length === 0) continue;
    const edges = perDevice.flatMap((one) => one.edges);
    if (perDevice.every((one) => one.screens.length <= 1)) {
      singles.push(...screens);
      continue;
    }
    const pressed = edges.some((one) => !one.label.startsWith("When"));
    const heading = (desktop ?? perDevice[0]).result.name;
    flows.push({
      id: `page-${pageIdOf(route)}`,
      title: heading || route,
      note: `What ${route} shows and what pressing its controls opens`,
      screens,
      ...(pressed ? { edges } : { edges: [], groupedOnly: true }),
    });
  }
  if (singles.length > 0) {
    for (const one of singles) one.kind = "Pages";
    flows.push({ id: "pages", title: "Pages", note: "Pages with one state, side by side", screens: singles, edges: [], groupedOnly: true });
    if (singles.length === 1) singles[0].soloKind = true;
  }
  /* The sections, in the order the pages were met: each page's own name, and "Pages" for the single ones. */
  const kinds = [...new Set(flows.flatMap((flow) => flow.screens.map((one) => one.kind)))].map((id) => ({ id, whatBelongs: id === "Pages" ? "Pages with one state" : `The states of ${id}` }));
  const out = path.join(CANVAS_DIR, "generated");
  mkdirSync(out, { recursive: true });
  const file = path.join(out, `${slug}.json`);
  /* Each device's size travels with its screens: a canvas reading this file lays them out at it (`devices` in the declaration). */
  const deviceStates = Object.fromEntries(
    OTHER_DEVICES.map((device) => [device, flows.reduce((sum, one) => sum + one.screens.filter((screen) => screen.device === device).length, 0)]).filter(([, count]) => count > 0),
  );
  const devices = Object.keys(deviceStates).length > 0 ? Object.fromEntries(Object.keys(deviceStates).map((device) => [device, PLANS[device].viewport])) : null;
  /* States removed on a reviewer's word stay out (explorer-removals.mjs). */
  writeExplored(CANVAS_DIR, slug, { generatedAt: new Date().toISOString(), appUrl: base, pages: [...byRoute.keys()], ...(devices ? { devices } : {}), scope: SCOPE, kinds, flows });
  return { flows, byRoute, deviceStates, file };
}

const ENGINE = await pageBrowser(ROOT, settings);
const openBrowser = () => launchBrowser(ENGINE, { who: "explore", channel: settings.browserChannel, storageState, cameraFeed: settings.cameraFeed });
let browser = await openBrowser();
/**
 * A browser that closes under the run (the system ending it for memory, a crash) is opened again once, and each page that was being
 * explored in it is explored again from its start; the pages already written stay. A second close ends the run on one line, with
 * every page explored so far kept in the cache, so the next run explores only the rest. `browserGen` counts the browsers opened.
 */
let browserGen = 0;
let reopening = null;
const visitsWritten = () => [...done.values()].filter((one) => one && !one.error).length;
const reopenAfter = (gen) => {
  if (browserGen > gen) return Promise.resolve();
  reopening ??= (async () => {
    const lost = browser;
    const end = await browserEnd(lost);
    const memory = await checkAppHealth({ appUrl: base }).catch(() => null);
    const cause = lostBrowserCause(end, memory);
    await closeBrowser(lost, { capMs: 2000 });
    const kept = `${visitsWritten()} page visit(s) finished are kept in design-canvas/rounds/explore-${slug}.json`;
    if (end.stopping || browserGen >= 1) {
      watch.stop();
      const line = end.stopping
        ? `explore: the run was stopped and its browser closed: ${kept}`
        : `explore: the browser closed a second time (${cause}), so the run ends: ${kept}, and the next run explores only the pages left`;
      /* The run's last line, after the write guard's count. */
      process.once("exit", () => console.log(line));
      process.exit(1);
    }
    console.log(`explore: the browser closed under the run (${cause}); it is opened again, and each page it was exploring is explored again from its start (${kept})`);
    browser = await openBrowser();
    browserGen += 1;
    reopening = null;
  })();
  return reopening;
};
/**
 * The app's server gone under the run (stopped, or restarting: snap starts its own server again once). A page whose opening meets a
 * refused connection waits for the server to answer again, up to SERVER_BACK_MS, and is opened once more, and each page being
 * explored while it was gone is explored again from its start, once. A server that does not come back ends the run on one line,
 * every page explored so far kept, as a second browser close does. `serverLostAt` is when the server was last found gone.
 */
let serverLostAt = 0;
let serverWait = null;
const awaitServer = () => {
  serverLostAt = Date.now();
  serverWait ??= (async () => {
    if (await serverBack(base, { capMs: 0 })) return;
    const at = Date.now();
    if (await serverBack(base, { capMs: SERVER_BACK_MS })) {
      console.log(`explore: nothing answered at ${base} for ${spoken(Date.now() - at)} (its server stopped or was restarting); it answers again, and each page being explored then is explored again from its start`);
      return;
    }
    watch.stop();
    const line = `explore: nothing answers at ${base} any more: its server stopped and did not come back within ${spoken(SERVER_BACK_MS)}, so the run ends: ${visitsWritten()} page visit(s) finished are kept in design-canvas/rounds/explore-${slug}.json, and the next run explores only the pages left`;
    /* The run's last line, after the write guard's count. */
    process.once("exit", () => console.log(line));
    process.exit(1);
  })().finally(() => {
    serverWait = null;
  });
  return serverWait;
};
/** Open `url` of the app in `tab`; a connection its server refused waits for the server (`awaitServer`) and opens it once more. */
const openApp = async (tab, url, options) => {
  try {
    return await tab.goto(url, options);
  } catch (error) {
    if (!(await serverDrop(error, base))) throw error;
    await awaitServer();
    return tab.goto(url, options);
  }
};
/**
 * One page visit, explored again in a new browser when its browser closed under it (`reopenAfter`), and once more when the app's
 * server was gone while it was explored (`awaitServer`).
 */
const exploreKept = async (route, device) => {
  let againForServer = false;
  for (;;) {
    const gen = browserGen;
    const used = browser;
    const startedAt = Date.now();
    let out;
    try {
      out = await explorePage(route, device);
    } catch (error) {
      if (used.isConnected()) throw error;
    }
    if (used.isConnected()) {
      if (!againForServer && (serverLostAt >= startedAt || (out?.error && (await serverDrop(out.error, base))))) {
        await awaitServer();
        againForServer = true;
        continue;
      }
      return out;
    }
    await reopenAfter(gen);
  }
};
const CAP = capOf(argv);
const watch = watchRun({
  capMs: CAP?.ms ?? null,
  check: lookAtMemory,
  quietLine: (health, sinceKept) => {
    /* The projection, refreshed; the first time it is said here, with what it is measured from. */
    const projected = projectNow();
    const rest = !projected ? "" : COST.said ? `; ${projected.short}` : `; ${projected.line.replace(/^explore: /, "")}`;
    if (projected) COST.said = true;
    return `explore: still working, ${spoken(Date.now() - started)} in: ${[...keptInProgress().map((one) => `${one.shown} ${one.count} state(s) kept`), `${COUNTS.get("load") ?? 0} load(s)`, `${COUNTS.get("press") ?? 0} press(es)`, serverPart(health)].filter(Boolean).join(", ")}; no state kept for ${spoken(sinceKept)}${rest}`;
  },
  onStop: (reason) => {
    const written = [...done.values()].filter((one) => one && !one.error).length;
    const open = keptInProgress().filter((one) => one.count > 0);
    const left = open.length > 0 ? `; ${open.map((one) => `${one.count} state(s) of ${one.shown}`).join(", ")} kept so far are not written, since the page was not finished` : "";
    const why =
      reason.kind === "cap"
        ? `stopped at its time cap of ${spoken(CAP.ms)} (${CAP.given ? "--max-seconds" : "a run given --depth, --presses or --per-page; --max-seconds sets it"})`
        : `stopped: ${reason.problem}`;
    const kept = written > 0 ? `${written} page visit(s) finished and written to design-canvas/generated/${slug}.json` : "no page visit finished, so nothing was written";
    /* Said as the process ends, so it is the run's last line, after the write guard's count. The exit at once, with the browser's
       process group killed by the exit hook (browser-lifecycle.mjs): an ordinary close would first let the tabs fail and print. */
    process.once("exit", () => console.log(`explore: ${why}: ${kept}${left}`));
    process.exit(1);
  },
});
try {
  const queued = new Set(pending.map((one) => one.route));
  /* The cap on pages found counts templates: a list of a hundred records is one page to explore (`work`), so it never holds
     back a page of another template found after it. */
  const queuedTemplates = new Set([...queued].map(templateOf));
  /* One page per template for the links the explorer finds itself; every address the person named is explored, records of one
     template included, since naming them is asking for each. */
  const namedRoutes = new Set(named);
  const templates = new Set();
  /* With no page left to start, a lane helps the page that has the most states waiting, until none has more than one. */
  /*
   * The pages, each one visit at a time from the queue in its order, explored side by side by the lanes; every tab that has no page
   * of its own helps the page with the most presses waiting. The first page is explored first and alone, with every tab helping:
   * what it finds of the app's frame (`FROZEN`) is what the other pages read while they are explored. Each page's visit is written
   * once every page before it in the queue has been (`finals`), so the frame's states, the loading frames and the pages found next
   * are settled in the queue's order, whichever page finished first.
   */
  let seqNext = 0;
  let finalTurn = 0;
  let outstanding = 0;
  let firstFinal = false;
  const finals = new Map();
  const runFinals = () => {
    while (finals.has(finalTurn)) {
      const write = finals.get(finalTurn);
      finals.delete(finalTurn);
      finalTurn += 1;
      outstanding -= 1;
      write();
    }
  };
  const afterVisit = (route, device, key, fresh, out) => () => {
    let result;
    try {
      result = typeof out?.finish === "function" ? out.finish() : out;
    } catch (error) {
      result = { route, device, name: route, screens: [], edges: [], links: [], error: String(error?.message ?? error).split("\n")[0] };
    }
    if (!fresh) reused += 1;
    done.set(key, result);
    writeOutputs();
    if (!firstFinal && (result.screens?.length ?? 0) > 0) {
      firstFinal = true;
      freeze();
    }
    const shown = `${route}${device !== "desktop" ? ` (${device})` : ""}`.padEnd(28);
    if (result.redirect || result.alias) {
      console.log(`same ${shown} ${result.redirect ? `sends the visitor on to ${result.redirect}` : `shows what ${result.alias} shows`}`);
      if (result.redirect && !queued.has(result.redirect)) {
        queued.add(result.redirect);
        enqueue(result.redirect);
      }
      return;
    }
    if (result.offsite) {
      console.log(`off  ${shown} ${result.offsite}`);
      return;
    }
    console.log(`${result.error ? "FAIL" : fresh ? "ok  " : "kept"} ${shown} ${result.screens.length} state(s), ${result.edges.length} press(es)${result.error ? `: ${result.error}` : ""}`);
    if (named.length === 0)
      for (const link of result.links)
        if (!queued.has(link) && (queuedTemplates.has(templateOf(link)) || queuedTemplates.size < MAX_PAGES * 2)) {
          queued.add(link);
          queuedTemplates.add(templateOf(link));
          enqueue(link);
        }
  };
  const work = async (n = 0) => {
    while (pending.length > 0) {
      if (n > 0 && !firstFinal) return;
      if (n >= laneLimit) return;
      const { route, device } = pending.shift();
      const key = jobKey(route, device);
      const template = `${device} ${templateOf(route)}`;
      if (done.has(key) || blankSkipped.has(key)) continue;
      if (blankSkips.has(key) && !namedRoutes.has(route)) {
        blankSkipped.add(key);
        const shown = `${route}${device !== "desktop" ? ` (${device})` : ""}`;
        console.log(
          `skip ${shown}: it showed no words for its whole wait in the last ${blankSkips.get(key).runs} runs and its code has not changed since, so it is not opened again (it stays on the list of pages the explorer could not open, and counts against nothing); naming it with --routes ${route}, or --all, opens it again, and so does a change to its code`,
        );
        continue;
      }
      /* The tablet and the phone visit what the desktop visited (queued after it, so already started); the cap holds new pages back. */
      if (device !== "desktop" ? !done.has(route) : (!namedRoutes.has(route) && templates.has(template)) || pagesDone() >= MAX_PAGES) continue;
      templates.add(template);
      done.set(key, null);
      const seq = seqNext;
      seqNext += 1;
      outstanding += 1;
      const kept = previous?.results[key];
      const fresh = !kept || stale.has(route);
      const out = fresh ? await exploreKept(route, device) : kept.result;
      finals.set(seq, afterVisit(route, device, key, fresh, out));
      runFinals();
    }
  };
  const lane = async (n = 0) => {
    for (;;) {
      /* A tab over the lowered count rests: it starts no page and helps none until the run ends. */
      if (n >= laneLimit) {
        if (pending.length === 0 && pagesRunning === 0 && outstanding === 0) return;
        await new Promise((done) => setTimeout(done, 250));
        continue;
      }
      if (pending.length > 0 && (n === 0 || firstFinal)) {
        await work(n);
        continue;
      }
      if (pending.length === 0 && pagesRunning === 0 && outstanding === 0) return;
      /* No page to start: help the one with the most presses waiting, else wait for one (a one-page app's page starts with one state). */
      const job = [...beingExplored].sort((a, b) => b.waiting() - a.waiting())[0];
      /* A helping tab whose browser closed under it leaves the page to its own tab, which explores it again (`exploreKept`). */
      if (job && job.waiting() >= 2)
        await job.help().catch((error) => {
          if (!closedUnder(error)) throw error;
        });
      else await timed("idle", () => new Promise((done) => setTimeout(done, 100)));
    }
  };
  /* The run ends when every page is explored: a tab still standing on a page that finished (a helper caught mid-press when the page
     reached its cap) is not waited for past a short grace, since nothing it does can reach the output; the browser closes under it. */
  /* The pages a projection counts still to go (`COST`): those found, not yet started, that `work` would explore afresh. */
  COST.toGo = () => {
    const seen = new Set(templates);
    let pages = pagesDone();
    let count = 0;
    for (const { route, device } of pending) {
      const key = jobKey(route, device);
      if (done.has(key) || (blankSkips.has(key) && !namedRoutes.has(route))) continue;
      if (device === "desktop") {
        const template = `${device} ${templateOf(route)}`;
        if ((!namedRoutes.has(route) && seen.has(template)) || pages >= MAX_PAGES) continue;
        seen.add(template);
        pages += 1;
      }
      if (previous?.results[key] && !stale.has(route)) continue;
      count += 1;
    }
    return count;
  };
  COST.armed = Date.now();
  const lanes = Promise.all(Array.from({ length: LANES }, (_, n) => lane(n)));
  let finished = false;
  lanes.then(() => (finished = true), () => (finished = true));
  for (;;) {
    if (finished) break;
    if (pending.length === 0 && pagesRunning === 0 && beingExplored.size === 0 && outstanding === 0) {
      await Promise.race([lanes.catch(() => undefined), new Promise((done) => setTimeout(done, 10_000))]);
      if (!finished) console.log("note: a tab was still busy after every page was explored; the run ends without it");
      break;
    }
    await new Promise((done) => setTimeout(done, 250));
  }
  if (finished) await lanes;
} finally {
  watch.stop();
  await closeBrowser(browser);
}

const { flows, byRoute, deviceStates, file } = writeOutputs({ final: true });
if (PHOTOGRAPH) handOver(flows);
/* A run that takes no pictures hands none over: an earlier run's pictures under this canvas are not adopted as this run's. */
else rmSync(path.join(handOverDir(CANVAS_DIR, slug), "index.json"), { force: true });
if (LINES_FILE) writeFileSync(LINES_FILE, `${JSON.stringify(Object.fromEntries(LINES), null, 1)}\n`);
if (DECISIONS_FILE) writeFileSync(DECISIONS_FILE, `${DECISIONS.join("\n")}\n`);
const states = flows.reduce((sum, one) => sum + one.screens.length, 0);
const presses = flows.reduce((sum, one) => sum + one.edges.length, 0);
const atDevices = Object.entries(deviceStates).map(([device, count]) => `${count} at the ${device}'s ${PLANS[device].viewport.w} by ${PLANS[device].viewport.h}`);
console.log(`\nexplored ${byRoute.size} page(s): ${states} state(s)${atDevices.length > 0 ? ` (${atDevices.join(", ")})` : ""}, ${presses} press(es) in ${((Date.now() - started) / 1000).toFixed(0)}s${reused > 0 ? ` (${reused} visit(s) unchanged since the last run, taken from it; --all explores them again)` : ""}`);
{
  const seconds = (ms) => `${(ms / 1000).toFixed(0)}s`;
  const order = ["load", "path", "replay", "again", "press", "settle", "timers", "data", "turn", "idle", "read", "wait", "back", "quiet", "photo", "revisit"].filter((name) => PHASES.has(name));
  const shutter = [...PHASES].filter(([name]) => name.startsWith("photo:"));
  console.log(`time by phase, summed over the tabs: ${order.map((name) => `${name} ${seconds(PHASES.get(name))} (${COUNTS.get(name)})`).join(", ")}${backInPlace > 0 ? `; ${backInPlace} way(s) back pressed in place` : ""}`);
  const retaken = ["photo-retaken", "photo-refused"].filter((name) => COUNTS.has(name)).map((name) => `${COUNTS.get(name)} ${name === "photo-retaken" ? "retaken on the spot" : "still refused after a retake"}`);
  if (shutter.length > 0) console.log(`the pictures' time, summed: ${shutter.map(([name, ms]) => `${name.slice(6)} ${(ms / 1000).toFixed(1)}s`).join(", ")}${retaken.length > 0 ? `; ${retaken.join(", ")}` : ""}`);
}
{
  /* Addresses that turned out to be no page of the app (a file to download, an error answer, another site): never a state or a canvas. */
  const notPages = [...done.values()].filter((one) => one?.offsite).map((one) => `${one.route}${one.device && one.device !== "desktop" ? ` (${one.device})` : ""} ${one.offsite}`);
  if (notPages.length > 0) console.log(`not pages, left out: ${[...new Set(notPages)].join("; ")}`);
}
console.log(dataStatesLine({ made: flows.flatMap((flow) => flow.screens.filter((one) => dataStateOf(one))), left: [...dataLeftOut.values()].flat() }));
if (dismissedCount.size > 0) console.log(`dismissed from design-canvas/dismiss.json: ${[...dismissedCount].map(([name, count]) => `"${name}" x${count}`).join(", ")}`);
for (const line of await NOTICES.lines()) console.log(line);
/* A canvas of this name that declares no device sizes would photograph these phone screens at the desktop's size, and these
   tablet screens at the default tablet's (`TABLET_VIEWPORT` in core/types.ts), which only matters when another size was explored. */
const ownFile = path.join(CANVAS_DIR, "project", "canvases", `${slug}.ts`);
if (existsSync(ownFile) && !/\bdevices\b/.test(readFileSync(ownFile, "utf8")))
  for (const device of Object.keys(deviceStates)) {
    const { w, h } = PLANS[device].viewport;
    const fallback = DEVICE_VIEWPORTS[device];
    if (device === "tablet" && w === fallback.w && h === fallback.h) continue;
    console.log(`note: the canvas "${slug}" declares no ${device} size, so its ${device} screens would be laid out at the ${device === "tablet" ? `default tablet's ${fallback.w} by ${fallback.h}` : "desktop's"}: add devices: { ${device}: { w: ${w}, h: ${h} } } to design-canvas/project/canvases/${slug}.ts`);
  }
/* The pictures from other hosts this run saw never draw, each host once, before any capture or check reads the pictures. */
for (const line of brokenImageLines([...brokenOutside.values()].filter((one) => brokenSeen.has(one.url) && one.routes.length > 0), { allowed: settings.allowReads ?? [], prefix: "explore: " })) console.log(line);
console.log(`wrote ${path.relative(ROOT, file)}${existsSync(file) ? "" : " (missing)"}`);
{
  /* A run signed out although a saved session is set: what kept it out, and the setting or the refresh that lets it in, last, so
     it is the line the run closes on (snap's closing list reads it by its "signed out: " start). */
  const visits = [...done.values()]
    .filter((one) => one && (one.device ?? "desktop") === "desktop")
    .map((one) => ({ route: one.route, redirect: one.redirect ?? null, states: one.screens?.length ?? 0 }));
  const out = signedOutLine({ visits, storageState, appUrl: base, loginRoute: settings.loginRoute ?? null, root: ROOT });
  if (out) console.log(`explore: ${out}`);
}
