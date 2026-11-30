#!/usr/bin/env node
/**
 * design-canvas — the whole product on a canvas, in one command.
 *
 *   node <skill>/tool/snap.mjs                         the product: every page the app lets a person reach, one canvas each
 *   node <skill>/tool/snap.mjs --routes /signup,/settings     one part of it, named by its pages, still one canvas per page
 *   node <skill>/tool/snap.mjs --canvas signup --routes /signup     one page, on the canvas named signup
 *   node <skill>/tool/snap.mjs --together --canvas signup --routes /signup,/settings     several pages on one canvas, when asked
 *   node <skill>/tool/snap.mjs --redesign              a canvas made for redesigning existing screens: the canvas it declares
 *                                                       says redesign: true, so every frame names its original from the start
 *   node <skill>/tool/snap.mjs --reuse --port 3100     a server that is already serving, nothing built: the dev server for a page that works
 *                                                       only there ("captureFrom": "dev" in settings.json does the same on every run); on a
 *                                                       dev server the explorer and the capture open 4 pages at a time, not 8. The first
 *                                                       line says which server and why. A port other than the one in settings `appUrl`,
 *                                                       where every Open button lands, is refused before anything is done
 *   node <skill>/tool/snap.mjs --canvas camera --routes /camera --start '[{"click":"Open drawer"}]' --ready 'css=.shutter'
 *                                                       the explorer's narrowing flags, passed through (`EXPLORER_FLAGS`: --start, --ready,
 *                                                       --skip, --anchor, --depth, --presses, --per-page, --load-seconds) and kept with the
 *                                                       canvas as its scope (`scope` in generated/<slug>.json): every later run of that
 *                                                       canvas that names no flags explores within it again and says so (`scopeFor`)
 *   node <skill>/tool/snap.mjs --canvas camera --whole-page     the canvas's saved pages explored whole, without its narrowing flags
 *   node <skill>/tool/snap.mjs --all                   everything again, not only what changed since the last run
 *   node <skill>/tool/snap.mjs --canvas <slug> --remove-canvas     a canvas left with no screens (every explorer frame removed on
 *                                                       the reviewer's word), its notes approved: set aside under rounds/
 *   node <skill>/tool/snap.mjs --phone [402x874]       every page on the phone too (a canvas that declares devices.phone gets it unasked)
 *   node <skill>/tool/snap.mjs --tablet [1024x768]     every page on the tablet too (a canvas that declares devices.tablet gets it
 *                                                       unasked); `--no-tablet`, `--no-phone` leave a device out
 *   node <skill>/tool/snap.mjs --explore <slug>        an exploration round, from its question map (explore-round.mjs); with
 *     --drain <ids> --shown-on <id>:<frame>,...         the comments it worked are marked done after the capture, before the check
 *   node <skill>/tool/snap.mjs --system-scope canvas|all   the Design System too, only when the reviewer asked for it: from this
 *                                                       canvas's screens (--canvas) or every canvas's, the scope kept
 *
 * Before anything: every blocker the run can know, together in its first seconds (`startChecks` in snap-preflight.mjs), then the
 * line naming the server it photographs, and a line for a canvas whose last run was stopped before its verdict (`interruptedRuns`).
 * Everything mechanical, in order, with nobody choosing anything:
 *   1. install      the canvas's files in the project (`check-install`, and `install-canvas` when it fails)
 *   2. declare      one canvas per page in the screen list, each reading its page of the explorer's output, once
 *                   (`project/canvases/<slug>.ts`, named after the page, `page-canvases.mjs`); with `--together`, the one
 *                   canvas `<slug>` for every page explored
 *   3. system       only with `--system-scope` (`systemWork`): the estimate of both scopes, then the Design System tab's sets
 *                   from what the captured screens draw (`system-generate.mjs --estimate`, then `--scope`), taken into the
 *                   project's system file once. Without it nothing of the Design System is written, photographed or checked,
 *                   and one the project already has stays as it was last photographed
 *   4. build        the adapter's prepare first (`runPlan`, `prepareApp`), then the app as a production build on its own port
 *                   (`production-app.mjs`), the dev server left alone; with `--reuse`, the server already on `--port`, nothing built
 *                   (`serverChoice`, whose line the run starts with). Only a Next app is built with next: another stack uses its own
 *                   build and serve commands, or, with no server of its own, the reviewer's running app; a phone app with its
 *                   adapter is not built for a browser at all. A phone app whose adapter the skill lacks is refused before step 1
 *   5. explore      every page and state, with its loading, empty and failed data (`explore.mjs`; `explore-device.mjs` on a device)
 *   6. capture      every frame, and, when asked, every Design System cell (`capture.mjs`, or `capture-device.mjs` on a device;
 *                   `system-capture.mjs`, only where the platform's adapter offers a Design System); while the Design
 *                   System is new, every frame, so each records the parts it draws for the Cleanup tab (`components.mjs audit`).
 *                   Canvases are captured and checked several at a time (`CANVASES_AT_ONCE`, one on a device), each canvas's check
 *                   right after its own capture
 *   7. check        the automatic check (`check-canvas.mjs`), Open on every frame proved where the canvas's Open button lands:
 *                   the reviewer's own app (settings `appUrl`), which must be running; and, when asked, the Design System canvas
 *                   once its pictures are finished (`--canvas design-system`). Each canvas's outcome is kept in `generated/<slug>.snap.json`
 *                   (`recordSnapRun`): a later check fails a canvas whose last run ended NOT READY or never finished
 *   8. serve        the canvas, and the one link to hand over (the canvas list when the project holds several canvases)
 * A capture that stops on one cause (`ONE_CAUSE_EXIT`, capture-breaker.mjs) skips its canvas's check: the cause, and the line saying
 * when the page works only in development, are said and recorded as the canvas's NOT READY reason.
 * The line before last counts the canvases' frames, declared by hand and added by exploring, beside their last run's (`framesLine`).
 * The last line is the verdict: `READY FOR REVIEW`, or `NOT READY`, each with the check's own verdict.
 * Then one short list of what needs judgment, which is the agent's part and nothing else: frames that do not prove their words,
 * parts that do not render alone, pages it could not open. A step that fails stops the run with its own line; nothing is dropped silently.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { photographRoute } from "./code-system.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { unreachable } from "./app-reachable.mjs";
import { spawnCollected } from "./browser-lifecycle.mjs";
import { ONE_CAUSE_EXIT, oneCauseOf } from "./capture-breaker.mjs";
import { snapRunFile } from "./check-canvas.mjs";
import { declarationFor, loadDeclarations, slugsOf } from "./declarations.mjs";
import { serverMode } from "./dev-server.mjs";
import { DEVICE_VIEWPORTS, deviceFlag, OTHER_DEVICES } from "./explore-pages.mjs";
import { emptyCanvasLines, explorerRemovals, removeEmptyCanvas, writeExplored } from "./explorer-removals.mjs";
import { pageCanvases } from "./page-canvases.mjs";
import { prepareProject } from "./prepare.mjs";
import { productionApp, webStackOf } from "./production-app.mjs";
import { buildOptions, captureServer, loadSettings, readSettingsSafe } from "./project-settings.mjs";
import { desktopViewport } from "./page-engine.mjs";
import { nativeApp, projectFrom, TOOL_DIR } from "./project-root.mjs";
import { recordTiming, specimenOf, systemLater, takeGenerated } from "./system-generate.mjs";
import { declaresSets } from "../scripts/in-project.mjs";
import { photographedFrames, recordSnapTimes, snapMeasures, waiterLines } from "./round-prints.mjs";
import { gatesFor, owedFirst, readRun } from "./capture-gates.mjs";
import { project, screensFor } from "./dump-screens.mjs";
import { openProofFor } from "./live-pass.mjs";
import { driverNameOf } from "./drivers/index.mjs";
import { declStamp, fileStamp, staleFrames } from "./recapture.mjs";
import { reportRun } from "./agent-status.mjs";
import { passRound, reportRunProgress, settleBeforeRun } from "./passed-state.mjs";
import { rememberUnopened } from "./unopened-pages.mjs";

/* ------------------------------------------------------------------ the verdict, without a run */

/** A canvas slug: lowercase letters, digits and single dashes (a double dash separates a canvas from its view in a share page's name). */
export const canvasSlugOk = (slug) => /^[a-z0-9][a-z0-9-]*$/.test(slug) && !slug.includes("--");

/**
 * The explorer's device flags from snap's own: `--tablet` and `--phone`, each with a size the explorer reads (`deviceFlag` in
 * explore-pages.mjs: 3 or 4 digits a side), or `--no-tablet` and `--no-phone`. Returns `{ flags }`, or `{ error }` for a size
 * the explorer would not read, which would otherwise reach it as a stray argument.
 */
export function deviceArgs(argv) {
  const flags = [];
  for (const device of OTHER_DEVICES) {
    if (argv.includes(`--${device}`)) {
      const next = argv[argv.indexOf(`--${device}`) + 1] ?? "";
      const size = deviceFlag(argv, device);
      if (typeof size !== "object" && /^\d+x\d+$/.test(next))
        return { error: `--${device} ${next} is not a size the explorer reads: width x height, 3 or 4 digits each (--${device} ${DEVICE_VIEWPORTS[device].w}x${DEVICE_VIEWPORTS[device].h})` };
      flags.push(`--${device}`, ...(typeof size === "object" ? [next] : []));
    } else if (argv.includes(`--no-${device}`)) flags.push(`--no-${device}`);
  }
  return { flags };
}

/**
 * The explorer's narrowing flags snap passes through, the one list of them: `--start` (the presses that open the part to
 * explore, steps as JSON), `--ready` (what shows a slow page has loaded), `--skip` (controls never pressed), `--anchor` (what shows
 * the opened part is still open), and the caps `--depth`, `--presses`, `--per-page`, `--load-seconds`. Each is read by explore.mjs;
 * `device` says whether explore-device.mjs reads it too. explore.mjs keeps the same list as its `SCOPE_FLAGS`.
 */
export const EXPLORER_FLAGS = [
  { name: "start", kind: "steps", device: true },
  { name: "ready", kind: "text", device: true },
  { name: "skip", kind: "text", device: true },
  { name: "anchor", kind: "text", device: false },
  { name: "depth", kind: "number", device: true },
  { name: "presses", kind: "number", device: true },
  { name: "per-page", kind: "number", device: true },
  { name: "load-seconds", kind: "number", device: false },
];

/**
 * The explorer's narrowing flags from snap's own (`EXPLORER_FLAGS`, in its order), each with its value: `{ flags }`, or `{ error }`
 * for a value the explorer would drop without a word (a number that is not one) or refuse once the build is done (steps that are
 * not a JSON list), and for a flag the device explorer does not read (`device`).
 */
export function explorerFlags(argv, { device = false } = {}) {
  const flags = [];
  for (const { name, kind, device: onDevice } of EXPLORER_FLAGS) {
    const at = argv.indexOf(`--${name}`);
    if (at === -1) continue;
    if (device && !onDevice) return { error: `--${name} is not read on a device: the device explorer ${name === "load-seconds" ? "has no load time to set" : "does not take it"}; leave it out` };
    const value = argv[at + 1];
    if (value === undefined || value.startsWith("--")) return { error: `--${name} needs a value` };
    if (kind === "number" && !(Number.isFinite(Number(value)) && Number(value) > 0)) return { error: `--${name} takes a number above 0, not "${value}"` };
    if (kind === "steps") {
      let steps = null;
      try {
        steps = JSON.parse(value);
      } catch {
        /* Said below. */
      }
      if (!Array.isArray(steps)) return { error: `--${name} takes the steps as a JSON list, like '[{"click": "Edit Image"}]'` };
    }
    flags.push(`--${name}`, value);
  }
  return { flags };
}

/** A `--routes` value as a set of pages, so the same pages named in another order are the same. */
const samePages = (a, b) => {
  const pages = (value) => [...new Set(String(value ?? "").split(",").map((one) => one.trim()).filter(Boolean))].sort().join(",");
  return pages(a) === pages(b);
};

/**
 * The explorer flags a later run takes from the last run of its canvases (`slugs`), kept in each canvas's run record beside its
 * route (`recordSnapRun`): `{ flags, line }`. Taken only when this run names the same pages (`routes`, compared with the routes
 * that run was given and with the canvas's own route): presses that open a part of one page mean nothing on another. A record
 * whose flags are not taken is said in `line`, so none is lost without a word; a record with none gives `{ flags: [], line: null }`.
 */
export function rememberedExplorer({ canvasDir, slugs, routes = null }) {
  const records = [];
  for (const slug of slugs) {
    try {
      const run = JSON.parse(readFileSync(snapRunFile(canvasDir, slug), "utf8"));
      if (Array.isArray(run?.explorer?.flags) && run.explorer.flags.length > 0) records.push({ slug, run });
    } catch {
      /* Never run, or a record from before the explorer flags were kept. */
    }
  }
  if (records.length === 0) return { flags: [], line: null };
  const same = records
    .filter(({ run }) => samePages(run.explorer.routes, routes) || (routes && samePages(run.route, routes)))
    .sort((a, b) => String(b.run.at ?? "").localeCompare(String(a.run.at ?? "")));
  if (same.length > 0) {
    const { slug, run } = same[0];
    return {
      flags: run.explorer.flags,
      line: `the explorer flags the last run of ${slug} was given are used again: ${run.explorer.flags.join(" ")} (give any explorer flag to replace them all; --start '[]' explores from the page itself)`,
    };
  }
  const { slug, run } = records[0];
  return {
    flags: [],
    line: `${slug} was last explored with ${run.explorer.flags.join(" ")} (for --routes ${run.explorer.routes ?? "every page"}); this run explores other pages, so they are not used: give them again to keep them`,
  };
}

/* ------------------------------------------------------------------ the scope a canvas is explored within */

/** The flag that explores the whole of a canvas's pages again, without the narrowing flags its saved scope holds. */
export const WHOLE_PAGE = "whole-page";

/** One argument as a person would type it again: quoted when the shell would split or read it. */
const typed = (arg) => (/^[\w./:=,@%+-]+$/.test(arg) ? arg : `'${String(arg).replace(/'/g, `'\\''`)}'`);

/** A scope as the flags that give it, in one line. */
export const scopeWords = ({ routes = null, flags = [] }) => [...(routes ? ["--routes", routes] : []), ...flags].map(typed).join(" ");

/**
 * The scope a canvas was last explored within, kept in its explorer output (`generated/<slug>.json`, `scope`): `{ routes, flags }`,
 * `routes` the `--routes` value or null, `flags` the narrowing flags with their values (`EXPLORER_FLAGS`). explore.mjs writes it on
 * every run and snap writes each canvas's own after splitting the pages, so it is project data beside the frames it explains.
 * Null for a canvas explored before scopes were kept, or one with no output yet.
 */
export function savedScope(canvasDir, slug) {
  try {
    const scope = JSON.parse(readFileSync(path.join(canvasDir, "generated", `${slug}.json`), "utf8"))?.scope;
    if (!scope || typeof scope !== "object") return null;
    return { routes: typeof scope.routes === "string" && scope.routes ? scope.routes : null, flags: Array.isArray(scope.flags) ? scope.flags.map(String) : [] };
  } catch {
    return null;
  }
}

/** Write a canvas's scope into its explorer output, the file the canvas reads its explored frames from. */
export function keepScope(canvasDir, slug, scope) {
  const file = path.join(canvasDir, "generated", `${slug}.json`);
  try {
    const explored = JSON.parse(readFileSync(file, "utf8"));
    explored.scope = { routes: scope.routes ?? null, flags: [...(scope.flags ?? [])] };
    writeFileSync(file, `${JSON.stringify(explored, null, 2)}\n`);
    return true;
  } catch {
    return false;
  }
}

/**
 * The scope this run explores a named canvas within, and the line that says it: `{ routes, flags, line }`. A canvas with a saved
 * scope (`savedScope`) is explored within it again whenever the run names none; it is printed on every run, so a narrowing that no
 * longer fits is seen. Widening is always asked for: explorer flags given replace the saved ones (on the saved pages unless
 * `--routes` names others), other pages named replace the scope, and `--whole-page` keeps the pages and drops the flags. Whatever
 * this run explores within is what its output keeps from then on. Without a saved scope, the run's own flags and pages, and no line.
 */
export function scopeFor({ slug, saved = null, flags = [], routes = null, wholePage = false }) {
  const narrowing = saved && (saved.routes || saved.flags.length > 0);
  if (!narrowing) return { routes, flags, line: wholePage ? `--${WHOLE_PAGE}: ${slug} has no saved scope to widen, so it is explored as this run names it` : null };
  const was = scopeWords(saved);
  if (flags.length > 0) {
    const next = { routes: routes ?? saved.routes, flags };
    const same = samePages(next.routes, saved.routes) && scopeWords({ flags }) === scopeWords({ flags: saved.flags });
    return same
      ? { ...next, line: `${slug} is explored within its saved scope: ${was}` }
      : { ...next, line: `${slug} was explored within ${was}; this run's explorer flags replace that, and ${scopeWords(next)} is its saved scope from now on` };
  }
  if (routes && !samePages(routes, saved.routes))
    return {
      routes,
      flags: [],
      line: `${slug} was explored within ${was}; this run names other pages, so it explores --routes ${routes} with no narrowing flags, and that is its saved scope from now on`,
    };
  const pages = routes ?? saved.routes;
  if (wholePage)
    return {
      routes: pages,
      flags: [],
      line: saved.flags.length > 0
        ? `--${WHOLE_PAGE}: ${slug} was explored within ${was}; this run explores the whole of ${pages ?? "every page"} without its narrowing flags, and that is its saved scope from now on`
        : `--${WHOLE_PAGE}: ${slug} is already explored on the whole of ${pages ?? "every page"}, its saved scope (${was})`,
    };
  return {
    routes: pages,
    flags: saved.flags,
    line: `${slug} is explored within its saved scope: ${was} (explorer flags or --routes replace it; --${WHOLE_PAGE} explores the whole page)`,
  };
}

/* ------------------------------------------------------------------ a run that never ended, and the frames a canvas holds */

/** Whether a process still runs (a signal 0 sent to it). */
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
};

/**
 * One line for each canvas whose last snap run was stopped before it wrote its verdict: its record still says the run is deciding
 * (`ready: null`) and that run's process is gone. Such a canvas fails its check until a run ends; this run starts it again.
 */
/**
 * Whether this run is only the Design System the reviewer asked for again (`--system-scope`), with nothing about the pages to
 * redo: it already exists (a first one re-photographs every frame so each records the parts it draws), no page, canvas, route,
 * device or `--all` is named, and every canvas's last run reached its verdict (one that was stopped is run again). A canvas whose
 * verdict was NOT READY stays so until its own run: the Design System does not need it. Then no page is explored, captured or
 * checked again: the Design System is written, photographed and checked, and that is the run.
 */
export function systemOnly({ canvasDir, slugs, asked, firstSystem, capturesFirst = false, all = false, named = null, routes = null, together = false, device = false }) {
  if (!asked || firstSystem || capturesFirst || all || named || routes || together || device || slugs.length === 0) return false;
  return slugs.every((slug) => {
    try {
      const ready = JSON.parse(readFileSync(snapRunFile(canvasDir, slug), "utf8"))?.ready;
      return ready === true || ready === false;
    } catch {
      return false;
    }
  });
}

/**
 * An iPhone app's Design System frames that do not say where today's wrapped parts sit (ios/part-lines.mjs): each canvas of the
 * scope with the screens photographed before the parts were wrapped as they are now (`marked`, the hash each picture records),
 * `[{ slug, frames }]`; with `declared` (slug to the ids its declaration holds), only declared frames. A run photographs those again before the sets are written from them; every other frame is left as it is.
 */
export function unplacedFrames(canvasDir, slugs, hash, { declared = null } = {}) {
  if (!hash) return [];
  const out = [];
  for (const slug of slugs) {
    let manifest;
    try {
      manifest = JSON.parse(readFileSync(path.join(canvasDir, "shots", slug, "manifest.json"), "utf8"));
    } catch {
      continue;
    }
    const shots = Array.isArray(manifest.shots) ? manifest.shots : Object.values(manifest.shots ?? {});
    /* Only frames the canvas still declares can be taken again: a leftover picture is never asked for. */
    const own = declared?.get(slug) ?? null;
    const frames = shots.filter((one) => one?.screenId && one.marked !== hash && (!own || own.has(one.screenId))).map((one) => one.screenId);
    if (frames.length > 0) out.push({ slug, frames });
  }
  return out;
}

export function interruptedRuns({ canvasDir, slugs, isAlive = alive }) {
  const lines = [];
  for (const slug of slugs) {
    let run;
    try {
      run = JSON.parse(readFileSync(snapRunFile(canvasDir, slug), "utf8"));
    } catch {
      continue;
    }
    if (run?.ready !== null || (run.pid != null && isAlive(run.pid))) continue;
    lines.push(`the last snap run of ${slug}${run.at ? ` (started ${run.at})` : ""} was interrupted before it ended, so the canvas was never checked: this run starts it again and checks it`);
  }
  return lines;
}

/**
 * How many frames each canvas holds, by where they came from: `Map(slug -> { hand, explored })`. `explored` is what the explorer
 * added (its output, `generated/<slug>.json`), `hand` the canvas's other frames as its declaration has them (`loaded`, the
 * declarations as `loadDeclarations` read them; null when they could not be read leaves `hand` null).
 */
export function frameCounts({ canvasDir, slugs, loaded = null }) {
  const counts = new Map();
  for (const slug of slugs) {
    let ids = [];
    try {
      const explored = JSON.parse(readFileSync(path.join(canvasDir, "generated", `${slug}.json`), "utf8"));
      ids = (explored?.flows ?? []).flatMap((flow) => (flow?.screens ?? []).map((one) => one?.id)).filter((id) => typeof id === "string");
    } catch {
      /* Nothing explored for it. */
    }
    const reached = new Set(ids);
    let hand = null;
    if (loaded) {
      const picked = declarationFor(loaded, loaded.registry ? slug : undefined);
      if (!picked.error)
        try {
          hand = project(picked.declaration).screens.filter((one) => !reached.has(one.id)).length;
        } catch {
          hand = null;
        }
    }
    counts.set(slug, { hand, explored: reached.size });
  }
  return counts;
}

/** The counts the canvases' last runs recorded (`frames` in each run record): `Map(slug -> { hand, explored })`, none without one. */
export function recordedCounts(canvasDir, slugs) {
  const counts = new Map();
  for (const slug of slugs) {
    try {
      const frames = JSON.parse(readFileSync(snapRunFile(canvasDir, slug), "utf8"))?.frames;
      if (frames && Number.isInteger(frames.explored)) counts.set(slug, { hand: Number.isInteger(frames.hand) ? frames.hand : null, explored: frames.explored });
    } catch {
      /* Never run, or a record from before the counts were kept. */
    }
  }
  return counts;
}

/**
 * The run's closing count, one line: how many frames are declared by hand and how many the explorer added, on the run's canvases
 * together, beside the same counts from their last runs, so a canvas that grew or shrank by exploring shows it.
 */
export function framesLine({ counts, last }) {
  const slugs = [...counts.keys()];
  if (slugs.length === 0) return null;
  const sum = (map, key) => slugs.reduce((total, slug) => (map.get(slug)?.[key] == null ? total : total + map.get(slug)[key]), 0);
  const unknown = slugs.some((slug) => counts.get(slug).hand === null);
  const hand = unknown ? "an unknown number" : String(sum(counts, "hand"));
  const where = slugs.length === 1 ? `${slugs[0]} has` : `the ${slugs.length} canvases have`;
  const before = slugs.filter((slug) => last.has(slug));
  const lastHand = before.some((slug) => last.get(slug).hand === null) ? "?" : String(before.reduce((total, slug) => total + last.get(slug).hand, 0));
  const then =
    before.length === 0
      ? "no earlier run on record"
      : `last run: ${lastHand} by hand and ${before.reduce((total, slug) => total + last.get(slug).explored, 0)} by exploring${before.length < slugs.length ? `, for ${before.length} of them` : ""}`;
  return `frames: ${where} ${hand} declared by hand and ${sum(counts, "explored")} added by exploring (${then})`;
}

/* ------------------------------------------------------------------ which server is photographed */

/** Why a run reuses the dev server when the settings ask for it (`captureServer` in project-settings.mjs). */
export const CAPTURE_FROM_DEV = `"captureFrom": "dev" in design-canvas/settings.json says so`;

/** Pages and frames at once against a production build: it carries them. */
export const BUILD_LANES = 8;
/**
 * Pages and frames at once against a dev server, which compiles each route on its first visit and is often the reviewer's own,
 * in use while the run goes: the number snap's check already opens the reviewer's dev server with (`checkLanes` below).
 */
export const DEV_SERVER_LANES = 4;

/**
 * How many canvases snap captures and checks at once: each is a capture and then a check, both their own tool with their own
 * browser, and a page's canvas holds a few frames, so one canvas at a time leaves the lanes idle while each tool starts. Four,
 * beside the lanes each tool opens; one on a device, which shows one screen at a time.
 */
export const CANVASES_AT_ONCE = 4;

/**
 * Whether the Design System sets just written make the install owe the app something: the app's specimen page (or its page slot)
 * is installed once the project's system file declares a set (`declaresSets` in scripts/in-project.mjs), so only a project that
 * declared none before and declares some now needs the installer again. Sets that changed and were declared before need nothing new.
 */
export const installOwed = ({ before, after }) => !before && after;

/** The canvases a run captures and checks at once (`CANVASES_AT_ONCE`): one on a device, never more than there are canvases. */
export function canvasesAtOnce({ count, device = false }) {
  if (device) return 1;
  return Math.max(1, Math.min(CANVASES_AT_ONCE, count));
}

/** `work` on every item, at most `at` at once, started in the items' order; the answers in the items' order. */
export async function inTurns(items, at, work) {
  const answers = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      answers[index] = await work(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(at, items.length)) }, worker));
  return answers;
}

/**
 * Which server a run explores and photographs, and why, decided before anything is installed or built: `{ source, base, dev,
 * lanes, line }`. `source` is "build" (a production build this run makes on its own port), "reuse" (`--reuse`: whatever already
 * answers on `--port`, nothing built), "app" (a stack with no production server of its own: the reviewer's app at `appUrl`) or
 * "device" (the app on its device). `mode` is `serverMode`'s answer for `base` ("dev" drops the lanes to `DEV_SERVER_LANES`), asked
 * by the caller once `base` is known; `line` is the one line the run starts with, and `reason` what asked for a reused server
 * (`CAPTURE_FROM_DEV` when the settings' `captureFrom` did; "--reuse says so" when not given).
 */
export function serverChoice({ plan, reuse = false, port = null, appUrl = null, mode = null, reason = null }) {
  const portNumber = Number(port ?? 3055);
  const dev = mode === "dev";
  const lanes = dev ? DEV_SERVER_LANES : BUILD_LANES;
  const devClause = dev ? `; it is a dev server, so the explorer and the capture open ${DEV_SERVER_LANES} pages at a time, not ${BUILD_LANES}` : "";
  if (plan?.kind === "device" && !plan.browserExplorer)
    return { source: "device", base: null, dev: false, lanes, line: "server: none: the app is photographed on its device, as design-canvas/settings.json names it" };
  if (reuse) {
    const base = `http://localhost:${portNumber}`;
    return { source: "reuse", base, dev, lanes, line: `server: the server already answering at ${base}, because ${reason ?? "--reuse says so"}: nothing is built${devClause}` };
  }
  if (!plan?.production) {
    const base = appUrl ? appUrl.replace(/\/+$/, "") : null;
    const where = base ?? `the address design-canvas/settings.json names ("appUrl")`;
    return { source: "app", base, dev, lanes, line: `server: the reviewer's app at ${where}, because this app's stack has no production server of its own: nothing is built${devClause}` };
  }
  return {
    source: "build",
    base: null,
    dev: false,
    lanes: BUILD_LANES,
    line:
      `server: a production build this run makes and serves on its own port (:${portNumber}, or the next free one above it), not the reviewer's app${appUrl ? ` at ${appUrl}` : ""}, which stays theirs; ` +
      `for a page that works only on the dev server (an env flag a build ignores), write "captureFrom": "dev" in design-canvas/settings.json, or run once with --reuse --port <the dev server's port>: nothing is built`,
  };
}

/**
 * Why a `--reuse` run is refused before it starts, in one line, or null: the server it would photograph is on another port than
 * the reviewer's app (settings `appUrl`), where every Open button lands, so its pictures and their Open buttons would show two
 * different servers. Null without `--reuse`, without an `appUrl` to compare, or on a device, which `--reuse` does not reach.
 */
export function reuseMismatch({ plan, reuse = false, port = null, appUrl = null }) {
  if (!reuse || !appUrl || (plan?.kind === "device" && !plan.browserExplorer)) return null;
  let app;
  try {
    app = new URL(appUrl);
  } catch {
    return null;
  }
  const appPort = Number(app.port || (app.protocol === "https:" ? 443 : 80));
  const portNumber = Number(port ?? 3055);
  if (portNumber === appPort) return null;
  return `--reuse would photograph http://localhost:${portNumber}, but every Open button lands on the reviewer's app at ${appUrl.replace(/\/+$/, "")} ("appUrl" in design-canvas/settings.json): run with --reuse --port ${appPort}, or, if the reviewer's app now runs on :${portNumber}, change "appUrl" to that address`;
}

/** Why no Open button can be proved, in one plain line, or null: the reviewer's app (settings `appUrl`) answers. */
export async function reviewerAppDown(appUrl) {
  if (!appUrl) return `design-canvas/settings.json names no "appUrl", the reviewer's running app every Open button lands in: write it, start the app, then run snap again`;
  const why = await unreachable(appUrl);
  return why ? `the reviewer's app at ${appUrl} is not running (${why}), and every Open button lands there: start it, then run snap again` : null;
}

/**
 * What of a Design System run (`system-capture.mjs`) needs judgment: a part that does not render alone, one it could not photograph
 * (its earlier pictures kept), a run that shot nothing, a refusal (of the review queue, or of the whole run), and an exit that is
 * not 0 (1: the run could not do its job; 2: it was refused before it started). A part left out is said, and is no failed run.
 */
export function systemJudgment({ status = 0, output = "" } = {}) {
  const judged = [];
  for (const line of String(output ?? "").split("\n").map((one) => one.trim())) {
    if (/does not render alone|draws nothing alone|nothing matched/.test(line)) judged.push(`a part that does not render alone: ${line}`);
    else if (/not photographed \(/.test(line)) judged.push(`a Design System part that was not photographed: ${line}`);
    else if (/nothing was shot/.test(line)) judged.push(`the Design System was not photographed: ${line} (its lines are above)`);
    else if (/\bREFUSED\b/.test(line)) judged.push(`the Design System: ${line}`);
  }
  if (status === 2) judged.push("the Design System run was refused before it started (exit 2): run system-capture.mjs and read its lines");
  else if (status !== 0) judged.push(`the Design System run could not do its whole job (exit ${status}): run system-capture.mjs and read its lines`);
  return judged;
}

/**
 * The canvases a first Cleanup audit cannot read whole: every canvas with pictures other than `covered` (the ones this run
 * captured with the Design System in place) whose frames include some that record no parts, because they were photographed
 * before the Design System existed or while its parts index could not be read (capture.mjs then writes none). Returns
 * `[{ slug, frames }]`, `frames` the count of such frames.
 */
export function partsMissing(canvasDir, covered) {
  const dir = path.join(canvasDir, "shots");
  const out = [];
  for (const slug of existsSync(dir) ? readdirSync(dir).sort() : []) {
    if (slug.startsWith("_") || slug === "design-system" || covered.includes(slug)) continue;
    let manifest;
    try {
      manifest = JSON.parse(readFileSync(path.join(dir, slug, "manifest.json"), "utf8"));
    } catch {
      continue;
    }
    const shots = Array.isArray(manifest.shots) ? manifest.shots : Object.values(manifest.shots ?? {});
    const frames = shots.filter((shot) => shot && typeof shot === "object" && !("parts" in shot)).length;
    if (frames > 0) out.push({ slug, frames });
  }
  return out;
}

/**
 * How many frames of a plain app record less than its Design System is built from: no record of what they draw, or records made
 * before the capture said how each box is built (`shapes`, owners/dom.js), which tells a base class's variants, a bar's segments
 * and one class built two ways apart (`reshapePlain` in system-generate.mjs), or read with another stylesheet index than today's
 * (`known`, `knownOf` in drawn-parts.mjs: a part the index has now went unrecorded). Every canvas but the Design System's.
 */
export function plainRecordsStale(canvasDir, known = null) {
  const dir = path.join(canvasDir, "shots");
  let frames = 0;
  for (const slug of existsSync(dir) ? readdirSync(dir) : []) {
    if (slug.startsWith("_") || slug === "design-system") continue;
    let manifest;
    try {
      manifest = JSON.parse(readFileSync(path.join(dir, slug, "manifest.json"), "utf8"));
    } catch {
      continue;
    }
    const shots = Array.isArray(manifest.shots) ? manifest.shots : Object.values(manifest.shots ?? {});
    for (const shot of shots) {
      if (!shot || typeof shot !== "object") continue;
      const records = Object.values(shot.drew ?? {});
      if (records.length === 0 || !records.some((one) => one && one.shapes) || (known && shot.known !== known)) frames += 1;
    }
  }
  return frames;
}

/** Which classes a capture of this plain app would know as parts today (`knownOf`), or null when its index cannot be read. */
export async function todaysKnown(root, canvasDir) {
  try {
    const [{ loadIndex }, { drawnPartNames, knownOf }] = await Promise.all([import("./components.mjs"), import("./drawn-parts.mjs")]);
    return knownOf(drawnPartNames(await loadIndex({ root, canvasDir, settings: loadSettings(canvasDir, "snap") }), null));
  } catch {
    return null;
  }
}

/** The judgment line for `partsMissing`, or none. */
export function cleanupPartial(missing) {
  if (missing.length === 0) return [];
  const named = missing.map(({ slug, frames }) => `${slug} (${frames} frame(s))`).join(", ");
  return [
    `the Cleanup tab is partial: ${named} were photographed before the Design System existed, or while its parts index could not be read, so their frames record no parts; ` +
      `capture every frame of each (capture.mjs --canvas <slug> --all, or the exploration's next round with --all), then run components.mjs audit`,
  ];
}

/** A check's verdict in its output: its last `PASS` or `FAIL` line, whatever it printed after it. */
const verdictOf = (check) => check.output.split("\n").map((line) => line.trim()).findLast((line) => /^(PASS|FAIL)\b/.test(line)) ?? `exit ${check.status}`;

/** How long a device explorer waits for a background Design System run of an earlier snap (the Design System's own wait). */
export const LATER_WAIT_MS = 15 * 60_000;
/**
 * The device explorer's turn on the phone: after this run's Design System pictures (`systemRun`), and after a background
 * Design System run of an earlier snap (`laterRunning`), since each launches the same app on the same device and the explorer
 * would read their screens as the app's. Each wait is said in one line. Returns null once the phone is free, else the line
 * saying the background run is still going after `waitMs`.
 */
export async function deviceExplorerTurn({ systemRun, laterRunning = () => false, say = () => {}, sleep = (ms) => new Promise((done) => setTimeout(done, ms)), waitMs = LATER_WAIT_MS, gapMs = 2000 }) {
  const pending = Symbol("pending");
  if ((await Promise.race([systemRun, Promise.resolve(pending)])) === pending) {
    say("the explorer waits for the Design System's pictures to be in: they open the same app on the same device");
    await systemRun;
  }
  if (!laterRunning()) return null;
  say("the explorer waits for the background run of an earlier Design System to end (design-canvas/rounds/system-later.log): it opens the same app on the same device");
  for (let waited = 0; laterRunning() && waited < waitMs; waited += gapMs) await sleep(gapMs);
  return laterRunning()
    ? `the background run of an earlier Design System is still going after ${Math.round(waitMs / 60_000)} minutes, and the explorer would read its screens as the app's: run snap again once it ends (design-canvas/rounds/system-later.json)`
    : null;
}

/**
 * The reason for a run whose explorer photographed no screen of the app: each page it tried, with the explorer's own failure line
 * (`FAIL <route> ...: <why>`, `off <route> <why>`, `stop <route>: <why>`), the first three named.
 */
export function noScreenLine(exploreOutput) {
  const tried = [];
  for (const raw of String(exploreOutput ?? "").split("\n")) {
    const line = raw.trim();
    const failed = /^FAIL\s+(\/\S*(?:\s+\([^)]*\))?)\s+\d+ state\(s\), \d+ press\(es\):\s*(.*)$/.exec(line);
    const off = failed ? null : /^off\s+(\/\S*(?:\s+\([^)]*\))?)\s+(.*)$/.exec(line);
    const stop = failed || off ? null : /^stop\s+(\/\S*):\s*(.*)$/.exec(line);
    const one = failed ?? off ?? stop;
    if (one) tried.push(`${one[1]}: ${one[2].trim()}`);
  }
  const named = tried.slice(0, 3).join("; ");
  return tried.length === 0
    ? "the explorer photographed no screen of the app and named no page it tried: its lines are above"
    : `the explorer photographed no screen of the app: ${named}${tried.length > 3 ? `; and ${tried.length - 3} more above` : ""}`;
}

/**
 * The last line. Ready only when the reviewer's app answered, and every capture and every check passed, Open on every frame
 * included. `results` holds each canvas's `{ slug, capture, check }` (`check` null when it did not run), `systemCheck` the Design
 * System canvas's check or null, `appDown` the line `reviewerAppDown` gave, `noScreens` the line `noScreenLine` gave when a run
 * that explored the app came back with no page of it: never ready, though the Design System beside it passed.
 */
export function snapVerdict({ results, systemCheck = null, appDown = null, noScreens = null }) {
  if (noScreens) {
    const checked = systemCheck ? `design system: ${verdictOf(systemCheck)}` : "not run";
    return { ready: false, line: `NOT READY: ${appDown ? `${appDown}; ` : ""}${noScreens} (check: ${checked})` };
  }
  /* A run that made and checked nothing is never called ready. */
  if (results.length === 0 && !systemCheck) return { ready: false, line: `NOT READY: ${appDown ?? "this run made no canvas and checked nothing"} (check: not run)` };
  const several = results.length > 1;
  const verdicts = [
    ...results.map(({ slug, check, cause }) => `${several ? `${slug}: ` : ""}${check ? verdictOf(check) : cause ? "not run, the capture stopped on one cause" : "not run"}`),
    ...(systemCheck ? [`design system: ${verdictOf(systemCheck)}`] : []),
  ].join("; ");
  const ready = !appDown && results.every(({ capture, check }) => capture.status === 0 && check?.status === 0) && (!systemCheck || systemCheck.status === 0);
  const why = appDown ?? "fix the lines above and run snap again before the reviewer is told";
  /* A check that passed with frames whose Open waits for their device: ready, and the line says what is not proved yet and the
     commands that prove it, so it never reads as every frame proved. */
  const waiting = results.reduce((sum, { check }) => sum + Number(/^PASS, but the Open of (\d+) frame\(s\) is not proved yet/m.exec(check?.output ?? "")?.[1] ?? 0), 0);
  if (ready && waiting > 0) {
    const commands = [...new Set(results.flatMap(({ check }) => [...(check?.output ?? "").matchAll(/prove them with (.+?) \(/g)].map((one) => one[1])))];
    const prove = commands.length > 0 ? `; prove them with ${commands.join(", then ")}` : "";
    return { ready, line: `READY FOR REVIEW, but the Open of ${waiting} frame(s) is not proved yet: they wait for their device${prove} (check: ${verdicts})` };
  }
  return { ready, line: `${ready ? "READY FOR REVIEW" : `NOT READY: ${why}`} (check: ${verdicts})` };
}

/**
 * The one link the hand-over gives, as the closing lines print it: the canvas list (`/design-canvas`) when the project holds more
 * than one canvas, the Design System counted once it is built; else that one canvas. `link` is the server's `/design-canvas`
 * address, `slugs` every canvas the project declares after the run.
 */
export function handOverLine({ link, slugs, systemBuilt = false }) {
  if (!link) return "the canvas: (serve.mjs printed no link: run it again)";
  const base = link.replace(/\/+$/, "");
  const canvases = [...new Set([...(systemBuilt ? ["design-system"] : []), ...slugs])];
  if (canvases.length > 1) return `the canvas list (${canvases.length} canvases), the one link to hand over: ${base}`;
  if (canvases.length === 1) return `the canvas, the one link to hand over: ${base}/${canvases[0]}`;
  return `the canvas list: ${base}`;
}

/**
 * One canvas's part of the verdict: ready when the reviewer's app answered and its capture and check passed. `cause` is the line a
 * capture that stopped on one cause printed (`oneCauseOf`), recorded as the reason.
 */
export function canvasOutcome({ capture, check, appDown = null, cause = null }) {
  if (cause) return { ready: false, line: cause };
  if (appDown) return { ready: false, line: appDown };
  if (capture.status !== 0) return { ready: false, line: `its capture failed (exit ${capture.status})` };
  if (!check) return { ready: false, line: "its check did not run" };
  return { ready: check.status === 0, line: verdictOf(check) };
}

/**
 * How the last run ended for a canvas, kept beside the explorer's output (`snapRunFile`), which the check reads: `ready` true or
 * false with its `line`, or null with this run's `pid` while the run is still deciding. `route` and `together` rebuild the
 * command that runs it again; `explorer` (`{ flags, routes }`: the explorer flags the run explored with and the `--routes` it was
 * given) lets that command explore the same way (`rememberedExplorer`); `frames` (`{ hand, explored }`) is the canvas's count of frames
 * declared by hand and added by exploring, which the next run's closing line compares with (`framesLine`). `runReady` is the whole
 * run's verdict, null until the run ends (`endSnapRecords`): a canvas whose own check passed inside a run that did not end ready
 * never reaches the reviewer's page (`unfinishedRound` in passed-state.mjs).
 */
export function recordSnapRun(canvasDir, slug, { ready, line = null, pid = null, route = null, together = false, explorer = null, frames = null, runReady = null }) {
  const file = snapRunFile(canvasDir, slug);
  mkdirSync(path.dirname(file), { recursive: true });
  const kept = explorer?.flags?.length ? { explorer: { flags: explorer.flags, routes: explorer.routes ?? null } } : {};
  const counted = frames && Number.isInteger(frames.explored) ? { frames: { hand: frames.hand ?? null, explored: frames.explored } } : {};
  const record = {
    at: new Date().toISOString(),
    ready,
    runReady,
    ...(line ? { line } : {}),
    ...(ready === null ? { pid } : {}),
    ...(route ? { route } : {}),
    ...(together ? { together: true } : {}),
    ...kept,
    ...counted,
  };
  writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
}

/** Writes the whole run's verdict into the record of each canvas it made, before the pass that publishes them together. */
export function endSnapRecords(canvasDir, slugs, ready) {
  for (const slug of slugs) {
    const file = snapRunFile(canvasDir, slug);
    try {
      const record = JSON.parse(readFileSync(file, "utf8"));
      writeFileSync(file, `${JSON.stringify({ ...record, runReady: ready === true }, null, 2)}\n`);
    } catch {
      /* No record: nothing of it can be published. */
    }
  }
}

/**
 * The installer's starter flows.ts (the markers check-install refuses) becomes an empty registry, since snap declares every
 * canvas it builds itself. A flows.ts that is not the starter is left alone. Returns true when it replaced the starter.
 */
export function clearStarter(canvasDir) {
  const flows = path.join(canvasDir, "project", "flows.ts");
  if (!existsSync(flows)) return false;
  const text = readFileSync(flows, "utf8");
  if (!text.includes("REPLACE ME") && !text.includes('id: "example"')) return false;
  writeFileSync(
    flows,
    `import type { CanvasRegistry } from "../core/types";

/** Every canvas of this project, by its address. snap.mjs adds an entry for each canvas it builds. */
export const CANVASES: CanvasRegistry = {
};
`,
  );
  return true;
}

/**
 * A canvas reads the explorer's output (`generated/<slug>.json`): its file under project/canvases/ and its entry in flows.ts,
 * written once, then the project's own. Nothing is written while flows.ts already names the slug. `redesign` (`--redesign`, a canvas
 * made for redesigning existing screens) writes `redesign: true`, so every frame is held to naming its original from the start.
 * `order` (a whole-app run's place of the canvas: 0 is the first run, then the main navigation, settings last) is written into the
 * declaration, and the flows.ts entry goes before the first entry with a later place in `orders` (slug to place); with no
 * place it goes last. Returns true when it declared.
 */
export function declareCanvas({ root, canvasDir, slug, title: pageTitle = null, redesign = false, order = null, orders = null }) {
  const place = Number.isInteger(order) && order >= 0 ? order : null;
  /* A Tauri app's pages are photographed at its window's size (page-engine.mjs); every other app at 1440 by 900. */
  const desktop = desktopViewport(root);
  const flows = path.join(canvasDir, "project", "flows.ts");
  const own = path.join(canvasDir, "project", "canvases", `${slug}.ts`);
  const constant = `${slug.replace(/-([a-z0-9])/g, (_, letter) => letter.toUpperCase()).replace(/^[a-z]/, (letter) => letter.toUpperCase())}Canvas`;
  const registry = readFileSync(flows, "utf8");
  if (new RegExp(`^\\s*["']?${slug}["']?\\s*:`, "m").test(registry.slice(registry.indexOf("CANVASES")))) return false;
  if (!existsSync(own)) {
    let title = "Product";
    try {
      const name = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).name ?? "";
      if (name && slug === "product") title = name.replace(/^@[^/]+\//, "").replace(/[-_]+/g, " ").replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
    } catch {
      /* No package name: the canvas is "Product". */
    }
    if (slug !== "product") title = slug.replace(/-/g, " ").replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
    if (pageTitle) title = pageTitle;
    mkdirSync(path.dirname(own), { recursive: true });
    writeFileSync(
      own,
      `import type { CanvasDeclaration, CanvasFlow } from "../../core/types";
import explored from "../../generated/${slug}.json";

/** The tablet's and phone's sizes, present when the explorer wrote their screens (explore.mjs --tablet, --phone, or a canvas that declares one). */
const { devices } = explored as unknown as Pick<CanvasDeclaration, "devices">;

/** Every page and state the explorer reached in the running app (snap.mjs). Frames written here by hand go after it. */
export const ${constant}: CanvasDeclaration = {
  title: ${JSON.stringify(title)},
  note: ${JSON.stringify(pageTitle ? "Every state a person can reach on this page" : "Every page and state a person can reach in the app")},
  viewport: { w: ${desktop.w}, h: ${desktop.h} },
  frameScale: 0.8,${redesign ? "\n  redesign: true," : ""}${place !== null ? `\n  order: ${place},` : ""}
  ...(devices ? { devices } : {}),
  kinds: explored.kinds,
  flows: [...(explored.flows as unknown as CanvasFlow[])],
};
`,
    );
  }
  const generated = path.join(canvasDir, "generated", `${slug}.json`);
  if (!existsSync(generated)) {
    mkdirSync(path.dirname(generated), { recursive: true });
    writeFileSync(generated, `${JSON.stringify({ generatedAt: null, appUrl: null, pages: [], kinds: [], flows: [] }, null, 2)}\n`);
  }
  const lines = registry.split("\n");
  const lastImport = lines.reduce((at, line, index) => (/^import\b/.test(line) ? index : at), -1);
  lines.splice(lastImport + 1, 0, `import { ${constant} } from "./canvases/${slug}";`);
  writeFileSync(flows, withEntry(lines.join("\n"), `  ${/-/.test(slug) ? JSON.stringify(slug) : slug}: ${constant},`, place, orders));
  return true;
}

/**
 * flows.ts with one more CANVASES entry: before the first entry whose place in `orders` (slug to place) is later than `place`, else
 * at the end of the registry. An entry with no place is never moved ahead of another.
 */
export function withEntry(text, entry, place = null, orders = null) {
  const opened = /export const CANVASES[^{]*\{[^\S\n]*\n?/.exec(text);
  if (!opened) return text;
  const start = opened.index + opened[0].length;
  const end = text.indexOf("\n};", start - 1);
  const close = end === -1 ? text.indexOf("};", start) : end + 1;
  const body = text.slice(start, close);
  const rows = body.split("\n").filter((row, at, all) => row.trim() !== "" || at < all.length - 1);
  const placeOf = (row) => {
    const name = /^\s*["']?([a-z0-9][a-z0-9-]*)["']?\s*:/.exec(row)?.[1];
    const value = name ? (orders instanceof Map ? orders.get(name) : orders?.[name]) : undefined;
    return Number.isInteger(value) ? value : null;
  };
  let at = rows.length;
  if (place !== null) {
    const later = rows.findIndex((row) => placeOf(row) !== null && placeOf(row) > place);
    if (later !== -1) at = later;
  }
  const kept = rows.filter((row) => row.trim() !== "");
  const index = Math.min(at, kept.length);
  kept.splice(index, 0, entry);
  return `${text.slice(0, start)}${kept.join("\n")}\n${text.slice(close)}`;
}

/* ------------------------------------------------------------------ the platform: which tools a run uses */

/** How a platform is named in a line a person reads ("the Design System is not built for iPhone apps"). */
const PLATFORM_NAMES = { web: "web", "react-native": "React Native", ios: "iPhone", android: "Android", flutter: "Flutter" };
export const platformName = (platform) => PLATFORM_NAMES[platform] ?? platform;
const withArticle = (platform) => `${/^[aeiou]/i.test(platformName(platform)) ? "an" : "a"} ${platformName(platform)}`;

/**
 * The project's adapter (`adapterFor` in platforms/index.mjs), or null when the adapter registry is not beside this file: a copy
 * of the tools without their subfolders (as some tests make) then runs today's code, as a project with no platform found does.
 */
export async function projectAdapter(root) {
  let registry;
  try {
    registry = await import("./platforms/index.mjs");
  } catch (error) {
    if (error?.code === "ERR_MODULE_NOT_FOUND" && /platforms/.test(String(error.message))) return null;
    throw error;
  }
  return registry.adapterFor(root);
}

/**
 * Which tools a run uses for the project's platform, from its adapter (`adapterFor` in platforms/index.mjs; null when no platform
 * is found, which runs today's code). `kind` is one of:
 *   "web"       a web app: the browser explorer and capture (`explore.mjs`, `capture.mjs`), as today
 *   "rn-today"  a React Native app with no adapter file: today's Expo path, an exploration photographed through `capture-sim.mjs`
 *   "device"    a phone app with its adapter file: `explore-device.mjs` and `capture-device.mjs` drive the app on its device; a
 *               React Native app whose driver reads no tree (deep links) keeps today's browser explorer (`explore.mjs` on the
 *               reviewer's app at `appUrl`, `browserExplorer: true`), since the device explorer cannot see or press anything there
 *   "missing"   a phone app whose adapter this skill does not have yet: `problem` says so, and nothing runs
 * Beside it: `explorer` and `capture` (tool file names), `system` (the Design System can be built: `capabilities.system`),
 * `openLater` (the check leaves Open to be proved later: only where the app's driver reads no tree, `openProofFor` in live-pass.mjs,
 * which is how the check itself decides), `prepare` (the adapter's hook, or
 * null), and `production`: what a run that builds the app passes to `productionApp`, or null when there is no production build
 * to make (a device, or a stack with no server of its own: the run then uses the reviewer's app at `appUrl`). A Next app gets
 * productionApp's own defaults, with the settings' commands over them, as today; no other platform ever gets a Next build.
 */
export function runPlan(adapter, settings = {}) {
  const platform = adapter?.platform ?? "web";
  const capabilities = adapter?.capabilities ?? {};
  const shared = {
    platform,
    system: capabilities.system !== false,
    openLater: openProofFor({ platform, settings: settings ?? {} }) === "later",
    prepare: typeof adapter?.prepare === "function" ? adapter.prepare.bind(adapter) : null,
  };
  const own = { ...(settings.buildCommand ? { buildCmd: settings.buildCommand } : {}), ...(settings.serveCommand ? { serveCmd: settings.serveCommand } : {}) };
  /* Another stack's production build needs both commands; without a server of its own there is none to make. */
  const complete = (production) => (production.buildCmd && production.serveCmd ? production : null);
  if (platform === "web") {
    const stack = adapter?.stack ?? null;
    const production = !stack || stack.kind === "next" ? own : complete({ buildCmd: own.buildCmd ?? stack.build?.cmd ?? null, serveCmd: own.serveCmd ?? stack.build?.serve ?? null });
    return { ...shared, kind: "web", explorer: "explore.mjs", capture: "capture.mjs", production };
  }
  if (!adapter.file && platform === "react-native") return { ...shared, kind: "rn-today", explorer: "explore.mjs", capture: "capture-sim.mjs", production: complete(own) };
  if (!adapter.file)
    return {
      ...shared,
      kind: "missing",
      explorer: null,
      capture: null,
      production: null,
      problem: `this is ${withArticle(platform)} app (${adapter.why}), and this skill has no adapter for it yet (tool/platforms/${adapter.id}.mjs): its screens cannot be explored or photographed until that file is in the skill`,
    };
  if (platform === "react-native" && treeless(platform, settings))
    return { ...shared, kind: "device", explorer: "explore.mjs", browserExplorer: true, capture: "capture-device.mjs", production: complete(own) };
  return { ...shared, kind: "device", explorer: "explore-device.mjs", capture: "capture-device.mjs", production: null };
}

/** Does the app's driver read no tree (the link driver: deep links only)? */
function treeless(platform, settings) {
  try {
    return driverNameOf({ platform, settings: settings ?? {} }) === "link";
  } catch {
    return false;
  }
}

/**
 * The explorer's step for a plan: its line and its arguments. On a device the settings name the phone, so it takes no address,
 * lanes or browser sizes; a browser explorer (a web app, or a React Native app reached by deep links) explores `appBase` with
 * `lanes` pages at once (`serverChoice`). Both take the narrowing flags (`explorerFlags`).
 */
export function explorerStep(plan, { slug, appBase, routes = [], deviceFlags = [], everything = false, explorerFlags: narrowing = [], lanes = BUILD_LANES }) {
  const all = everything ? ["--all"] : [];
  if (plan.kind === "device" && !plan.browserExplorer) return { label: "exploring every page and state on the device", args: ["--canvas", slug, ...routes, ...narrowing, ...all] };
  return { label: "exploring every page and state", args: ["--canvas", slug, "--url", appBase, "--lanes", String(lanes), ...routes, ...deviceFlags, ...narrowing, ...all] };
}

/**
 * The frames of a device canvas to photograph again, as round.mjs picks them: the ones the last capture left failed (when its gates
 * owe them), then every one out of date by its stamp or with no picture yet (`staleFrames` in recapture.mjs).
 */
export async function deviceRetakes({ root, canvasDir, slug }) {
  const dumped = await screensFor(canvasDir, slug);
  let shots = [];
  try {
    shots = JSON.parse(readFileSync(path.join(canvasDir, "shots", slug, "manifest.json"), "utf8")).shots ?? [];
  } catch {
    /* Never captured: every frame is due. */
  }
  const hashes = new Map();
  const hashOf = (rel) => (hashes.has(rel) ? hashes.get(rel) : hashes.set(rel, fileStamp(root, rel)).get(rel));
  /* The settings every frame is opened with, as capture-device stamps it and the recapture judges it. */
  const settings = readSettingsSafe(canvasDir).settings ?? undefined;
  const stale = staleFrames({ frames: dumped.screens ?? [], shots, hashOf, declOf: (frame) => declStamp(frame, dumped, settings), root }).stale.map((one) => one.id);
  const declared = new Set((dumped.screens ?? []).map((one) => one.id));
  return [...new Set([...owedFirst({ run: readRun(canvasDir, slug), gates: gatesFor(root), declared }), ...stale])];
}

/**
 * The adapter's `prepare` (build when stale, hot reload, the Metro check, the project's `prepare` command), run before anything is
 * photographed. Returns `{ ok: true, line }` (`line` null when there is no hook, or it said nothing), or `{ ok: false, problem }`
 * when the hook threw or answered with an `error`: nothing is photographed on an app that could not be prepared.
 */
export async function prepareApp(plan, ctx) {
  if (!plan.prepare) return { ok: true, line: null };
  const failed = (why) => ({ ok: false, problem: `the app could not be prepared: ${String(why).split("\n")[0]}` });
  try {
    const done = (await plan.prepare(ctx)) ?? {};
    if (done.error) return failed(done.error);
    return { ok: true, line: done.why ? `${done.rebuilt ? "prepared the app" : "the app is current"}: ${done.why}` : null };
  } catch (error) {
    return failed(error?.message ?? error);
  }
}

/** The Design System's scopes: the screens of this canvas, or of every canvas (`system-generate.mjs --scope`). */
export const SYSTEM_SCOPES = ["canvas", "all"];

/**
 * The canvases "this canvas" means for a run, as `system-generate.mjs --canvas` takes them: the run's one canvas with
 * `--together`, else the page canvases the explorer's output under `slug` splits into (`pageCanvases`, the same slugs the run
 * declares). Before this run's explore, that output is the last run's; with none yet, the run's own slug.
 */
export function runCanvases({ canvasDir, slug, together = false, single = null }) {
  if (together) return [slug];
  try {
    const explored = JSON.parse(readFileSync(path.join(canvasDir, "generated", `${slug}.json`), "utf8"));
    const pages = pageCanvases(explored, { taken: ["design-system", slug], single });
    if (pages.length > 0) return pages.map((page) => page.slug);
  } catch {
    /* No explore yet. */
  }
  return [slug];
}

/**
 * What this run does with the Design System: "asked" (`--system-scope` names its scope: written, photographed, checked, and on
 * a first build cleaned up), "hold" (`system-generate.mjs --later` holds it, even when asked), or "off" (the default: nothing of
 * it is written, photographed or checked). It is built only on the reviewer's request, so a run never waits on it; a scope kept
 * from before is no request, and one the project already has stays as it was last photographed.
 */
/** Where snap keeps that the reviewer asked for the Design System (`--system-scope`): `{ scope, canvases, at }`. */
export const systemAskedFile = (canvasDir) => path.join(canvasDir, "generated", "system-asked.json");

/** Records a run's `--system-scope`, so later runs keep the Design System it asked for (`rememberedSystem`). */
export function rememberSystemAsked(canvasDir, { scope, canvases = [] }) {
  try {
    mkdirSync(path.dirname(systemAskedFile(canvasDir)), { recursive: true });
    writeFileSync(systemAskedFile(canvasDir), `${JSON.stringify({ scope, canvases: scope === "all" ? [] : canvases, at: new Date().toISOString() }, null, 2)}\n`);
  } catch {
    /* Not kept: a later run builds it only when asked again. */
  }
}

/** What an earlier run's `--system-scope` asked for, or null when no run asked. */
export function systemAsked(canvasDir) {
  try {
    const saved = JSON.parse(readFileSync(systemAskedFile(canvasDir), "utf8"));
    return SYSTEM_SCOPES.includes(saved?.scope) ? { scope: saved.scope, canvases: Array.isArray(saved.canvases) ? saved.canvases.filter((one) => typeof one === "string") : [] } : null;
  } catch {
    return null;
  }
}

/**
 * The Design System an earlier run's `--system-scope` asked for (`systemAsked`), built again by a run that does not ask: `{ scope,
 * line }` when it is missing (no picture of any part) or older than the screens of a canvas in its scope, else null. A scope kept
 * by other means (project/system-scope.json alone) is no request. `asked` is this run's own `--system-scope`.
 */
export function rememberedSystem({ canvasDir, asked = null, saved = null }) {
  if (asked || !saved) return null;
  const manifest = path.join(canvasDir, "shots", "_system", "manifest.json");
  let systemAt = null;
  let parts = 0;
  try {
    systemAt = statSync(manifest).mtimeMs;
    const read = JSON.parse(readFileSync(manifest, "utf8"));
    parts = [read?.sets, read?.shots].reduce((sum, list) => sum + (Array.isArray(list) ? list.length : 0), 0);
  } catch {
    systemAt = null;
  }
  if (systemAt === null || parts === 0)
    return { scope: saved.scope, line: "the Design System the reviewer asked for is missing, so this run builds and photographs it (it was asked for once and is kept up to date)" };
  let slugs = saved.scope === "canvas" ? saved.canvases : [];
  if (slugs.length === 0) {
    try {
      slugs = readdirSync(path.join(canvasDir, "shots"), { withFileTypes: true }).filter((one) => one.isDirectory() && /^[a-z0-9][a-z0-9-]*$/.test(one.name)).map((one) => one.name);
    } catch {
      slugs = [];
    }
  }
  const newer = slugs.find((one) => {
    try {
      return statSync(path.join(canvasDir, "shots", one, "manifest.json")).mtimeMs > systemAt;
    } catch {
      return false;
    }
  });
  if (!newer) return null;
  return { scope: saved.scope, line: `the Design System the reviewer asked for is older than the screens of ${newer}, so this run builds it again and photographs the parts that changed` };
}

/**
 * Whether this run writes its Design System from its own screens, after exploring and capturing them: it was asked for, it is cut
 * from the screens (not from the code), the app is a web app, and no canvas of the project holds a photographed screen yet.
 */
export function screensFirst({ canvasDir, asked, fromCode = false, kind = "web" }) {
  if (!asked || fromCode || kind !== "web") return false;
  let slugs = [];
  try {
    slugs = readdirSync(path.join(canvasDir, "shots"), { withFileTypes: true }).filter((one) => one.isDirectory() && /^[a-z0-9][a-z0-9-]*$/.test(one.name) && one.name !== "design-system").map((one) => one.name);
  } catch {
    return true;
  }
  return !slugs.some((one) => {
    try {
      const shots = JSON.parse(readFileSync(path.join(canvasDir, "shots", one, "manifest.json"), "utf8"))?.shots;
      return (Array.isArray(shots) ? shots : Object.values(shots ?? {})).length > 0;
    } catch {
      return false;
    }
  });
}

/** The mod's words for a run's capture: the canvas being captured by its name, and how many others are captured beside it. */
export function capturingLabel(titles) {
  const named = titles.filter((one) => typeof one === "string" && one.trim());
  if (named.length === 0) return "Capturing the canvases";
  if (named.length === 1) return `Capturing ${named[0]}`;
  return `Capturing ${named[0]} and ${named.length - 1} more`;
}

export function systemWork({ canvasDir, asked = null, fromCode = false }) {
  if (systemLater(canvasDir)) return "hold";
  /* Built from the code (code-system.mjs), the Design System is kept current by every run: only what changed is photographed. */
  return asked || fromCode ? "asked" : "off";
}

/**
 * Whether this project's Design System is built from its code (code-system.mjs): a web app whose parts are drawn on the specimen
 * page (`specimenOf` "next-route"), not a plain app's cuts or a phone's registry. Then every run writes it, photographs the parts
 * whose code changed, puts the parts in place in the frames from what they recorded, and cleans up.
 */
/** Lanes a whole Design System from the code is photographed on: every component, so more than the two a changed part needs. */
export const CODE_SYSTEM_LANES = 6;

/** The route a whole Design System from the code takes, read from its plan and this project's last measured time per part. */
export function codeRoute(canvasDir) {
  let plan = null;
  try {
    plan = JSON.parse(readFileSync(path.join(canvasDir, "generated", "system-plan.json"), "utf8"));
  } catch {
    return null;
  }
  let perPart = null;
  try {
    const timed = JSON.parse(readFileSync(path.join(canvasDir, "rounds", "system-timing.json"), "utf8"));
    if (timed.count > 0 && timed.ms > 0 && timed.route !== "core first") perPart = timed.ms / 1000 / timed.count;
  } catch {
    /* Not measured here yet: the Umami measurement stands in. */
  }
  return photographRoute(plan, perPart);
}

export function systemFromCode(plan, adapter, servedAsIs) {
  return plan.kind === "web" && Boolean(plan.system) && !servedAsIs && specimenOf(adapter) === "next-route";
}

/** How many frames a canvas's manifest holds; 0 without one. */
export function framesOf(canvasDir, slug) {
  try {
    const manifest = JSON.parse(readFileSync(path.join(canvasDir, "shots", slug, "manifest.json"), "utf8"));
    return (Array.isArray(manifest.shots) ? manifest.shots : Object.values(manifest.shots ?? {})).length;
  } catch {
    return 0;
  }
}

/** How many parts the Design System's last photograph took: its sets and the ones it left out. */
export function partsOf(canvasDir) {
  try {
    const manifest = JSON.parse(readFileSync(path.join(canvasDir, "shots", "_system", "manifest.json"), "utf8"));
    return (manifest.sets ?? []).length + Object.keys(manifest.left ?? {}).length;
  } catch {
    return 0;
  }
}

/* ------------------------------------------------------------------ the run */

/* Run as a program; imported (by the tests), it only lends the rules above. */
const isMain = (() => {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();
if (isMain) await main();

async function main() {
  const { root: ROOT, canvasDir: CANVAS_DIR } = projectFrom();
  /* A system the skill does not run on stops here, in one line, before anything is read or written. */
  (await import("../scripts/catch-up.mjs")).refuseUnsupported("snap");
  const argv = process.argv.slice(2);
  /* Every declared wait kept whole in the captures this run starts, an exploration round's included (`FULL_WAITS_FLAG`). */
  if (argv.includes("--full-waits")) process.env.CANVAS_FULL_WAITS = "1";
  const argOf = (name) => {
    const at = argv.indexOf(`--${name}`);
    return at === -1 ? null : argv[at + 1];
  };
  const has = (name) => argv.includes(`--${name}`);
  /* An exploration round is the other side of the same command: from the question map to the link (explore-round.mjs). */
  if (has("explore")) {
    /* A new canvas for a page another canvas shows is refused before the round writes anything (`joinProblems`). */
    {
      const { joinProblems, readMap } = await import("./explore-map.mjs");
      const read = canvasSlugOk(argOf("explore") ?? "") ? readMap(CANVAS_DIR, argOf("explore")) : { error: true };
      const join = read.error ? [] : await joinProblems({ canvasDir: CANVAS_DIR, slug: argOf("explore"), map: read.map });
      if (join.length) {
        console.error(`snap: the map for ${argOf("explore")} starts a canvas of its own:\n${join.map((one) => `  - ${one}`).join("\n")}`);
        process.exit(1);
      }
    }
    /* Every blocker the run can know at its start, before the round begins (`startChecks`): said here, and the round skips them. */
    {
      const { startChecks } = await import("./snap-preflight.mjs");
      const start = await startChecks({ root: ROOT, canvasDir: CANVAS_DIR, settings: readSettingsSafe(CANVAS_DIR).settings ?? {}, slugs: [argOf("explore")] });
      for (const note of start.notes) console.log(`snap: ${note}`);
      if (start.problems.length > 0) {
        console.error(`snap: ${start.problems.length} thing(s) to fix before this round can start:`);
        for (const problem of start.problems) console.error(`  - ${problem}`);
        process.exit(2);
      }
    }
    const rest = argv.filter((one, at) => one !== "--explore" && argv[at - 1] !== "--explore");
    const { status } = await spawnCollected("node", [path.join(TOOL_DIR, "explore-round.mjs"), "--canvas", argOf("explore"), ...rest, ...(rest.includes("--project") ? [] : ["--project", ROOT])], { cwd: ROOT, env: { ...process.env, DESIGN_CANVAS_STARTED: "1" } });
    process.exit(status);
  }
  const slug = argOf("canvas") ?? "product";
  /* One canvas per page unless `--together`: the explorer runs once under `slug`, and its pages
     become canvases of their own after it (step 5). */
  const together = has("together");
  if (!canvasSlugOk(slug)) {
    console.error(`snap: "${slug}" is not a canvas slug: lowercase letters, digits and single dashes`);
    process.exit(2);
  }
  /* A canvas left with no screens (every explorer frame removed on the reviewer's word), set aside on the person's word. */
  if (has("remove-canvas")) {
    if (!argOf("canvas")) {
      console.error("snap: --remove-canvas names the canvas with --canvas <slug>");
      process.exit(2);
    }
    let declared;
    try {
      declared = (await screensFor(CANVAS_DIR, slug)).screens ?? [];
    } catch (error) {
      console.error(`snap: the ${slug} canvas could not be read: ${String(error?.message ?? error).split("\n")[0]}`);
      process.exit(2);
    }
    const out = await removeEmptyCanvas({ canvasDir: CANVAS_DIR, slug, screens: declared });
    if (out.error) {
      console.error(`snap: ${out.error}`);
      process.exit(1);
    }
    console.log(`set the ${slug} canvas aside in ${path.relative(ROOT, out.aside)}: its file, pictures, comments and explorer output; nothing was deleted, and the canvas list no longer shows it`);
    process.exit(0);
  }
  const devices = deviceArgs(argv);
  if (devices.error) {
    console.error(`snap: ${devices.error}`);
    process.exit(2);
  }
  /* A phone app whose adapter this skill does not have yet is refused before anything is installed or written (`runPlan`). The
     plan as the settings say it before the install decides the explorer's flags and the server below. */
  const startSettings = readSettingsSafe(CANVAS_DIR).settings ?? {};
  const startPlan = runPlan(await projectAdapter(ROOT), startSettings);
  if (startPlan.kind === "missing") {
    console.error(`snap: ${startPlan.problem}`);
    process.exit(2);
  }
  /* The explorer's narrowing flags, refused here when the explorer would drop or refuse one, before anything is built. */
  const given = explorerFlags(argv, { device: startPlan.kind === "device" && !startPlan.browserExplorer });
  if (given.error) {
    console.error(`snap: ${given.error}`);
    process.exit(2);
  }
  if (has(WHOLE_PAGE) && given.flags.length > 0) {
    console.error(`snap: --${WHOLE_PAGE} explores the whole page without narrowing flags, and this run gives ${given.flags.filter((one) => one.startsWith("--")).join(", ")}: give one or the other`);
    process.exit(2);
  }
  /* Which server is photographed: `--reuse` on `--port`, the dev server at `appUrl` when the settings say "captureFrom": "dev",
     else a build of this run's own (`captureServer`). */
  const source = captureServer(startSettings, { reuse: has("reuse"), port: argOf("port") });
  /* A reused server on another port than the one every Open button lands on, refused before anything is done (`reuseMismatch`). */
  {
    const mismatch = reuseMismatch({ plan: startPlan, reuse: source.reuse, port: source.port, appUrl: startSettings.appUrl ?? null });
    if (mismatch) {
      console.error(`snap: ${mismatch}`);
      process.exit(2);
    }
  }

  /* Every blocker this run can know before it installs, builds or opens anything, together in its first seconds (`startChecks`):
     a production build at the reviewer's app (`appUrl`, where every Open button lands and an edited screen is checked, so it is the
     dev server), the memory verdict, each canvas line the install step cannot add to the project's files, and each hand-written
     answer that lacks a field its operation asks for. This run's own build, on its own port, is never asked. */
  {
    const { startChecks } = await import("./snap-preflight.mjs");
    const start = await startChecks({
      root: ROOT,
      canvasDir: CANVAS_DIR,
      settings: startSettings,
      plan: startPlan,
      slugs: runCanvases({ canvasDir: CANVAS_DIR, slug, together, single: argOf("canvas") }),
    });
    for (const note of start.notes) console.log(`snap: ${note}`);
    if (start.problems.length > 0) {
      console.error(`snap: ${start.problems.length} thing(s) to fix before this run can start:`);
      for (const problem of start.problems) console.error(`  - ${problem}`);
      process.exit(2);
    }
    /* A web app's prepare (the project's own `prepare` command, when due): what the run opens is what its sources say now. */
    if (!nativeApp(ROOT)) {
      const prepared = await prepareProject({ root: ROOT });
      if (prepared.error) {
        console.error(`snap: the app could not be prepared: ${prepared.error}`);
        process.exit(2);
      }
      if (prepared.rebuilt) console.log(`prepared the app: ${prepared.why}`);
    }
  }

  /* Before this run writes anything (the install, the explorer's output after every page visit, the pictures): each finished canvas
     that never passed is recorded as passed, so the reviewer's page keeps it whole until this run ends ready, and the run is marked
     under way so nothing is adopted from its half-written files (`settleBeforeRun`). */
  {
    const { end } = await settleBeforeRun({ canvasDir: CANVAS_DIR });
    process.once("exit", end);
  }

  const started = Date.now();
  /* The page shows the agent at work until the verdict, and refreshes itself on READY FOR REVIEW (agent-status.mjs). */
  reportRun({ canvasDir: CANVAS_DIR, slugs: runCanvases({ canvasDir: CANVAS_DIR, slug, together, single: argOf("canvas") }), step: "Exploring the app" });
  /* One progress for the whole run, across all its canvases, for the mod's row; it ends with the run (`reportRunProgress`). */
  reportRunProgress(CANVAS_DIR, { label: "Exploring the app" }, { fresh: true });
  process.once("exit", (code) => reportRunProgress(CANVAS_DIR, { endedAt: new Date().toISOString(), ready: code === 0, label: code === 0 ? "Canvases ready" : "The last run stopped" }));
  const since = () => `${((Date.now() - started) / 1000).toFixed(0)}s`;
  const say = (line) => console.log(`[snap ${since()}] ${line}`);
  /* Which server this run explores and photographs, and why, in one line before anything is installed or built. */
  const devProbe = webStackOf(ROOT)?.devProbe ?? null;
  const chooseServer = async (appUrl) => {
    const choice = { plan: startPlan, reuse: source.reuse, port: source.port, appUrl, ...(source.from === "settings" ? { reason: CAPTURE_FROM_DEV } : {}) };
    const first = serverChoice(choice);
    return first.base ? serverChoice({ ...choice, mode: await serverMode(first.base, { devProbe }) }) : first;
  };
  let server = await chooseServer(startSettings.appUrl ?? null);
  say(server.line);
  /* The canvases this run writes, as the last run left them: one whose last run was stopped before its verdict is said. */
  const before = runCanvases({ canvasDir: CANVAS_DIR, slug, together, single: argOf("canvas") });
  for (const line of interruptedRuns({ canvasDir: CANVAS_DIR, slugs: before })) say(line);
  /* The scope the explorer works within. A named canvas with a saved scope is explored within it again unless this run names
     another (`scopeFor`), and the scope is said every run. Otherwise, given no flags, the explorer explores as the last run of the
     same pages was told to (`rememberedExplorer`), and says so. */
  const saved = argOf("canvas") ? savedScope(CANVAS_DIR, slug) : null;
  let narrowing = given.flags;
  let routesValue = argOf("routes");
  if (saved) {
    const scope = scopeFor({ slug, saved, flags: given.flags, routes: argOf("routes"), wholePage: has(WHOLE_PAGE) });
    narrowing = scope.flags;
    routesValue = scope.routes;
    if (scope.line) say(scope.line);
  } else if (has(WHOLE_PAGE)) {
    say(`--${WHOLE_PAGE}: ${slug} has no saved scope to widen, so it is explored as this run names it`);
  } else if (narrowing.length === 0) {
    const kept = rememberedExplorer({ canvasDir: CANVAS_DIR, slugs: before, routes: argOf("routes") });
    narrowing = kept.flags;
    if (kept.line) say(kept.line);
  }
  const timings = [];
  /**
   * One step: its command's output kept for the list at the end, its time recorded, a failure stopping the run when `must`.
   * `whole`: its output is said in one piece when it ends, not as it comes, for a step that runs beside others.
   */
  async function step(name, file, args, { must = true, project = true, whole = false } = {}) {
    const at = Date.now();
    say(name);
    const { status, output } = await spawnCollected("node", [file, ...args, ...(project ? ["--project", ROOT] : [])], { cwd: ROOT, env: process.env, ...(whole ? { tee: false } : {}) });
    timings.push([name, Date.now() - at]);
    if (whole) {
      say(`${name}: done in ${((Date.now() - at) / 1000).toFixed(0)}s`);
      if (output.trim()) process.stdout.write(output.endsWith("\n") ? output : `${output}\n`);
    }
    if (status !== 0 && must) {
      console.error(`snap: ${name} failed (exit ${status}); its last lines:\n${output.trim().split("\n").slice(-12).join("\n")}`);
      process.exit(status || 1);
    }
    return { status, output };
  }
  const tool = (name) => path.join(TOOL_DIR, name);

  /* ---- 1. install (`catchUp` in scripts/catch-up.mjs, the step explore-round.mjs runs too) */
  await (await import("../scripts/catch-up.mjs")).startOfRun({
    who: "snap",
    root: ROOT,
    full: true,
    run: step,
    say,
    afterInstall: () => {
      if (clearStarter(CANVAS_DIR)) say("the starter screen list is replaced by an empty one: this run declares its canvases itself");
    },
  });

  /* ---- 2. declare: a canvas reads the explorer's output; written once, then the project's own */
  const declare = (one, { title = null, order = null, orders = null } = {}) => {
    if (declareCanvas({ root: ROOT, canvasDir: CANVAS_DIR, slug: one, title, redesign: has("redesign"), order, orders })) say(`declared the canvas "${one}" in design-canvas/project/flows.ts`);
    else if (has("redesign")) {
      /* An existing canvas is the project's own file: the flag is said, never written into it. */
      const own = path.join(CANVAS_DIR, "project", "canvases", `${one}.ts`);
      if (existsSync(own) && !/\bredesign:\s*true\b/.test(readFileSync(own, "utf8")))
        say(`the canvas "${one}" exists already and does not declare redesign: true: add it to design-canvas/project/canvases/${one}.ts`);
    }
  };
  if (together) declare(slug);

  /* The tools this run uses, by the project's platform (`runPlan`), read once the install is in place. */
  const settings = loadSettings(CANVAS_DIR, "snap");
  const adapter = await projectAdapter(ROOT);
  const plan = runPlan(adapter, settings);
  /* A plain web app's served files are its pages as they are (no dev server compiling them on a first visit). */
  const servedAsIs = plan.kind === "web" && adapter?.stack?.kind === "plain";
  const onDevice = plan.kind === "device";

  /* ---- 3. the Design System sets, before the build, which compiles them */
  /* Only when the reviewer asked for it (`--system-scope`, `systemWork`): its parts are the ones the captured screens draw, from
     this canvas's screens or every canvas's. Otherwise nothing of it is written, photographed or checked. */
  const scopeAsked = argOf("system-scope");
  if (has("system-scope") && !SYSTEM_SCOPES.includes(scopeAsked ?? "")) {
    console.error(`snap: --system-scope takes ${SYSTEM_SCOPES.map((one) => `"${one}"`).join(" or ")}, not "${scopeAsked ?? ""}"`);
    process.exit(2);
  }
  /* "This canvas": the canvases this run writes, always named, so the canvas scope never falls back to every canvas. A build
     with a scope kept from before and no --canvas reads the kept canvases. */
  const scopeCanvases = ["--canvas", runCanvases({ canvasDir: CANVAS_DIR, slug, together, single: argOf("canvas") }).join(",")];
  const buildCanvases = scopeAsked === "canvas" || argOf("canvas") ? scopeCanvases : [];
  const fromCode = systemFromCode(plan, adapter, servedAsIs);
  /* Asked for once, the Design System is kept: a later run without the flag builds it when it is missing or out of date. */
  if (scopeAsked) rememberSystemAsked(CANVAS_DIR, { scope: scopeAsked, canvases: scopeCanvases[1].split(",").filter(Boolean) });
  const remembered = fromCode ? null : rememberedSystem({ canvasDir: CANVAS_DIR, asked: scopeAsked, saved: systemAsked(CANVAS_DIR) });
  const work = systemWork({ canvasDir: CANVAS_DIR, asked: scopeAsked ?? remembered?.scope ?? null, fromCode });
  if (remembered && work === "asked" && plan.system) say(remembered.line);
  /* Names of parts that read poorly, for the judgment list: the agent names them in project/system.tsx. */
  const poorNames = [];
  if (work === "hold") say("the Design System is on hold (system-generate.mjs --later): not written or photographed");
  else if (work === "off") say("the Design System is left as it is: it is written and photographed only with --system-scope, when the reviewer asks for it");
  else if (!plan.system) say(`the Design System is not built for ${platformName(plan.platform)} apps: this platform's adapter does not offer it`);
  /* A plain app whose frames record less than the Design System is built from is captured first, every frame and every page
     explored again (no cache stands in for a record it lacks); then its sets are written and photographed, then the parts are put
     in place in every frame from what the frames recorded, then the canvases are checked and cleaned up: one request, the whole
     Design System. */
  const stale = work === "asked" && plan.system && servedAsIs ? plainRecordsStale(CANVAS_DIR, await todaysKnown(ROOT, CANVAS_DIR)) : 0;
  /* A Design System is cut from the screens the canvases hold: with none photographed yet (a first run), this run's screens are
     explored and captured first, then it is written and photographed from them, inside the same run (`screensFirst`). */
  const fromScreens = screensFirst({ canvasDir: CANVAS_DIR, asked: work === "asked" && plan.system, fromCode, kind: plan.kind });
  const capturesFirst = stale > 0 || fromScreens;
  let codeNothing = false;
  const writeSets = async () => {
    const setsBefore = declaresSets(ROOT);
    /* From the code, the parts are every component the code defines: there is no scope to estimate. */
    /* The canvases as they are now: written after this run's exploring, they are the pages it found. */
    const scopeNow = ["--canvas", runCanvases({ canvasDir: CANVAS_DIR, slug, together, single: argOf("canvas") }).join(",")];
    if (!fromCode && !remembered) await step("estimating the Design System", tool("system-generate.mjs"), ["--estimate", ...scopeNow], { must: false });
    const written = await step(fromCode ? "writing the Design System from the code" : "writing the Design System sets", tool("system-generate.mjs"), fromCode ? [] : [...(scopeAsked ? ["--scope", scopeAsked] : []), ...(buildCanvases.length > 0 ? scopeNow : [])]);
    for (const line of written.output.split("\n").map((one) => one.trim()).filter((one) => one.startsWith("a name that reads poorly:"))) poorNames.push(line);
    /* From the code, a project that defines nothing to draw has no Design System: nothing to take, install or photograph. */
    if (fromCode && /^no Design System: the code defines no component/m.test(written.output)) {
      codeNothing = true;
      return;
    }
    if (takeGenerated(path.join(CANVAS_DIR, "project", "system.tsx"))) say("took the generated sets into design-canvas/project/system.tsx");
    /* Sets can need a piece the install adds only once they exist (the specimen page, or the page slot a framework app's specimen
       draws in), and the install was checked before they were written: when the sets changed what the app needs, it is installed
       and checked again before the build (`installOwed`); when they changed nothing it needs, the check before them still holds. */
    const owed = installOwed({ before: setsBefore, after: declaresSets(ROOT) });
    if (owed) await (await import("../scripts/catch-up.mjs")).catchUp({ who: "snap", root: ROOT, full: true, installFirst: true, run: step, say });
  };
  if (fromScreens) say("no screen is photographed yet, so the Design System is written from this run's screens: exploring and capturing every page first, then writing and photographing the Design System, then putting its parts in place in every frame");
  else if (capturesFirst) say(`${stale} frame(s) record less than the Design System is built from: capturing every frame first, then writing and photographing the Design System, then putting its parts in place in every frame`);
  else if (work === "asked" && plan.system) await writeSets();
  /* Not written, photographed or checked this run: not asked for, on hold, or not offered on this platform. */
  const systemSkipped = work !== "asked" || !plan.system || codeNothing;

  /* ---- 4. build and serve */
  const buildAt = Date.now();
  /* The adapter's prepare first (build when stale, the project's prepare command): the build and every picture use what it made. */
  {
    const prepared = await prepareApp(plan, { root: ROOT, canvasDir: CANVAS_DIR, settings, platform: plan.platform, slug, say });
    if (!prepared.ok) {
      console.error(`snap: ${prepared.problem}`);
      process.exit(1);
    }
    if (prepared.line) say(prepared.line);
  }
  const startApp = () =>
    productionApp({
      root: ROOT,
      canvas: slug,
      port: Number(source.port ?? 3055),
      pinned: has("port") && !source.reuse,
      reuse: source.reuse,
      ...(source.from === "settings" ? { reuseReason: CAPTURE_FROM_DEV } : {}),
      ...(plan.production ?? {}),
      ...buildOptions(settings),
      say,
    });
  /* A device app is photographed on its device, and a stack with no production server of its own in the reviewer's running app:
     neither is built here, and nothing is ever built with Next unless the app is a Next app. */
  let app;
  if (onDevice && !plan.browserExplorer) app = { base: null, stop: () => {} };
  else if (!plan.production && !source.reuse) {
    if (!settings.appUrl) {
      console.error(`snap: this app's stack has no production server of its own, so the run uses the reviewer's running app: write its address as "appUrl" in design-canvas/settings.json, or "buildCommand" and "serveCommand" for a production build`);
      process.exit(2);
    }
    /* An address the install has just written is asked now, for its lanes; the start line named the setting. */
    if (!server.base) server = await chooseServer(settings.appUrl);
    app = { base: settings.appUrl.replace(/\/+$/, ""), stop: () => {} };
  } else app = await startApp();
  /* A generated set that does not compile (a part its file does not export the way the index read it) must never cost the
     canvas: the sets are written empty, the app built again, and the failure listed for judgment. */
  const systemBroke = [];
  if (app.error && /build failed/.test(app.error) && existsSync(path.join(CANVAS_DIR, "generated", "system.tsx"))) {
    writeFileSync(path.join(CANVAS_DIR, "generated", "system.tsx"), '// @ts-nocheck\nimport type { SystemDeclaration } from "../core/system";\n\nexport const GENERATED: SystemDeclaration = { sets: [] };\n');
    say("the build failed with the generated Design System sets in it: building again without them");
    app = await startApp();
    if (!app.error) systemBroke.push("the generated Design System sets broke the app's build and were left out: run system-generate.mjs, then build, and fix or exclude the part the build names");
  }
  timings.push(["build", Date.now() - buildAt]);
  if (app.error) {
    console.error(`snap: ${app.error}`);
    process.exit(app.code ?? 1);
  }

  /* ---- 4b. an iPhone app's Design System is cut from screens that say where each part sits: the scope's frames photographed
     before the parts were wrapped as they are now are photographed again (only those), then the sets are written again from
     what they recorded, then the app is built again when that changed its cells. The pages are not explored again for it. */
  const placesParts = work === "asked" && plan.system && onDevice && typeof adapter?.markParts === "function";
  /* The route an iPhone Design System takes (measured: drawing every part and token takes the app a minute or two; holding a
     press on each Pressed cell and photographing the screens again take several more): the parts and tokens first, the rest
     after the link (ios/later.mjs). */
  const iosLater = placesParts && plan.platform === "ios";
  let placedScope = false;
  if (placesParts) {
    const { readSystemScope, shotsOf } = await import("./system-generate.mjs");
    const { markedHash } = await import("./ios/part-lines.mjs");
    const kept = readSystemScope(CANVAS_DIR);
    const scopeSlugs = shotsOf(CANVAS_DIR, { scope: kept?.scope ?? scopeAsked ?? "canvas", canvases: kept?.canvases ?? [] }).slugs;
    placedScope = scopeSlugs.length > 0;
    const declared = new Map();
    for (const one of scopeSlugs) {
      try {
        declared.set(one, new Set(((await screensFor(CANVAS_DIR, one)).screens ?? []).map((screen) => screen.id)));
      } catch {
        /* No declaration read: every frame of it counts. */
      }
    }
    const stale = unplacedFrames(CANVAS_DIR, scopeSlugs, markedHash(CANVAS_DIR), { declared });
    /* An iPhone Design System read from the code needs no screen to be drawn: the frames are photographed again after the
       link, in the background (ios/later.mjs), with Pressed and the parts cut from their screens. */
    if (!iosLater) for (const { slug: one, frames } of stale)
      await step(`photographing ${frames.length} frame(s) of ${one} again, so they record where each Design System part sits`, tool(plan.capture), ["--canvas", one, "--only", frames.join(",")], { must: false });
    /* Where It's Used: each frame's record of where the parts sit, written into it by set (no frame photographed again). */
    if (placedScope) await step("recording where each Design System part is used", tool("system-generate.mjs"), ["--parts-in-place"], { must: false });
    if (stale.length > 0 && !iosLater) {
      await writeSets();
      const again = await prepareApp(plan, { root: ROOT, canvasDir: CANVAS_DIR, settings, platform: plan.platform, slug, say });
      if (!again.ok) {
        console.error(`snap: ${again.problem}`);
        process.exit(1);
      }
      if (again.line) say(again.line);
    }
  }

  /* ---- 5 to 7. explore, capture, check */
  /* A first run does everything; a run after it, only what changed: pages whose code moved are explored again (the explorer's
     cache), frames whose code or declaration moved are captured, Design System sets whose code moved are shot. `--all` redoes
     everything. Eight lanes on a production build, which carries them; fewer on a dev server (`serverChoice`). */
  const everything = has("all") || capturesFirst;
  const routes = routesValue ? ["--routes", routesValue] : [];
  /* The tablet and the phone as the run asked for them (`deviceArgs`, read before the build). */
  const deviceFlags = devices.flags;
  const systemManifest = path.join(CANVAS_DIR, "shots", "_system", "manifest.json");
  const firstSystem = !existsSync(systemManifest);
  /* The Design System is photographed beside the explorer, two pages at a time, so the canvas's link waits for it only when it takes
     longer than the screen work. */
  /* A whole Design System from the code is photographed by its measured route (`photographRoute`): every part at once when it
     fits in about a couple of minutes, else the core first, before the link, and the rest after it in the background. */
  const route = fromCode && !systemSkipped && (firstSystem || everything) ? codeRoute(CANVAS_DIR) : null;
  if (route) say(`the Design System from the code: ${route.core.length + route.rest.length} part(s), about ${route.seconds}s to photograph, so ${route.route === "all" ? "every part at once" : `the core first (${route.core.length} parts: tokens, buttons, fields, selects, toggles, cards, menus, dialogs, navigation, badges) and the other ${route.rest.length} in the background after the link`}`);
  const photographSystem = () =>
    route?.route === "core first"
      ? step("photographing the Design System's core", tool("system-capture.mjs"), [...(app.base ? ["--url", app.base] : []), "--lanes", String(CODE_SYSTEM_LANES), "--only", route.core.join(","), "--pending", String(route.rest.length)], { must: false })
      : step(firstSystem || everything ? "photographing the Design System" : "photographing the Design System parts that changed", tool("system-capture.mjs"), [...(app.base ? ["--url", app.base] : []), "--lanes", fromCode && (firstSystem || everything) ? String(CODE_SYSTEM_LANES) : "2", ...(firstSystem || everything ? [] : ["--skip-unchanged"]), ...(iosLater ? ["--no-pressed"] : [])], { must: false });
  /* Captured first, the Design System is written and photographed after the screens (below). */
  let systemRun = systemSkipped || capturesFirst ? Promise.resolve({ status: 0, output: "" }) : photographSystem();
  /* The core of a Design System from the code is photographed alone, before the explorer opens its lanes on the same app: beside
     them, a dev server compiling every page for the explorer made the core's batches wait past their load time. */
  if (route?.route === "core first") await systemRun;
  /* Only the Design System asked for again, every canvas up to date (`systemOnly`): no page is explored, captured or checked. */
  /* An iPhone app's Design System needs no explorer: its scope's screens were photographed again above where they had to be. */
  const placedOnly = placedScope && !has("all") && !argOf("canvas") && !routesValue && !together;
  /* Built from the code, the Design System is part of every run, never a request for it alone: only `--system-scope` asks that. */
  const onlySystem = placedOnly || systemOnly({ canvasDir: CANVAS_DIR, slugs: before, asked: work === "asked" && plan.system && Boolean(scopeAsked), firstSystem, capturesFirst, all: has("all"), named: argOf("canvas"), routes: routesValue, together, device: onDevice });
  if (onlySystem)
    say(
      placedOnly
        ? "only the Design System: it is cut from the screens the canvases already hold, so no page is explored again"
        : "only the Design System: every canvas's last run reached its verdict, so no page is explored, captured or checked again",
    );
  /* A device app is explored on its device, which settings name: no address, lanes or browser sizes (`explorerStep`). */
  const exploring = explorerStep(plan, { slug, appBase: app.base, routes, deviceFlags, everything, explorerFlags: narrowing, lanes: server.lanes });
  /* One app on one device: the Design System's pictures launch the same app on the same simulator or emulator, so a device
     explorer starts once they are in (`deviceExplorerTurn`). A web explorer runs beside them. */
  if (!onlySystem && onDevice) {
    const { laterRunning } = await import("./ios/later.mjs");
    const stuck = await deviceExplorerTurn({ systemRun, laterRunning: () => plan.platform === "ios" && laterRunning(CANVAS_DIR), say });
    if (stuck) {
      console.error(`snap: ${stuck}`);
      process.exit(1);
    }
  }
  const explore = onlySystem ? { status: 0, output: "" } : await step(exploring.label, tool(plan.explorer), exploring.args);
  /* A phone explorer names the controls it did not follow, since they open a surface outside the app. A step's own output
     shows only when it fails, so those lines are said here; an explorer that offers none says none. */
  if (!onlySystem && plan.explorer === "explore-device.mjs") {
    const written = path.join(CANVAS_DIR, "generated", `${slug}.json`);
    const { closingLines } = await import("./explore-device.mjs");
    if (typeof closingLines === "function" && existsSync(written))
      for (const line of closingLines(JSON.parse(readFileSync(written, "utf8")), { file: `design-canvas/generated/${slug}.json` }).slice(2)) say(line);
  }
  /* Each page its own canvas: the explorer's output taken apart by page, each page written as the explorer writes a canvas, and
     declared once. The Design System canvas and the run's own file are never a page's name. */
  const canvases = (() => {
    if (onlySystem) return [];
    if (together) return [{ slug, title: null }];
    const run = JSON.parse(readFileSync(path.join(CANVAS_DIR, "generated", `${slug}.json`), "utf8"));
    const pages = pageCanvases(run, { taken: ["design-system", slug], single: argOf("canvas") });
    /* A whole-app run's place of each canvas (`order`, from pageCanvases): the canvas list and flows.ts follow it. */
    const orders = new Map(pages.filter((page) => Number.isInteger(page.order)).map((page) => [page.slug, page.order]));
    for (const page of [...pages].sort((a, b) => (orders.get(a.slug) ?? Infinity) - (orders.get(b.slug) ?? Infinity))) {
      writeExplored(CANVAS_DIR, page.slug, page.explored);
      declare(page.slug, { title: page.title, order: orders.get(page.slug) ?? null, orders });
    }
    /* The canvas named whose every explorer frame was removed on the reviewer's word explores to no page: it stays this run's
       canvas, with no screens, so its capture, check and verdict say so (explorer-removals.mjs). */
    const named = argOf("canvas");
    if (pages.length === 0 && named && existsSync(path.join(CANVAS_DIR, "project", "canvases", `${named}.ts`)) && explorerRemovals(CANVAS_DIR, named).length > 0) {
      say(`no page with a screen left: every screen the explorer found for ${named} was removed on the reviewer's word, so the ${named} canvas is kept with no screens`);
      return [{ slug: named, title: null }];
    }
    say(`${pages.length} page(s), one canvas each: ${pages.map((page) => page.title).join(", ")}`);
    return pages;
  })();
  /* Each canvas is unfinished until this run's verdict on it is written below: a run stopped before then leaves it failing the
     check, and only this run's own check of it is exempt (`explorerProblems` in check-canvas.mjs). */
  const exploredWith = { flags: narrowing, routes: routesValue };
  const rerun = (canvas) => (together ? { route: routesValue, together: true, explorer: exploredWith } : { route: canvas.route ?? routesValue, explorer: exploredWith });
  /* Each canvas keeps the scope it was explored within beside its frames, for the next run that names none (`scopeFor`). */
  for (const canvas of canvases) keepScope(CANVAS_DIR, canvas.slug, { routes: together ? routesValue : (canvas.route ?? routesValue), flags: narrowing });
  /* How many frames each canvas holds by hand and by exploring, read once its declaration is in place, beside the counts its last
     run recorded (`framesLine`). */
  const lastCounts = recordedCounts(CANVAS_DIR, canvases.map((canvas) => canvas.slug));
  const counts = frameCounts({
    canvasDir: CANVAS_DIR,
    slugs: canvases.map((canvas) => canvas.slug),
    loaded: await loadDeclarations(CANVAS_DIR).catch(() => null),
  });
  for (const canvas of canvases) recordSnapRun(CANVAS_DIR, canvas.slug, { ready: null, pid: process.pid, ...rerun(canvas), frames: lastCounts.get(canvas.slug) ?? null });
  /* A first Design System is finished before the screens are captured: a frame records the parts and hand-drawn copies it draws
     only when the Design System's pictures exist, and the setup cleanup below reads those records. So while the Design System is
     new, every frame of every canvas is captured, not only the ones that changed. */
  /* From the code, no frame is photographed again for the Design System: where each part is drawn is read from what the frames
     already recorded (`--parts-in-place`, after the captures below). */
  if (firstSystem && !systemSkipped && !fromCode) await systemRun;
  const systemNew = firstSystem && !systemSkipped && !fromCode && existsSync(systemManifest);
  /* Open is proved where it lands before the link is given: the canvas's Open button goes to the reviewer's own app (settings
     `appUrl`), so the check's live pass opens every frame captured since its last clean visit there, not on this build. With that
     app not answering, nothing can be proved, and the verdict says so in one line. */
  /* A device app's Open lands on its device, never in a browser: there is no reviewer's app to ask. */
  const appDown = onDevice ? null : await reviewerAppDown(settings.appUrl);
  if (appDown) say(`no check of the canvases: ${appDown}`);
  const results = [];
  const firstPass = new Map();
  /* The whole captures' frames and time, kept as this project's measured time per frame (the scope question's estimate). */
  const captured = { count: 0, ms: 0 };
  /**
   * A canvas whose capture stopped on one cause (`oneCauseOf`): its check is skipped, said now; the cause and the line saying the
   * page works only in development, when the capture found that, lead the list of what needs judgment at the end.
   */
  const stoppedOnOneCause = (canvas, capture) => {
    const { cause, devOnly } = oneCauseOf(capture.output);
    const line = cause ?? `the capture stopped on one cause (exit ${ONE_CAUSE_EXIT}), named in its last lines above`;
    say(`no check of ${canvas.slug}: its capture stopped on one cause, said in its last lines and at the end, so the canvas is NOT READY until that is fixed and snap runs again`);
    return { ...canvas, capture, check: null, cause: line, devOnly };
  };
  /* Canvases are captured and checked several at a time (`canvasesAtOnce`): a page's canvas holds a few frames, so one canvas
     after another left the lanes idle while each tool started its browser and proved its session. Each step's output is said
     whole when it ends, so the lines of two canvases never interleave. */
  const atOnce = canvasesAtOnce({ count: canvases.length, device: onDevice });
  const pooled = atOnce > 1 ? { whole: true } : {};
  const loopAt = Date.now();
  /* Four lanes: the reviewer's app is usually a dev server, which compiles each route on its first visit. A plain app's files are
     served as they are, so nothing compiles and sixteen lanes open it at once. */
  const checkLanes = servedAsIs ? 16 : DEV_SERVER_LANES;
  /* The fewest pages an explore or capture of this run settled on once the app's server dropped files (`fewerLanesLine`): the
     checks running at once share that many. */
  let settledPages = null;
  const settledFrom = (output) => {
    for (const [, n] of String(output ?? "").matchAll(/so the rest of this run opens (\d+) at a time/g)) settledPages = Math.min(settledPages ?? Infinity, Number(n));
  };
  settledFrom(explore?.output);
  const lanesNow = () => (settledPages === null ? checkLanes : Math.max(1, Math.floor(settledPages / atOnce)));
  const checkOne = (canvas) => {
    const of = canvases.length > 1 ? ` of ${canvas.slug}` : "";
    return step(`checking the canvas${of}`, tool("check-canvas.mjs"), ["--canvas", canvas.slug, "--lanes", String(lanesNow()), ...(plan.openLater ? ["--live-later"] : [])], { must: false, ...pooled });
  };
  /* The check starts the canvas's own server when none answers: started once here, never by two checks at once. */
  if (atOnce > 1 && !appDown) await step("starting the canvas server", tool("serve.mjs"), [], { must: false, ...pooled });
  /* The run's one progress: a unit per canvas, one for the Design System when it is built, and one for the end of the run, so the
     row is never full while the run goes on. */
  const titled = new Map(canvases.map((canvas) => [canvas.slug, canvas.title || canvas.slug.replace(/-/g, " ").replace(/^[a-z]/, (letter) => letter.toUpperCase())]));
  const inFlight = [];
  let canvasesDone = 0;
  const progress = (label) =>
    reportRunProgress(CANVAS_DIR, {
      label,
      done: canvasesDone,
      total: canvases.length + (systemSkipped ? 0 : 1) + 1,
      canvases: canvases.map((canvas) => ({ slug: canvas.slug, title: titled.get(canvas.slug) })),
    });
  if (canvases.length > 0) progress(capturingLabel([]));
  const outcomes = await inTurns(canvases, atOnce, async (canvas) => {
    inFlight.unshift(canvas.slug);
    progress(capturingLabel(inFlight.map((one) => titled.get(one))));
    const settled = (outcome) => {
      inFlight.splice(inFlight.indexOf(canvas.slug), 1);
      canvasesDone += 1;
      progress(capturingLabel(inFlight.map((one) => titled.get(one))));
      return outcome;
    };
    return settled(await captureAndCheck(canvas));
  });
  async function captureAndCheck(canvas) {
    const first = !existsSync(path.join(CANVAS_DIR, "shots", canvas.slug, "manifest.json"));
    const of = canvases.length > 1 ? ` of ${canvas.slug}` : "";
    const whole = first || everything || systemNew;
    const captureAt = Date.now();
    /* On a device, the frames that changed are named: the device capture photographs every frame it is not told to leave. */
    const due = onDevice && !whole ? await deviceRetakes({ root: ROOT, canvasDir: CANVAS_DIR, slug: canvas.slug }) : null;
    if (due?.length === 0) say(`nothing changed${of} since the last pictures: no frame is photographed again (--all takes every one)`);
    const capture =
      due?.length === 0
        ? { status: 0, output: "" }
        : await step(
            whole ? `capturing every frame${of}` : `capturing the frames that changed${of}`,
            tool(plan.capture),
            onDevice ? ["--canvas", canvas.slug, ...(whole ? ["--all"] : ["--only", due.join(",")])] : ["--canvas", canvas.slug, "--url", app.base, ...(server.dev ? [] : ["--no-warm"]), "--lanes", String(server.lanes), ...(whole ? ["--all"] : [])],
            { must: false, ...pooled },
          );
    settledFrom(capture.output);
    /* Only the frames it photographed: the ones it adopted from the explorer took no capture time. */
    if (whole && capture.status === 0) {
      captured.count += photographedFrames(capture.output, framesOf(CANVAS_DIR, canvas.slug));
      captured.ms += Date.now() - captureAt;
    }
    /* A capture that stopped on one cause (`ONE_CAUSE_EXIT`): that cause is the canvas's whole story, so its check is not run. */
    if (capture.status === ONE_CAUSE_EXIT) {
      const stopped = stoppedOnOneCause(canvas, capture);
      recordSnapRun(CANVAS_DIR, canvas.slug, { ...canvasOutcome(stopped), ...rerun(canvas), frames: counts.get(canvas.slug) });
      return stopped;
    }
    /* Captured first, a canvas is checked once the Design System's parts are in place in its frames. */
    if (capturesFirst) {
      firstPass.set(canvas.slug, capture);
      return null;
    }
    const check = appDown ? null : await checkOne(canvas);
    /* What this run measured frame by frame, kept for the canvas's first round's estimate (`snapPerFrame` in round-prints.mjs). */
    recordSnapTimes(CANVAS_DIR, canvas.slug, snapMeasures({ exploreOutput: explore?.output ?? "", checkOutput: check?.output ?? "", checkLanes: lanesNow() }));
    recordSnapRun(CANVAS_DIR, canvas.slug, { ...canvasOutcome({ capture, check, appDown }), ...rerun(canvas), frames: counts.get(canvas.slug) });
    return { ...canvas, capture, check };
  }
  for (const outcome of outcomes) if (outcome) results.push(outcome);
  if (capturesFirst) {
    await writeSets();
    systemRun = photographSystem();
    await systemRun;
    /* The parts in place: a plain part is its class, so every frame's record already says where each is drawn (and its raw
       controls, for the Cleanup tab): written into the frames, none photographed again. */
    const placed = await step("recording where each Design System part is drawn", tool("system-generate.mjs"), ["--parts-in-place"], { must: false });
    /* Parts that cannot be placed from what the frames recorded (not a plain app's classes): every frame is photographed again now
       that the Design System's pictures exist, so each records the parts it draws. */
    const retake = fromScreens && !servedAsIs && /^nothing to record/m.test(placed.output) && existsSync(systemManifest);
    if (retake)
      await inTurns(
        canvases.filter((canvas) => firstPass.get(canvas.slug)?.status === 0),
        atOnce,
        async (canvas) => {
          const of = canvases.length > 1 ? ` of ${canvas.slug}` : "";
          firstPass.set(canvas.slug, await step(`capturing every frame${of} again, with the Design System's parts`, tool(plan.capture), ["--canvas", canvas.slug, "--url", app.base, ...(server.dev ? [] : ["--no-warm"]), "--lanes", String(server.lanes), "--all"], { must: false, ...pooled }));
        },
      );
    /* Stopped on one cause in the first pass: already recorded, never checked. */
    const checked = await inTurns(
      canvases.filter((canvas) => firstPass.has(canvas.slug)),
      atOnce,
      async (canvas) => {
        const capture = firstPass.get(canvas.slug);
        const check = appDown ? null : await checkOne(canvas);
        recordSnapRun(CANVAS_DIR, canvas.slug, { ...canvasOutcome({ capture, check, appDown }), ...rerun(canvas), frames: counts.get(canvas.slug) });
        return { ...canvas, capture, check };
      },
    );
    results.push(...checked);
  }
  if (atOnce > 1) timings.push([`the ${canvases.length} canvases, ${atOnce} at a time`, Date.now() - loopAt]);
  if (!systemSkipped) progress("Photographing the Design System");
  const system = await systemRun;
  /* From the code: every frame says where each part is drawn, read from what it recorded, so the chips under each screen and each
     part's Where It's Used are current without photographing a frame again. */
  if (fromCode && !systemSkipped) await step("recording where each Design System part is drawn", tool("system-generate.mjs"), ["--parts-in-place"], { must: false });
  app.stop();
  recordTiming(CANVAS_DIR, "capture", captured);
  /* A whole Design System photograph, kept as this project's measured time per part. */
  /* Only a whole build is a measurement of the whole: the core's time is not the time per part of every part. */
  const systemTimed = route?.route === "core first" ? null : timings.find(([name]) => name === "photographing the Design System");
  if (systemTimed && system.status === 0) recordTiming(CANVAS_DIR, "system", { count: partsOf(CANVAS_DIR), ms: systemTimed[1] });
  /* The Design System canvas, checked once its pictures are finished: no part is drawn without its pictures, and a Design System
     that should exist and was never photographed fails here too. */
  const systemCheck = systemSkipped ? null : await step("checking the Design System", tool("check-canvas.mjs"), ["--canvas", "design-system"], { must: false });
  /* The cleanup, on every Design System run: what its parts and the screens show to clean up (components.mjs audit), for the
     Design System canvas's Cleanup tab. After the screens, whose hand-drawn copies it reads.
     It runs whenever the pictures were written, whatever the Design System run's exit: a part left out is no reason to skip it.
     Canvases this run did not capture (an exploration, a --together canvas, pages outside --routes) are not photographed again
     here, since a new picture marks a frame's comments consumed; the judgment list names them instead (`partsMissing`). */
  /* Every Design System run, not only the first (from the code, on the web and on iPhone alike): what to clean up changes as the
     parts and the screens do. */
  const audit = (!systemSkipped && existsSync(systemManifest)) || capturesFirst ? await step("finding what to clean up in the Design System", tool("components.mjs"), ["audit"], { must: false }) : null;

  /* ---- 8. serve */
  if (!systemSkipped) canvasesDone = canvases.length + 1;
  progress("Opening the canvas");
  const served = await step("serving the canvas", tool("serve.mjs"), []);
  /* The core went first: the rest is photographed now, in the background, while the canvas is open; the tab says so (`pending`
     in the manifest) until that run writes the whole Design System and its Cleanup again. */
  /* Whatever the core's exit: a set it could not photograph is named in its output, and the rest are still to be taken. */
  if (route?.route === "core first") {
    const restLog = path.join(CANVAS_DIR, "rounds", "system-rest.log");
    const capture = tool("system-capture.mjs");
    const audit = tool("components.mjs");
    const urlArgs = app.base ? ` --url ${JSON.stringify(app.base)}` : "";
    const rest = spawn("sh", ["-c", `${JSON.stringify(process.execPath)} ${JSON.stringify(capture)} --project ${JSON.stringify(ROOT)}${urlArgs} --lanes ${CODE_SYSTEM_LANES} --skip-unchanged && ${JSON.stringify(process.execPath)} ${JSON.stringify(audit)} audit --project ${JSON.stringify(ROOT)}; ${JSON.stringify(process.execPath)} ${JSON.stringify(tool("pass-system.mjs"))} --project ${JSON.stringify(ROOT)}`], {
      cwd: ROOT,
      detached: true,
      stdio: ["ignore", openSync(restLog, "w"), openSync(restLog, "a")],
    });
    rest.unref();
    say(`photographing the other ${route.rest.length} Design System part(s) in the background (pid ${rest.pid}, log design-canvas/rounds/system-rest.log); the Design System tab says so until they are in`);
  }
  const link = (served.output.match(/https?:\/\/\S+\/design-canvas\S*/) ?? [null])[0];

  /* ---- what needs judgment */
  const lines = (output, pattern) => output.split("\n").map((line) => line.trim()).filter((line) => pattern.test(line));
  /* A canvas left with no screens is the person's to decide: explore other pages onto it, or remove it. */
  const emptied = [];
  for (const { slug: one } of results) {
    let declared = [];
    try {
      declared = (await screensFor(CANVAS_DIR, one)).screens ?? [];
    } catch {
      continue;
    }
    const empty = emptyCanvasLines({ canvasDir: CANVAS_DIR, slug: one, screens: declared });
    if (empty.length > 0) emptied.push(empty.join("; "));
  }
  /* A run that explored the app and came back with no page of it has photographed nothing of the app, whatever else passed. */
  const noScreens = !onlySystem && canvases.length === 0 ? noScreenLine(explore.output) : null;
  const judgment = [
    ...(noScreens ? [noScreens] : []),
    /* A capture stopped on one cause first: fixing it is the whole of that canvas's next step. */
    ...results.flatMap(({ slug: one, cause, devOnly }) => (cause ? [cause, ...(devOnly ? [devOnly] : [])] : []).map((line) => `${results.length > 1 ? `${one}: ` : ""}${line}`)),
    ...emptied,
    ...systemBroke,
    ...poorNames,
    /* This run's pages it could not open, and an earlier run's that no run has opened since (`unopened-pages.mjs`). */
    ...rememberUnopened(CANVAS_DIR, explore.output).map(({ route, why }) => `a page the explorer could not open: ${route}: ${why}`),
    ...results.flatMap(({ slug: one, capture }) => lines(capture.output, /^- .*(does not have|does not prove|gave up|blank page)/).map((line) => `${results.length > 1 ? `${one}: ` : ""}a frame that does not prove its words: ${line.replace(/^- /, "")}`)),
    ...systemJudgment(system),
    ...(audit && audit.status !== 0 ? ["the Design System cleanup did not run: run components.mjs audit and read its lines"] : []),
    ...(audit ? cleanupPartial(partsMissing(CANVAS_DIR, results.map(({ slug: one }) => one))) : []),
    /* Every failure each check names, under its "FAILURE(S):" heading. */
    ...[...results, ...(systemCheck ? [{ slug: "design-system", check: systemCheck }] : [])].flatMap(({ slug: one, check }) => {
      if (!check) return [];
      const out = check.output.split("\n");
      const from = out.findIndex((line) => /^\d+ FAILURE\(S\):/.test(line.trim()));
      const listed = from === -1 ? [] : out.slice(from + 1).filter((line) => /^\s+- /.test(line)).map((line) => line.trim().replace(/^- /, ""));
      return listed.map((line) => `from the check${results.length > 1 || one === "design-system" ? ` of ${one}` : ""}: ${line.slice(0, 400)}`);
    }),
  ];
  console.log(`\n${"-".repeat(72)}`);
  for (const [name, ms] of timings) console.log(`  ${name.padEnd(46)} ${(ms / 1000).toFixed(0)}s`);
  console.log(`  ${"total".padEnd(46)} ${since()}`);
  /* One link for the hand-over: the canvas list once the project holds several canvases, else its one canvas (`handOverLine`). */
  const declaredNow = await loadDeclarations(CANVAS_DIR).then(slugsOf).catch(() => []);
  console.log(`\n${handOverLine({ link, slugs: [...declaredNow, ...results.map(({ slug: one }) => one)], systemBuilt: existsSync(systemManifest) })}`);
  if (judgment.length === 0) console.log("nothing needs judgment: every page opened, every frame proves its words, every part rendered");
  else {
    console.log(`\n${judgment.length} thing(s) need judgment, the agent's part:`);
    for (const one of judgment.slice(0, 40)) console.log(`  - ${one}`);
    if (judgment.length > 40) console.log(`  - and ${judgment.length - 40} more in the steps' output above`);
  }
  /* The waiter, started at the hand-over, for each canvas none listens for (`round-prints.mjs`). */
  const waiter = waiterLines({ canvasDir: CANVAS_DIR, slugs: results.map(({ slug: one }) => one), project: has("project") ? ROOT : null });
  if (waiter.length > 0) console.log(`\n${waiter.join("\n")}`);
  /* How the canvases' size came about, against their last runs: a canvas that grew by exploring shows it here. */
  const frames = framesLine({ counts: new Map(results.map(({ slug: one }) => [one, counts.get(one)]).filter(([, count]) => count)), last: lastCounts });
  if (frames) console.log(`\n${frames}`);
  const verdict = snapVerdict({ results, systemCheck, appDown, noScreens });
  /* Only a run that ends ready reaches the reviewer's canvas: every canvas it made in one pass, after the run's verdict is in each
     canvas's record (`endSnapRecords`), so a canvas whose own check passed in a run that did not is never shown. */
  endSnapRecords(CANVAS_DIR, results.map(({ slug: one }) => one), verdict.ready);
  if (verdict.ready) for (const line of await passRound({ canvasDir: CANVAS_DIR, slugs: results.map(({ slug: one }) => one) })) console.log(line);
  /* The rest of an iPhone Design System, after everything here: its frames, Pressed and Cleanup again use the same phone. */
  if (iosLater && !systemSkipped) {
    const { startLater } = await import("./ios/later.mjs");
    const started = startLater({ root: ROOT, canvasDir: CANVAS_DIR });
    console.log(started ?? "the rest of the Design System is still being added in the background from an earlier run: design-canvas/rounds/system-later.log");
  }
  console.log(`${frames ? "" : "\n"}${verdict.line}`);
  process.exit(verdict.ready ? 0 : 1);
}
