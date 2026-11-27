#!/usr/bin/env node
/**
 * design-canvas — one command per round.
 *
 *   node <skill>/tool/round.mjs --canvas tasks --only tasks-overview,tasks-detail,tasks-tip-hover --drain c40,c41 \
 *     --shown-on c40:tasks-detail,c41:tasks-tip-hover
 *
 * The facts a round needs (the app's address, the saved session, the browser and the login route) are written once in
 * `design-canvas/settings.json`. The phases run in this order, stopping at the first thing that fails, so nothing later runs on a foundation that is wrong:
 *
 *   1. settings     the app's address, session, browser and login route, read once (`project-settings.mjs`). No default port.
 *   1b. kit         the three core files the app compiles, compared with the skill's and brought current by the installer when
 *                   they are behind, as snap and an exploration round do (`currentKit` in round-prints.mjs).
 *   2. declaration  read from the file (`screensFor` in dump-screens.mjs).
 *   3. the server   the app answers at its address, and the canvas's own server (`canvas-address.mjs`, started or reused) serves
 *                   this project's declaration: every declared frame must be one it knows. A server that has not reloaded the
 *                   edit yet is waited for; one that never knows the frames stops the run here.
 *   3b. retake      one line: how many frames of how many this round retakes, about how long the live pass (when asked), the
 *                   capture and the check's Open pass take by the times this canvas measured (`round-times.json`, written at
 *                   the end of every round), and the changed
 *                   files that reach the most frames (`round-prints.mjs`). The frames retaken are every frame changed since its
 *                   picture (its files or its declaration, by its stamp), plus those `--only` names and those the last capture
 *                   left failed: `--only` adds frames, it never leaves a changed one out. A retake estimated at more than five
 *                   minutes adds one line with the count and the time, for the reviewer, and the round goes on.
 *   4. preflight    the declaration lint, the claims against the shipped copy, the comments that would be left homeless,
 *                   the steps and network rules, real-code mode's option and parity checks (`parity.mjs`, which runs on its own
 *                   under `--no-preflight`). Seconds (`preflight.mjs`). Only with `--live` (or `--live-all`, `liveWanted`) does
 *                   it also open the frames about to be captured (`--only`, or what `capture.mjs --plan` says changed) on the
 *                   served app, except a frame it proved before with nothing it depends on changed since: by default the
 *                   capture is each frame's one open, and a wrong step or claim is its failed frame, named on its own line.
 *                   Each exploration's mode is said in one `mode:` line before it.
 *   4b. prepare     only where the platform's adapter has a `prepare` (build when stale, hot reload, the Metro check, the
 *                   project's prepare command; `prepareApp` in snap.mjs), before anything opens or photographs the app. A failure
 *                   stops the round.
 *   5. capture      the frames of 3b (whichever changed, and those named) against the running dev server, which also re-pins the
 *                   comments of any frame that left the declaration, runs each screen's click steps, and prints the visual
 *                   change report (`capture.mjs`). A phone app with its adapter is photographed on its device instead
 *                   (`capture-device.mjs`, `runPlan` in snap.mjs), the frames named and those out of date by their stamps, with no
 *                   app address; one whose adapter the skill lacks is refused before anything runs. A frame changed since its
 *                   picture that still has it after the capture (failed, or never reached) is named in the last lines, and the
 *                   round fails on it.
 *   5b. system      only with `--system`, when the reviewer asked for the Design System (`roundSystemWork`): its parts whose
 *                   code this round changed are photographed again (`system-capture.mjs --skip-unchanged`, which ends before a
 *                   browser starts when none did), then the Design System canvas is checked (`check-canvas.mjs --canvas
 *                   design-system`): no part drawn without its pictures. Without the flag it is left as it was last
 *                   photographed, and one line says so; on hold, even with it. A failing Design System fails the round,
 *                   after the canvas's own check has run.
 *   6. drain        `--drain c1,c2`: the comments the agent worked are marked consumed after the capture succeeded, never before
 *                   (consumed is the agent's word, and a capture that failed did not deliver the work). Skipped if the capture
 *                   reported problems. A note is marked worked only once the new picture that shows its fix was opened
 *                   (`opened-pictures.mjs`), which a picture this round just took cannot have been: such a note waits, and the
 *                   others drain as before.
 *   7. check        the oracle, once, by itself (`check-canvas.mjs`): its verdict is carried into the round's last line. Its Open
 *                   pass visits only the frames whose route, steps or network rules changed since their Open was last proved,
 *                   or that were never proved (`markRetaken` in live-pass.mjs); `--live-all` visits every one. It always
 *                   runs, except while notes wait for a look: then it runs after they are marked, from the command the last line
 *                   names, since it would fail on exactly those notes.
 *   8. contact sheet  before beside after for every frame that changed, with the changed box drawn on it, as a PNG whose path
 *                   is the last thing printed (`contact-sheet.mjs`); a long one in pages of at most 30,000 px, each named. Above it, per exploration option photographed, the controls
 *                   and labels of today's screen that the option no longer shows, for the hand-over.
 *
 * The last line is the verdict: `ROUND PASS`, or `ROUND FAIL: <the phase that stopped it>`, each followed by the check's own verdict
 * (`check: PASS`, `check: FAIL (<count>): <kinds>`), and by the `--remove-frame` command when the capture failed only on
 * exploration frames that failed in the capture before it too (`removeFrameHint`), or
 * `ROUND CAPTURED: open <the contact sheet>, then mark ... and check ...` when notes wait for a look at their new pictures. Exit codes:
 * 0 pass, 1 a phase found problems, 2 the round could not start, 3 captured with notes waiting for a look (not done: the last
 * line names the three steps left), 6 comments sent since the work began joined this round before anything was photographed
 * (`ROUND JOINED`: work them, then run it again; late-join.mjs). A round that passes prints the comments sent once its capture
 * began, above its verdict, and the next work begins with them. `--retake-ok`, which once started a long retake, is still
 * accepted and changes nothing.
 *
 * It does not build: it captures against the server already running at `appUrl`, which is what makes a round a few
 * seconds. A canvas being proved for a review is still captured against a production build (`capture-run.mjs`, SKILL.md step 5).
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

import { deadAddressLine, unreachable } from "./app-reachable.mjs";
import { checkFetchedLogin, die, guardCrashes, requireStorageState, waitForServedFrames } from "./browser-guards.mjs";
import { spawnCollected, spawnTracked } from "./browser-lifecycle.mjs";
import { canvasAddress } from "./canvas-address.mjs";
import { ONE_CAUSE_EXIT } from "./capture-breaker.mjs";
import { commentsFileFor, keptLine, parseShownOn } from "./comment-integrity.mjs";
import { buildContactSheet } from "./contact-sheet.mjs";
import { gatesFor, oldPictureLine, owedFirst, readRun } from "./capture-gates.mjs";
import { checkDevServer } from "./dev-server.mjs";
import { screensFor } from "./dump-screens.mjs";
import { checkToOpen, preflightFile, readMemory } from "./live-pass.mjs";
import { explorationMode, modeLine } from "./parity.mjs";
import { splitForLook, whatToOpen } from "./opened-pictures.mjs";
import { loadSettings, requireAppUrl } from "./project-settings.mjs";
import { undrainedIn } from "./reminders.mjs";
import { asking, carried } from "../core/note-state.mjs";
import { removedControls, removedLines } from "./visual-delta.mjs";
import { declStamp, fileStamp, staleFrames } from "./recapture.mjs";
import {
  changedNotNamed,
  changedNotNamedLine,
  currentKit,
  longRetakeLine,
  liveToOpen,
  otherAppLines,
  liveWanted,
  preflightArgs,
  readRoundTimes,
  recordRoundTimes,
  retakeEstimate,
  retakeLine,
  retakeReasons,
  removeFrameHint,
  roundSystemWork,
  stillOldLine,
  unworkedLine,
  unworkedNotes,
  waiterLines,
} from "./round-prints.mjs";
import { handoffFiles, readMarker } from "./wait-handoff.mjs";
import { captureBegan, JOIN_EXIT, readAgent, reportRun } from "./agent-status.mjs";
import { lateCheckpoint } from "./late-join.mjs";
import { passRound } from "./passed-state.mjs";
import { batchHoldLine, currentBatch, waitingLine } from "./questions.mjs";
import { projectFrom, TOOL_DIR, toolCommand, withProject } from "./project-root.mjs";

/* The project this run works on (`--project`, else the git top of the working directory) and its canvas folder. */
const { root: ROOT, canvasDir: CANVAS_DIR } = projectFrom();
await (await import("../scripts/catch-up.mjs")).startOfRun({ who: "round", root: ROOT });
const argv = process.argv.slice(2);
/* Every declared wait kept whole in this round's capture (`FULL_WAITS_FLAG` in capture-breaker.mjs). */
if (argv.includes("--full-waits")) process.env.CANVAS_FULL_WAITS = "1";
const argOf = (name) => {
  const at = argv.indexOf(`--${name}`);
  return at === -1 ? undefined : argv[at + 1];
};
const has = (name) => argv.includes(`--${name}`);
const list = (text) => (text ?? "").split(",").map((one) => one.trim()).filter(Boolean);

const started = Date.now();
const timings = [];
const say = (line) => console.log(`[round ${((Date.now() - started) / 1000).toFixed(1)}s] ${line}`);

/** What stopped the round, for the last line. */
let stopped = null;
/** The contact sheet, once it exists: `report()` runs from several places and must be able to ask. */
let sheet = null;
/** The check's verdict line in its output: its last `PASS` or `FAIL` line, whatever its other lines printed after it. */
const verdictIn = (output) => output.split("\n").map((line) => line.trim()).findLast((line) => /^(PASS|FAIL)\b/.test(line)) ?? null;
/** The check's own last line, once it has run, and the Design System check's: carried into the round's verdict. */
let checkVerdict = null;
let systemVerdict = null;
/** The notes that wait for a look at their new pictures (`splitForLook`), once the drain phase has asked. */
let look = null;
/** The three steps left when notes wait for a look: open the pictures, mark the notes, run the check. */
const capturedLine = () =>
  `ROUND CAPTURED: open ${whatToOpen({ root: ROOT, canvasDir: CANVAS_DIR, slug: canvasSlug, pictures: look.pictures })} with the Read tool, ` +
  `then mark the notes worked with ${toolCommand("drain.mjs")} --canvas ${canvasSlug} --ids ${look.waiting.join(",")}` +
  `${look.shownWaiting ? ` --shown-on ${look.shownWaiting}` : ""} and check with ${toolCommand("check-canvas.mjs")} --canvas ${canvasSlug}` +
  `${look.reinstall ? `. ${look.reinstall}` : ""}`;
/** The frames changed since their picture that still show it after the capture (`stillOldLine`), once it has run. */
let stillOld = [];
/** The frames on the record of failed captures, in one line (`oldPictureLine`), once the capture has run. */
let oldLine = null;
/** The `--remove-frame` hint for exploration frames that failed again (`removeFrameHint`), once the capture has said so. */
let frameHint = null;
/** The frames of another app this round did not retake, whose changes the stamps cannot see (`otherAppLines`), once the capture has run. */
let otherApp = [];
const finalLine = (reason) => {
  const checks = [checkVerdict ? `check: ${checkVerdict}` : null, systemVerdict ? `design system: ${systemVerdict}` : null].filter(Boolean);
  if (!reason && !stopped && look?.waiting.length) return `${capturedLine()}${systemVerdict ? ` (design system: ${systemVerdict})` : ""}`;
  return `${reason ? `ROUND FAIL: ${reason}` : stopped ? `ROUND FAIL: ${stopped}` : "ROUND PASS"}${checks.length > 0 ? ` (${checks.join("; ")})` : ""}${!reason && stopped && frameHint ? `; ${frameHint}` : ""}`;
};
/** The mark of a round that has not passed yet: the next run continues it as a retry. A round that passes takes it away. */
const OPEN = "open";
guardCrashes({ who: "round", tail: (reason, print = console.log) => print(finalLine(reason)) });

const canvasSlug = argOf("canvas") ?? "main";
if (!/^[a-z0-9][a-z0-9-]*$/.test(canvasSlug) || canvasSlug.includes("--"))
  die("round", `refusing --canvas "${canvasSlug}": a canvas slug is lowercase letters, digits and single dashes only`);
if (has("no-check")) die("round", "refusing --no-check: every round ends with the automatic check, Open on every frame it photographed included");
/* One batch of work and one batch to approve: no round runs while this work's questions wait for answers (questions.mjs). */
{
  const hold = batchHoldLine(currentBatch(CANVAS_DIR, canvasSlug, readAgent(CANVAS_DIR, canvasSlug)?.startedAt ?? null), canvasSlug);
  if (hold) die("round", hold);
}
const only = list(argOf("only"));
const drain = list(argOf("drain"));

/* ------------------------------------------------------------------ 1. the settings, once */

const settings = loadSettings(CANVAS_DIR, "round");
if (has("show-settings")) {
  const relative = (file) => (file ? path.relative(ROOT, file) : null);
  console.log(
    JSON.stringify(
      {
        file: relative(settings.file),
        appUrl: settings.appUrl,
        port: settings.port,
        storageState: relative(settings.storageState),
        browserChannel: settings.browserChannel,
        loginRoute: settings.loginRoute,
        locales: settings.locales.map(relative),
      },
      null,
      2,
    ),
  );
  process.exit(0);
}
/* The tools this round uses, by the project's platform (`runPlan` in snap.mjs): a phone app with its adapter is photographed on its
   device, with no app address; one whose adapter the skill lacks is refused before anything runs. */
/* A copy of the tools without their subfolders (as some tests make) cannot load snap.mjs, whose check-canvas.mjs needs server/: it
   runs today's browser round, as a project with no platform found does. */
const platforms = await import("./snap.mjs").catch((error) => {
  if (error?.code === "ERR_MODULE_NOT_FOUND") return null;
  throw error;
});
const plan = platforms
  ? platforms.runPlan(await platforms.projectAdapter(ROOT), settings)
  : { kind: "web", platform: "web", capture: "capture.mjs", system: true, openLater: false, prepare: null };
const platformName = (platform) => platforms?.platformName(platform) ?? platform;
if (plan.kind === "missing") die("round", plan.problem);
const onDevice = plan.kind === "device";
const appUrl = onDevice ? (settings.appUrl ?? null) : requireAppUrl(settings, "round");
/* The environment wins over the file. Every tool this round runs reads the same two, in the same order. */
const env = process.env;
const storageState = env.CANVAS_STORAGE_STATE ?? settings.storageState ?? undefined;
const browserChannel = env.CANVAS_BROWSER_CHANNEL ?? settings.browserChannel ?? undefined;
const loginRoute = env.CANVAS_LOGIN_ROUTE ?? settings.loginRoute ?? undefined;
if (onDevice) say(`${canvasSlug}: the ${platformName(plan.platform)} app, photographed on its device`);
else {
  requireStorageState("round", storageState, appUrl);
  say(`${canvasSlug} on ${appUrl}${storageState ? ", saved session" : ""}${browserChannel ? `, ${browserChannel}` : ""}`);
}
/* A round runs against the dev server, which shows an edit at once; a production build there would need a full rebuild per
   edited screen. Refused in seconds, before the declaration is read (`dev-server.mjs`). */
{
  const server = await checkDevServer({ appUrl, root: ROOT });
  if (server.problem) die("round", server.problem);
}
/* The kit the app compiles, current before anything is photographed: a project behind the skill is installed again, as snap does. */
{
  const left = await currentKit({ root: ROOT, say });
  if (left.length > 0) die("round", left.join("\n"));
}

/** One phase, timed. `run` returns an exit code, or a promise of one. */
async function phase(name, run) {
  const at = Date.now();
  const code = await run();
  timings.push([name, Date.now() - at, code]);
  return code;
}
/**
 * A child tool runs without blocking this process (`spawnTracked`), so a signal reaches the child, the child closes its own
 * browser, and a SIGKILL of the round still takes the child's browser with it. See browser-lifecycle.mjs.
 */
const node = (script, args, extra = {}) => spawnTracked(process.execPath, [path.join(TOOL_DIR, script), ...withProject(args, ROOT)], { cwd: ROOT, env, ...extra });
/**
 * What stopped the round and with which code (2: the phase could not begin, 1: it ran and found problems, ONE_CAUSE_EXIT: the
 * capture stopped a page whose frames all failed the same way, and said the cause in one line).
 */
let stoppedCode = 1;
const stop = (name, code) => {
  const oneCause = name === "capture" && code === ONE_CAUSE_EXIT;
  stopped = code === 2 ? `${name}: the run could not start` : oneCause ? `${name} stopped on one cause, named in its last lines above` : `${name} found problems`;
  stoppedCode = code === 2 ? 2 : oneCause ? ONE_CAUSE_EXIT : 1;
  return code;
};

/* ------------------------------------------------------------------ 2. the declaration, read once */

const roundsDir = path.join(CANVAS_DIR, "rounds", canvasSlug);
/**
 * A retry is the same round: when the newest round of this canvas did not pass (its folder still holds `open`), this run
 * continues in that folder, so the "before" pictures stay the ones the round started from and never become its own first
 * attempt's (`keepOriginals` in visual-delta.mjs). A round that passes removes the mark, and the next run starts a new one.
 */
const roundDirs = () => {
  try {
    return readdirSync(roundsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && /^\d{8}-\d{6}$/.test(entry.name))
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
};
const newest = roundDirs().at(-1);
const unfinished = newest && existsSync(path.join(roundsDir, newest, OPEN)) ? newest : null;
const stamp = unfinished ?? new Date().toISOString().replace(/[-:]/g, "").replace(/\..*$/, "").replace("T", "-");
const roundDir = path.join(roundsDir, stamp);
mkdirSync(roundDir, { recursive: true });
writeFileSync(path.join(roundDir, OPEN), `${new Date().toISOString()}\n`);
/* The page shows the agent at work until this round's verdict, and refreshes itself when it passes (agent-status.mjs). */
reportRun({ canvasDir: CANVAS_DIR, slugs: [canvasSlug], step: "Capturing screens" });
if (unfinished) say(`continuing round ${stamp}: it did not pass, so its pictures from before its first attempt stay the "before"`);
/**
 * A checkpoint (late-join.mjs): comments sent since the work began join this round while nothing is photographed yet. The round
 * stops here, so the agent works them and runs it again with them in --only and --drain.
 */
async function joinLate() {
  const late = await lateCheckpoint({ canvasDir: CANVAS_DIR, slug: canvasSlug, mode: "join" });
  if (late?.error) say(`comments were sent while you work, but their prompt cannot be built (${late.error}): the next waiter takes them`);
  if (!late || late.error) return;
  console.log(
    `\n${late.text}\n\nROUND JOINED: nothing was photographed. Work ${late.ids.join(", ")}, then run the round again with the frames they change in --only and their ids in --drain`,
  );
  process.exit(JOIN_EXIT);
}
await joinLate();
let dumped = null;
{
  const code = await phase("declaration", async () => {
    try {
      dumped = await screensFor(CANVAS_DIR, canvasSlug);
      return 0;
    } catch (error) {
      console.error(`dump-screens: ${error.message}`);
      return 2;
    }
  });
  if (code !== 0) {
    stop("declaration", 2);
    console.log(`\n${finalLine()}`);
    process.exit(2);
  }
}
/* Each exploration's mode in one line (`parity.mjs`), so the agent can say how the options are built and why. */
for (const exploration of dumped.explorations ?? []) say(`mode: ${modeLine(explorationMode({ root: ROOT, exploration, screens: dumped.screens }))}`);
const declaredIds = (dumped.screens ?? []).map((screen) => screen.id);
const unknownOnly = only.filter((id) => !declaredIds.includes(id));
if (unknownOnly.length > 0) die("round", `--only names ${unknownOnly.map((id) => `"${id}"`).join(", ")}, which ${unknownOnly.length === 1 ? "is" : "are"} no screen on the ${canvasSlug} canvas`);

/* Each file hashed once, as the capture stamps it and the live pass remembers it: shared by the hints and the retake line. */
const hashes = new Map();
const hashOf = (rel) => {
  if (!hashes.has(rel)) hashes.set(rel, fileStamp(ROOT, rel));
  return hashes.get(rel);
};
/** The frames out of date by their stamps (`staleFrames`), worked out once, when first asked. */
let stale = null;
const staleNow = () => {
  if (stale) return stale;
  let shots = [];
  try {
    shots = JSON.parse(readFileSync(path.join(CANVAS_DIR, "shots", canvasSlug, "manifest.json"), "utf8")).shots ?? [];
  } catch {
    /* Never captured: no frame changed since a picture. */
  }
  stale = staleFrames({ frames: dumped.screens ?? [], shots, hashOf, declOf: (frame) => declStamp(frame, dumped, settings), root: ROOT }).stale;
  return stale;
};

/* Before the capture, never a stop (`round-prints.mjs`): the notes of the current hand-off this round leaves unworked, so one
   round carries the whole batch, and with --only the frames changed since their picture that it does not name, retaken too. */
{
  const file = commentsFileFor(CANVAS_DIR, canvasSlug);
  if (file) {
    try {
      const comments = JSON.parse(readFileSync(file, "utf8")).comments;
      /* Only what a Hand Off carried, and not a note whose box waits on the reviewer's answer. */
      const line = unworkedLine(unworkedNotes({ comments: carried(comments).filter((one) => !asking(one)), drain, takenAt: readMarker(handoffFiles(CANVAS_DIR, canvasSlug).taken)?.at ?? null }));
      if (line) say(line);
    } catch {
      /* An unreadable comments file is the preflight's to report. */
    }
  }
}
/** The frames changed since their picture, or with none yet, that `--only` does not name: retaken too (`changedNotNamed`). */
let changedExtra = [];
if (only.length > 0) {
  try {
    changedExtra = changedNotNamed({ stale: staleNow(), only });
  } catch {
    /* Stamps that cannot be read leave the round to the frames named; the check after the capture reads them again. */
  }
  let noPicture = [];
  try {
    noPicture = staleNow().filter((one) => one.why === "no picture").map((one) => one.id);
  } catch {
    /* Counted with the changed frames when the stamps cannot be read again. */
  }
  const line = changedNotNamedLine(changedExtra, noPicture);
  if (line) say(line);
}
/** What the capture is asked for by name: the frames `--only` names, then every changed frame it does not. */
const named = [...only, ...changedExtra];

/* ------------------------------------------------------------------ 3. the server is this project's */

/* The canvas's own server (`canvas-address.mjs`), where the declared frames are served and the comments live. */
let canvasBase = null;
{
  const at = Date.now();
  /* The same one-line stop as the capture and the oracle (`app-reachable.mjs`), then the request that proves whose server it is. */
  const dead = appUrl ? await unreachable(appUrl) : null;
  if (dead) {
    stop("server", 2);
    console.error(`round: ${deadAddressLine(appUrl, dead)}`);
    console.log(`\n${finalLine()}`);
    process.exit(2);
  }
  const found = canvasAddress({ root: ROOT });
  if (found.error) {
    stop("server", 2);
    console.error(`round: ${found.error}`);
    console.log(`\n${finalLine()}`);
    process.exit(2);
  }
  canvasBase = found.base;
  const endpoint = `${canvasBase}/api/design-canvas/shots?canvas=${encodeURIComponent(canvasSlug)}&screens=1`;
  const response = await fetch(endpoint, { signal: AbortSignal.timeout(20_000) }).catch((error) => ({ failed: String(error?.cause?.code ?? error?.message ?? error) }));
  if (response.failed) {
    stop("server", 2);
    console.error(`round: ${deadAddressLine(canvasBase, response.failed)}`);
    console.log(`\n${finalLine()}`);
    process.exit(2);
  }
  checkFetchedLogin("round", endpoint, response, { storageState, appUrl, loginRoute });
  /* A 400 is the canvas route saying it has no canvas of this name: a canvas declared a moment ago that the server has not
     reloaded yet, which the wait below covers exactly as it covers frames it does not serve yet. */
  const notYet = !response.ok && response.status === 400;
  if (!response.ok && !notYet) {
    stop("server", 2);
    console.error(
      found.from === "app"
        ? `round: ${endpoint} answered ${response.status}. That is either not this project's dev server or not in dev mode; check "appUrl" in design-canvas/settings.json.`
        : `round: ${endpoint} answered ${response.status}. That is not this project's canvas server; stop it (node ${path.join(TOOL_DIR, "serve.mjs")} --stop) and run again.`,
    );
    console.log(`\n${finalLine()}`);
    process.exit(2);
  }
  const idsIn = async (answer) => new Set(((await answer.json()).screens ?? []).map((screen) => screen.id));
  const first = notYet ? new Set() : await idsIn(response);
  /* A declaration saved a moment ago may not be served yet: wait for the reload, within a bound, before calling it another app. */
  const waitMs = 30_000;
  let unknown = declaredIds.filter((id) => !first.has(id));
  if (unknown.length > 0) {
    say(`the server does not serve ${unknown.length} declared frame(s) yet; waiting up to ${waitMs / 1000} s for it to reload the declaration`);
    unknown = await waitForServedFrames(
      () =>
        fetch(endpoint, { signal: AbortSignal.timeout(20_000) })
          .then((again) => (again.ok ? idsIn(again) : new Set()))
          .catch(() => new Set()),
      declaredIds,
      { timeoutMs: waitMs },
    );
  }
  timings.push(["server", Date.now() - at, unknown.length > 0 ? 2 : 0]);
  if (unknown.length > 0) {
    stop("server", 2);
    console.error(
      `round: after ${waitMs / 1000} s the server at ${canvasBase} still does not know ${unknown.length} of this canvas's ${declaredIds.length} frames (${unknown.slice(0, 5).join(", ")}${unknown.length > 5 ? ", ..." : ""}). ` +
        (found.from === "app"
          ? `Either it never reloaded the declaration (save design-canvas/project/flows.ts again, or restart the dev server), or it is another app's dev server (a neighbor on the next port). Nothing was captured.`
          : `It never reloaded the declaration: read the screen list's error in design-canvas/rounds/server-log.txt, or restart the canvas server (node ${path.join(TOOL_DIR, "serve.mjs")} --stop, then run again). Nothing was captured.`),
    );
    console.log(`\n${finalLine()}`);
    process.exit(2);
  }
  say(`the server at ${canvasBase} serves all ${declaredIds.length} declared frames`);
}

/* ------------------------------------------------------------------ 4. the preflight */

/** The arguments the capture takes in every call below, so `--plan` and the real run select the same screens. */
const captureBase = ["--canvas", canvasSlug, "--url", appUrl];
/** The app's address for a tool that opens it, or nothing on a device, which has none. */
const urlArgs = appUrl ? ["--url", appUrl] : [];

/**
 * Which frames the preflight opens on the served app: the ones named with `--only`, or, when none are, the ones the capture
 * is about to photograph (it decides by stamp, and `capture.mjs --plan` says which without photographing anything). The claims
 * of exactly those frames are what the live pass decides before a capture pays for them.
 */
let planned = named;
/** The frames the capture will take (3b below), and whether the preflight's live pass runs: kept for the round's measured times. */
let retake = [];
const liveRuns = liveWanted(argv);
/* Asked under --no-preflight and --no-live too: the retake line below counts what the capture will take either way. */
if (only.length === 0 && onDevice) {
  /* On a device, the frames out of date by their stamps (or never photographed), after any the last capture left failed. */
  planned = [...new Set([...owedFirst({ run: readRun(CANVAS_DIR, canvasSlug), gates: gatesFor(ROOT), declared: new Set(declaredIds) }), ...staleNow().map((one) => one.id)])];
} else if (only.length === 0) {
  const asked = spawnSync(process.execPath, [path.join(TOOL_DIR, "capture.mjs"), ...withProject([...captureBase, "--plan"], ROOT)], { cwd: ROOT, encoding: "utf8", env });
  const line = (asked.stdout ?? "").split("\n").find((one) => one.startsWith("plan: "));
  if (asked.status !== 0 || line === undefined) {
    process.stdout.write(asked.stdout ?? "");
    process.stderr.write(asked.stderr ?? "");
    stop("capture", asked.status === 2 ? 2 : 1);
    report();
    process.exit(stoppedCode);
  }
  planned = line.slice("plan: ".length).split(",").filter(Boolean);
}

/* ------------------------------------------------------------------ 3b. the retake, counted and timed before it starts */

/**
 * How many frames the check's Open pass will visit once `retaken` are photographed: those whose Open this retake changes and any
 * still owed one (`checkToOpen`), or every frame with an Open under `--live-all`. Zero when the record cannot be read: the
 * estimate then leaves the check out, never the round.
 */
function checkCount(retaken) {
  try {
    if (has("live-all")) return (dumped.screens ?? []).filter((screen) => screen.url && !screen.explain && !screen.frozen).length;
    return checkToOpen({ canvasDir: CANVAS_DIR, slug: canvasSlug, screens: dumped.screens ?? [], retake: retaken, declaration: dumped, address: appUrl }).length;
  } catch {
    return 0;
  }
}

/**
 * The frames the capture will take: the plan, or with `--only` those named and every frame changed since its picture, plus the
 * frames the last capture left failed, which a capture in an agent's session takes first (`capture-gates.mjs`).
 */
retake =
  only.length > 0
    ? [...new Set([...owedFirst({ run: readRun(CANVAS_DIR, canvasSlug), gates: gatesFor(ROOT), declared: new Set(declaredIds) }), ...named])]
    : planned;
if (retake.length > 0) {
  /* A file that cannot be read for the reasons is left out of them; the count and the time still stand. */
  let reasons = { reach: [], declaration: 0, noPicture: 0, other: 0 };
  try {
    reasons = retakeReasons({ planned: retake, stale: staleNow() });
  } catch {
    /* The reasons are a help, never a stop. */
  }
  const live = !liveRuns ? 0 : has("live-all") ? retake.length : liveToOpen({ planned: retake, memory: readMemory(CANVAS_DIR, canvasSlug), hashOf }).length;
  const estimate = retakeEstimate({ live, capture: retake.length, check: checkCount(retake), ...readRoundTimes(CANVAS_DIR, canvasSlug) });
  say(retakeLine({ count: retake.length, total: declaredIds.length, estimate, reasons, liveAsked: liveRuns }));
  const long = longRetakeLine({ count: retake.length, estimate });
  if (long) say(long);
}

/* The adapter's prepare (build when stale, hot reload, the Metro check, the project's prepare command), before anything opens or
   photographs the app. Only a platform whose adapter has one: today's paths have none. */
if (plan.prepare) {
  let problem = null;
  const code = await phase("prepare", async () => {
    const prepared = await platforms.prepareApp(plan, { root: ROOT, canvasDir: CANVAS_DIR, settings, platform: plan.platform, slug: canvasSlug, say });
    if (prepared.line) say(prepared.line);
    problem = prepared.ok ? null : prepared.problem;
    return prepared.ok ? 0 : 1;
  });
  if (code !== 0) {
    console.error(`round: ${problem}`);
    stop("prepare", code);
    report();
    process.exit(code);
  }
}

/* The preflight runs the parity check; a round that skips the preflight still runs it, because it gates the round. */
if (has("no-preflight")) {
  const code = await phase("parity", () => node("parity.mjs", ["--canvas", canvasSlug]));
  if (code !== 0) {
    stop("parity", code);
    report();
    process.exit(code);
  }
}

if (!has("no-preflight")) {
  const asked = preflightArgs({ slug: canvasSlug, appUrl, planned, live: liveRuns, liveAll: has("live-all") });
  /* A device round has no app address: the preflight is not handed one. */
  const args = appUrl ? asked : asked.filter((one, at) => one !== "--url" && asked[at - 1] !== "--url");
  const code = await phase("preflight", () => node("preflight.mjs", args));
  if (code !== 0) {
    stop("preflight", code);
    report();
    process.exit(code);
  }
}

/* ------------------------------------------------------------------ 5. the capture */

/* When the preflight's live pass ran, it has just opened these frames, so their routes are compiled; nothing to warm. A frame it
   left alone (proved before, `live-pass.mjs`) was not opened, and with no live pass none was: their routes are warmed as usual,
   once per route. */
const opened = planned.length > 0 && liveRuns && readMemory(CANVAS_DIR, canvasSlug).lastRemembered.length === 0;
/* The frames on record as failed before this capture: one that fails again in it may be offered for removal (`removeFrameHint`). */
const failedBefore = readRun(CANVAS_DIR, canvasSlug).failed;
/* On a device: the plan's capture tool, for exactly the frames this round retakes; nothing to run when none is due. */
const deviceCapture = () => {
  if (retake.length === 0) {
    say("nothing changed since the last pictures: no frame is photographed again (--only adds a frame whose change the tool cannot see)");
    return 0;
  }
  return node(plan.capture, ["--canvas", canvasSlug, "--only", retake.join(",")]);
};
/* The last checkpoint before the capture; from here on a comment sent meanwhile is taken right after the round. */
await joinLate();
captureBegan(CANVAS_DIR, canvasSlug);
const captureCode = await phase("capture", () =>
  onDevice ? deviceCapture() : node("capture.mjs", [
    ...captureBase,
    ...(opened ? ["--no-warm"] : []),
    ...(named.length > 0 ? ["--only", named.join(",")] : []),
    /* How many frames at once: a fragile dev server carries fewer (`CANVAS_LANES` says the same, and reaches capture.mjs by itself). */
    ...(argOf("lanes") ? ["--lanes", argOf("lanes")] : []),
    "--delta-out", roundDir,
    "--keep-originals",
    /* This round runs the drain and the oracle itself, so the capture's own next steps would be wrong here; it says its own. */
    "--no-next",
  ]),
);
if (captureCode !== 0) stop("capture", captureCode);
/* Only a capture that found problems and reached its end in this round (it wrote its record) has failed frames to name. */
if (captureCode === 1) {
  const run = readRun(CANVAS_DIR, canvasSlug);
  if (Date.parse(run.at) >= started) frameHint = removeFrameHint({ slug: canvasSlug, explorations: dumped.explorations, taken: retake, before: failedBefore, after: run.failed });
}
/* Every frame changed since its picture was asked for: one that still has its old picture now (it failed, the capture stopped
   before it, or its device was not running) is read again from the stamps, named in the last lines, and the round fails on it. */
/* A frame on the record of failed captures (`capture-gates.mjs`) keeps the picture from before it, whatever this round named: the
   round is not ready while one is, and its line names them with the command that retakes exactly them (`oldPictureLine`). */
{
  const run = readRun(CANVAS_DIR, canvasSlug);
  oldLine = oldPictureLine({ run, declared: new Set(declaredIds), slug: canvasSlug });
  try {
    stale = null;
    stillOld = staleNow().filter((one) => (one.why === "edited" || one.why === "declaration") && !run.failed.includes(one.id)).map((one) => one.id);
  } catch {
    /* Stamps that cannot be read: the capture's own verdict stands. */
  }
}
if ((oldLine || stillOld.length > 0) && !stopped) stop("capture", 1);
/* Said after every capture, never a stop: a frame of another app is due only when its declaration changes or --only names it. */
otherApp = otherAppLines({ screens: dumped.screens, retaken: retake, slug: canvasSlug });

/* ------------------------------------------------------------------ 5b. the Design System parts this round changed */

/** The Design System check's exit code, once it has run: it fails the round only after the canvas's own check. */
let systemCheckCode = 0;

/* The Design System is built and kept up to date only on the reviewer's request (`--system`, `roundSystemWork`): then its sets
   whose code moved are photographed again, and none when nothing did (system-capture.mjs ends before a browser starts). Not while
   it is on hold, and only where the platform's adapter offers it (`capabilities.system`: never on a phone app without an adapter
   that does). A failure is said, and the round goes on: the screens are what it was asked for. */
const systemWork = roundSystemWork({ canvasDir: CANVAS_DIR, asked: has("system") });
const systemOffered = plan.system;
if (systemWork === "asked" && !systemOffered) say(`the Design System is not built for ${platformName(plan.platform)} apps: this platform's adapter does not offer it`);
if (systemWork === "off") say("the Design System is left as it was last photographed: a round retakes and checks it only with --system, when the reviewer asks for it");
if (systemWork === "hold" && has("system")) say("the Design System is on hold (system-generate.mjs --later): not photographed or checked, --system or not");
if (systemWork === "asked" && systemOffered) {
  const code = await phase("system", () => node("system-capture.mjs", [...urlArgs, "--skip-unchanged"]));
  if (code !== 0) say("the Design System parts that changed could not all be photographed: system-capture.mjs says why above");
  systemCheckCode = await phase("system check", async () => {
    const { status, output } = await spawnCollected(process.execPath, [path.join(TOOL_DIR, "check-canvas.mjs"), ...withProject(["--canvas", "design-system", "--canvas-url", canvasBase], ROOT)], { cwd: ROOT, env });
    systemVerdict = verdictIn(output) ?? `exit ${status}`;
    if (status !== 0) for (const line of output.split("\n").filter((one) => /^\s+- /.test(one))) say(`design system: ${line.trim().replace(/^- /, "")}`);
    return status;
  });
}

/* ------------------------------------------------------------------ 6. drain, only after a capture that delivered */

if (drain.length > 0) {
  if (captureCode !== 0) say(`not draining ${drain.join(", ")}: the capture reported problems, so the work is not on the canvas yet`);
  else {
    /* A note whose new picture nobody has opened waits for that look (opened-pictures.mjs); the rest drain now. */
    look = await splitForLook({ root: ROOT, canvasDir: CANVAS_DIR, slug: canvasSlug, ids: drain, shownOn: parseShownOn(argOf("shown-on")) });
    if (look.waiting.length > 0) say(`${look.waiting.join(", ")} wait for a look at their new pictures: the last line says what to open and how to mark them`);
    if (look.now.length > 0) {
      const code = await phase("drain", () => node("drain.mjs", ["--canvas", canvasSlug, "--canvas-url", canvasBase, "--ids", look.now.join(","), ...(look.shownNow ? ["--shown-on", look.shownNow] : [])]));
      if (code !== 0) stop("drain", code);
    }
  }
} else if (captureCode === 0) {
  /* The oracle fails on exactly this pair (recaptured, never consumed), so say it before it costs a check. */
  const file = commentsFileFor(CANVAS_DIR, canvasSlug);
  if (file) {
    try {
      /* A note no Hand Off carried is the reviewer's, and a note whose box waits on their answer is not the agent's to drain. */
      const undrained = undrainedIn(carried(JSON.parse(readFileSync(file, "utf8")).comments).filter((one) => !asking(one)));
      if (undrained.length > 0)
        say(`${undrained.length} comment(s) sit on a recaptured frame and are not marked consumed (${undrained.join(", ")}): the check will fail on them. Run again with --drain ${undrained.join(",")} if you worked them.`);
    } catch {
      /* An unreadable comments file is the oracle's to report. */
    }
  }
}

/* Notes whose questions still wait for the reviewer's answer are left unmarked: one line names them (questions.mjs). */
{
  const waiting = waitingLine(currentBatch(CANVAS_DIR, canvasSlug, readAgent(CANVAS_DIR, canvasSlug)?.startedAt ?? null));
  if (waiting) say(waiting);
}

/* ------------------------------------------------------------------ 7. the oracle, once */

/** The frames the check's Open pass visits, counted before it runs, for the measured times. */
let checkFrames = 0;
/* Notes waiting for a look are not marked yet, and the check would fail on exactly them: it runs after they are marked. */
if (captureCode === 0 && !stopped && !look?.waiting.length) {
  /* The oracle's live Open pass visits the frames whose Open this round changed (and any an earlier round left unproven);
     `--live-all` visits every frame, so the dev server never compiles a route nothing changed on. */
  checkFrames = checkCount([]);
  const code = await phase("check", async () => {
    const { status, output } = await spawnCollected(
      process.execPath,
      [
        path.join(TOOL_DIR, "check-canvas.mjs"),
        ...withProject(["--canvas", canvasSlug, ...urlArgs, "--canvas-url", canvasBase, ...(has("live-all") ? ["--live-all"] : []), ...(plan.openLater ? ["--live-later"] : [])], ROOT),
      ],
      { cwd: ROOT, env },
    );
    checkVerdict = verdictIn(output) ?? `exit ${status}`;
    return status;
  });
  if (code !== 0) stop("check", code);
}
if (systemCheckCode !== 0 && !stopped) stop("design system check", systemCheckCode);

/* ------------------------------------------------------------------ 8. the contact sheet */

const deltaFile = path.join(roundDir, "delta.json");
if (existsSync(deltaFile)) {
  const at = Date.now();
  try {
    const { chromium } = await import("playwright");
    sheet = await buildContactSheet({
      chromium,
      launchOptions: browserChannel ? { channel: browserChannel } : {},
      deltaDir: roundDir,
      delta: JSON.parse(readFileSync(deltaFile, "utf8")),
      shotsDir: path.join(CANVAS_DIR, "shots", canvasSlug),
      canvas: canvasSlug,
      title: `Round ${stamp}: ${named.length > 0 ? named.join(", ") : "the frames that changed"}`,
    });
  } catch (error) {
    say(`no contact sheet: ${String(error?.message ?? error).split("\n")[0]}`);
  }
  timings.push(["sheet", Date.now() - at, 0]);
}

const exitCode = stopped ? stoppedCode : look?.waiting.length ? 3 : 0;
/* Only a passed round reaches the reviewer's canvas, all of it at once, before the work ends and the page offers its refresh. */
if (exitCode === 0) for (const line of await passRound({ canvasDir: CANVAS_DIR, slugs: [canvasSlug] })) say(line);
/* A round that passes hands over the comments sent once its capture began, and the next work begins with them (late-join.mjs). */
const handed = exitCode === 0 ? await lateCheckpoint({ canvasDir: CANVAS_DIR, slug: canvasSlug, mode: "after", fresh: true }) : null;
if (handed?.error) say(`comments were sent during this round, but their prompt cannot be built (${handed.error}): the waiter takes them`);
report(handed?.text ? handed : null);
process.exit(exitCode);

/** The phases, what they cost, where the sheet is, and the verdict as the last line. */
function report(handed = null) {
  pruneRounds();
  if (!stopped) rmSync(path.join(roundDir, OPEN), { force: true });
  recordTimes();
  console.log("\nthis round:");
  for (const [name, ms, code] of timings) console.log(`  ${name.padEnd(12)} ${(ms / 1000).toFixed(1).padStart(6)}s${code !== 0 ? "   stopped the round" : ""}`);
  console.log(`  ${"total".padEnd(12)} ${((Date.now() - started) / 1000).toFixed(1).padStart(6)}s`);
  /* Sent notes the capture kept though their screens were removed (`recordKept`): said once, with how to close one. */
  const kept = keptLine(CANVAS_DIR, canvasSlug);
  if (kept) console.log(`\n${kept}`);
  /* What each option this round photographed no longer shows of today's screen: said here, where the hand-over is written from. */
  try {
    const ids = new Set((JSON.parse(readFileSync(path.join(roundDir, "delta.json"), "utf8")).frames ?? []).map((frame) => frame.id));
    const shots = JSON.parse(readFileSync(path.join(CANVAS_DIR, "shots", canvasSlug, "manifest.json"), "utf8")).shots ?? [];
    const removed = removedLines(removedControls({ explorations: dumped?.explorations, shots, ids }));
    if (removed.length > 0) console.log(`\n${removed.join("\n")}\nnext: include this list in the hand-over, per option, so nothing the original screen does goes missing unseen`);
  } catch {
    /* Nothing photographed this round, or no pictures yet: nothing to compare. */
  }
  if (sheet) {
    console.log(`\ncontact sheet: ${path.relative(ROOT, sheet.pngFile)}  (${sheet.drawn} frame(s) drawn${sheet.identical > 0 ? `, ${sheet.identical} identical` : ""})`);
    /* A long sheet comes in pages, each a picture a viewer opens: every one is named, in order. */
    if ((sheet.pngFiles?.length ?? 1) > 1) console.log(`  ${sheet.pngFiles.length} pages: ${sheet.pngFiles.map((file) => path.relative(ROOT, file)).join(", ")}`);
    if (sheet.missing.length > 0) console.log(`  no current picture on disk for: ${sheet.missing.join(", ")}`);
  }
  /* The waiter, restarted after every round, when none listens for this canvas (`round-prints.mjs`). */
  /* Comments sent during the round come first; their prompt ends with starting the waiter. */
  if (handed) console.log(`\n${handed.text}`);
  const waiter = handed ? [] : waiterLines({ canvasDir: CANVAS_DIR, slugs: [canvasSlug], project: has("project") ? ROOT : null });
  if (waiter.length > 0) console.log(`\n${waiter.join("\n")}`);
  const old = [oldLine, stillOldLine(stillOld)].filter(Boolean);
  if (old.length > 0) console.log(`\n${old.join("\n")}`);
  if (otherApp.length > 0) console.log(`\n${otherApp.join("\n")}`);
  console.log(`\n${finalLine()}`);
}

/**
 * What this round measured, kept for the next retake line (`recordRoundTimes`). The check counts when it ran, over the frames its
 * Open pass visited, with the whole check's seconds. The live pass counts when it ran in this round
 * (its memory file was written since the round started), over the frames it opened rather than left alone, with the whole
 * preflight's seconds (the static checks are seconds of it). The capture counts when it reached its end in this round (it wrote
 * its record of failed frames), over the frames it was asked to take, failures and second passes included: those are time a
 * retake costs too. A capture refused before its browser started measured nothing and is left out.
 */
function recordTimes() {
  const secondsOf = (name) => {
    const found = timings.find(([one]) => one === name);
    return found ? found[1] / 1000 : 0;
  };
  const since = (at) => Number.isFinite(at) && at >= started;
  const mtimeOf = (file) => {
    try {
      return statSync(file).mtimeMs;
    } catch {
      return Number.NaN;
    }
  };
  let live = null;
  let capture = null;
  let check = null;
  try {
    if (liveRuns && planned.length > 0 && since(mtimeOf(preflightFile(CANVAS_DIR, canvasSlug)))) {
      const left = new Set(readMemory(CANVAS_DIR, canvasSlug).lastRemembered);
      live = { frames: planned.filter((id) => !left.has(id)).length, seconds: secondsOf("preflight") };
    }
    if (since(Date.parse(readRun(CANVAS_DIR, canvasSlug).at))) capture = { frames: retake.length, seconds: secondsOf("capture") };
    if (timings.some(([one]) => one === "check")) check = { frames: checkFrames, seconds: secondsOf("check") };
    recordRoundTimes(CANVAS_DIR, canvasSlug, { live, capture, check });
  } catch {
    /* A time that cannot be kept costs the next estimate one round of data, never this round. */
  }
}

/** Only the newest ten rounds are kept: the folder is scratch, and the record of a round is git and the comments history. */
function pruneRounds() {
  try {
    const dirs = readdirSync(roundsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && /^\d{8}-\d{6}$/.test(entry.name))
      .map((entry) => entry.name)
      .sort();
    for (const name of dirs.slice(0, Math.max(0, dirs.length - 10))) if (name !== stamp) rmSync(path.join(roundsDir, name), { recursive: true, force: true });
  } catch {
    /* Nothing to prune. */
  }
}
