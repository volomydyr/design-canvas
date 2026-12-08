#!/usr/bin/env node
/**
 * design-canvas — the capture pipeline. This is where the canvas gets its pictures.
 *
 *   node <skill>/tool/capture.mjs --canvas <slug> [--only home,empty-list] [--all] [--url <address>] [--lanes <n>] [--first <ids>]
 *     [--within <ids>]
 *
 * The address, the saved session, the browser and the login route come from design-canvas/settings.json; `--url` and the other
 * flags override it for one run (a production build is always captured at a port of its own). Changed frames only by default
 * (the stamp, below); `--all` captures every frame. `--lanes <n>` (or `CANVAS_LANES`) is how many frames are photographed at
 * once, 6 unless said (`capture-run.mjs` asks for 8 against its build, `recapture.mjs` 2 for a large set), 1 to 16.
 * `--first <ids>` photographs those frames before the rest of the selection. `--within <ids>` is the run's scope: every frame it
 * selects (`--only`, the changed ones, `--all`, the ones a previous run left failed) is one of those, and the canvas's other
 * pictures and their owed retakes are left as they are; an exploration round passes its own frames, so it never retakes the
 * frames the canvas groups. `--no-network-wait` switches off the wait for a page's data (`NETWORK_WAIT`). What a screen's
 * `network` rules do is in `network.mjs`, its `steps` in `steps.mjs`, and what a picture must not replace in `shot-guard.mjs`.
 *
 * The canvas draws pictures rather than live pages because dozens of live pages on one surface cannot be panned smoothly. So
 * everything a live page could show is proved here, at the moment the shutter opens, in this order:
 *
 *   1. Loaded       the document is complete, has rendered text, its fonts are loaded, and every image in the shot has
 *                   finished, in the frames the page mounts of its own too.
 *   2. Finished     every animation and transition that ends has ended; only the ones that never end are paused.
 *   3. Frozen       a stylesheet pins everything and every video is paused at its first frame, so nothing moves between the
 *                   next two steps and an unchanged page draws the same picture on every capture.
 *   4. True         every claim the screen declares is in the page, across all its frames.
 *   5. Stable       two consecutive captures come out byte for byte identical. A page still loading or moving cannot.
 *
 * All of it is written into `shots/<slug>/manifest.json` beside the images. WebP through Chromium's own encoder
 * (`Page.captureScreenshot`), about a tenth of a PNG's size.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { routeStaticFiles } from "./static-files.mjs";
import { brokenLoadWhat, brokenLoads, DroppedLoadError, fewerLanes, fewerLanesLine, loadDropped, outsideLoads, outsideLoadsLine, watchLoads } from "./load-failures.mjs";
import { pageBrowser } from "./page-engine.mjs";
import { isWebKitPage, webkitShot } from "./webkit-shot.mjs";
import { coveringNotices, NOTICES_IN_PAGE } from "./dismiss-notices.mjs";
import { checkLoginRedirect, clickDismissals, closeBrowser, deadRedirectLine, die, forbidRemedy, guardCrashes, hmrSocketPattern, launchBrowser, loadDismissals, openContext, requireStorageState, SETUP_EXIT, seedDismissals } from "./browser-guards.mjs";
import { requireAppAnswers } from "./app-reachable.mjs";
import { checkAppHealth, stopClause } from "./app-health.mjs";
import { browserEnd, leftoverBrowsers, lostBrowserCause, markProject } from "./browser-lifecycle.mjs";
import { serverBack, serverDrop, SERVER_BACK_MS } from "./production-app.mjs";
import { devCommand, serverMode } from "./dev-server.mjs";
import { filesReachedFrom } from "./closure.mjs";
import { pinnedState, sourceStamp } from "./pin-stamp.mjs";
import { applyMoves, declaredFrames, markStale, planPins, planSummary, recordKept, refusalLines } from "./comment-integrity.mjs";
import { domSlots, handedOverNotes, mapFile, readMap, removedQuestions } from "./explore-map.mjs";
import { emptyCanvasLines } from "./explorer-removals.mjs";
import { screensFor } from "./dump-screens.mjs";
import { globalInputs, markRetaken } from "./live-pass.mjs";
import { allowedHostsOf, applyNetwork, describeHits, hasNetwork, isGraphqlUrl, LONG_LIVED_MS, mergeNetwork, operationsOf, parseNetwork, QUIET_CAP_MS, QUIET_MS, unmatchedRuleLines } from "./network.mjs";
import { causeLine, createBreaker, devOnlyLine, FULL_WAITS_ENV, FULL_WAITS_FLAG, meetsCause, ONE_CAUSE_EXIT, otherServer, STEPS_NO_CHANGE, STILL_MS, stillReason } from "./capture-breaker.mjs";
import { nextBases, releaseRetired } from "./parity.mjs";
import { recordToday } from "./preflight-rules.mjs";
import { appAddress, appsUsed, drawnFromOtherApp, frameBase, loadSettings, requireAppUrl, unknownApps } from "./project-settings.mjs";
import { brokenImagesVerdict } from "./shot-guard.mjs";
import { checkWhenDrawn } from "./option-mark.mjs";
import { catchMoment, describeStep, fleetingProblem, parseSteps, readClaims, runSteps, stillness, StepError, TIMER_ERAS, WATCH_STILL, wholePageOf } from "./steps.mjs";
import { FLAG_PCT, motionBoxes, motionOnPage, removedControls, removedLines, reportVisualChange, sameLookGroups } from "./visual-delta.mjs";
import { classifyFrames, confirmable, nextWaiting, sayFrames, sayShared } from "./new-frames.mjs";
import { keepPrevious } from "./previous-pictures.mjs";
import { readPassed } from "./passed-state.mjs";
import { coreFile, projectFrom, toolCommand } from "./project-root.mjs";
import { asksForOption, fromOtherApp, lockHolder, pictureStamp, takeLock } from "./recapture.mjs";
import { appBrokenImages, optionOf as optionOfRoute } from "./check-canvas.mjs";
import { steadyExpect } from "./moment-words.mjs";
import { gatesFor, owedFirst, paceLine, readRun, recordRun, takeOwedFirst } from "./capture-gates.mjs";
import { currentKit } from "./round-prints.mjs";
import { adapterFor, pageAddressOf } from "./platforms/index.mjs";
import { routeFiles } from "./explore-pages.mjs";
import { claimsNothing, dropDataStates, droppedLine, explorerScreens, forgetReturned, generatedDataStates, pageAtRest, restNoiseOnly, sameLookDrops, sameLookWhy, stampReader, unprovedWhy } from "./data-states.mjs";
import { bundleRuntime, drawnPartsOptions, frameClock, frameStorage, runtimeParts, runtimeScript, STATES_FILE, touchContext, touchOf } from "./runtime-bundle.mjs";
import { optionOf, parseClock } from "./runtime/canvas-runtime.js";
import { reportStep } from "./agent-status.mjs";
import { EAGER, exploredHolds, frameStamp, FREEZE_TIME, HOLD_SLOW_TIMERS, LOAD_TIMEOUT_MS, LOADED, LOADING_CEILING_MS, LOADING_IDLE_MS, LOADING_MARKS, loadingState, MAX_PAGE_H, nearlyEmpty, otherStates, pageLength, pageOf, pictureParts, QUALITY, QUICK_MOTION, readHandOver, runtimeSources as runtimeSourcesOf, settle, shootFrame, shotEntry, shotProblems, SLOW_TIMER_MS, VISIBLE_LOADING, WATCH_CHANGES } from "./shoot.mjs";

/** The project (`--project`, else the git top of the working directory) and its `design-canvas/` folder. */
const { root: ROOT, canvasDir: CANVAS_DIR } = projectFrom();
/* A question that changes the result stops the round before anything is captured, until it is answered (questions.mjs). */
if (!process.argv.includes("--plan")) {
  const at = process.argv.indexOf("--canvas");
  const hold = (await import("./questions.mjs")).roundHoldLine(CANVAS_DIR, at >= 0 ? process.argv[at + 1] : "main");
  if (hold) die("capture", hold);
}
/* One heavy job at a time on the app server: the Design System's background job is stopped while this capture runs and started
   again when it ends (system-rest.mjs), so the capture never waits for it; `--plan` only reads. */
if (!process.argv.includes("--plan")) {
  const held = (await import("./system-rest.mjs")).holdRest({ root: ROOT, canvasDir: CANVAS_DIR });
  if (held) console.log(held);
}
await (await import("../scripts/catch-up.mjs")).startOfRun({ who: "capture", root: ROOT });
/* The kit the app compiles, current before anything is photographed, as in a round (`currentKit`); `--plan` only reads. */
if (!process.argv.includes("--plan")) {
  const left = await currentKit({ root: ROOT, say: (line) => console.log(line) });
  if (left.length > 0) die("capture", left.join("\n"));
}
const { commentPaths, commitHistory, integrityProblem, keepPictures, readCommentFile, withCommentLock, writeCommentFile } = await import(pathToFileURL(coreFile("comment-file.mjs")).href);

/**
 * Which canvas (`--canvas <slug>`, `main` by default). The slug namespaces the pictures, the manifest the orphans are pruned
 * against, and the comment file: two canvases sharing one folder would delete each other's frames as orphans.
 */
const canvasSlug = (() => {
  const at = process.argv.indexOf("--canvas");
  return at >= 0 ? process.argv[at + 1] : "main";
})();

const SHOTS = path.join(CANVAS_DIR, "shots", canvasSlug);

/* This canvas's review file and its pictures (`core/comment-file.mjs`). Every write of it in this run is one, at the end
   (`saveComments`), and goes through the same module as the route's, history included. */
const REVIEW = commentPaths(CANVAS_DIR, canvasSlug);
const COMMENT_IMAGES = REVIEW.images;

/**
 * A spent verdict goes with the screen it points at, as the orphan prune does with the picture and the manifest entry:
 * a verdict on a frame that is gone cannot be drawn or approved, yet Clear All would still count it (trap 25).
 *
 * A note is never swept: `canvas-view.tsx` counts an unread note whether or not its frame survives, because a comment
 * whose screen is gone is still feedback.
 *
 * The route commits every write to `design-canvas/comments/.history`, so a swept record is one `git log -p` away.
 *
 * Called from both exits: a run that captures nothing still cleans up after a declaration that changed.
 */
function sweepAnsweredComments(comments, declaredIds) {
  const swept = [];
  const kept = comments.filter((comment) => {
    /* A note on a question or frame removed on request leaves with it (`planPins`, `removedQuestions`). */
    if (pinReleased.has(comment.id)) {
      swept.push(comment.id);
      return false;
    }
    const answered = Boolean(comment.consumedAt);
    const verdict = Boolean(comment.kind) && comment.kind !== "note";
    const homeless = !declaredIds.has(comment.screenId);
    /**
     * A note is never swept: only Approve deletes one, and the comment integrity rule keeps its frame declared until then.
     * A verdict goes when it is consumed (spent) or homeless (the option it judged no longer exists).
     */
    if (!(verdict && (answered || homeless))) return true;
    swept.push(comment.id);
    return false;
  });
  for (const id of swept) {
    /* A released note's pictures are kept beside the history after the write (`saveComments`), so it can be put back. */
    if (pinReleased.has(id)) continue;
    /* `c` plus digits is the only id the route mints, and it is the only shape allowed to reach a path here. */
    if (!/^c\d+$/.test(id)) continue;
    const picture = path.join(COMMENT_IMAGES, `${id}.png`);
    if (existsSync(picture)) rmSync(picture);
    /* The pictures the reviewer attached to it (`<id>-a<n>.<ext>`) go with it. */
    if (existsSync(COMMENT_IMAGES)) for (const name of readdirSync(COMMENT_IMAGES)) if (new RegExp(`^${id}-a\\d+\\.(?:png|jpg|webp|gif)$`).test(name)) rmSync(path.join(COMMENT_IMAGES, name), { force: true });
  }
  return { kept, swept };
}

/**
 * The review file, written once per run, from both exits: the re-pins planned before anything was captured, the sweep, the
 * stale marks on re-photographed screens (`byScreen`, `rephotographed`) and the waiting queue (`lineage`, `before`,
 * `after`). The file is read again here, so a comment left during the capture is kept. When records move or go, the file
 * as found is committed to the history first, so their words survive in the commit before.
 */
async function saveComments(found) {
  /* The read and the write under the review file's lock: a comment saved on the page meanwhile waits, and is never overwritten. */
  return withCommentLock(REVIEW, () => saveCommentsLocked(found));
}

async function saveCommentsLocked({ declaredIds, lineage, before, after, byScreen = new Map(), rephotographed = new Set(), identical, slight, looks, deltas }) {
  const file = await readCommentFile(REVIEW);
  const { kept, swept } = sweepAnsweredComments(applyMoves(file.comments, pinMoves, pinFrames, pinHashOf), declaredIds);
  /* `byScreen` is the manifest's own map, last write wins, so a screen that needed a second pass answers with its fresh shot. */
  const { comments, flagged } = markStale(kept, { byScreen, rephotographed, moved: movedThisRun });
  const commented = new Set(comments.filter((one) => !one.kind || one.kind === "note").map((one) => one.screenId));
  const shared = [];
  /* Frames taken from another app the settings name: their code is not this project's, so a changed picture is their edit. */
  const foreign = new Set(declared.filter((screen) => screen.app && settings.apps?.[screen.app]).map((screen) => screen.id));
  /* The group each frame is drawn in: frames whose files cannot be traced share a change only inside one section. */
  const sections = new Map(declared.map((screen) => [screen.id, screen.flowId]));
  const waiting = nextWaiting({ waiting: file.waiting, frames: lineage, before, after, declared: declaredIds, successors: declaration.successors, identical, slight, commented, viewed: Boolean(file.viewedAt), shared, foreign, looks, sections, deltas });
  for (const line of sayShared(shared)) console.log(line);
  const why = [
    pinMoves.length > 0 ? `capture re-pinned ${pinMoves.map((move) => move.id).join(", ")} to their successor frames` : null,
    swept.length > 0 ? `capture swept ${swept.join(", ")}` : null,
    flagged > 0 ? `capture marked ${flagged} stale` : null,
    waiting !== file.waiting ? "capture queued screens for review" : null,
  ].filter(Boolean);
  if (why.length === 0) return shared;
  if (pinMoves.length > 0 || swept.length > 0)
    await commitHistory(REVIEW, `as found, before the capture ${pinMoves.length > 0 ? "re-pinned" : "swept"} it`);
  /* Only notes no Hand Off carried leave by this rule (`planPins`); the writer refuses any other. */
  await writeCommentFile(REVIEW, { ...file, comments, waiting }, why.join("; "), { removes: { rule: swept.filter((id) => pinReleased.has(id)) } });
  await keepPictures(REVIEW, swept.filter((id) => pinReleased.has(id)));
  if (flagged > 0) console.log(`\n${flagged} comment(s) marked stale: the screen under them was captured again`);
  if (swept.length > 0) console.log(`\n${swept.length} comment(s) removed with the screen they pointed at: ${swept.join(", ")}`);
  if (waiting !== file.waiting) {
    const count = (kind) => Object.values(waiting ?? {}).filter((one) => one === kind).length;
    console.log(`screens waiting for review: ${count("new")} new, ${count("changed")} changed`);
  }
  return shared;
}

/**
 * The address the pages are photographed at: `--url`, else the project's dev server from `design-canvas/settings.json`. There is
 * no default port: an assumed `localhost:3000` is often another app's server.
 */
const settings = loadSettings(CANVAS_DIR, "capture");
/**
 * Device pixels per CSS pixel in every picture (`pictureScale` in settings, 1 by default): 2 photographs real device pixels, for
 * pictures that stay sharp when a recording zooms in close. The page is laid out exactly as at 1, and the manifest keeps CSS sizes and
 * boxes; the shot records `scale` so every reader that cuts or compares the picture by those boxes multiplies by it.
 */
const PICTURE_SCALE = settings.pictureScale ?? 1;
const base = appAddress(argOf("url"), settings) ?? requireAppUrl(settings, "capture").replace(/\/+$/, "");
/* A server grown huge, or a machine deep in memory pressure, makes every frame crawl: one line now, before anything is read or
   opened (`app-health.mjs`). A capture takes the dev server or a production build, so the fix names both. */
{
  const memory = await checkAppHealth({
    appUrl: base,
    fix: (found) => `${stopClause(found)} and start it again (a fresh dev server with \`${devCommand(ROOT).command}\`, or a fresh production build through capture-run.mjs)`,
  });
  if (memory.problem) die("capture", memory.problem);
  if (memory.line) console.log(memory.line);
}
/* This run's browsers carry the project's mark, and the ones an earlier run of this project left behind are ended
   (`leftoverBrowsers`, browser-lifecycle.mjs). */
markProject(ROOT);
for (const line of leftoverBrowsers({ reap: true }).lines) console.log(line);
/** Where one frame is photographed: `base`, or the address of the other app it is taken from (`app`, settings `apps`). */
const baseOf = (screen) => frameBase(screen, { base, settings });
/* Whether a frame's server compiles a file on its first visit (`serverMode`: Next's hot-reload socket answers), asked once per
   address and only when a new frame's press fails: a production build or any other server compiles nothing then. */
const devAnswers = new Map();
const onDevServer = (screen) => {
  const at = baseOf(screen);
  if (!devAnswers.has(at)) devAnswers.set(at, serverMode(at).then((mode) => mode === "dev", () => false));
  return devAnswers.get(at);
};
const only = (argOf("only") ?? "")
  .split(",")
  .map((id) => id.trim())
  .filter(Boolean);
const within = (argOf("within") ?? "")
  .split(",")
  .map((id) => id.trim())
  .filter(Boolean);
/* What each shot draws (`drawn-parts.mjs`): every component that drew what, from the component index, whether or not a Design
   System exists; and, read against the project's photographed Design System once a run, its parts. */
const partNames = await pictureParts({ root: ROOT, canvasDir: CANVAS_DIR, settings, say: (line) => console.log(line) });
/**
 * The project's platform adapter (tool/platforms/index.mjs): its web stack names the reader of who drew what, the dev overlays, and
 * whether named states and options reach the page through the canvas runtime. A Next app's stack answers what this file did before.
 */
const ADAPTER = await adapterFor(ROOT).catch(() => null);
const STACK = ADAPTER?.platform === "web" ? (ADAPTER.stack ?? null) : null;
/**
 * The stack's hot-reload sockets, closed on every capture page (`hmrSocketPattern` in browser-guards.mjs): a dev server's reload
 * would redraw a page while it is photographed. Next, and a project with no web stack, are left as they always were.
 */
const HMR_SOCKETS = STACK && STACK.kind !== "next" ? hmrSocketPattern(STACK) : null;
/** A dev server's hot-reload sockets, whatever the stack, which a page's stillness leaves out (`stillness` in steps.mjs). */
const HMR_ANY = hmrSocketPattern(STACK);
/**
 * What this project gives the canvas runtime (runtime-bundle.mjs): `design-canvas/project/states.js` on a stack that pins through
 * the runtime, the DOM options of this canvas's map, the host bridge. A Next project has none, so its pages get no runtime.
 */
const RUNTIME_PARTS = runtimeParts({ root: ROOT, canvasDir: CANVAS_DIR, slug: canvasSlug, adapter: ADAPTER });
/** The file a pinned state lives in, as the frame's failure names it. */
const STATES_NAMED = RUNTIME_PARTS.states || STACK?.pin === "runtime" ? STATES_FILE : "design-canvas/project/states.ts";
/** The DOM option an address draws, when this canvas has it. */
const domOptionOf = (url) => {
  const asked = optionOf(`http://canvas.invalid${String(url ?? "")}`);
  return asked ? (RUNTIME_PARTS.options.find((one) => one.name === asked.name) ?? null) : null;
};
/** The map's DOM slots (`at`), counted on every frame so the map check can judge a loose selector (`atProblems`). */
const AT_SELECTORS = (() => {
  const { map } = readMap(CANVAS_DIR, canvasSlug);
  return map ? [...new Set(domSlots(canvasSlug, map).map((slot) => slot.at))] : [];
})();
/** The project files a frame's runtime inputs come from (`runtimeSources` in shoot.mjs), and what a frame is made of (`frameStamp`). */
const stampContext = () => ({ root: ROOT, declaration, settings, runtimeParts: RUNTIME_PARTS, globalInputs: GLOBAL_INPUTS });
const runtimeSources = (screen) => runtimeSourcesOf(screen, stampContext());

/**
 * Changed frames only, by default. Each shot records a stamp: a content hash of every project file the screen's `source` entries
 * reach through their imports (`filesReachedFrom`), the global inputs below, and the screen's own declaration. A screen is
 * captured when any of it differs, when it has no picture, or when its shot has no stamp. Content hashes, because an mtime
 * changes on a checkout and git cannot see an uncommitted edit. A change the stamp cannot see needs `--all`, among them any change
 * in another app a frame is taken from (`app`), whose stamp is its declaration alone. A full
 * recapture would also mark every comment stale, including the ones on screens nobody touched. `--all` captures everything;
 * `--changed` is still accepted and does nothing.
 */
const captureAll = process.argv.includes("--all");
const changedOnly = !captureAll;

/** The inputs no import graph reaches, hashed into every screen (`globalInputs` in live-pass.mjs, which the preflight's proofs share). */
const GLOBAL_INPUTS = globalInputs(ROOT);

/**
 * What a screen is made of, hashed: everything it imports, the file that implements its pinned state, and the declaration
 * itself. Two screens of one route at different states have different stamps, because the state is in the declaration.
 * A frame from another app (`fromOtherApp`) is made of none of this project's files, so its stamp is its declaration alone.
 */
const stampOf = (screen) => frameStamp(screen, stampContext());

/**
 * Has anything this screen is made of changed since the shot in the manifest was taken? Its declaration, or a source its stamp
 * lists, read again now (`recapture.mjs` judges the same way). A file joins a screen only through an edit to one already listed,
 * so a key only the new stamp has is no change: a stamp written by another version of the tool (the pins file counted per pin)
 * recaptures nothing by itself, and neither does a `wireframe:` key, which names no file (recapture.mjs skips it too).
 */
function changedSince(screen, shot) {
  if (!shot || !shot.stamp) return true;
  const now = stampOf(screen);
  if (now.decl !== shot.stamp.decl) return true;
  /* A picture with images that never loaded, whose hosts "allowReads" lets read now otherwise than when it was taken. */
  if ((shot.images?.sources?.length ?? 0) > 0 && JSON.stringify(readsFromOf(shot)) !== JSON.stringify(shot.readsFrom ?? [])) return true;
  /* Its declaration alone, whatever an older stamp lists: one written before this rule holds this project's global inputs. */
  if (fromOtherApp(screen)) return false;
  for (const [file, was] of Object.entries(shot.stamp.sources ?? {})) {
    if (file.startsWith("wireframe:") || sourceStamp(ROOT, file) === was) continue;
    /* Only local lines changed (a slot's among them), on a frame that asks for no option: the same picture (`pictureStamp`). */
    const before = shot.stamp.slotless?.[file];
    if (before && !asksForOption(screen) && now.slotless[file] === before) continue;
    return true;
  }
  return false;
}

/** The hosts of a picture's images that never loaded which "allowReads" names now (`allowedHostsOf`), recorded with the picture. */
const readsFromOf = (shot) => allowedHostsOf(shot?.images?.sources ?? [], settings.allowReads ?? []);

/** The line a states file logs for a state it does not have (`applyCanvasState` in the starter). */
const UNKNOWN_STATE_LINE = /Unknown pinned state/;
/* One viewport is the picture unless the frame is full length: `wholePageOf` in steps.mjs. The shutter and its waits are in shoot.mjs. */


/**
 * The quiet wait: after the page loads and after its steps, until no fetch or XHR has been in flight for `QUIET_MS`, for at most
 * `QUIET_CAP_MS` (network.mjs). Held requests and long-lived ones (`LONG_LIVED_MS`) do not count. A page that is never quiet
 * pays the cap and gets a note, never a failure.
 */
const NETWORK_WAIT = !process.argv.includes("--no-network-wait");
/** Every declared wait kept whole, never ended early on a still page (`STILL_MS` in capture-breaker.mjs): the flag, or snap's and a round's. */
const FULL_WAITS = process.argv.includes(FULL_WAITS_FLAG) || process.env[FULL_WAITS_ENV] === "1";

/** How many frames are photographed at once, read before any browser starts so a bad number stops the run first. */
const LANES = (() => {
  const asked = argOf("lanes") ?? process.env.CANVAS_LANES;
  /* Six on a dev server: more pages at once gain nothing there (the server is the bottleneck). capture-run asks for eight. */
  if (asked === undefined || asked === "") return 6;
  const count = Number(asked);
  if (!Number.isInteger(count) || count < 1 || count > 16) die("capture", `--lanes (or CANVAS_LANES) takes a whole number from 1 to 16, not "${asked}"`);
  return count;
})();
/** The pages open at once now: `LANES`, halved for the rest of the run each time a server drops a page's files under it. */
let lanesNow = LANES;

function argOf(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

/**
 * The declaration, read from `project/flows.ts` in process (`screensFor` in dump-screens.mjs), so a capture needs no server for
 * it and reads the same screens against a dev server and a production build. `--screens-file <json>` reads a frozen copy in
 * that shape instead (the tests use it).
 */
const screensFile = argOf("screens-file");
let declaration;
try {
  declaration = screensFile ? JSON.parse(readFileSync(screensFile, "utf8")) : await screensFor(CANVAS_DIR, canvasSlug);
} catch (error) {
  console.error(`capture: ${String(error?.message ?? error).split("\n")[0]}`);
  process.exit(1);
}
const { viewport, screens: served } = declaration;
/* Explanation frames are text panels the flow view draws itself: no route, no picture. They leave the run here. */
const declared = (served ?? []).filter((s) => !s.explain);
/* The frames this run may take (`--within`): all of them unless a scope is named. */
const inScope = within.length > 0 ? declared.filter((s) => within.includes(s.id)) : declared;

/**
 * Steps and network rules are validated before any browser exists, for every declared screen and the canvas-wide list: a typo
 * fails in milliseconds with the screen and the position named. Exit 2, because nothing was tried.
 */
{
  const bad = [];
  try {
    parseNetwork(declaration.network, "the canvas", { canvas: true });
  } catch (error) {
    bad.push(error.message);
  }
  for (const screen of declared) {
    try {
      parseSteps(screen.steps, screen.id);
    } catch (error) {
      bad.push(error.message);
    }
    if (fleetingProblem(screen)) bad.push(fleetingProblem(screen));
    try {
      parseNetwork(screen.network, screen.id);
    } catch (error) {
      bad.push(error.message);
    }
    /* Its storage values are readable and its clock is a time, before a browser opens. */
    try {
      frameStorage(screen, settings, ROOT);
    } catch (error) {
      bad.push(error.message);
    }
    const clock = frameClock(screen, settings);
    if (clock !== null && Number.isNaN(parseClock(clock))) bad.push(`${screen.id}: "clock" is an ISO date or time, like "2026-10-31T09:41:00", not ${JSON.stringify(clock)}`);
  }
  if (bad.length > 0) {
    console.error(`capture: ${bad.length} declaration(s) hold steps or network rules that cannot run:`);
    for (const line of bad) console.error(`  - ${line}`);
    process.exit(SETUP_EXIT);
  }
}

/** The comments this run moves to a successor frame: a move is not a recapture, so the stale pass leaves them alone. */
const movedThisRun = new Set();

/**
 * Comment integrity, before anything is captured, swept or selected. A frame that left the declaration takes its live
 * comments to the successor the declaration names (`successors`), and a frame that left with live comments and nowhere
 * to send them REFUSES the run, with the frame and the ids named and nothing touched. See `comment-integrity.mjs`:
 * otherwise comments pinned to frames a promotion removed silently disappear from the review. The moves are applied by
 * `saveComments`, in the run's one write.
 *
 * Every frame the canvas declares counts, explanation frames included: a comment cannot be pinned to one, but a frame
 * that turns into one is still declared.
 */
const pinFrames = declaredFrames(served ?? []);
let pinMoves = [];
let pinReleased = new Set();
/* The picture hash each successor has now, so a moved comment goes stale only if its new frame's picture changes. */
let pinHashOf = () => undefined;
{
  const reviewNow = await readCommentFile(REVIEW);
  const changedOutside = integrityProblem(reviewNow, canvasSlug);
  if (changedOutside) {
    console.error(`capture: REFUSED. ${changedOutside}`);
    process.exit(SETUP_EXIT);
  }
  const plan = planPins({ comments: reviewNow.comments, declared: pinFrames, successors: declaration.successors, removed: removedQuestions(CANVAS_DIR, canvasSlug), handedOver: handedOverNotes(CANVAS_DIR, canvasSlug) });
  pinReleased = new Set(plan.released.map((one) => one.id));
  recordKept(CANVAS_DIR, canvasSlug, plan);
  if (plan.refused.length > 0 || plan.problems.length > 0) {
    console.error(`capture: REFUSED. The declaration drops frames that still carry comments:`);
    for (const line of refusalLines(plan, { mapped: existsSync(mapFile(CANVAS_DIR, canvasSlug)) })) console.error(`  - ${line}`);
    process.exit(SETUP_EXIT);
  }
  if (plan.moves.length > 0) {
    const manifestNow = (() => {
      try {
        return JSON.parse(readFileSync(path.join(SHOTS, "manifest.json"), "utf8")).shots ?? [];
      } catch {
        return [];
      }
    })();
    pinHashOf = (frame) => manifestNow.find((shot) => shot.screenId === frame)?.hash;
    pinMoves = plan.moves;
    for (const move of plan.moves) movedThisRun.add(move.id);
  }
  const said = planSummary(plan);
  if (said) console.log(said);
}
/**
 * One capture per canvas at a time: a run holds `rounds/<slug>/capture.lock` from before it reads the manifest until it exits,
 * and a second run waits. `--plan` writes nothing and does not wait.
 */
if (!process.argv.includes("--plan")) {
  const lock = path.join(CANVAS_DIR, "rounds", canvasSlug, "capture.lock");
  let said = false;
  while (!takeLock(lock)) {
    if (!said) console.log(`waiting: another capture of ${canvasSlug} is running (pid ${lockHolder(lock) ?? "unknown"})`);
    said = true;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  process.on("exit", () => {
    if (lockHolder(lock) === process.pid) rmSync(lock, { force: true });
  });
}
/* What was captured last time: selection decides from it. */
const manifestPath = path.join(SHOTS, "manifest.json");
const previous = existsSync(manifestPath)
  ? JSON.parse(readFileSync(manifestPath, "utf8"))
  : { shots: [] };
const shotOfPrevious = new Map(
  (previous.shots ?? []).map((shot) => [shot.screenId, shot]),
);
const declaredIds = new Set(declared.map((screen) => screen.id));
/* The data states the explorer made by itself (data-states.mjs): one that does not show its words, or whose picture is its page's
   or another data state's, is dropped in this run with a note, never failed. A frame the explorer made again since one was
   dropped (its page's files changed) is judged afresh. */
const EXPLORED = explorerScreens(CANVAS_DIR, canvasSlug);
/* A frame proves the words that stay: a reading the explorer took on its visit ("0.108", "621 ms") is measured anew on every
   visit, so it is never a claim of a frame the explorer made (`steadyExpect`). */
for (const screen of declared) {
  const { expect, dropped } = steadyExpect(screen, EXPLORED.get(screen.id));
  if (dropped.length > 0) screen.expect = expect;
}
const DATA_STATES = generatedDataStates(declared, EXPLORED);
forgetReturned(CANVAS_DIR, canvasSlug, declaredIds);
/** A data state's words its page did not show, by frame, as the frame's last take found them. */
const dataMissed = new Map();

/* A picture this run may remove: its frame is no longer declared and, in a run scoped by `--within`, the frame is in that scope. A
   scoped run (an exploration's round on a canvas with screens of its own) never removes the canvas's other pictures. */
const prunable = (shot) => !declaredIds.has(shot.screenId) && (within.length === 0 || within.includes(shot.screenId));
const keptShot = (shot) => !prunable(shot);
/** Delete the pictures of frames no longer declared and return their entries. Both exits prune: a deleted screen is a change. */
function pruneOrphans() {
  const gone = (previous.shots ?? []).filter(prunable);
  for (const shot of gone) {
    rmSync(path.join(SHOTS, shot.file), { force: true });
    rmSync(path.join(SHOTS, "small", shot.file), { force: true });
  }
  return gone;
}
/**
 * What each exploration started from (`bases`, see parity.mjs): the commit checked out the first time it is captured and the
 * files its original screen reached, kept while it is declared, and for a retired real-code one until its parity check
 * passes. Undefined when there is none (outside git, or no exploration), so the manifest carries no empty key.
 */
function basesNow() {
  try {
    const next = nextBases({ root: ROOT, previous: previous.bases, explorations: declaration.explorations ?? [], screens: served ?? [] });
    const { bases, released, kept, unchecked } = releaseRetired({ root: ROOT, canvasDir: CANVAS_DIR, slug: canvasSlug, bases: next });
    for (const id of released) console.log(`exploration "${id}": its base is released, because its parity check passes after it was retired`);
    for (const id of unchecked) console.log(`exploration "${id}": its base is released unchecked, because it was retired and no typescript package is found to check it with`);
    for (const id of kept) console.log(`exploration "${id}" is retired and its parity check does not pass yet: ${toolCommand("parity.mjs")} --canvas ${canvasSlug} says what is lost`);
    for (const [id, record] of Object.entries(bases))
      if (!previous.bases?.[id]) console.log(`exploration "${id}": base recorded at ${record.commit.slice(0, 12)} (${record.files.length} file(s) of "${record.original}", ${record.mode} mode)`);
    return Object.keys(bases).length > 0 ? bases : undefined;
  } catch (error) {
    console.log(`could not record the explorations' bases (${String(error?.message ?? error).split("\n")[0]}): the ones on record are kept`);
    return previous.bases;
  }
}

/** The manifest's shots with each exploration frame's switch to today's screen remembered (`recordToday`). */
const withToday = (shots) =>
  recordToday({ shots, previous: previous.shots, explorations: declaration.explorations, successors: declaration.successors, screens: declared });

const screens = (
  only.length > 0
    ? inScope.filter((s) => only.includes(s.id))
    : changedOnly
      ? inScope.filter((s) => changedSince(s, shotOfPrevious.get(s.id)))
      : inScope
).filter((s) => {
  /* A frozen screen is preserved history: its state no longer exists in the app, so it is never recaptured once it has a
     picture. See `CanvasScreen.frozen`. */
  if (!s.frozen || !shotOfPrevious.get(s.id)) return true;
  console.log(`frozen ${s.id.padEnd(28)} preserved history, never recaptured`);
  return false;
});

/**
 * `--first <ids>`: these frames go to the front of the queue, in that order; which frames are captured is decided above and does
 * not change.
 */
{
  const first = (argOf("first") ?? "").split(",").map((id) => id.trim()).filter(Boolean);
  const rank = (screen) => (first.includes(screen.id) ? first.indexOf(screen.id) : first.length);
  if (first.length > 0) screens.sort((a, b) => rank(a) - rank(b));
}

/**
 * What the last capture left owed (capture-gates.mjs): its failed frames are taken in this run, before the rest, whatever the run
 * was asked for. Done before `--plan` too, so a round's preflight opens them. A frozen frame with a picture stays out (above).
 */
{
  /* Out of scope, a failed frame stays owed for the run that takes it (`recordRun` keeps what this run did not capture). */
  const owed = owedFirst({ run: readRun(CANVAS_DIR, canvasSlug), gates: gatesFor(ROOT), declared: new Set(inScope.map((one) => one.id)) });
  if (owed.length > 0) {
    takeOwedFirst(screens, owed, inScope.filter((one) => !one.frozen || !shotOfPrevious.get(one.id)));
    const taken = owed.filter((id) => screens.some((one) => one.id === id));
    if (taken.length > 0) console.log(`first: ${taken.length} frame(s) that failed last time and have not passed since: ${taken.join(", ")}`);
  }
}

/**
 * Today's screen has to have its controls on record for an option to be compared with it: a screen an option being captured
 * redesigns, whose picture predates the list, is captured once with it (the picture usually comes out identical).
 */
for (const exploration of declaration.explorations ?? []) {
  for (const one of exploration.screens ?? []) {
    if (typeof one.redesigns !== "string" || !screens.some((s) => s.id === one.id) || screens.some((s) => s.id === one.redesigns)) continue;
    const today = inScope.find((s) => s.id === one.redesigns);
    const had = shotOfPrevious.get(one.redesigns);
    if (!today || (today.frozen && had) || Array.isArray(had?.controls)) continue;
    screens.push(today);
    console.log(`also capturing ${today.id}: ${one.id} redesigns it, and its controls are not on record yet`);
  }
}

/**
 * The switch under a frame of Grouped Screens and User Flows needs today's picture: a frame being captured that names a today frame
 * (`redesigns`) with no picture on record brings it along.
 */
for (const one of [...screens]) {
  if (one.view === "exploration" || one.view === "reference" || typeof one.redesigns !== "string" || screens.some((s) => s.id === one.redesigns)) continue;
  const today = inScope.find((s) => s.id === one.redesigns);
  if (!today || shotOfPrevious.get(one.redesigns)) continue;
  screens.push(today);
  console.log(`also capturing ${today.id}: ${one.id} redesigns it, and it has no picture yet`);
}

/* A frame taken from an app the settings do not name is one line, before anything opens. */
{
  const unknown = unknownApps(screens, settings);
  if (unknown.length > 0) {
    console.error(`capture: ${unknown.length} frame(s) are taken from an app with no address:`);
    for (const line of unknown.slice(0, 12)) console.error(`  - ${line}`);
    process.exit(SETUP_EXIT);
  }
  /* A screen of another app lives behind a frame's switch, never beside it. */
  const beside = drawnFromOtherApp(screens);
  if (beside.length > 0) {
    console.error(`capture: ${beside.length} frame(s) of another app are drawn beside the redesign instead of behind its switch:`);
    for (const line of beside.slice(0, 12)) console.error(`  - ${line}`);
    process.exit(SETUP_EXIT);
  }
}

/**
 * `--plan`: say which screens would be captured, and stop (`round.mjs` opens exactly those in its preflight). The checks above
 * have run; no browser, picture or comment has been touched.
 */
if (process.argv.includes("--plan")) {
  console.log(`plan: ${screens.map((one) => one.id).join(",")}`);
  process.exit(0);
}

/* What was skipped is always said, so nobody reads "3 captured" as "the other 25 were checked". */
if (changedOnly) {
  const skipped = inScope.filter((s) => !screens.includes(s));
  console.log(
    `${screens.length} of ${inScope.length} screen(s) to capture` +
      (within.length > 0 ? ` (within the ${inScope.length} this run is scoped to, of ${declared.length} declared)` : "") +
      (screens.length > 0 ? `: ${screens.map((s) => s.id).join(", ")}` : "") +
      (screens.length === 0 && only.length === 0 ? ": nothing they depend on has changed" : ""),
  );
  /* `--only` picks by name: the stamps of the other frames were never read, so nothing is said about whether they are current. */
  if (skipped.length > 0 && only.length > 0)
    console.log(
      `  ${skipped.length} not asked for with --only: their stamps were not checked, so any of them may be out of date ` +
        `(\`${toolCommand("recapture.mjs")} --plan --canvas ${canvasSlug}\` says which).\n`,
    );
  else if (skipped.length > 0)
    console.log(
      `  ${skipped.length} left alone: nothing in their import closure, their pinned state or the global tokens changed.\n` +
        `  \`--all\` captures everything regardless, including a change the stamp cannot see.\n`,
    );
}
/* A canvas whose every explorer frame was removed on the reviewer's word has nothing to capture, whatever was asked: its old
   pictures leave and it says so, with what can be done (explorer-removals.mjs). */
const emptyLines = emptyCanvasLines({ canvasDir: CANVAS_DIR, slug: canvasSlug, screens: declared });
if (screens.length === 0 && (changedOnly || emptyLines.length > 0)) {
  const gone = pruneOrphans();
  const bases = basesNow();
  if (gone.length > 0 || JSON.stringify(bases ?? null) !== JSON.stringify(previous.bases ?? null)) {
    const { bases: _was, ...rest } = previous;
    writeFileSync(
      manifestPath,
      `${JSON.stringify({ ...rest, shots: withToday((previous.shots ?? []).filter(keptShot)), ...(bases ? { bases } : {}) }, null, 2)}\n`,
      "utf8",
    );
    if (gone.length > 0)
      console.log(
        `${gone.length} no longer declared and removed: ${gone.map((shot) => shot.screenId).join(", ")}`,
      );
  }
  /* The comments of those same screens, for the same reason: a declaration that lost a screen is exactly the
     change that captures nothing, so this exit is where an answered comment would otherwise be stranded. */
  const kept = (previous.shots ?? []).filter(keptShot);
  await saveComments({
    declaredIds,
    lineage: classifyFrames({ before: previous.shots ?? [], after: kept, successors: declaration.successors }),
    before: previous.shots ?? [],
    after: kept,
  });
  /* The fact alone: the check that follows says what can be done. */
  if (emptyLines.length > 0) console.log(`Nothing to capture: ${emptyLines[0]}.`);
  else console.log("Nothing has changed. The canvas is up to date.");
  process.exit(0);
}

if (screens.length === 0) {
  console.error("Nothing to capture.");
  process.exit(1);
}

mkdirSync(SHOTS, { recursive: true });

/* ------------------------------------------------------------------ the run */

/**
 * An app behind a login is captured with a Playwright storage state saved once, through the sign-in window the skill opens
 * (tool/sign-in.mjs: the person signs in and closes it):
 *   node <skill>/tool/sign-in.mjs [--url <app url>]
 * `--storage-state <path>`, `CANVAS_STORAGE_STATE` or `storageState` in settings.json names it. It holds live session tokens:
 * gitignored by the installer, and never printed. A missing or unreadable file stops the run with the fix.
 */
const storageState =
  argOf("storage-state") ?? process.env.CANVAS_STORAGE_STATE ?? settings.storageState ?? undefined;
requireStorageState("capture", storageState, base);
/* A crash past the catches below prints one line, never a call log carrying the session. */
guardCrashes({ who: "capture", storageState });

/**
 * Which browser. The bundled Chromium has no H.264 codec, so an MP4 player photographs as an error box; an app with video
 * captures on the installed Chrome (`--browser-channel chrome`, `CANVAS_BROWSER_CHANNEL` or `browserChannel` in settings.json).
 */
const browserChannel =
  argOf("browser-channel") ?? process.env.CANVAS_BROWSER_CHANNEL ?? settings.browserChannel ?? undefined;

/** Where the run's seconds went: the run's own steps, and each wait summed over every frame, printed at the end. */
const spent = new Map();
const spend = (name, ms) => spent.set(name, (spent.get(name) ?? 0) + ms);
const runPhases = [];
/* From the start of the process, so reading the declaration and the comments counts as the run's first step. */
let runLapAt = Date.now() - Math.round(process.uptime() * 1000);
const runLap = (name) => {
  const now = Date.now();
  runPhases.push(`${name} ${((now - runLapAt) / 1000).toFixed(1)}s`);
  runLapAt = now;
};

/* A dead address is one line, before any browser or lane starts: the project's app, and every other app a frame is taken from. */
await requireAppAnswers("capture", base);
const otherApps = appsUsed(screens, settings);
for (const app of otherApps) await requireAppAnswers("capture", app.url);

/** Whether a frame's pages need the canvas runtime (`frameContext`): only for what the runtime alone can do. */
const runtimeFor = (screen, storage) =>
  Boolean(RUNTIME_PARTS.hostBridge) ||
  Object.keys(storage?.session ?? {}).length > 0 ||
  Boolean(RUNTIME_PARTS.states && pinnedState(screen.url)) ||
  Boolean(domOptionOf(screen.url));
/* Bundled once a run, only when a frame of it needs it: a run of frames that need none never loads esbuild for it. */
const RUNTIME = screens.some((screen) => runtimeFor(screen, frameStorage(screen, settings, ROOT))) ? await bundleRuntime(RUNTIME_PARTS) : null;

/* A launch or context failure is one line, scrubbed of anything from the session (browser-guards.mjs). */
/* The app's pages open in the engine the app draws in: Safari's for a Tauri app, Chromium for every other (page-engine.mjs). */
const ENGINE = await pageBrowser(ROOT, settings);
const openBrowser = () =>
  launchBrowser(ENGINE, {
    who: "capture",
    channel: browserChannel,
    storageState,
    cameraFeed: settings.cameraFeed,
  });
let browser = await openBrowser();
/* The browser is closed however the run ends: this `try` runs to the end of the file (left unindented), and its `finally` closes
   the browser and its process group; an exit, a signal or a SIGKILL is caught by browser-lifecycle.mjs (trap 37). */
try {
const contextOptions = {
  viewport: { width: viewport.w, height: viewport.h },
  deviceScaleFactor: PICTURE_SCALE,
  /* Motion is allowed to run so it can FINISH: reduced motion would capture a different product. A service worker answers
     from itself and never reaches a route, so it is blocked whenever network rules exist (the write guard blocks it too). */
  ...(hasNetwork(declaration.network, undefined) || screens.some((one) => hasNetwork(undefined, one.network)) ? { serviceWorkers: "block" } : {}),
};
/**
 * A context as every capture page needs one: the saved session, the write guard, the capture's own marks. `extra` adds a frame's
 * own context options (a touch device's), `plant` its localStorage (`plantedState` in browser-guards.mjs).
 */
const prepared = async (extra = {}, plant = null) => {
  const made = await openContext(browser, { ...contextOptions, ...extra }, { who: "capture", storageState, origin: [base, ...otherApps.map((app) => app.url)], plant, reopens: true });
  /* The app's static files from memory: a routed context keeps no HTTP cache (static-files.mjs). */
  await routeStaticFiles(made, { base, stack: STACK });
  /* The capture marks its own browser, so a photograph-only shortcut in app code (`canvasCapturing()` in the project's states
     file) applies here and never on the page the canvas's Open button lands on. The oracle does not set it. Trap 22. */
  await made.addInitScript(() => {
    window.__designCanvasCapture = true;
  });
  await made.addInitScript(WATCH_CHANGES);
  if (HMR_SOCKETS) await made.routeWebSocket(HMR_SOCKETS, (socket) => socket.close());
  /* A page reads the browser as a person's does: `navigator.webdriver` is false in every document. An app that lets automated
     browsers past a gate (a phone-only notice, a bot check) would otherwise photograph a screen no visitor sees. */
  await made.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false, configurable: true });
  });
  return made;
};
let context = await prepared();

/**
 * The overlays this project has declared (`design-canvas/dismiss.json`): localStorage seeds planted before the app's scripts,
 * clicks on each page once it has loaded. What the list misses is caught by `forbid`. See browser-guards.mjs.
 */
const dismissals = loadDismissals(CANVAS_DIR, canvasSlug, "capture");
await seedDismissals(context, dismissals.seeds);

/**
 * A browser that closes under the run (the system ending it for memory, a crash) is opened again once, and each frame it was taking
 * is taken again in the new one; the pictures already taken stay. A second close leaves the frames not taken yet as `stopped`, for the
 * next run, with one line saying why. `browserGen` counts the browsers opened; a held page of an older one is never reused.
 */
let browserGen = 0;
let reopening = null;
let browserGone = false;
const reopenBrowser = (gen) => {
  if (browserGen > gen) return Promise.resolve(true);
  if (browserGone) return Promise.resolve(false);
  reopening ??= (async () => {
    const lost = browser;
    const end = await browserEnd(lost);
    const memory = await checkAppHealth({ appUrl: base }).catch(() => null);
    const cause = lostBrowserCause(end, memory);
    await closeBrowser(lost, { capMs: 2000 });
    if (end.stopping || browserGen >= 1) {
      browserGone = true;
      if (!end.stopping) console.log(`capture: the browser closed a second time (${cause}): the frames not taken yet are left for the next run, and every picture taken is kept`);
      return false;
    }
    console.log(`capture: the browser closed under the run (${cause}); it is opened again, and each frame it was taking is taken again`);
    browser = await openBrowser();
    context = await prepared();
    await seedDismissals(context, dismissals.seeds);
    browserGen += 1;
    return true;
  })().finally(() => {
    reopening = null;
  });
  return reopening;
};
/**
 * The app's server gone under the run (stopped, or restarting: snap starts its own server again once): a frame whose page met a
 * refused connection waits for the server to answer again, up to SERVER_BACK_MS, and is taken once more. A server that does not
 * come back leaves the frames not taken yet as `stopped`, for the next run, with one line.
 */
let serverGone = false;
let serverWait = null;
const awaitServer = (at) => {
  if (serverGone) return Promise.resolve(false);
  serverWait ??= (async () => {
    if (await serverBack(at, { capMs: 0 })) return true;
    const since = Date.now();
    if (await serverBack(at, { capMs: SERVER_BACK_MS })) {
      console.log(`capture: nothing answered at ${at} for ${Math.round((Date.now() - since) / 1000)} s (its server stopped or was restarting); it answers again, and each frame it was taking is taken again`);
      return true;
    }
    serverGone = true;
    console.log(`capture: nothing answers at ${at} any more: its server stopped and did not come back within ${Math.round(SERVER_BACK_MS / 1000)} s, so the frames not taken yet are left for the next run, and every picture taken is kept`);
    return false;
  })().finally(() => {
    serverWait = null;
  });
  return serverWait;
};
/** Is a browser up for the next frame: one that closed is opened again when it still may be (`reopenBrowser`). */
const browserReady = async () => !serverGone && (browser.isConnected() || (reopening ? reopening : reopenBrowser(browserGen)));
/**
 * Every frame starts from clean storage: its own context, holding only the saved session and the dismissal seeds. In one shared
 * context, what one frame's steps wrote (a connected device, a toggled setting, a saved grid) showed in every frame after it.
 *
 * And what the frame itself says about the browser (runtime-bundle.mjs): its localStorage, planted once before the first page's
 * scripts; its clock (Playwright's, so the page's Date starts at that moment and its timers still run); a phone or tablet taken by
 * touch (a touch screen, a phone's viewport rules, a phone's user agent); and the canvas runtime for its session storage, its
 * named state of states.js, its DOM option and the host bridge. A frame that says none of it opens exactly as before. `at` is the
 * address its storage is planted for: the frame's own, unless the frame is opened on another server (`answersOnApp`).
 */
const frameContext = async (screen, at = baseOf(screen)) => {
  const storage = frameStorage(screen, settings, ROOT);
  const touch = touchOf(screen, settings);
  const local = storage && Object.keys(storage.local).length > 0 ? { origin: at, local: storage.local } : null;
  const made = await prepared(touch ? touchContext(touch) : {}, local);
  const clock = frameClock(screen, settings);
  if (clock !== null) await made.clock.install({ time: parseClock(clock) });
  /* After the clock, so stopping the page's time stops that clock's too (`FREEZE_TIME` in shoot.mjs). */
  await made.addInitScript(FREEZE_TIME);
  await seedDismissals(made, dismissals.seeds);
  if (runtimeFor(screen, storage)) await made.addInitScript({ content: runtimeScript(RUNTIME.code, { storage: { session: storage?.session ?? {} } }) });
  return made;
};
/** What the click steps actually did this run, by button name, so a dismissal that never fires is visible. */
const dismissed = new Map();
runLap("browser");
const dismissNow = async (page) => {
  if (dismissals.clicks.length === 0) return;
  for (const name of await clickDismissals(page, dismissals.clicks))
    dismissed.set(name, (dismissed.get(name) ?? 0) + 1);
};

/**
 * A login redirect stops the run in seconds: the first real page is opened once, before anything else, and a sign-in route
 * ends the run with exit 2 and the fix. `--no-login-check` is for a canvas whose first frame is deliberately behind a redirect;
 * `--login-route /welcome` (or `CANVAS_LOGIN_ROUTE`) names a sign-in route that is not called login or sign-in.
 */
if (!process.argv.includes("--no-login-check")) {
  /* The first frame of each app: the project's own, then each other app a frame is taken from (`app`), whose sign-in is said as
     that app's, so the project logs in once on that port. */
  const firsts = [
    { first: screens.find((screen) => screen.url && !screen.app), at: base, app: null },
    ...otherApps.map((app) => ({ first: screens.find((screen) => screen.url && screen.app === app.name), at: app.url, app: app.name })),
  ];
  for (const { first, at, app } of firsts) {
    if (!first) continue;
    const probe = await context.newPage();
    const firstUrl = `${at}${first.url}`;
    const reached = await probe.goto(firstUrl, { waitUntil: "domcontentloaded", timeout: 30_000 }).then(
      () => true,
      (error) => {
        /* Sent to an address where nothing answers (a sign-in on another port): one line now, not a timeout per frame. */
        const dead = deadRedirectLine(error, at);
        if (dead) die("capture", dead);
        return false;
      },
    );
    /* A page that does not load at all is the real pass's to report, with the screen's own name on it. */
    if (reached)
      await checkLoginRedirect(probe, firstUrl, {
        who: "capture",
        storageState,
        appUrl: at,
        app,
        loginRoute: argOf("login-route") ?? process.env.CANVAS_LOGIN_ROUTE ?? settings.loginRoute ?? undefined,
      });
    await probe.close();
  }
  runLap("login check");
}

/**
 * The warm pass: `next dev` compiles a route inside the load budget of whichever capture asks first, so every route is visited
 * once in a browser (an HTTP fetch never runs the client bundle), failures ignored. `--no-warm` skips it (a build is warm).
 */
if (!process.argv.includes("--no-warm")) {
  const warmUrls = [...new Set(screens.map((screen) => `${baseOf(screen)}${screen.route}`))];
  process.stdout.write(`warming ${warmUrls.length} route(s) `);
  const warmPage = await context.newPage();
  for (const url of warmUrls) {
    try {
      await warmPage.goto(url, { waitUntil: "load", timeout: 90_000 });
      /* One settle beat so the client bundle actually evaluates rather than just arriving. */
      await warmPage.waitForTimeout(400);
      process.stdout.write(".");
    } catch {
      process.stdout.write("!");
    }
  }
  await warmPage.close();
  process.stdout.write(" done\n");
  runLap("warm");
}

const shots = [];
/** Screen id to `{ before, after, size }`, for every picture this run wrote: the visual change report reads it. */
const deltaInputs = new Map();
/** Screen ids whose picture was actually written this run. Filled at the one place a fresh shot is pushed. */
const rephotographed = new Set();
const failures = [];
/** Frames whose steps could not be done: listed apart, retried once only when the declaration is as it was. See `StepError`. */
const staleSteps = [];
/** Frames with an image that finished failing (a dead file): listed apart, never retried. See `brokenImagesVerdict`. */
const brokenImageFrames = [];
/**
 * The images the app itself shows broken on a frame (`appBrokenImages`: their host answered with nothing drawable), when they are
 * every image of it that never loaded, each named by its address; null otherwise. Such a frame is photographed as the app shows it
 * and fails nothing for them; one note per host says so (`appBrokenHosts`). An image the read guard cut or that timed out is never one.
 */
function shownBroken(sources, media) {
  const holes = Math.max(media?.empty ?? 0, media?.broken ?? 0);
  if (!(holes > 0) || (sources ?? []).length < holes) return null;
  const shown = appBrokenImages({ images: { sources } });
  return shown.length === sources.length ? shown : null;
}
/** The frame as its picture is judged: images the app itself shows broken count as declared (`shownBroken`). */
const judgedFor = (screen, sources, media) => (!screen.brokenImages && shownBroken(sources, media) ? { ...screen, brokenImages: [...sources] } : screen);
/** Per host, the images the app shows broken and the frames photographed with them: `host -> { detail, urls, frames }`. */
const appBrokenHosts = new Map();
const notes = [];

/**
 * The channels this run stopped waiting for, shared by every page so a request the app always holds open is learned once
 * (`LONG_LIVED_MS` in network.mjs), and the frames each was skipped on, said once at the end.
 */
const longLived = new Set();
/** signature -> screen ids whose quiet wait did not count it */
const longLivedSkipped = new Map();

/** The quiet wait (`NETWORK_WAIT`): a note, never a failure, when the page's data was still out at the cap. */
async function waitForQuiet(screen, control, when) {
  if (!NETWORK_WAIT) return;
  const result = await control.tracker.quiet({ quietMs: QUIET_MS, capMs: QUIET_CAP_MS });
  for (const signature of result.ignored ?? []) {
    const frames = longLivedSkipped.get(signature) ?? new Set();
    frames.add(screen.id);
    longLivedSkipped.set(signature, frames);
  }
  if (result.quiet) return;
  const first = result.pending[0] ?? "";
  notes.push(
    `${screen.id}: the network was not quiet within ${QUIET_CAP_MS / 1000}s ${when} (${result.pending.length} request(s) still in flight, the first ${first.length > 90 ? `${first.slice(0, 90)}...` : first}): ` +
      `the picture may be taken before that data arrived; --no-network-wait switches the wait off for an app that always has one`,
  );
}

/**
 * A second pass, alone, for the screens the lanes could not prove: one at a time, after the lanes drain and a calm of
 * `SECOND_PASS_CALM_MS`, because the cause is contention (a route compiling under load, a pin landing late), not a short
 * timeout (trap 21). A screen that needed it is listed at the end; one that fails again keeps its previous picture.
 */
const SECOND_PASS_CALM_MS = 3_000;
const needsSecondPass = [];
const provedOnSecondPass = [];
/**
 * A picture is written only of a page that has loaded (`notLoadedWhy`): no loading mark drawn, not nearly empty, and not the same
 * bytes as another state's or page's picture from this run (a loading or error screen, which a dev server still compiling serves
 * to every page alike). A frame that fails it gets `LOAD_TRIES` tries: the batch, one alone after the batch, and a last one alone
 * after `LAST_TRY_CALM_MS`, each holding longer while its page makes progress. Still not loaded then, it fails by name and is not
 * written.
 */
const LOAD_TRIES = 3;
const LAST_TRY_CALM_MS = 10_000;
/** How many pictures each frame has had taken in this run. */
const taken = new Map();
/** How many of them showed a page that had not loaded. */
const unloadedTries = new Map();
const needsLastTry = [];
let lastTry = false;
/** True from the second pass on: a frame that fails the gate there goes to the last try. */
let pastBatch = false;
/** The frames that never loaded, each with its line (recorded as the run's `why`). */
const neverLoadedFrames = new Map();
/** This run's pictures by the hash of their bytes, with the frames each was taken for. */
const takenByHash = new Map();
/** Pictures written in this run, with what they replaced: a frame found unloaded later is put back as it was. */
const writtenThisRun = new Map();
/* The frames whose claims showed with the focus where the steps or the page put it and were gone once the freeze blurred it: their
   second pass leaves the focus in place, as the live pass and the check read the page. */
const focusHeld = new Set();
/**
 * A page that did not open on the first visit to its route in this run is a server still compiling that route (a cold dev
 * server), not yet a failed frame: the route is opened once more after the lanes, then the frame goes to the second pass alone,
 * and only a page that fails there too counts. `opened` holds the routes a page of this run has opened.
 */
const opened = new Set();
const coldOpens = [];
const routeOf = (screen) => `${baseOf(screen)}${String(screen.url ?? "").split(/[?#]/)[0]}`;
/**
 * Frames a stopped run did not finish: its browser was closed under it (what a stopped round's watchdog does; a signal to this
 * process ends it before anything is recorded, browser-lifecycle.mjs). Never recorded as failed, and never counted as captured,
 * so a frame owed before stays owed.
 */
const stopped = new Set();

/**
 * The early stop (capture-breaker.mjs): when three frames of one page fail at the same step the same way and no frame of that page
 * gets past it, the page's other frames that reach that step are not taken (`notTaken`, never recorded as failed), and the run ends
 * with ONE_CAUSE_EXIT and the cause in one line. A failure queued for the second pass is not final: enough of them hold the page's
 * other frames back for that pass (`heldBack`), where one taken alone settles it. `active` holds the frames being taken, so a cause
 * that trips also stops the ones of its page still waiting on that step (`cutFrames`). `heldFailures` keeps each queued failure's
 * line, for a frame the second pass then leaves out: it did fail in this run.
 */
const breaker = createBreaker();
const active = new Map();
const notTaken = new Set();
const heldBack = new Set();
const heldFailures = new Map();
/** A page as a person writes it: its route, with the other app it comes from when it is not this project's. */
const pageWords = (screen) => `${String(screen.url ?? "").split(/[?#]/)[0]}${screen.app ? ` (${screen.app})` : ""}`;
/** The pages a cause tripped on, by the breaker's key, with one of their frames, for the end of the run and the dev-only check. */
const trippedOn = new Map();
const cutFrames = (cause, as) => {
  for (const [id, entry] of active)
    if (routeOf(entry.screen) === cause.page && meetsCause(cause, entry.screen.steps) && !cause.failed.has(id)) entry.cut(as).catch(() => undefined);
};
/** A frame the breaker leaves out of this pass (not taken, or taken in the second pass), recorded; false when it is taken now. */
const leftOut = (screen, secondPass) => {
  if (!screen.steps?.length) return false;
  const cause = breaker.blocking(routeOf(screen), screen.steps, { secondPass });
  if (!cause) return false;
  if (cause.state === "tripped") {
    if (heldFailures.has(screen.id)) staleSteps.push(`${screen.id}: ${heldFailures.get(screen.id)} (not taken again alone: its page stopped on this cause)`);
    else {
      notTaken.add(screen.id);
      if (!cause.skipped.includes(screen.id)) cause.skipped.push(screen.id);
    }
  } else if (!needsSecondPass.includes(screen)) {
    heldBack.add(screen.id);
    needsSecondPass.push(screen);
  }
  return true;
};
/**
 * A frame's waits as the breaker sees them: each wait is counted against its page and step while it lasts, and ends early, failing
 * as a timeout would, when the breaker says waiting there is futile and the page has been still for `STILL_MS` (`stillReason`).
 * None for a reshoot, under `--full-waits`, or without a watch on the page.
 */
const waitGiveUp = (screen, still, retakes) => {
  if (!still || FULL_WAITS || retakes) return null;
  const page = routeOf(screen);
  let at = null;
  let release = null;
  return async ({ step, remainingMs }) => {
    if (at !== step) {
      release?.();
      at = step;
      release = breaker.waiting(page, screen.steps, step, screen.id);
      /* Released when the frame is done with this page, however it ended. */
      const entry = active.get(screen.id);
      if (entry) Object.assign(entry, { release, waitingAt: step });
    }
    /* Measured on every ask, so the window of work it judges starts with the wait, not with the futility. */
    const stillMs = await still.stillFor(remainingMs);
    if (!breaker.futile(page, screen.steps, step)) return null;
    return stillMs >= STILL_MS ? stillReason() : null;
  };
};
/** Each step a frame got through, told to the breaker at once, but the last, which counts once the frame's screen proved a change. */
const stepPassed = (screen, retakes) => (step) => {
  const entry = active.get(screen.id);
  if (entry?.screen === screen && entry.waitingAt === step) entry.release?.();
  if (!retakes && step < (screen.steps?.length ?? 0)) breaker.pass(routeOf(screen), screen.steps, step);
};
/** Feed one failed step to the breaker, and act on what it decides. */
const stepFailed = (screen, error, { final, picture = null }) => {
  const page = routeOf(screen);
  const label = `step ${error.step} (${describeStep(screen.steps?.[error.step - 1] ?? {})})`;
  const { tripped, suspended } = breaker.fail(page, screen.steps, { id: screen.id, step: error.step, kind: error.kind, label, message: error.message, picture, final });
  if (suspended) {
    console.log(`wait ${pageWords(screen).padEnd(28)} ${suspended.failed.size} frames failed at ${label} the same way: the page's other frames at that step wait for the second pass, where one is taken alone first`);
    cutFrames(suspended, "later");
  }
  if (tripped) {
    trippedOn.set(tripped, screen);
    console.log(`stop ${pageWords(screen).padEnd(28)} ${tripped.failed.size} frames failed at ${label} the same way and none got past it: the page's other frames at that step are not taken`);
    cutFrames(tripped, "skip");
  }
};

/**
 * One page per option, its states switched in place: frames of an exploration option differ only in `?state=`, and the option page
 * renders each state anew (keyed by it). So a lane loads an option once and moves its address to each next state, instead of
 * a fresh page per state (measured on a dev server: a fresh load 1.7 to 3 s alone and about 7 s under six lanes, a switch under
 * 0.1 s). Only a frame with no steps, no pinned state and no network rules of its own is switched; any other opens fresh.
 */
const OPTION_ROUTE = /(?:^|\/)design-canvas\/explore\//;
/* A page-slot stack's option is the screen's own address with `?explore=<option>&state=<state>` (`optionOf` in the runtime): only an
   adapter that addresses options by query (`pageAddressOf`) has it, so Next's frames are judged by the route form alone. */
const OPTION_QUERY = pageAddressOf(ADAPTER) === "query" ? /[?&]explore=/ : null;
/**
 * The page an option frame shares with its other states: its route, or in the query form its whole address without `state` (read
 * as text, so a hash router's `#/route?explore=` keeps its route).
 */
const optionPage = (url) => {
  if (OPTION_ROUTE.test(url)) return url.split("?")[0];
  if (!OPTION_QUERY?.test(url)) return null;
  return url.replace(/([?&])state=[^&#]*(&|(?=#)|$)/, (_, lead, tail) => (tail === "&" ? lead : ""));
};
const switchable = (screen) =>
  typeof screen.url === "string" && !screen.steps?.length && !screen.state && !screen.storage && !screen.clock && !hasNetwork(declaration.network, screen.network)
    ? optionPage(screen.url)
    : null;
const closeHeld = async (lane) => {
  const held = lane?.held;
  if (!held) return;
  lane.held = null;
  /* A page of a browser that closed under the run has nothing left to release. */
  const gone = held.gen !== browserGen || !browser.isConnected();
  try {
    await held.control?.dispose();
  } catch (error) {
    if (!gone) throw error;
  }
  await held.page.close().catch(() => undefined);
  await held.own.close().catch(() => undefined);
};

/**
 * The page as a failed step left it, written to `rounds/<slug>/failed/<id>.webp` (scratch the canvas never shows) for whoever fixes
 * the steps. Any older file there is removed first, so a picture from an earlier run is never taken for this one. The viewport is
 * set on the shutter's own session, as the main shutter does (trap 45). Null when the page cannot be photographed in time.
 */
async function stepFailurePicture(page, own, id, mobile = false) {
  const attempt = path.join(CANVAS_DIR, "rounds", canvasSlug, "failed", `${id}.webp`);
  rmSync(attempt, { force: true });
  let timer = null;
  try {
    const shot = (async () => {
      /* Safari's engine (a Tauri app's pages) has no DevTools shutter: a PNG screenshot encoded to WebP. */
      if (isWebKitPage(page)) return webkitShot(page, { quality: QUALITY });
      const cdp = await own.newCDPSession(page);
      const laidOut = page.viewportSize();
      if (laidOut) await cdp.send("Emulation.setDeviceMetricsOverride", { width: laidOut.width, height: laidOut.height, deviceScaleFactor: PICTURE_SCALE, mobile });
      const { data } = await cdp.send("Page.captureScreenshot", { format: "webp", quality: QUALITY });
      return Buffer.from(data, "base64");
    })();
    /* Past the time limit the page is closed under it; that late rejection is expected and not an unhandled one. */
    shot.catch(() => undefined);
    const image = await Promise.race([shot, new Promise((_, reject) => (timer = setTimeout(() => reject(new Error("timed out")), 10_000)))]);
    mkdirSync(path.dirname(attempt), { recursive: true });
    writeFileSync(attempt, image);
    return attempt;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The boxes a picture that never held still moves in, in CSS pixels: the shutter's own measure for an `animated` frame (`motion`),
 * otherwise where its shots differ (`motionBoxes`), grown to the element drawing each one on a whole-page picture (`motionOnPage`).
 * An empty list when nothing could be measured.
 */
async function movesOf({ page, own, shot, motion, takes }) {
  const round = (box) => ({ x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.w), h: Math.round(box.h) });
  if (Array.isArray(motion) && motion.length > 0) return motion.map(round);
  try {
    const boxes = await motionBoxes(own, takes, PICTURE_SCALE);
    const grown = shot.wholePage && boxes.length > 0 ? await motionOnPage(page, boxes, { picture: { w: shot.w, h: shot.h } }).catch(() => boxes) : boxes;
    return grown.map(round);
  } catch {
    return [];
  }
}

/**
 * A picture this run took (or adopted from the explorer), written as the canvas's: the file and its small copy, the manifest entry,
 * and what the change report and the comment pass read (`deltaInputs`, `rephotographed`). `kept` is the entry it replaces.
 */
function keepPicture(screen, { image, small, entry, kept = null, moving = null, unsettled = [] }) {
  /* The picture this one replaces, read BEFORE it is overwritten: the visual change report compares the two. A frame written twice
     in one run (taken again after a twin of it was found) keeps the picture the run started from. */
  const replaced = path.join(SHOTS, entry.file);
  const smallReplaced = path.join(SHOTS, "small", entry.file);
  const first = writtenThisRun.get(screen.id);
  if (first && shots.includes(first.entry)) shots.splice(shots.indexOf(first.entry), 1);
  const before = first ? first.before : existsSync(replaced) ? readFileSync(replaced) : null;
  writtenThisRun.set(screen.id, { before, beforeSmall: first ? first.beforeSmall : existsSync(smallReplaced) ? readFileSync(smallReplaced) : null, kept: first ? first.kept : kept, entry });
  deltaInputs.set(screen.id, {
    before,
    after: image,
    size: { w: entry.w, h: entry.h },
    /* Each picture's own scale: a canvas switched to 2x compares its old 1x picture at its CSS size. */
    ...(PICTURE_SCALE !== 1 ? { scale: PICTURE_SCALE } : {}),
    ...((kept?.scale ?? 1) !== 1 ? { beforeScale: kept.scale } : {}),
    ...(moving ?? {}),
    ...(unsettled.length > 0 ? { unsettled } : {}),
  });
  writeFileSync(replaced, image);
  const readsFrom = readsFromOf(entry);
  if (readsFrom.length > 0) entry.readsFrom = readsFrom;
  else delete entry.readsFrom;
  const smallFile = path.join(SHOTS, "small", entry.file);
  if (small) {
    mkdirSync(path.dirname(smallFile), { recursive: true });
    writeFileSync(smallFile, small);
  } else rmSync(smallFile, { force: true });
  shots.push(entry);
  /* Only fresh writes land here, never a kept picture: the comment pass needs that distinction. */
  rephotographed.add(screen.id);
}

/** Puts back what a picture written in this run replaced (`keepPicture`), for a frame found later never to have loaded. */
function unkeepPicture(id) {
  const was = writtenThisRun.get(id);
  if (!was) return;
  if (shots.includes(was.entry)) shots.splice(shots.indexOf(was.entry), 1);
  const file = path.join(SHOTS, was.entry.file);
  const small = path.join(SHOTS, "small", was.entry.file);
  if (was.before) writeFileSync(file, was.before);
  else rmSync(file, { force: true });
  if (was.beforeSmall) writeFileSync(small, was.beforeSmall);
  else rmSync(small, { force: true });
  if (was.kept && was.before && !shots.includes(was.kept)) shots.push(was.kept);
  deltaInputs.delete(id);
  rephotographed.delete(id);
  writtenThisRun.delete(id);
}

/** The frames of this run that are a loading state on purpose (`loadingState`: declared, or a hold rule that was hit). */
const loadingOnPurpose = new Set();

/** Whether a frame is a state the question map says draws nothing (`nothing: true`): blank on purpose, like `sparse`. */
const nothingMaps = new Map();
function nothingState(screen) {
  const option = optionOfRoute(screen.route ?? screen.url);
  if (!option?.state) return false;
  if (!nothingMaps.has(option.slug)) nothingMaps.set(option.slug, readMap(CANVAS_DIR, option.slug).map ?? null);
  const question = nothingMaps.get(option.slug)?.questions?.find((one) => one.id === option.question);
  return Boolean(question?.states?.find((one) => one.id === option.state)?.nothing === true);
}

/**
 * Two frames that may show the same picture on purpose, as the check's same-picture rules allow them: a frame declared loading
 * or near-blank, one that `repeats` the other, variants of one frame (`variantOf`), and two states the map says draw nothing.
 */
const sameOnPurpose = (a, b) =>
  Boolean(loadingState(a) || a.sparse || loadingState(b) || b.sparse || loadingOnPurpose.has(a.id) || loadingOnPurpose.has(b.id)) ||
  a.repeats === b.id ||
  b.repeats === a.id ||
  /* Two frames that repeat the same original show one picture, as the check's own rule reads them. */
  (Boolean(a.repeats) && a.repeats === b.repeats) ||
  (Boolean(a.variantOf) && a.variantOf === b.variantOf) ||
  (nothingState(a) && nothingState(b));

/**
 * Why a picture shows a page that has not loaded, or null: a loading mark drawn in it (`VISIBLE_LOADING`), nearly one flat color
 * where its words or its page's other frames say more (`nearlyEmpty`), or the same bytes as another frame's picture from this run.
 * Returns `{ what, twin }`, `twin` being that other frame. Records the picture's hash for the frames after it.
 */
function notLoadedWhy(screen, shot) {
  const hash = createHash("sha256").update(shot.image).digest("hex");
  const others = takenByHash.get(hash) ?? [];
  if (!others.includes(screen)) takenByHash.set(hash, [...others, screen]);
  if (shot.declaredLoading) loadingOnPurpose.add(screen.id);
  if (loadingState(screen) || shot.declaredLoading || screen.sparse) return null;
  if (shot.loading) return { what: `still showing "${shot.loading}" when photographed` };
  const empty = nothingState(screen) ? null : nearlyEmpty({ flat: shot.flat, w: shot.w, h: shot.h, words: shot.words, siblings: siblingsOf(screen) });
  if (empty) return { what: `came out nearly empty (almost one flat color) while ${empty}` };
  /* Only a frame whose picture must differ from this one's (`otherStates`). */
  const twin = others.find((one) => one.id !== screen.id && otherStates(screen, one) && !sameOnPurpose(screen, one));
  return twin ? { what: `came out byte-identical to ${twin.id}, a frame of another state or page`, twin } : null;
}

/** Queues a frame for one more try alone (the pass after this one), unless it is already queued or done trying. True when queued. */
function tryAgainAlone(screen) {
  if (neverLoadedFrames.has(screen.id)) return false;
  const queue = pastBatch ? needsLastTry : needsSecondPass;
  if (queue.includes(screen)) return false;
  queue.push(screen);
  return true;
}

/**
 * The option check of a DOM option frame, run on the frame's own page (see captureOne): today's screen is opened beside it in a
 * context made as `frameContext` makes one, with the canvas runtime holding no option, at the frame's address without its
 * `explore` and `state`, its steps done and its network rules applied, and the adapter compares the two. Returns the problems.
 *
 * Today's page is watched for the app's own stylesheets, scripts and fonts that the server dropped (`watchLoads`), as the frame's
 * own page is: a plain static server under load resets connections, and a page whose script never arrived is the app's bare HTML
 * (its controls hidden or missing), so its steps fail on a page that is not today's screen. Such a page is opened again from a
 * fresh context after a short pause, up to `TODAY_TRIES` times, and a page that still drops a file is said as that.
 */
let BASE_RUNTIME = null;
/** How a line starts when today's screen could not be opened beside an option's frame for its check. */
const TODAY_UNOPENED = "the option check could not open today's screen beside this frame";
/** How many times today's screen is opened when the app's server drops one of its files, and the pause before each new try. */
const TODAY_TRIES = 3;
const TODAY_RETRY_MS = 1_000;
async function optionFrameProblems(screen, page, drawn, switches = 0) {
  const asked = optionOf(`http://canvas.invalid${screen.url}`);
  const { map } = readMap(CANVAS_DIR, canvasSlug);
  const question = map?.questions?.find((one) => drawn.name === `${canvasSlug}/${one.id}/${drawn.name.split("/").pop()}`) ?? null;
  if (!question || !asked) return [];
  BASE_RUNTIME ??= await bundleRuntime({ ...RUNTIME_PARTS, options: [] });
  const storage = frameStorage(screen, settings, ROOT);
  const touch = touchOf(screen, settings);
  const local = storage && Object.keys(storage.local).length > 0 ? { origin: baseOf(screen), local: storage.local } : null;
  const address = screen.url
    .replace(/([?&])explore=[^&#]*&?/, "$1")
    .replace(/([?&])state=[^&#]*&?/, "$1")
    .replace(/[?&](?=#|$)/, "");
  let dropped = [];
  for (let attempt = 1; attempt <= TODAY_TRIES; attempt += 1) {
    if (attempt > 1) await new Promise((resolve) => setTimeout(resolve, TODAY_RETRY_MS * (attempt - 1)));
    const made = await prepared(touch ? touchContext(touch) : {}, local);
    let control = null;
    let today = null;
    try {
      const clock = frameClock(screen, settings);
      if (clock !== null) await made.clock.install({ time: parseClock(clock) });
      await made.addInitScript(FREEZE_TIME);
      await seedDismissals(made, dismissals.seeds);
      await made.addInitScript({ content: runtimeScript(BASE_RUNTIME.code, { storage: { session: storage?.session ?? {} } }) });
      await made.addInitScript(HOLD_SLOW_TIMERS, SLOW_TIMER_MS);
      /* The motion style the frame's own page carries (`quickMotion`), so it is not read as a stylesheet the option adds. */
      if (quickMotion(screen)) await made.addInitScript(QUICK_MOTION);
      today = await made.newPage();
      watchLoads(today, baseOf(screen));
      const size = page.viewportSize();
      if (size) await today.setViewportSize(size);
      control = await applyNetwork(today, mergeNetwork(declaration.network, screen.network));
      await today.goto(`${baseOf(screen)}${address}`, { waitUntil: "load", timeout: LOAD_TIMEOUT_MS });
      /* Every file of the page has arrived or failed by its load: a dropped one is known before any step waits on the bare page. */
      if (brokenLoads(today).length > 0) {
        dropped = brokenLoads(today);
        continue;
      }
      if (screen.steps?.length) await runSteps(today, screen.steps, { dismissals });
      await today.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => undefined);
      await today.waitForTimeout(400);
      if (brokenLoads(today).length > 0) {
        dropped = brokenLoads(today);
        continue;
      }
      return await ADAPTER.checkOptionFrame({ root: ROOT, canvasDir: CANVAS_DIR, slug: canvasSlug, question, file: drawn.file, state: asked.state, page, today, switches, stack: STACK });
    } catch (error) {
      /* A step that failed on a page missing one of its files failed for that file: the page is opened again. */
      if (today && brokenLoads(today).length > 0) {
        dropped = brokenLoads(today);
        continue;
      }
      return [`${TODAY_UNOPENED}: ${String(error?.message ?? error).split("\n")[0]}`];
    } finally {
      await control?.dispose();
      await made.close().catch(() => undefined);
    }
  }
  return [`${TODAY_UNOPENED}: on each of ${TODAY_TRIES} opens, today's page ${brokenLoadWhat(dropped, baseOf(screen))}`];
}

/**
 * What the write guard stopped on each page (`guardWrites` in browser-guards.mjs aborts a write as blocked by the client), said on
 * the line of the frame whose page sent it: the page got an error where an answer should be, so its picture may show one. And
 * every fetch and XHR the run's pages sent, as `METHOD /path`, for the rules that matched nothing (`unmatchedRuleLines`). One
 * listener per page: an option's page, kept for its next states, starts each frame with an empty list.
 */
const pageWrites = new WeakMap();
const sentAddresses = new Set();
const heldLabel = (request) => {
  try {
    const url = new URL(request.url());
    const operations = isGraphqlUrl(url) ? operationsOf(request) : [];
    if (operations.length > 0) return operations.map((one) => `${one.type === "unknown" ? "operation" : one.type} ${one.name ?? "unnamed"}`).join(", ");
    return `${request.method()} ${url.pathname}`;
  } catch {
    return request.method();
  }
};
function watchWrites(page) {
  if (!pageWrites.has(page)) {
    const sink = { held: new Map() };
    pageWrites.set(page, sink);
    page.on("request", (request) => {
      const type = request.resourceType();
      if ((type === "fetch" || type === "xhr") && sentAddresses.size < 2_000) {
        try {
          sentAddresses.add(`${request.method()} ${new URL(request.url()).pathname}`);
        } catch {
          /* Not an address a rule can name. */
        }
      }
    });
    page.on("requestfailed", (request) => {
      if (!/BLOCKED_BY_CLIENT/.test(request.failure()?.errorText ?? "")) return;
      const label = heldLabel(request);
      sink.held.set(label, (sink.held.get(label) ?? 0) + 1);
    });
  }
  const sink = pageWrites.get(page);
  sink.held = new Map();
  return sink;
}
/** The clause a frame's line ends with when the write guard stopped a request of its page, or "". */
const heldClause = (sink) => {
  if (!sink || sink.held.size === 0) return "";
  const listed = [...sink.held].slice(0, 5).map(([label, count]) => `${label} x${count}`).join(", ");
  const first = [...sink.held.keys()][0];
  const target = /^[A-Z]+ (\/\S*)$/.exec(first)?.[1] ?? first.split(" ").pop();
  return `; the write guard held ${listed}, so the page got a network error instead of an answer and its picture may show an error: answer it with a network rule, as { answer: "${target}", data: ... }`;
};

/**
 * Every network rule that ran this run, with the requests it matched over all its frames (`unmatchedRuleLines` names the ones that
 * matched none at the end). Only frames whose page opened count.
 */
const ruleHits = new Map();

/**
 * Steps that change nothing: a frame with steps that are not only waits, and nothing it claims (no `expect`, `expectSelector`,
 * `expectMissing` and no network rule of its own), is judged by its screen. When the page right after its steps (settled) looks
 * exactly as it did right before the first one, and nothing in the page changed in between (no change to its elements, its fields
 * or its scroll), a step pressed nothing that shows: the frame fails as STEPS_NO_CHANGE instead of becoming a picture of the page
 * without its steps. Steps that only wait (`waitFor`, `waitText`, `closeWelcome`) change nothing on purpose; a frame that claims
 * something is judged by its claims; a fleeting or animated frame is judged as it always was.
 */
const ONLY_WAITING = ["waitFor", "waitText", "closeWelcome"];
const watchesChange = (screen) =>
  (screen.steps?.length ?? 0) > 0 &&
  !(screen.expect?.length > 0) &&
  !screen.expectSelector &&
  !(screen.expectMissing?.length > 0) &&
  !(screen.network?.length > 0) &&
  !screen.fleeting &&
  !screen.animated &&
  screen.steps.some((step) => !ONLY_WAITING.some((key) => key in step));
/** The page as it is now, for that judgment: the viewport's picture and what changes it (`WATCH_CHANGES` stamps every change). */
const screenNow = async (page) => {
  const picture = await page.screenshot({ type: "png", caret: "hide", timeout: 10_000 }).catch(() => null);
  const state = await page
    .evaluate(() => {
      const fields = [...document.querySelectorAll("input, textarea, select")].map((one) => `${one.checked ?? ""}:${one.value}`).join("\u0001");
      return `${window.__canvasChangedAt ?? ""}|${fields}|${window.scrollX},${window.scrollY}`;
    })
    .catch(() => null);
  return picture && state !== null ? { picture, state } : null;
};

const HELD = exploredHolds(CANVAS_DIR);
/**
 * A one-page plain app (the plain adapter, one served page): every frame is taken with its long timers held and its motion done
 * at once, the way the explorer takes the same pages, so two captures with no code change draw the same picture. A toast stays
 * as it shows whatever the run's pace (the page's data can keep the capture waiting past its timer), and a sheet ends where the
 * app puts it instead of a frame short of it. A frame declared `animated` keeps its motion: it is photographed moving.
 */
const ONE_PAGE_APP = ADAPTER?.id === "web-plain" && routeFiles(ROOT, { adapter: ADAPTER }).length === 1;
/** Whether a frame's page has its motion done at once (`QUICK_MOTION`): a frame explored that way, or a one-page app's unless `animated`. */
const quickMotion = (screen) => HELD.has(screen.id) || (ONE_PAGE_APP && !screen.animated);
/** Each frame page's requests in flight and when they last moved, tracked from the page's first request (`trackInflight`). */
const inflight = new WeakMap();
function trackInflight(page) {
  if (inflight.has(page)) return inflight.get(page);
  const state = { open: new Set(), moved: Date.now() };
  page.on("request", (request) => {
    state.open.add(request);
    state.moved = Date.now();
  });
  const done = (request) => {
    state.open.delete(request);
    state.moved = Date.now();
  };
  page.on("requestfinished", done);
  page.on("requestfailed", done);
  inflight.set(page, state);
  return state;
}

/**
 * Holds a page while it shows a loading mark (`VISIBLE_LOADING`) and makes progress: a request still on its way, one answered or
 * failed, or the mark changing. Returns the mark still shown when the hold ended (nothing moved for `LOADING_IDLE_MS`, or
 * `LOADING_CEILING_MS` passed), or null once none shows. A page with no mark costs one look. `longer` multiplies both limits: a
 * frame taken again because its page had not loaded is held longer on each try.
 */
async function holdWhileLoading(page, longer = 1) {
  const look = () => page.evaluate(VISIBLE_LOADING, { selector: LOADING_MARKS }).catch(() => null);
  let mark = await look();
  if (!mark) return null;
  const net = trackInflight(page);
  const started = Date.now();
  let moved = started;
  while (mark) {
    await page.waitForTimeout(150);
    const now = await look();
    if (now !== mark || net.open.size > 0) moved = Date.now();
    moved = Math.max(moved, net.moved);
    mark = now;
    if (Date.now() - started >= LOADING_CEILING_MS * longer || Date.now() - moved >= LOADING_IDLE_MS * longer) break;
  }
  return mark;
}

/** The other frames of a frame's page (`pageOf`) with a flatness measure: this run's pictures first, then the last run's. */
function siblingsOf(screen) {
  const page = pageOf(screen.url);
  const found = new Map();
  for (const entry of [...shots, ...shotOfPrevious.values()])
    if (entry?.screenId !== screen.id && typeof entry?.flat === "number" && !found.has(entry.screenId) && pageOf(entry.url) === page) found.set(entry.screenId, { id: entry.screenId, flat: entry.flat, w: entry.w, h: entry.h });
  return [...found.values()];
}

/* `retakes`, when given, makes this a second shot to confirm a change (the change report's reshoot): the picture goes into that map
   as `{ image, scale }` when it is one the capture would keep, and nothing else is written, queued or reported. */
async function captureOne(screen, secondPass = false, lane = null, retakes = null) {
  /* What the picture is OF, read before the page loads: an edit that lands while the page renders must leave the frame out of
     date, never record the new files under the older picture. */
  const stamp = stampOf(screen);
  /* A fleeting frame holds its page's timers (`catchMoment`), so its page is its own and never kept for another frame. */
  const option = lane && !screen.fleeting ? switchable(screen) : null;
  const reuse = Boolean(option && lane.held?.key === option && lane.held.gen === browserGen);
  /* The browser this frame is taken in: one that closes under it, or is replaced, sends the frame back to be taken again (`takeOne`). */
  const gen = browserGen;
  const browserUp = () => browserGen === gen && browser.isConnected();
  /* How many next states the held page has had its address pushed for, with this one: the option check pushes today's page as often. */
  let switches = reuse ? (lane.held.switches ?? 0) + 1 : 0;
  if (!reuse) await closeHeld(lane);
  const own = reuse ? lane.held.own : await frameContext(screen);
  const page = reuse ? lane.held.page : await own.newPage();
  /* Its stylesheets, scripts and fonts that a server under load dropped (`watchLoads`), and how many pages were open beside it. */
  watchLoads(page, baseOf(screen));
  const lanesWhenOpened = lanesNow;
  /* Its requests in flight, from the first one, for the hold on a page that still shows a loading mark (`holdWhileLoading`). */
  trackInflight(page);
  /* A frame with steps watches how still its page is, before the page's own scripts, so a wait on a page that cannot change may end
     early (`stillness` in steps.mjs, `futile` in capture-breaker.mjs). */
  const still = !reuse && screen.steps?.length ? (await page.addInitScript(WATCH_STILL), stillness(page, { ignoreSockets: HMR_ANY })) : null;
  if (screen.fleeting) await page.addInitScript(TIMER_ERAS);
  /* Every frame is taken with its long timers held, as the explorer explores every page: content that moves on by itself (a
     story's next card, a carousel's next slide) stays where the steps left it. A one-page app's are held from the start, as its
     explorer held them; any other page's only once it has settled, so a splash that shows the content after a few seconds still
     does. */
  if (!reuse && (HELD.has(screen.id) || ONE_PAGE_APP)) {
    await page.addInitScript(HOLD_SLOW_TIMERS, SLOW_TIMER_MS);
    if (quickMotion(screen)) await page.addInitScript(QUICK_MOTION);
  } else if (!reuse && !domOptionOf(screen.url)) {
    await page.addInitScript(HOLD_SLOW_TIMERS, { minMs: SLOW_TIMER_MS, fromSettle: true });
  } else if (domOptionOf(screen.url)) {
    /* An option drawn into a plain app's real screen: that screen's slow timers held, as the explorer held them when it
       photographed the screen, so the capture's waits never move the screen on under the option. */
    await page.addInitScript(HOLD_SLOW_TIMERS, SLOW_TIMER_MS);
  }
  /* Kept open for the option's next state, unless this frame failed. */
  let keep = Boolean(option);
  /* The states file's own word that the pinned state does not exist: read beside the pin component's mark, so a project whose pin
     component predates the mark is caught too. */
  let unknownState = false;
  if (screen.state)
    page.on("console", (message) => {
      if (message.type() === "error" && UNKNOWN_STATE_LINE.test(message.text())) unknownState = true;
    });
  /**
   * This screen's viewport: its own `viewport`, else its device's (`deviceViewport`, resolved in the declaration), else the
   * canvas's. Always set, a desktop one included: a page keeps whatever size the previous screen left it at, so a desktop frame
   * after a phone frame would be laid out at the phone's width. Every measurement below is against this one.
   */
  const shotViewport =
    screen.viewport?.w && screen.viewport?.h
      ? screen.viewport
      : screen.deviceViewport?.w && screen.deviceViewport?.h
        ? screen.deviceViewport
        : viewport;
  await page.setViewportSize({ width: shotViewport.w, height: shotViewport.h });
  const url = `${baseOf(screen)}${screen.url}`;
  const started = Date.now();
  /* Where this frame's seconds went, printed on its line. */
  const phases = [];
  let lapAt = started;
  const lap = (name) => {
    const now = Date.now();
    if (now - lapAt >= 500) phases.push(`${name} ${Math.round((now - lapAt) / 100) / 10}`);
    spend(name, now - lapAt);
    lapAt = now;
  };
  /* A page that never finishes loading cannot be captured honestly; an animation that never ends is ordinary (a spinner) and
     is pinned by the freeze. */
  let neverLoaded = false;
  /* What the page's data does on this frame (`network.mjs`), put on THIS page before it navigates, so it reaches no other frame. */
  const net = mergeNetwork(declaration.network, screen.network);
  let control = null;
  /* True while the page is being opened, so a failure there is told apart from one on the opened page. */
  let opening = false;
  /* True once the page opened: only then did its network rules have a page to match on (`ruleHits`). */
  let navigated = false;
  /* What the write guard stopped on this frame's page, said on its line (`heldClause`). */
  const writes = watchWrites(page);
  const held = () => heldClause(writes);
  /**
   * The page drew without a stylesheet, script or font the server dropped: never a picture to keep, nor a verdict on its steps.
   * The first such frame under the current number of pages at once halves it for the rest of the run (`fewerLanes`). The page is
   * never kept for the next frame, which would draw without the same file.
   */
  const brokenLoadWhy = () => {
    const failed = brokenLoads(page);
    if (failed.length === 0) {
      const outside = outsideLoadsLine(screen.id, outsideLoads(page));
      if (outside && !retakes) console.log(outside);
      return null;
    }
    keep = false;
    if (!pastBatch && lanesWhenOpened === lanesNow && lanesNow > 1) {
      const from = lanesNow;
      lanesNow = fewerLanes(lanesNow);
      console.log(fewerLanesLine(from, lanesNow, failed, baseOf(screen)));
    }
    return { what: brokenLoadWhat(failed, baseOf(screen)) };
  };
  /** A frame whose page had not loaded: taken again alone, or, on its last try, failed by name with nothing written. */
  const notLoadedTry = (unloaded) => {
    const tries = (unloadedTries.get(screen.id) ?? 0) + 1;
    unloadedTries.set(screen.id, tries);
    if (!lastTry && tries < LOAD_TRIES) {
      tryAgainAlone(screen);
      console.log(
        secondPass
          ? `hold ${screen.id.padEnd(28)} ${unloaded.what} (try ${taken.get(screen.id)}), taken a last time alone after a longer wait${held()}`
          : `hold ${screen.id.padEnd(28)} ${unloaded.what}, taken again alone after this batch${held()}`,
      );
      return;
    }
    unkeepPicture(screen.id);
    const kept = shotOfPrevious.get(screen.id);
    const keptExists = Boolean(kept && existsSync(path.join(SHOTS, kept.file)));
    if (keptExists && !shots.includes(kept)) shots.push(kept);
    const line = `never finished loading in ${taken.get(screen.id)} tries: on the last one it ${unloaded.what.replace(/^still /, "was still ")}, so ${keptExists ? "its previous picture was kept" : "no picture was written"}${unloaded.twin ? " (if the two really show one picture, name the frame it repeats with `repeats`)" : ""}`;
    neverLoadedFrames.set(screen.id, line);
    failures.push(`${screen.id}: ${line}`);
    console.log(`FAIL ${screen.id.padEnd(28)} never finished loading in ${taken.get(screen.id)} tries, ${keptExists ? "previous picture left in place" : "no picture written"}${held()}`);
  };
  /* Taken now: a cause that trips on its page stops it while it waits on that same step (`cutFrames`), and the frame is then left
     out ("skip") or taken in the second pass ("later") instead of failing. Its held requests are aborted before the page closes. */
  let cutAs = null;
  if (screen.steps?.length && !retakes)
    active.set(screen.id, {
      screen,
      cut: async (as) => {
        cutAs = as;
        await control?.dispose();
        await page.close().catch(() => undefined);
      },
    });
  /* For the miss line: what the page asked for from its first step on (and which of those failed, a write the guard stopped
     included), and which claims showed right after the steps, so a claim that showed and went says so. */
  let stepsStartedAt = Infinity;
  let shownAfterSteps = null;
  const askedAfter = [];
  const failedRequests = new WeakMap();
  if (screen.steps?.length) {
    page.on("request", (request) => {
      const type = request.resourceType();
      if (Date.now() >= stepsStartedAt && (type === "fetch" || type === "xhr")) askedAfter.push(request);
    });
    /* A write the guard stopped reads `ERR_BLOCKED_BY_CLIENT`; Chromium also reports an answer with no body (204) as aborted,
       which is no failure, so that one is left unmarked. */
    page.on("requestfailed", (request) => {
      const why = request.failure()?.errorText ?? "";
      if (/BLOCKED_BY_CLIENT/.test(why)) failedRequests.set(request, "stopped by the write guard");
      else if (why && !/ERR_ABORTED/.test(why)) failedRequests.set(request, `failed, ${why}`);
    });
  }
  let missNote = "";
  /** Step 0 and 1: every image made eager, then everything in the shot arrived (`wholePage`: down the whole page). */
  const ready = async (wholePage, timeout) => {
    await page.evaluate(EAGER).catch(() => undefined);
    /* A near-blank state (`sparse`) and a loading state (`loading`) may print no text at all. */
    /* A file the server dropped ends the wait at once: the page will not load without it, and the frame is taken again. */
    const loaded = page.waitForFunction(LOADED, { wholePage, textless: Boolean(screen.sparse || screen.loading) }, { timeout }).catch(() => {
      neverLoaded = true;
    });
    await Promise.race([loaded, loadDropped(page)]);
    if (brokenLoads(page).length > 0) throw new DroppedLoadError();
  };
  /** After the load and after the steps: arrived, settled, declared overlays dismissed, and the page's data in. */
  const arrive = async (when) => {
    await ready(false, LOAD_TIMEOUT_MS);
    lap("load");
    /* A page that still shows a loading mark (a remote video's metadata, a list on its way) is held while it makes progress: a
       request answered or the mark changing. It ends once nothing moved for LOADING_IDLE_MS, or at LOADING_CEILING_MS; a frame
       still showing the mark in its picture is taken again alone after the batch (below). A state declared loading or near-blank
       is the loading, and is not held. */
    if (!loadingState(screen, control) && !screen.sparse) await holdWhileLoading(page, 1 + (unloadedTries.get(screen.id) ?? 0));
    lap("loading");
    await settle(page);
    lap("settle");
    await dismissNow(page);
    lap("dismiss");
    await waitForQuiet(screen, control, when);
    lap("quiet");
  };


  try {
    if (reuse) {
      control = lane.held.control;
      await page.evaluate((next) => {
        window.history.pushState(null, "", next);
        /* Routers that follow only popstate (React Router, a Next App Router before 14.1) hear the move too. */
        window.dispatchEvent(new PopStateEvent("popstate"));
        window.scrollTo(0, 0);
      }, url);
      /* A page that has not redrawn for the new address within 2 s is opened fresh at it, so the frame shows its own state and not
         the one before (the switch itself takes under 0.1 s where the page follows it). */
      const switched =
        !screen.expectSelector ||
        (await page.waitForSelector(screen.expectSelector, { state: "attached", timeout: 2_000 }).then(
          () => true,
          () => false,
        ));
      if (!switched) {
        await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 });
        switches = 0;
      }
    } else {
      control = await applyNetwork(page, net, { longLived });
      opening = true;
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 });
      opening = false;
      navigated = true;
      opened.add(routeOf(screen));
    }
    lap("open");
    await arrive("after the page loaded");

    /* What a person does to get here (`steps`), pressed by the module the oracle's Open pass uses, then the same arrival again:
       the press may mount a dialog, a list, an image. A step that cannot be done throws a `StepError`. */
    if (screen.steps?.length) {
      const before = watchesChange(screen) ? await screenNow(page) : null;
      stepsStartedAt = Date.now();
      await runSteps(page, screen.steps, { dismissals, giveUp: waitGiveUp(screen, still, retakes), stepDone: stepPassed(screen, retakes) });
      lap("steps");
      const afterSteps = () => readClaims(page, { claims: screen.expect ?? [], selector: screen.expectSelector ?? null }).catch(() => null);
      /* A fleeting state is held the moment its claims show, before any wait could outlast it (and before the read for the
         miss line); the waits for fonts and images below still run, on the held page. */
      if (screen.fleeting) {
        await catchMoment(page, screen);
        lap("moment");
        shownAfterSteps = await afterSteps();
      } else {
        shownAfterSteps = await afterSteps();
        await arrive("after its steps");
        const after = before ? await screenNow(page) : null;
        if (before && after && before.state === after.state && before.picture.equals(after.picture)) {
          const last = screen.steps.length;
          throw new StepError(
            `step ${last} (${describeStep(screen.steps[last - 1])}): the screen did not change after its steps: the page looks and reads exactly as it did before the first one, ` +
              `so a step pressed nothing that shows: check the step targets, or give the frame a claim (expect) if its steps change nothing on purpose`,
            { kind: STEPS_NO_CHANGE, step: last },
          );
        }
      }
      if (!retakes) breaker.pass(routeOf(screen), screen.steps);
    }
    /* An option drawn into a plain app's real screen is judged on the very page the picture is taken of, against today's screen
       opened beside it: the check and the photograph are one run, so an option can never draw one thing for its check and another
       for its picture (`checkOptionFrame` in platforms/web-plain.mjs). */
    const drawnOption = domOptionOf(screen.url);
    if (drawnOption && typeof ADAPTER?.checkOptionFrame === "function") {
      /* The page's own text arrives before the option is drawn into it: on a cold page (the first frame of a run) the runtime
         may not have filled the option's mark yet when the page counts as loaded. The check waits for the mark first, and a
         frame the runtime still left empty is checked once more after a short wait before it fails. */
      const refused = await checkWhenDrawn(page, screen, () => optionFrameProblems(screen, page, drawnOption, switches));
      lap("option check");
      /* Today's screen that would not open beside the frame is no fault of the option's code: said as what it is, so the option
         is not rewritten for it. */
      const unopened = refused.filter((line) => line.startsWith(TODAY_UNOPENED));
      const faults = refused.filter((line) => !line.startsWith(TODAY_UNOPENED));
      if (faults.length > 0) throw new Error(`the option's own code is refused, so it is not photographed (fix the option file, not the canvas): ${faults.join("; ")}`);
      if (unopened.length > 0)
        throw new Error(`not photographed, and not because of the option's code: ${unopened.join("; ")}; today's screen is the app without any option, so its steps or the app's page itself failed there`);
    }
    /* The picture, as the shutter takes it (`shootFrame` in shoot.mjs, the one the explorer takes its pictures with too). */
    const keepFocus = secondPass && focusHeld.has(screen.id);
    const shot = await shootFrame(page, own, screen, {
      shotViewport,
      scale: PICTURE_SCALE,
      mobile: Boolean(touchOf(screen, settings)),
      stack: STACK,
      forbid: declaration.forbid ?? [],
      partNames,
      drawnOptions: drawnPartsOptions(ADAPTER, ROOT, screen.route),
      atSelectors: AT_SELECTORS,
      control,
      dismiss: dismissNow,
      notes,
      lap,
      keepFocus,
      watchFocus: !secondPass,
      unknownState: () => unknownState,
    });
    /* The notices left over the content in the picture, for the check's look across the canvas (`repeatedNoticeProblems`). */
    shot.notices = await page.evaluate(NOTICES_IN_PAGE).catch(() => []);
    /* What the blur took: shown before it and still missing after the claim wait. The frame is taken once more alone with the focus
       kept; nothing is written or reported from this try. */
    if (retakes && (shot.focusTaken || shot.unknownState)) return;
    if (shot.focusTaken) {
      focusHeld.add(screen.id);
      needsSecondPass.push(screen);
      console.log(`hold ${screen.id.padEnd(28)} ${shot.focusTaken.map((claim) => `"${claim}"`).join(", ")} showed until the freeze took the focus from the page, second pass queued with the focus left in place${held()}`);
      return;
    }
    /* The page must have loaded (`notLoadedWhy`). A frame that has not is taken again alone after the batch, then once more after a
       longer wait; still not loaded on its last try, it fails by name and nothing of it is written (its previous picture stays). A
       twin written earlier in this run is taken again too: the same picture under two states is that loading screen. */
    taken.set(screen.id, (taken.get(screen.id) ?? 0) + 1);
    /* A pinned state that does not exist is its own verdict below, never a page still loading. */
    /* A page that drew without a file the server dropped is judged first, and its picture is not recorded for the twin check. */
    const unloaded = brokenLoadWhy() ?? (unknownState || shot.unknownState ? null : notLoadedWhy(screen, shot));
    if (unloaded && retakes) return;
    if (unloaded) {
      /* A written twin not yet judged unloaded itself: its picture is that same screen, so it is taken again too. */
      if (unloaded.twin && writtenThisRun.has(unloaded.twin.id) && !unloadedTries.has(unloaded.twin.id) && tryAgainAlone(unloaded.twin)) {
        console.log(`hold ${unloaded.twin.id.padEnd(28)} its picture is the same as ${screen.id}'s, so it is taken again alone too${held()}`);
      }
      notLoadedTry(unloaded);
      return;
    }
    if (shot.unknownState) unknownState = true;
    if (shot.neverLoaded) neverLoaded = true;
    const { wanted, seen, claims, image, stable, tries, takes, small, media, brokenSources, wholePage, shotH, scrolls } = shot;
    {
      const parts = [];
      const lost = wanted.filter((claim) => !seen.seen.has(claim) && shownAfterSteps?.seen.has(claim));
      if (lost.length > 0) parts.push(`${lost.map((claim) => `"${claim}"`).join(", ")} showed right after its steps and was gone by the picture`);
      const hits = describeHits(control);
      if (hits) parts.push(`the rules answered ${hits}`);
      if (Number.isFinite(stepsStartedAt)) {
        const counts = new Map();
        for (const request of askedAfter) {
          let names = [];
          try {
            names = isGraphqlUrl(new URL(request.url())) ? operationsOf(request).map((one) => one.name ?? "an unnamed operation") : [];
            if (names.length === 0) names = [`${request.method()} ${new URL(request.url()).pathname}`];
          } catch {
            names = [request.method()];
          }
          for (const name of names) {
            const key = failedRequests.has(request) ? `${name} (${failedRequests.get(request)})` : name;
            counts.set(key, (counts.get(key) ?? 0) + 1);
          }
        }
        const listed = [...counts].slice(0, 10).map(([name, count]) => `${name} x${count}`);
        parts.push(`from its first step on the page asked for ${listed.length > 0 ? listed.join(", ") : "nothing"}`);
        /* Words that came and went while other reads went out unanswered: a client cache that keeps one copy per record lets
           a later real answer overwrite the one the rules gave. */
        const unanswered = [...counts.keys()].filter((name) => !name.includes("(") && !name.includes(" /") && !` ${hits ?? ""}`.includes(` ${name} x`));
        if (lost.length > 0 && unanswered.length > 0)
          parts.push(`a later read the rules did not answer (${unanswered.slice(0, 5).join(", ")}) may carry the same record and overwrite the answer in the app's cache: answer it with the same data too`);
      }
      missNote = parts.length > 0 ? ` (${parts.join("; ")})` : "";
    }
    const stillMoving = shot.stillMoving;
    const motion = shot.motion;
    const unsettled = shot.unsettled;

    const file = `${screen.id}.webp`;
    /**
     * A failed capture never replaces a picture that worked: a shot with a problem below is reported and dropped, and the previous
     * file and its manifest entry stay. A screen with no previous picture is written anyway: an unfinished frame is better
     * evidence than a missing one. `brokenImages: true` declares an app that really shows a broken image, `sparse` a page that
     * really is under the blank floor; a declared-broken screen where every image loads fails (the flag is stale).
     */
    const kept = shotOfPrevious.get(screen.id);
    const keptExists = Boolean(kept && existsSync(path.join(SHOTS, kept.file)));
    /* A previous picture the canvas shows: every claim met, and still, or declared to move (`shotFailed` in core/frame-status.ts). */
    const keptShown = keptExists && (kept.claims ?? []).every((one) => one.met) && (kept.stable !== false || Boolean(screen.animated));
    /* Each problem once (`shotProblems` in shoot.mjs): `reason` says why a picture is refused, `line` is its failure when the
       picture is written anyway. */
    const { problems, missed, worseImages } = shotProblems(judgedFor(screen, brokenSources, media), { ...shot, neverLoaded }, { kept, keptExists, keptShown, scale: PICTURE_SCALE });
    if (missNote && problems[0]?.reason === "a claim it does not prove") problems[0].line += missNote;
    /* A second shot counts only as a picture the capture would keep: arrived, every claim met, and still. */
    if (retakes) {
      if (problems.length === 0 && !neverLoaded && (stable || screen.animated)) retakes.set(screen.id, { image, scale: PICTURE_SCALE });
      return;
    }
    if (DATA_STATES.has(screen.id)) {
      if (missed.length > 0) dataMissed.set(screen.id, missed.map((one) => one.claim));
      else dataMissed.delete(screen.id);
    }
    const rejected = problems.map((one) => one.reason);
    /* A state that does not exist is final and never written: a second pass renders the same default, and the default under this
       frame's name is a wrong picture, not an unfinished one, so even a frame with no previous picture gets none. */
    if (unknownState) {
      if (keptExists) shots.push(kept);
      failures.push(
        `${screen.id}: its pinned state "${screen.state}" is not in ${STATES_NAMED}, so the page showed the default and ${keptExists ? "the previous picture was kept" : "no picture was written"}. Add the state, or point the frame at one that exists`,
      );
      console.log(`${keptExists ? "KEPT" : "FAIL"} ${screen.id.padEnd(28)} unknown pinned state "${screen.state}"${keptExists ? ", previous picture left in place" : ""}${held()}`);
      return;
    }
    /* A pin no app code reads: the picture looks like the page's own frame without a pin (the change report's tolerance),
       so the state the frame is named for never showed. Final and never written, like an unknown state: the default under this frame's name is a wrong
       picture, and a second pass renders the same default. */
    if (screen.state && !screen.steps?.length) {
      const plain = declared.find(
        (other) =>
          other.id !== screen.id && other.route === screen.route && !other.state && !other.steps?.length && !other.network?.length && (other.device ?? "desktop") === (screen.device ?? "desktop"),
      );
      const plainFile = plain ? path.join(SHOTS, `${plain.id}.webp`) : null;
      const plainScale = shotOfPrevious.get(plain?.id)?.scale ?? 1;
      const looksPlain =
        plainFile && existsSync(plainFile)
          ? (await sameLookGroups({ context, pictures: [{ id: "pinned", bytes: image, scale: PICTURE_SCALE }, { id: "plain", bytes: readFileSync(plainFile), scale: plainScale }] }).catch(() => [])).length > 0
          : false;
      if (looksPlain) {
        if (keptExists) shots.push(kept);
        failures.push(
          `${screen.id}: its pin "${screen.state}" changed nothing: the page looks exactly like ${plain.id}, its frame without a pin, so no app code reads the pin any more and ${keptExists ? "the previous picture was kept" : "no picture was written"}. Restore the code that reads it, or reach the state by steps`,
        );
        console.log(`${keptExists ? "KEPT" : "FAIL"} ${screen.id.padEnd(28)} pin "${screen.state}" changed nothing${keptExists ? ", previous picture left in place" : ""}${held()}`);
        return;
      }
    }
    const brokenNamed = brokenSources.length > 0 ? ` (${brokenSources.join(", ")}${media.broken > brokenSources.length ? ", ..." : ""})` : "";
    if (rejected.length > 0 && keptExists) {
      /* Refused for the broken images alone: final, because a second pass would load the same dead address. */
      if (rejected.length === 1 && worseImages) {
        shots.push(kept);
        brokenImageFrames.push(`${screen.id}: ${worseImages}${brokenNamed}, so the previous picture was kept (restore the file, or declare brokenImages naming its address if the app really shows it broken)`);
        console.log(`KEPT ${screen.id.padEnd(28)} ${worseImages}${brokenNamed}, previous picture left in place${held()}`);
        return;
      }
      /* First time round this is not a verdict yet: queued for the quiet pass, and nothing is reported. A frame refused for its
         origins alone is final at once. */
      const onlyOrigins = rejected.length === 1 && missed.length > 0 && missed.every((one) => shot.originMisses.has(one));
      if (!secondPass && !onlyOrigins) {
        needsSecondPass.push(screen);
        shots.push(kept);
        console.log(
          `hold ${screen.id.padEnd(28)} ${rejected.join(", ")}, second pass queued${held()}`,
        );
        return;
      }
      shots.push(kept);
      /* The attempt is kept too, apart from the canvas (rounds/ is scratch), so whoever fixes the frame sees what the page drew. */
      const attempt = path.join(CANVAS_DIR, "rounds", canvasSlug, "failed", file);
      mkdirSync(path.dirname(attempt), { recursive: true });
      writeFileSync(attempt, image);
      failures.push(
        `${screen.id}: captured ${rejected.join(" and ")}${secondPass ? " on both passes" : ""}, so the previous picture was kept. ` +
          `What the page drew is in ${path.relative(ROOT, attempt)}: open it, fix the frame, then capture this one screen`,
      );
      if (missed.length > 0)
        failures.push(
          `${screen.id}: the page does not have ${missed.map((one) => `"${one.claim}"`).join(", ")}${missNote}`,
        );
      console.log(
        `KEPT ${screen.id.padEnd(28)} ${rejected.join(", ")}, previous picture left in place${held()}`,
      );
      return;
    }
    if (secondPass) provedOnSecondPass.push(screen.id);

    /* Where a picture that never held still moves on its own (`moves`, CSS pixels), so the check can tell two states of one option
       apart from what merely moved between their pictures (`optionStateLookAlikes` in check-canvas.mjs). */
    const moves = !stable && takes?.length > 1 ? await movesOf({ page, own, shot, motion, takes }) : null;
    keepPicture(screen, {
      image,
      small,
      entry: { ...shotEntry(screen, shot, { stamp, scale: PICTURE_SCALE, network: net.rules.length > 0 ? control.report() : null }), ...pageLength(screen, shot, shotViewport.h), ...coveringNotices(shot.notices), ...(moves ? { moves } : {}) },
      kept,
      /* An `animated` frame's shots, which differ where it moves on its own: the report leaves that out of what changed. */
      moving: screen.animated && !stable && takes?.length > 1 ? { moving: takes, ...(motion ? { motion } : {}) } : null,
      unsettled,
    });

    const lines = problems.filter((one) => one.line).map((one) => `${screen.id}: ${one.line}`);
    if (!stable && !screen.animated) lines.splice(missed.length > 0 ? 1 : 0, 0, `${screen.id}: never captured the same picture twice, so it is still moving`);
    failures.push(...lines);
    if (stillMoving > 0)
      notes.push(
        `${screen.id}: ${stillMoving} animation(s) never ended and were pinned where they were`,
      );
    const appShown = screen.brokenImages === true ? [] : appBrokenImages({ images: { sources: brokenSources } });
    for (const { source, fault } of appShown) {
      let host;
      try {
        host = new URL(source).host;
      } catch {
        continue;
      }
      if (!appBrokenHosts.has(host)) appBrokenHosts.set(host, { detail: fault.detail, urls: new Set(), frames: new Set() });
      appBrokenHosts.get(host).urls.add(source);
      appBrokenHosts.get(host).frames.add(screen.id);
    }
    const uncoveredBroken = Array.isArray(screen.brokenImages)
      ? brokenSources.filter((source) => !screen.brokenImages.some((part) => typeof part === "string" && part !== "" && source.includes(part)) && !appShown.some((one) => one.source === source))
      : [];
    if (((!screen.brokenImages && !shownBroken(brokenSources, media)) || uncoveredBroken.length > 0) && media.broken > 0)
      brokenImageFrames.push(`${screen.id}: photographed with ${media.broken} of ${media.shown} images broken${brokenNamed} (the file failed to load; restore it, or declare brokenImages naming its address if the app really shows it broken)`);

    console.log(
      `${missed.length === 0 && (stable || screen.animated) && !neverLoaded ? "ok  " : "FAIL"} ${screen.id.padEnd(28)} ` +
        `${String(Math.round(image.byteLength / 1024)).padStart(4)}kb ` +
        `${String(shotH).padStart(4)}px${wholePage ? "*" : " "} ` +
        `claims=${claims.length - missed.length}/${claims.length} stable=${stable}(${tries}) ` +
        `images=${media.shown - media.empty}/${media.shown}${media.broken > 0 ? `(${media.broken} broken)` : ""} ` +
        (net.rules.length > 0 ? `net=[${describeHits(control)}] ` : "") +
        `${Math.round((Date.now() - started) / 100) / 10}s` +
        (lap("write"), phases.length ? ` [${phases.join(", ")}]` : "") +
        /* Why a frame went full length: `doc` is what the document claims, `col` what the tallest inner scroller hides. */
        `${wholePage ? ` whole:doc=${scrolls.doc},col=${scrolls.inner},pinned=${scrolls.innerPinned}` : ""}` +
        held(),
    );
  } catch (error) {
    keep = false;
    /* A second shot that failed confirms nothing: the change stands as the first shot measured it. */
    if (retakes) return;
    /* Its server gone (stopped, or restarting): no verdict on the frame; taken again once the server answers (`takeOne`). */
    if (browserUp() && (await serverDrop(error, baseOf(screen)))) throw Object.assign(new Error(String(error?.message ?? error).split("\n")[0]), { serverDrop: true });
    /* A step that passed last time, under the same declaration, gets the quiet pass once before it is final: its page, not its
       steps, is what changed (a dev server recompiling a file every frame draws from, under four lanes). Measured in a builder's
       run: three such frames failed a round each and passed alone right after, with pictures identical to before. A new frame
       on a dev server gets it too: it has no last time to compare, and its first press is often the first visit to a file the
       server has not compiled yet. On a production build (or a server that is not told apart) nothing compiles on a first visit,
       so a new frame's failed press is final there, as is a declaration that changed since its picture. */
    const before = shotOfPrevious.get(screen.id);
    const sameSteps = Boolean(before?.stamp?.decl) && JSON.stringify(before.stamp.decl) === JSON.stringify(stamp.decl);
    const newOnDev = !before && error instanceof StepError && !secondPass && browserUp() && (await onDevServer(screen));
    /* A page that drew without a file the server dropped failed for that, not for its steps or its words: taken again alone. */
    const dropped = !cutAs && browserUp() && !(opening && !opened.has(routeOf(screen))) ? brokenLoadWhy() : null;
    if (dropped) {
      taken.set(screen.id, (taken.get(screen.id) ?? 0) + 1);
      notLoadedTry(error instanceof DroppedLoadError ? dropped : { what: `${dropped.what}, and then ${String(error?.message ?? error).split("\n")[0]}` });
    } else if (cutAs && browserUp()) {
      /* Stopped while it waited on a step its page's cause stopped (`cutFrames`): left out, or taken in the second pass. */
      if (!leftOut(screen, cutAs === "skip")) needsSecondPass.push(screen);
    } else if (!browserUp()) {
      /* Taken again in a browser opened again, or left for the next run (`takeOne`). */
      throw error;
    } else if (opening && !secondPass && !opened.has(routeOf(screen))) {
      coldOpens.push({ screen, why: String(error?.message ?? error).split("\n")[0] });
      console.log(`hold ${screen.id.padEnd(28)} its page did not open on the first visit to its route in this run, opened again before a second pass alone`);
    } else if (error instanceof StepError && !secondPass && (sameSteps || newOnDev)) {
      needsSecondPass.push(screen);
      heldFailures.set(screen.id, error.message);
      console.log(`hold ${screen.id.padEnd(28)} ${error.message}; ${sameSteps ? "its steps passed last time with this declaration" : "a new frame on a dev server, whose first press may have met a page still compiling"}, second pass queued${held()}`);
      stepFailed(screen, error, { final: false });
    } else if (error instanceof StepError) {
      /* A step that could not be done is final and listed apart: the declaration no longer describes the page, and a second pass
         would wait out the same timeouts. The previous picture stays; the page as the step left it goes where a failed check's
         attempt goes, replacing an older one, so the file named is this run's. */
      const attempt = await stepFailurePicture(page, own, screen.id, Boolean(touchOf(screen, settings)));
      const where = attempt
        ? `. What the page showed is in ${path.relative(ROOT, attempt)}`
        : ". The page could not be photographed, so no failed picture was written";
      staleSteps.push(`${screen.id}: ${error.message}${where}${held()}`);
      console.log(`STEP ${screen.id.padEnd(28)} ${error.message}${where}${held()}`);
      stepFailed(screen, error, { final: true, picture: attempt });
    } else {
      failures.push(`${screen.id}: ${error.message}`);
      console.log(`FAIL ${screen.id.padEnd(28)} ${error.message}${held()}`);
    }
  } finally {
    if (active.get(screen.id)?.screen === screen) {
      active.get(screen.id).release?.();
      active.delete(screen.id);
    }
    /* What each rule matched on this page, added up over the run (`ruleHits`). */
    if (!retakes && navigated && control)
      for (const rule of net.rules) {
        const key = `${rule.scope}|${rule.kind}|${rule.op}`;
        const entry = ruleHits.get(key) ?? { kind: rule.kind, op: rule.op, scope: rule.scope, hits: 0, frames: new Set() };
        entry.hits += control.hits.get(rule.op) ?? 0;
        entry.frames.add(screen.id);
        ruleHits.set(key, entry);
      }
    const closing = Date.now();
    if (keep) lane.held = { key: option, page, own, control, switches, gen };
    else {
      if (reuse) lane.held = null;
      /* A held request is aborted BEFORE its page closes: closing a page with a request still paused lets the browser send it. */
      await control?.dispose();
      await page.close();
      await own.close().catch(() => undefined);
    }
    spend("close", Date.now() - closing);
  }
}

/**
 * A frame shown again on purpose (`repeats`: a journey's way in, drawn in the User Flows) that is the very screen it repeats (the same
 * address, steps and device) is not photographed: once that screen has its picture, of this run or kept, the frame takes a copy,
 * held to its own stamp, which its origins make the same (`screensFor` gathers a screen's and its repeats' arrows onto both).
 */
const shownAgain = [];
for (const screen of [...screens]) {
  const of = screen.repeats && screen.flowOnly ? declared.find((one) => one.id === screen.repeats && !one.repeats) : null;
  if (!of || of.url !== screen.url || JSON.stringify(of.steps ?? []) !== JSON.stringify(screen.steps ?? []) || (of.device ?? null) !== (screen.device ?? null)) continue;
  shownAgain.push({ screen, of });
  screens.splice(screens.indexOf(screen), 1);
}
if (shownAgain.length > 0) console.log(`${shownAgain.length} frame(s) show another frame again on purpose: each takes a copy of that frame's picture`);
/* The screen a frame shows again is photographed in this run too when the picture it keeps is not of this version of the frame
   (`changedSince`, the rule that chose what this run captures): a run asked for the frame alone (`--only`) would otherwise have
   nothing current to copy. */
for (const { screen, of } of shownAgain) {
  if (screens.some((one) => one.id === of.id) || !inScope.some((one) => one.id === of.id) || (of.frozen && shotOfPrevious.get(of.id))) continue;
  if (!changedSince(screen, shotOfPrevious.get(of.id))) continue;
  screens.push(inScope.find((one) => one.id === of.id));
  console.log(`also capturing ${of.id}: ${screen.id} shows it again, and its picture is of another version of it`);
}

/**
 * The pictures the explorer took (explore.mjs, `readHandOver` in shoot.mjs): a frame whose picture it took at this address and
 * scale, of exactly what this frame is now (its stamp, read the same way), is adopted as this run's picture instead of visited
 * again: written, recorded and reported as a fresh capture is. Any other frame, or one whose picture would be refused against the
 * one it replaces, is photographed here. `--no-adopt` photographs every frame.
 */
const adopted = new Set();
/* The screens a journey shows again (`shownAgain`), which carry their repeats' arrows besides their own. */
const repeated = new Set(shownAgain.map(({ of }) => of.id));
/**
 * The arrows of a screen shown again, read from the explorer's picture of it: matched on the stamp the explorer gave it, with only
 * its own arrows, and each gathered arrow boxed by the explorer's measure of that control on the same picture (`boxes`). Null when
 * any of that does not hold, and the frame is photographed.
 */
const handedOrigins = (screen, one) => {
  const key = (arrow) => `${arrow.to}|${arrow.origin}`;
  const own = one.entry.origins ?? [];
  const wanted = screen.origins ?? [];
  if (!own.every((arrow) => wanted.some((other) => key(other) === key(arrow)))) return null;
  const ownOnly = { ...screen, origins: own.map(({ to, origin }) => ({ to, origin })) };
  if (JSON.stringify(one.entry.stamp) !== JSON.stringify(stampOf(ownOnly))) return null;
  const measured = new Map((one.boxes ?? []).map((box) => [box.origin, box]));
  const out = [];
  for (const arrow of wanted) {
    const box = own.find((mine) => key(mine) === key(arrow)) ?? measured.get(arrow.origin);
    if (!box) return null;
    out.push({ to: arrow.to, origin: arrow.origin, x: box.x, y: box.y, w: box.w, h: box.h });
  }
  return out;
};
/* A canvas that forbids text reads it on the whole page of every frame, which the explorer does not keep: it photographs them all. */
if (!process.argv.includes("--no-adopt") && !(declaration.forbid?.length > 0)) {
  const handed = readHandOver(CANVAS_DIR);
  for (const screen of [...screens]) {
    const one = handed.get(screen.id);
    if (!one || one.base !== baseOf(screen) || (one.scale ?? 1) !== PICTURE_SCALE || !existsSync(one.picture)) continue;
    /* Taken before the Design System's pictures existed (the explorer runs beside a first Design System's photographing): it
       records no parts or hand-drawn copies, which the setup cleanup reads, so the frame is photographed again. */
    if (Object.keys(partNames?.parts ?? {}).length > 0 && !one.entry.parts) continue;
    const stamp = stampOf(screen);
    const origins = JSON.stringify(one.entry.stamp) === JSON.stringify(stamp) ? null : repeated.has(screen.id) ? handedOrigins(screen, one) : null;
    if (JSON.stringify(one.entry.stamp) !== JSON.stringify(stamp) && !origins) continue;
    const kept = shotOfPrevious.get(screen.id);
    /* A picture is adopted once: a frame that already shows it (a retake, a comment round) is photographed for real. */
    if (kept?.hash && kept.hash === one.entry.hash) continue;
    const keptExists = Boolean(kept && existsSync(path.join(SHOTS, kept.file)));
    const keptShown = keptExists && (kept.claims ?? []).every((claim) => claim.met) && (kept.stable !== false || Boolean(screen.animated));
    const { problems } = shotProblems(judgedFor(screen, one.entry.images?.sources ?? [], one.entry.images), { bytes: one.entry.bytes, chars: one.chars, claims: one.entry.claims, neverLoaded: false, stable: one.entry.stable, media: one.entry.images }, { kept, keptExists, keptShown, scale: PICTURE_SCALE });
    if (problems.length > 0 || !one.entry.stable || one.entry.claims.some((claim) => !claim.met)) continue;
    const image = readFileSync(one.picture);
    const small = one.small && existsSync(one.small) ? readFileSync(one.small) : null;
    keepPicture(screen, { image, small, entry: { ...one.entry, stamp, ...(origins ? { origins } : {}) }, kept });
    adopted.add(screen.id);
    /* Counted with this run's pictures by their bytes (`notLoadedWhy`): a frame photographed below that comes out the same as an
       adopted one of another state is a page that had not loaded. */
    const hash = createHash("sha256").update(image).digest("hex");
    takenByHash.set(hash, [...(takenByHash.get(hash) ?? []), screen]);
  }
  if (adopted.size > 0) {
    for (let at = screens.length - 1; at >= 0; at -= 1) if (adopted.has(screens[at].id)) screens.splice(at, 1);
    console.log(`adopted ${adopted.size} picture(s) the explorer took of these very frames (same address, scale and stamp); ${screens.length} to photograph`);
  }
}

/* A shared queue rather than a chunked split, so a slow page cannot hold four fast ones behind it. An option's frames go to one
   lane together, so its page loads once (`switchable`). */
console.log(`capturing ${screens.length} screen(s), ${Math.min(LANES, screens.length)} at a time`);
const queue = [];
/* The time left, from what this run has measured so far: every fifth frame and the last. */
const framesStarted = Date.now();
let framesDone = 0;
const pace = () => {
  framesDone += 1;
  /* Where the work is, for the page's line while the agent works (agent-status.mjs). */
  reportStep(CANVAS_DIR, canvasSlug, { text: "Capturing screens", done: framesDone, total: screens.length });
  if (framesDone % 5 === 0 || framesDone === screens.length) console.log(paceLine(framesDone, screens.length, Date.now() - framesStarted));
};
for (const screen of screens) {
  const option = switchable(screen);
  const group = option ? queue.find((one) => one.option === option) : null;
  if (group) group.screens.push(screen);
  else queue.push({ option, screens: [screen] });
}
/**
 * Take one frame, again in a new browser when its browser closed under it (`reopenBrowser`), and once more when its server was gone
 * (`awaitServer`); a frame the run cannot take any more is left `stopped`, never failed.
 */
const takeOne = async (screen, secondPass, lane = null) => {
  let againForServer = false;
  for (;;) {
    const gen = browserGen;
    try {
      await captureOne(screen, secondPass, lane);
      return;
    } catch (error) {
      if (error?.serverDrop) {
        if (lane) lane.held = null;
        if (!againForServer && (await awaitServer(baseOf(screen)))) {
          againForServer = true;
          continue;
        }
        stopped.add(screen.id);
        return;
      }
      if (browserGen === gen && browser.isConnected()) throw error;
      if (lane) lane.held = null;
      if (!(await reopenBrowser(gen))) {
        stopped.add(screen.id);
        console.log(`stop ${screen.id.padEnd(28)} the browser closed before the frame was taken`);
        return;
      }
    }
  }
};
await Promise.all(
  Array.from({ length: Math.min(LANES, queue.length) }, async (_, index) => {
    const lane = { held: null };
    /* A lane past the current number of pages at once (`lanesNow`, lowered when a server drops files) takes no more frames. */
    for (let next = index < lanesNow ? queue.shift() : null; next; next = index < lanesNow ? queue.shift() : null)
      for (const screen of next.screens) {
        if (!(await browserReady())) {
          stopped.add(screen.id);
          continue;
        }
        /* A page stopped on one cause, or held back for the second pass (`leftOut`), is not opened here; it counts as done without a
           progress line, which would measure a pace from frames never taken. */
        if (leftOut(screen, false)) {
          framesDone += 1;
          continue;
        }
        await takeOne(screen, false, lane);
        pace();
      }
    await closeHeld(lane).catch((error) => {
      if (browser.isConnected()) throw error;
    });
  }),
);
runLap("frames");

/* Each route a page did not open on, opened once more (the warm pass's visit), then its frames to the second pass; a route that
   still does not open fails its frames here, with both reasons. */
if (coldOpens.length > 0 && browser.isConnected() && !serverGone) {
  const warmPage = await context.newPage();
  for (const route of new Set(coldOpens.map((one) => routeOf(one.screen)))) {
    let again = null;
    try {
      await warmPage.goto(route, { waitUntil: "load", timeout: 90_000 });
      await warmPage.waitForTimeout(400);
    } catch (error) {
      again = String(error?.message ?? error).split("\n")[0];
    }
    for (const { screen, why } of coldOpens.filter((one) => routeOf(one.screen) === route)) {
      if (!again) needsSecondPass.push(screen);
      else {
        failures.push(`${screen.id}: its page did not open (${why}), nor when its route was opened again (${again})`);
        console.log(`FAIL ${screen.id.padEnd(28)} its page did not open, nor when its route was opened again`);
      }
    }
  }
  await warmPage.close().catch(() => undefined);
}
/* The quiet pass, after a calm: a dev server is still finishing the compiles the lanes asked for when they empty, so a pass
   fired at once fails screens that pass alone. Paid only when something needs it. */
if (needsSecondPass.length > 0 && browser.isConnected()) {
  const retried = needsSecondPass.filter((one) => !heldBack.has(one.id));
  console.log(
    `\nsecond pass, one at a time: ${retried.map((one) => one.id).join(", ")}` +
      (heldBack.size > 0 ? `${retried.length > 0 ? "; then " : ""}the ${heldBack.size} frame(s) held back for their page's cause, unless a frame before them settles it` : ""),
  );
  await new Promise((done) => setTimeout(done, SECOND_PASS_CALM_MS));
  pastBatch = true;
  for (const screen of needsSecondPass) {
    if (!(await browserReady())) {
      stopped.add(screen.id);
      continue;
    }
    if (leftOut(screen, true)) continue;
    await takeOne(screen, true);
  }
  runLap("second pass");
}
/* The last try for a frame whose page had not loaded on its second: alone, after a longer calm, for a server still compiling. */
if (needsLastTry.length > 0 && browser.isConnected()) {
  console.log(`\nlast try, one at a time after ${LAST_TRY_CALM_MS / 1000} s: ${needsLastTry.map((one) => one.id).join(", ")}`);
  await new Promise((done) => setTimeout(done, LAST_TRY_CALM_MS));
  pastBatch = true;
  lastTry = true;
  for (const screen of needsLastTry) {
    if (!(await browserReady())) {
      stopped.add(screen.id);
      continue;
    }
    if (leftOut(screen, true)) continue;
    await takeOne(screen, true);
  }
  runLap("last try");
}

/**
 * A page stopped on one cause, opened on the person's running app (settings `appUrl`) when this run photographs another server (a
 * production build): a page that gets past the failed step there and not here depends on something only development has, and one
 * line says so with the setting that photographs the running app (`devOnlyLine`). Each page has `DEV_CHECK_MS`, so an app that does
 * not answer, or fails there too, costs at most that; a frame of another app the settings name is not compared.
 */
const DEV_CHECK_MS = 30_000;
/**
 * How long the running app's page may sit completely still, without the step's target, before the check calls it the same failure
 * (`stillness` in steps.mjs): only a page that is still working (requests, changes, a timer due) is waited on longer, up to
 * `DEV_CHECK_MS`. A page that shows the target there does so as it arrives, so the line that says the page works only in
 * development is kept; what a page that fails there too costs is this, not the whole check.
 */
const DEV_STILL_MS = 5_000;
async function answersOnApp(screen, upTo) {
  const at = settings.appUrl.replace(/\/+$/, "");
  let own = null;
  let page = null;
  let control = null;
  let timer = null;
  try {
    own = await frameContext(screen, at);
    page = await own.newPage();
    await page.addInitScript(WATCH_STILL);
    const still = stillness(page, { ignoreSockets: HMR_ANY });
    const giveUp = async ({ remainingMs }) => ((await still.stillFor(remainingMs)) >= DEV_STILL_MS ? "still" : null);
    control = await applyNetwork(page, mergeNetwork(declaration.network, screen.network), { longLived });
    const work = (async () => {
      await page.goto(`${at}${screen.url}`, { waitUntil: "domcontentloaded", timeout: DEV_CHECK_MS });
      await runSteps(page, screen.steps.slice(0, upTo), { dismissals, giveUp });
      return true;
    })();
    work.catch(() => undefined);
    return await Promise.race([work, new Promise((resolve) => (timer = setTimeout(() => resolve(false), DEV_CHECK_MS)))]).catch(() => false);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    await control?.dispose();
    await page?.close().catch(() => undefined);
    await own?.close().catch(() => undefined);
  }
}
const devOnly = [];
if (trippedOn.size > 0 && browser.isConnected() && settings.appUrl && otherServer(base, settings.appUrl)) {
  for (const [cause, screen] of [...trippedOn].slice(0, 3)) {
    if (cause.kind === STEPS_NO_CHANGE || screen.app) continue;
    if (await answersOnApp(screen, cause.step)) devOnly.push(devOnlyLine({ route: pageWords(screen), label: cause.label, appUrl: settings.appUrl.replace(/\/+$/, ""), base }));
  }
  runLap("running app check");
}

/* The frames shown again on purpose, each a copy of the picture its screen has now (`shownAgain`). */
for (const { screen, of } of shownAgain) {
  const fresh = shots.filter((shot) => shot.screenId === of.id).at(-1);
  const entry = fresh ?? shotOfPrevious.get(of.id);
  const failed = failures.some((line) => line.startsWith(`${of.id}:`));
  /* Its screen was not taken, for a cause its page stopped on: neither is it. */
  if (notTaken.has(of.id)) continue;
  if (!entry || failed || !existsSync(path.join(SHOTS, entry.file))) {
    failures.push(`${screen.id}: it shows ${of.id} again, which has no picture of this run to copy`);
    continue;
  }
  const stamp = stampOf(screen);
  /* Judged as this run judged what to capture (`changedSince`): a picture whose files differ only in local lines is the same
     picture, so the screen kept it, and the frame showing it again takes it too. */
  if (changedSince(screen, entry)) {
    failures.push(`${screen.id}: it shows ${of.id} again, whose picture is of another version of it (capture both again)`);
    continue;
  }
  const small = path.join(SHOTS, "small", entry.file);
  keepPicture(screen, { image: readFileSync(path.join(SHOTS, entry.file)), small: existsSync(small) ? readFileSync(small) : null, entry: { ...entry, screenId: screen.id, file: `${screen.id}.webp`, stamp } });
  adopted.add(screen.id);
}

/* The data states that show nothing of their own leave the canvas now (data-states.mjs): the ones whose page did not show their
   words, and the ones whose picture is their page's at rest or another data state's of that page. Each is said once, in the notes,
   and none is a failure; the explorer's output is written without them, so the canvas and the check no longer hold them. */
const droppedData = [];
if (DATA_STATES.size > 0 && !stopped.size) {
  const drops = [...dataMissed].map(([id, missed]) => ({ id, why: unprovedWhy(DATA_STATES.get(id).word, missed) }));
  const pictureOf = (id) => {
    const shot = shots.filter((one) => one.screenId === id).at(-1) ?? shotOfPrevious.get(id);
    const file = shot ? path.join(SHOTS, shot.file) : null;
    return file && existsSync(file) ? { id, bytes: readFileSync(file), scale: shot.scale ?? 1 } : null;
  };
  const pages = new Map();
  for (const screen of declared) {
    if (!DATA_STATES.has(screen.id) || dataMissed.has(screen.id) || notTaken.has(screen.id)) continue;
    const page = pageAtRest(screen, declared);
    const key = `${screen.route}|${JSON.stringify(screen.steps ?? [])}|${screen.device ?? "desktop"}`;
    if (!pages.has(key)) pages.set(key, [...(page ? [page.id] : [])]);
    pages.get(key).push(screen.id);
  }
  for (const ids of pages.values()) {
    const pictures = ids.map(pictureOf).filter(Boolean);
    if (pictures.length < 2) continue;
    const groups = await sameLookGroups({ context, pictures }).catch(() => []);
    drops.push(...sameLookDrops(groups, DATA_STATES, { order: declared.map((one) => one.id), screens: declared }).drops);
  }
  /* A data state that claims no words is proved by its picture alone: one that is its page at rest's up to rendering noise shows
     nothing new and is dropped with the same note. */
  const byPicture = declared.filter((screen) => DATA_STATES.has(screen.id) && claimsNothing(screen) && !dataMissed.has(screen.id) && !notTaken.has(screen.id) && !drops.some((one) => one.id === screen.id));
  const pairs = byPicture
    .map((screen) => ({ screen, page: pageAtRest(screen, declared) }))
    .map(({ screen, page }) => ({ id: screen.id, page, state: pictureOf(screen.id), rest: page ? pictureOf(page.id) : null }))
    .filter((one) => one.state && one.rest);
  const restLike = await restNoiseOnly({ context, pairs }).catch(() => new Set());
  for (const one of pairs) if (restLike.has(one.id)) drops.push({ id: one.id, why: sameLookWhy(DATA_STATES.get(one.id).word, one.page.id, true) });
  const proved = byPicture.filter((screen) => !drops.some((one) => one.id === screen.id) && pairs.some((one) => one.id === screen.id));
  if (proved.length > 0) console.log(`\n${proved.length} data state(s) the explorer made claim no words of their own and are proved by their picture, which differs from their page at rest: ${proved.map((one) => one.id).join(", ")}`);
  if (drops.length > 0) {
    const pageStampOf = stampReader(ROOT, await adapterFor(ROOT, { settings }).catch(() => null));
    droppedData.push(...dropDataStates({ canvasDir: CANVAS_DIR, slug: canvasSlug, drops, explored: EXPLORED, stampOf: pageStampOf }));
  }
  for (const { id } of droppedData) {
    const own = (line) => !line.startsWith(`${id}:`);
    for (const list of [failures, staleSteps, brokenImageFrames]) list.splice(0, list.length, ...list.filter(own));
    for (let at = shots.length - 1; at >= 0; at -= 1) if (shots[at].screenId === id) shots.splice(at, 1);
    /* A picture this run wrote goes now; one from an earlier run goes with the orphans (`pruneOrphans`). */
    for (const file of [path.join(SHOTS, `${id}.webp`), path.join(SHOTS, "small", `${id}.webp`)]) rmSync(file, { force: true });
    declaredIds.delete(id);
    deltaInputs.delete(id);
    rephotographed.delete(id);
    neverLoadedFrames.delete(id);
  }
  for (const one of droppedData) notes.push(droppedLine(one));
  if (droppedData.length > 0) console.log(`\n${droppedData.length} data state(s) the explorer made show nothing of their own and were dropped from the canvas (in the notes below)`);
}

/* What this run did to each frame against the manifest it started from (`new-frames.mjs`), read before the report so a renamed
   frame is compared with the picture it had under its old id. */
const lineage = classifyFrames({
  before: previous.shots ?? [],
  after: [...(previous.shots ?? []).filter((shot) => declaredIds.has(shot.screenId)), ...shots],
  successors: declaration.successors,
});
for (const { from, to } of lineage.renamed) {
  const input = deltaInputs.get(to);
  const old = shotOfPrevious.get(from);
  const oldFile = old ? path.join(SHOTS, old.file) : null;
  if (input && !input.before && oldFile && existsSync(oldFile)) {
    input.before = readFileSync(oldFile);
    if ((old.scale ?? 1) !== 1) input.beforeScale = old.scale;
  }
}

/* The visual change report (`visual-delta.mjs`), while the browser that decodes the pictures is open. It never fails a capture. */
let measured = [];
if (!process.argv.includes("--no-delta")) {
  try {
    const reviewNow = await readCommentFile(REVIEW);
    const here = applyMoves(reviewNow.comments, pinMoves, pinFrames, pinHashOf);
    /* Reshoot to confirm: only frames that could wait as changed are worth a second shot, and none before the reviewer's first
       visit, when nothing is queued at all (`nextWaiting`). */
    const worth = reviewNow.viewedAt
      ? confirmable({
          frames: lineage,
          before: previous.shots ?? [],
          after: [...(previous.shots ?? []).filter((shot) => declaredIds.has(shot.screenId)), ...shots],
          successors: declaration.successors,
          commented: new Set(here.filter((one) => !one.kind || one.kind === "note").map((one) => one.screenId)),
          foreign: new Set(declared.filter((screen) => screen.app && settings.apps?.[screen.app]).map((screen) => screen.id)),
        })
      : new Set();
    /* Each frame photographed once more, in the lanes, nothing written: `captureOne` with a map to fill. */
    const retake = async (ids) => {
      const takes = new Map();
      const left = ids.map((id) => declared.find((screen) => screen.id === id)).filter(Boolean);
      await Promise.all(
        Array.from({ length: Math.min(lanesNow, left.length) }, async () => {
          for (let screen = left.shift(); screen; screen = left.shift()) {
            if (!browser.isConnected()) return;
            await captureOne(screen, false, null, takes).catch(() => undefined);
          }
        }),
      );
      return takes;
    };
    measured = await reportVisualChange({
      context,
      inputs: deltaInputs,
      comments: here,
      outDir: argOf("delta-out") ?? path.join(CANVAS_DIR, "rounds", canvasSlug, "latest"),
      canvasSlug,
      flagPct: settings.flagPct ?? FLAG_PCT,
      /* A round's own folder: a retry of a round that failed compares with the pictures the round started from. */
      keepOriginals: process.argv.includes("--keep-originals"),
      confirm: (id) => worth.has(id),
      retake,
    });
  } catch (error) {
    console.log(`\nvisual change report skipped: ${String(error?.message ?? error).split("\n")[0]}`);
  }
  runLap("change report");
}

await closeBrowser(browser);
runLap("close");

/* The manifest is MERGED (a changed-only run keeps the rest) and PRUNED (a screen deleted from the declaration takes its
   picture and entry with it). One entry per screen, last write wins: the second pass pushes a fresh shot after the kept one. */
/* A frame renamed this run (`successors`): its old name, under which the review file and the earlier pictures still know it. */
const renamedFrom = new Map((lineage.renamed ?? []).map(({ from, to }) => [to, from]));
const orphans = pruneOrphans();
const byScreen = new Map();
for (const shot of [...(previous.shots ?? []).filter(keptShot), ...shots]) byScreen.set(shot.screenId, shot);
const final = withToday([...byScreen.values()]);
const bases = basesNow();
writeFileSync(
  manifestPath,
  `${JSON.stringify(
    {
      contract:
        "Captured by the canvas's capture.mjs. Every shot records the claims that were true in the page when it was taken, and `stable` means two consecutive captures came out identical, which is the proof it is a settled design and not a page mid-load. Recapture with `node <skill>/tool/capture.mjs`.",
      capturedAt: new Date().toISOString(),
      viewport,
      shots: final.sort((a, b) => a.screenId.localeCompare(b.screenId)),
      ...(bases ? { bases } : {}),
    },
    null,
    2,
  )}\n`,
  "utf8",
);

/* What the oracle's live pass owes a visit: the frames this run re-photographed whose Open was never proved or changed since
   (route, steps, network rules: `markRetaken`). A list that cannot be written costs the next oracle run a note, never this capture. */
try {
  if (rephotographed.size > 0) markRetaken(CANVAS_DIR, canvasSlug, declared.filter((screen) => rephotographed.has(screen.id)), declaration, { address: base, at: new Date().toISOString() });
} catch (error) {
  notes.push(`could not record the re-photographed frames for the oracle's live pass (${String(error?.message ?? error).split("\n")[0]}): run check-canvas.mjs with --live-all to open them`);
}

/* The review file as this run found it, before the run moves its waiting queue on: what the earlier pictures are kept against. */
let found = null;
try {
  found = await readCommentFile(REVIEW);
} catch {
  /* No review file: nothing waits and nothing is commented. */
}

/* The review file, beside the orphan prune its sweep belongs to. */
/* Identical to the picture it replaced: a frame compared with a retried round's original is judged against the replaced file. */
const sameAsReplaced = (id) => Boolean(deltaInputs.get(id)?.before?.equals(deltaInputs.get(id).after));
const identical = new Set(measured.filter((frame) => (frame.sinceFirstAttempt ? sameAsReplaced(frame.id) : frame.status === "identical")).map((frame) => frame.id));
/* Changed by less than the report's own flag: a small echo of a fix made elsewhere, not worth a place in Changed Screens. */
const slight = new Set(measured.filter((frame) => frame.status === "changed" && !frame.flag && typeof frame.changedPct === "number" && frame.changedPct < (settings.flagPct ?? FLAG_PCT)).map((frame) => frame.id));
console.log(`\n${sayFrames(lineage, identical)}`);
/* Where each changed picture changed (`changedAreas`): the pictures, not the shared files, tell several fixes from one shared change. */
const looks = new Map(measured.filter((frame) => frame.status === "changed" && Array.isArray(frame.areas)).map((frame) => [frame.id, frame.areas.map(({ look, x, y, w, h }) => ({ look, x, y, w, h }))]));
/* How much of each changed picture changed, which ties frames whose files cannot be traced. */
const deltas = new Map(measured.filter((frame) => frame.status === "changed" && typeof frame.changedPct === "number").map((frame) => [frame.id, frame.changedPct]));
const shared = await saveComments({ declaredIds, lineage, before: previous.shots ?? [], after: final, byScreen, rephotographed, identical, slight, looks, deltas });

/* The picture each changed frame replaced, kept for the canvas's hold to see before (`previous-pictures.mjs`), with the frames of a
   shared change this run marked once (`shared`). A failure costs only that action, never the capture. */
try {
  keepPrevious({
    canvasDir: CANVAS_DIR,
    slug: canvasSlug,
    inputs: deltaInputs,
    measured,
    was: shotOfPrevious,
    waiting: found?.waiting ?? {},
    comments: found?.comments ?? [],
    declared: declaredIds,
    renamed: renamedFrom,
    groups: new Map((shared ?? []).flatMap((group) => (group.members ?? []).map((id) => [id, group.example]))),
    viewedAt: found ? (found.viewedAt ?? null) : null,
    passed: readPassed(CANVAS_DIR, canvasSlug),
  });
} catch (error) {
  notes.push(`could not keep the earlier pictures for the canvas's hold to see before (${String(error?.message ?? error).split("\n")[0]})`);
}

for (const [signature, frames] of longLivedSkipped) {
  notes.push(
    `not waited for on ${frames.size} frame(s): ${signature.length > 90 ? `${signature.slice(0, 90)}...` : signature}, a request open longer than ` +
      `${LONG_LIVED_MS / 1000}s (a stream, a subscription or a long-poll${longLived.has(signature) ? ", still open when its page closed" : ""}); if it is a slow read instead, its frames may be taken before it answered`,
  );
}
/* Frame phases are summed over every frame, so with several lanes they add up to more than the run's own "frames" step. */
console.log(`\ntime: ${runPhases.join(", ")}`);
if (spent.size > 0)
  console.log(`time in frames, summed: ${[...spent].map(([name, ms]) => `${name} ${(ms / 1000).toFixed(1)}s`).join(", ")}`);
if (notes.length > 0) {
  console.log("\nnotes:");
  for (const note of notes) console.log(`  - ${note}`);
}
/* The network rules this run ran that matched no request on any of their pages; a canvas-wide rule counts as matched when a picture
   on record matched it, since a run of a few frames meets only the requests of their pages. */
{
  const recorded = new Map();
  for (const shot of final) for (const one of shot.network ?? []) recorded.set(`${one.scope}|${one.rule}`, (recorded.get(`${one.scope}|${one.rule}`) ?? 0) + (one.hits ?? 0));
  const unmatched = [...ruleHits.values()].filter((entry) => entry.hits === 0 && !(entry.scope === "canvas" && recorded.get(`canvas|${entry.kind} ${entry.op}`) > 0));
  if (unmatched.length > 0) {
    console.log(`\n${unmatched.length} network rule(s) matched no request in this run:`);
    for (const line of unmatchedRuleLines(unmatched.map((entry) => ({ ...entry, frames: [...entry.frames] })), { addresses: [...sentAddresses] })) console.log(`  - ${line}`);
  }
}
console.log(
  /* Distinct screens THIS run touched, not the size of the whole manifest: the ones photographed and the ones whose picture was
     adopted from the explorer or copied from the screen they repeat, which left the list to photograph. */
  `\n${new Set(shots.map((shot) => shot.screenId)).size} of ${screens.length + adopted.size} screens captured into design-canvas/shots/` +
    (adopted.size > 0 ? ` (${adopted.size} of them adopted or copied, not photographed again)` : "") +
    (orphans.length > 0
      ? `\n${orphans.length} no longer declared and removed: ${orphans.map((shot) => shot.screenId).join(", ")}`
      : ""),
);
/* A screen that only passes when it is captured alone is a fact about the screen. */
if (provedOnSecondPass.length > 0)
  console.log(
    `${provedOnSecondPass.length} needed a second pass alone: ${provedOnSecondPass.join(", ")}`,
  );
if (dismissed.size > 0)
  console.log(
    `dismissed from design-canvas/dismiss.json: ${[...dismissed].map(([name, count]) => `"${name}" x${count}`).join(", ")}`,
  );
/* The causes the run stopped pages on (`capture-breaker.mjs`): their frames are said in one line each, last, instead of one line a frame. */
const causes = breaker.tripped();
const causeFrames = new Set(causes.flatMap((cause) => [...cause.failed.keys()]));
const ownSteps = staleSteps.filter((line) => !causeFrames.has(line.split(":")[0]));
/** The end of a run that stopped a page on one cause: the cause, the diagnosis when there is one, and ONE_CAUSE_EXIT. */
const endOnCause = () => {
  if (causes.length === 0) return;
  console.log("");
  for (const cause of causes) console.log(causeLine(cause, { route: pageWords(trippedOn.get(cause)), relative: (file) => path.relative(ROOT, file) }));
  for (const line of devOnly) console.log(line);
  process.exit(ONE_CAUSE_EXIT);
};
/* Stale steps and broken images are listed apart from the problems (`  !`). A step is retried once, alone, only when the frame's
   declaration is as it was when its steps last passed; otherwise a retry would wait out the same timeouts, as it would load the
   same dead address for a broken image. */
if (ownSteps.length > 0) {
  console.log(
    `\n${ownSteps.length} frame(s) whose steps could not be done (the declaration no longer describes the page, or the server was too slow to show the control; a new frame on a dev server, or one whose declaration was unchanged, failed a second pass alone too; capture the frame alone with --only <id> to tell which):`,
  );
  for (const line of ownSteps) console.log(`  ! ${line}`);
}
/* The images the app itself shows broken, once per host: photographed as the app shows them, never a failure. */
for (const [host, one] of appBrokenHosts) {
  const listed = (set, cap) => `${[...set].sort().slice(0, cap).join(", ")}${set.size > cap ? `, and ${set.size - cap} more` : ""}`;
  console.log(`\nnote: the app shows ${one.urls.size} image(s) from ${host} broken (${listed(one.urls, 3)}): its host answered with ${one.detail}, so ${one.frames.size} frame(s) are photographed as the app shows them, and nothing fails for it (${listed(one.frames, 5)})`);
}
if (brokenImageFrames.length > 0) {
  console.log(`\n${brokenImageFrames.length} frame(s) with a broken image, not run again (an image the browser finished loading with nothing in it):`);
  for (const line of brokenImageFrames) console.log(`  ! ${line}`);
}
/* What this run leaves owed (capture-gates.mjs): the frames that failed. */
{
  /* A frame left out for its page's cause was never taken: not captured, and not failed, so it stays as it was on record. */
  const capturedIds = [...adopted, ...screens.map((screen) => screen.id).filter((id) => !stopped.has(id) && !notTaken.has(id)), ...droppedData.map((one) => one.id)];
  /* A broken image is owed only where it cost the picture (the previous one kept). A picture written with the app's own broken image
     (a third-party icon that never loads) is reported above, never owed: it would block every whole capture until the app changed. */
  const refusedForImages = brokenImageFrames.filter((line) => line.includes("so the previous picture was kept"));
  const failedIds = [...new Set([...failures, ...staleSteps, ...refusedForImages].map((line) => line.split(":")[0]))].filter((id) => capturedIds.includes(id));
  /* Each failed frame's first reason, as its line says it, for the record and the line that names the failed frames. */
  const why = {};
  for (const line of [...failures, ...staleSteps, ...refusedForImages]) {
    const at = line.indexOf(":");
    const id = line.slice(0, at);
    if (at > 0 && failedIds.includes(id) && !why[id]) why[id] = line.slice(at + 1).trim().split("\n")[0];
  }
  recordRun(CANVAS_DIR, canvasSlug, { captured: capturedIds, failed: failedIds, why });
}
if (stopped.size > 0)
  console.log(
    `\n${stopped.size} frame(s) not taken, because the run was stopped (${serverGone ? "its app's server stopped" : "its browser closed"}) before they were: ${[...stopped].join(", ")}. ` +
      `They are not recorded as failed and their pictures are as they were; capture them again`,
  );
if (failures.length > 0) {
  console.log(`\n${failures.length} PROBLEM(S):`);
  for (const failure of failures) console.log(`  - ${failure}`);
  /* A forbidden text on a frame is an overlay covering the picture: the remedy is named once, under the failures. */
  const forbidHits = new Set(
    failures.filter((failure) => failure.includes("text this canvas forbids")).map((failure) => failure.split(":")[0]),
  ).size;
  if (forbidHits > 0)
    console.log(`\n${forbidRemedy({ appUrl: base, storageState, hits: forbidHits })}`);
  /* The frames whose page never loaded, last, with the command that takes exactly them again. */
  if (neverLoadedFrames.size > 0) {
    const ids = [...neverLoadedFrames.keys()].join(",");
    console.log(
      `\n${neverLoadedFrames.size} frame(s) never finished loading and were not written: ${[...neverLoadedFrames.keys()].join(", ")}. ` +
        `Once the app shows them loaded, take exactly these again: ${toolCommand("capture.mjs")} --canvas ${canvasSlug} --only ${ids}`,
    );
  }
  endOnCause();
  process.exit(1);
}
if (ownSteps.length > 0) {
  console.log(`\n${ownSteps.length} frame(s) were not captured: their steps could not be done (listed above)`);
  endOnCause();
  process.exit(1);
}
if (brokenImageFrames.length > 0) {
  console.log(`\n${brokenImageFrames.length} frame(s) have a broken image in them (listed above)`);
  endOnCause();
  process.exit(1);
}
endOnCause();
if (stopped.size > 0) process.exit(1);
console.log("every capture proved its claims and came out identical twice");
/* What comes after a capture, said last because most readers see only the tail. `round.mjs` passes --no-next and says its own. */
if (!process.argv.includes("--no-next")) {
  /* What each option photographed now no longer shows of today's screen, for the hand-over. */
  const removed = removedLines(removedControls({ explorations: declaration.explorations, shots: final, ids: rephotographed }));
  if (removed.length > 0) console.log(`\n${removed.join("\n")}\nnext: include this list in the hand-over, per option, so nothing the original screen does goes missing unseen`);
}
} finally {
  await closeBrowser(browser);
}
/* The capture is finished once its last line is out: a handle a library leaves open must not keep the process, and the round
   waiting on it, alive. Everything written is flushed first. */
await Promise.all([process.stdout, process.stderr].map((stream) => new Promise((done) => stream.write("", done))));
process.exit(process.exitCode ?? 0);
