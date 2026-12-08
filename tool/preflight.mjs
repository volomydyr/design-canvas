#!/usr/bin/env node
/**
 * design-canvas — the preflight: everything about a declaration that can be known in seconds, before a capture.
 *
 *   node <skill>/tool/preflight.mjs --canvas <slug>                 the static checks, from the declaration file
 *   node <skill>/tool/preflight.mjs --canvas <slug> --live --only a,b   also open those frames on the served app
 *   node <skill>/tool/preflight.mjs --canvas <slug> --live --live-all   open them even when proved before with nothing changed
 *
 * The capture and the oracle take minutes, and much of what they refuse is knowable from the declaration alone: a frame
 * that is the same picture as another, `under` nested one level too deep, an arrow across two sections, a claim whose case
 * differs from the shipped copy, a comment pinned to a frame the declaration dropped. This runs those checks first, reading
 * the file and the shipped copy, with no dev server and no browser.
 *
 * What it checks, each one named in the output:
 *   declaration  duplicate pictures and ids, `under` deeper than one level, a section id equal to a screen id, an arrow
 *                across groups or to nothing, a pinned `state` the states file does not have
 *   steps        every screen's click steps parse: an unknown step type is refused here, as it throws in the capture
 *   network      every screen's network rules, and the canvas-wide list, parse: an unknown rule, an operation named twice, a
 *                `writes` on a screen, an `answer` with nothing to answer
 *   comments     a frame dropped with an unread comment still pinned to it, which would refuse the capture
 *   coverage     a note: the dialogs, sheets, menus and addresses the declared screens' files reach that no frame shows; on a
 *                phone or tablet app whose driver reads the tree, the states only a gesture reaches, which its explorer cannot
 *   options      in real-code mode (`parity.mjs`), an option whose own files make data calls the original's do not
 *   parity       in real-code mode, everything today's screen did at the exploration's first capture that its files lost
 *   claims       every `expect` string against the locale files and the source the app ships, and against what the last
 *                capture proved. A claim that differs from a shipped string only in case is a note that names the `--live`
 *                command to decide it (a page may render the text transformed by CSS, which no file can show); one found
 *                nowhere is a note too, because it may be data. A frame whose sources changed since its picture is held to
 *                more: its capture proves nothing about the new code, and each claim must be in its own current strings (the
 *                files its sources reach, the locale strings they name, its network answers; `staleClaims` in
 *                preflight-rules.mjs). Every claim that is not is listed at once, with the closest current string, as a
 *                problem; one with no trace in the project (no near string, in no file) may be data the app fetches, so it
 *                is a note naming the `--live` command; with `--live` the page decides every one of them
 *   live         with `--live`: the named frames opened on the served app as the capture opens them (the canvas's clock, a
 *                phone or tablet taken by touch, the frame's storage, a browser that reads as a person's), their network rules
 *                put on the page and their steps pressed, their claims read (in seconds, without photographing), and a deep link whose parameter the app strips
 *                flagged as a dead seed. A frame proved clean here before is left alone while nothing it depends on changed
 *                (`live-pass.mjs`, the preflight's memory); `--live-all` opens it anyway. The frames with a stale claim are
 *                opened first, then the other frames whose sources changed, then the rest, and the pass stops after the first
 *                batch with a problem (`liveTiers`)
 *
 * Before the checks, one `mode:` line per exploration names its mode (real-code or simple) and why, for the agent to say.
 *
 * The last line is the verdict, as the oracle's is: `PREFLIGHT PASS`, or `PREFLIGHT FAIL (<count>): <kind> <n>, ...`.
 * Exit codes: 0 pass, 1 problems, 2 the run could not start. `round.mjs` runs this first and stops on a failure.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { checkLoginRedirect, clickDismissals, closeBrowser, die, guardCrashes, launchBrowser, loadDismissals, openContext, requireStorageState, seedDismissals } from "./browser-guards.mjs";
import { commentsFileFor, declaredFrames, planPins, planSummary, refusalFailures, remedyLine } from "./comment-integrity.mjs";
import { applyNetwork, hasNetwork, mergeNetwork } from "./network.mjs";
import { filesReachedFrom, resolveSpecifier } from "./closure.mjs";
import { handedOverNotes, mapFile, OPTION_REGISTRY, removedQuestions } from "./explore-map.mjs";
import { codeHash, forgetProof, globalInputs, LIVE_TOOL_FILES, liveInputs, liveTiers, openProofOf, proofKind, readMemory, rememberProof, saveMemory, stillProven } from "./live-pass.mjs";
import { PINS_FILE, pinImports, pinKey, pinnedState, sourceStamp } from "./pin-stamp.mjs";
import { declarationFor, loadDeclarations, slugsOf } from "./declarations.mjs";
import { fromOtherApp } from "./recapture.mjs";
import { checkDevServer } from "./dev-server.mjs";
import { realCodeReport } from "./parity.mjs";
import { builtFromMap, checkLocaleFiles, claimFindings, claimScope, collectClaims, coverageGaps, coverageNote, detectLocales, gestureGaps, gestureNote, lintAll, loadProjectTexts, placelessEdges, staleClaimLine, staleClaims, statesFileFor, traceless, unknownStates } from "./preflight-rules.mjs";
import { appsUsed, drawnFromOtherApp, frameBase, loadSettings, runSettings, unknownApps } from "./project-settings.mjs";
import { catchMoment, fleetingProblem, keepsPointer, pointerAway, runSteps, TIMER_ERAS, unseenWhy, waitForClaims } from "./steps.mjs";
import { targetNote } from "./target-check.mjs";
import { coreFile, nativeApp, projectFrom, TOOL_DIR } from "./project-root.mjs";
import { platformOf } from "./stack.mjs";
import { driverNameOf } from "./drivers/index.mjs";
import { adapterFor } from "./platforms/index.mjs";
import { bundleRuntime, frameClock, frameStorage, runtimeParts, runtimeScript, touchContext, touchOf } from "./runtime-bundle.mjs";
import { optionOf, parseClock } from "./runtime/canvas-runtime.js";

/* The project this run works on (`--project`, else the git top of the working directory) and its canvas folder. */
const { root: ROOT, canvasDir: CANVAS_DIR } = projectFrom();
await (await import("../scripts/catch-up.mjs")).startOfRun({ who: "preflight", root: ROOT });
const argv = process.argv.slice(2);
const argOf = (name) => {
  const at = argv.indexOf(`--${name}`);
  return at === -1 ? undefined : argv[at + 1];
};
const has = (name) => argv.includes(`--${name}`);

const started = Date.now();
const seconds = () => `${((Date.now() - started) / 1000).toFixed(1)}s`;

const canvasSlug = argOf("canvas") ?? "main";
if (!/^[a-z0-9][a-z0-9-]*$/.test(canvasSlug)) die("preflight", `refusing --canvas "${canvasSlug}": a canvas slug is lowercase letters, digits and dashes only`);

const settings = loadSettings(CANVAS_DIR, "preflight");
const { appUrl, storageState, browserChannel, loginRoute } = runSettings(argv, settings);
const base = appUrl ?? "";
const only = (argOf("only") ?? "").split(",").map((one) => one.trim()).filter(Boolean);

/** Problems by kind, in the order the output prints them. */
const KINDS = ["declaration", "steps", "network", "comments", "options", "parity", "claims", "live"];
const problems = Object.fromEntries(KINDS.map((kind) => [kind, []]));
const notes = [];
const modes = [];
const ran = new Set();

/** The verdict, as the last line, for every exit including a crash. */
function finalLine(reason) {
  const counts = KINDS.filter((kind) => problems[kind].length > 0).map((kind) => `${kind} ${problems[kind].length}`);
  const total = KINDS.reduce((sum, kind) => sum + problems[kind].length, 0);
  if (reason) return `PREFLIGHT FAIL: ${reason}${total > 0 ? ` (${total} problem(s) before it: ${counts.join(", ")})` : ""}`;
  return total === 0 ? "PREFLIGHT PASS" : `PREFLIGHT FAIL (${total}): ${counts.join(", ")}`;
}
guardCrashes({ who: "preflight", storageState, tail: (reason, print = console.log) => print(finalLine(reason)) });
/* The live pass opens frames on the served app, which must be the dev server: a production build shows an edited screen only
   after a full rebuild. Refused in seconds, before the declaration is read (`dev-server.mjs`). */
if (has("live") && base) {
  const server = await checkDevServer({ appUrl: base, root: ROOT });
  if (server.problem) die("preflight", server.problem);
}

/* ------------------------------------------------------------------ 1. the declaration, from the file */

const dump = spawnSync(process.execPath, [path.join(TOOL_DIR, "dump-screens.mjs"), "--canvas", canvasSlug, "--project", ROOT], {
  cwd: ROOT,
  encoding: "utf8",
  maxBuffer: 256 * 1024 * 1024,
});
if (dump.status !== 0) {
  const why = String(dump.stderr || dump.stdout || "no output").trim().split("\n")[0];
  die("preflight", `could not read the declaration: ${why}`);
}
let decl;
try {
  decl = JSON.parse(dump.stdout);
} catch {
  die("preflight", "dump-screens.mjs printed something that is not JSON");
}
const screens = decl.screens ?? [];

/* ------------------------------------------------------------------ 2. the static checks */

{
  let shots = [];
  try {
    shots = JSON.parse(readFileSync(path.join(CANVAS_DIR, "shots", canvasSlug, "manifest.json"), "utf8")).shots ?? [];
  } catch {
    /* Nothing captured yet, so no frame has a switch to lose. */
  }
  /* A canvas taken on a phone (a native platform, or the settings' simulator or emulator) has its steps read as the device capture reads them. */
  const device = nativeApp(ROOT) || Boolean(settings?.simulator || settings?.emulator);
  const lint = lintAll(decl, { shots, evidenceDir: path.join(CANVAS_DIR, "evidence", canvasSlug), root: ROOT, placeless: placelessEdges(CANVAS_DIR, canvasSlug), device });
  for (const kind of ["declaration", "steps", "network"]) {
    problems[kind].push(...lint[kind]);
    ran.add(kind);
  }
  problems.steps.push(...decl.screens.map(fleetingProblem).filter(Boolean));
  problems.declaration.push(...unknownApps(screens, settings));
  problems.declaration.push(...drawnFromOtherApp(screens));
  notes.push(...(lint.notes ?? []));
  const listed = (ids) => `${ids.slice(0, 12).join(", ")}${ids.length > 12 ? `, and ${ids.length - 12} more` : ""}`;
  if (lint.plainWithout.length > 0)
    notes.push(`${lint.plainWithout.length} frame(s) declare that the original app has nothing like them (redesigns: null), so their switch shows that there is no original version: ${listed(lint.plainWithout)}`);
  if (lint.unnamedToday.length > 0)
    notes.push(`${lint.unnamedToday.length} original frame(s) no frame names (redesigns), so no switch shows them: ${listed(lint.unnamedToday)}`);
  if (lint.without.length > 0)
    notes.push(
      `${lint.without.length} exploration frame(s) declare that the original app has nothing like them (redesigns: null), so their switch shows that there is no original version: ` +
        `${lint.without.slice(0, 12).join(", ")}${lint.without.length > 12 ? `, and ${lint.without.length - 12} more` : ""}`,
    );
}
/**
 * What a new exploration is made from, and what every canvas comes with, as refusals rather than advice:
 *   - an exploration is built from a question map (`snap.mjs --explore`, whose options are drawn in the running app); one written
 *     by hand that was never captured is refused, so an old canvas keeps its rounds and a new question takes the map. The real
 *     screens shown around the options (`context`) are the app's own routes and count as built from the map;
 *   - a project's Design System tab is built only when asked, so a canvas without one is no problem.
 */
{
  let shotIds = new Set();
  try {
    shotIds = new Set((JSON.parse(readFileSync(path.join(CANVAS_DIR, "shots", canvasSlug, "manifest.json"), "utf8")).shots ?? []).map((one) => one.screenId));
  } catch {
    /* Nothing captured yet. */
  }
  const byId = new Map(screens.map((one) => [one.id, one]));
  /* Built from a map: this canvas's own (an option page, or today's page with the option named for its slot), or the map of the
     project another listed app serves (`builtFromMap`). */
  const fromMap = (screen) => builtFromMap(screen, canvasSlug, settings.apps ?? {});
  for (const exploration of decl.explorations ?? []) {
    const own = (exploration.screens ?? []).map((one) => byId.get(one.id)).filter((one) => one && !one.context);
    if (own.length === 0 || own.every(fromMap)) continue;
    if (!own.some((one) => shotIds.has(one.id)))
      problems.declaration.push(
        `exploration ${exploration.id}: written by hand, and a new exploration is built from a question map: write ${path.relative(ROOT, mapFile(CANVAS_DIR, canvasSlug))}, show its sections to the reviewer, then snap.mjs --explore ${canvasSlug}`,
      );
  }
  const captured = existsSync(path.join(CANVAS_DIR, "shots", canvasSlug, "manifest.json"));
  /* Every canvas starts from the one command: a canvas never captured whose own file (`project/canvases/<slug>.ts`) reads nothing
     the explorer or a question map generated was written by hand, and is refused before its first picture. Narrowing is --routes
     and --start, and a state no press reaches is a pin added to a generated frame. A canvas already captured keeps its rounds. */
  if (!captured) {
    const file = path.join(CANVAS_DIR, "project", "canvases", `${canvasSlug}.ts`);
    if (existsSync(file) && !/generated\/(?:explore-)?[a-z0-9-]+\.json/.test(readFileSync(file, "utf8")))
      problems.declaration.push(
        `canvas ${canvasSlug}: written by hand, and a canvas starts from the one command: snap.mjs --canvas ${canvasSlug} ` +
          "--routes /its-page (--start for the part asked for; several pages share one canvas only with --together), then frames, pins or data answers beside what it generated, only for what it could not reach",
      );
  }
  /* On hold: `system-generate.mjs --later` wrote this file. A project without a Design System tab is no problem: it is built
     only when the reviewer asks for it (`snap.mjs --system-scope`). */
  if (captured && existsSync(path.join(CANVAS_DIR, "project", "system-later.txt"))) notes.push("the Design System tab is on hold (design-canvas/project/system-later.txt)");
}

/* Every pinned state against the states file the capture runs (`statesFileFor`: states.js on a stack that pins through the
   canvas runtime, states.ts otherwise), and the canvas files it imports (a large one splits its states across files). */
{
  const statesName = path.basename(statesFileFor(await adapterFor(ROOT).catch(() => null)));
  const statesRel = path.relative(ROOT, path.join(CANVAS_DIR, "project", statesName)).split(path.sep).join("/");
  const canvasRel = path.relative(ROOT, CANVAS_DIR).split(path.sep).join("/");
  const files = filesReachedFrom([statesRel], ROOT).filter((rel) => rel.startsWith(`${canvasRel}/project/`));
  const texts = files.length === 0 ? null : files.map((rel) => readFileSync(path.join(ROOT, rel), "utf8"));
  const states = unknownStates(screens, texts, { file: `design-canvas/project/${statesName}` });
  problems.declaration.push(...states.problems);
  notes.push(...states.notes);
}
/* Coverage: the dialogs, sheets, menus and addresses the declared screens reach that no frame on any canvas shows. A note. */
{
  const declared = { routes: [], sources: [] };
  const add = (list) => {
    for (const screen of list ?? []) {
      if (screen.route) declared.routes.push(screen.route);
      declared.sources.push(...(screen.source ?? []));
    }
  };
  try {
    const loaded = await loadDeclarations(CANVAS_DIR);
    for (const slug of slugsOf(loaded)) {
      const { declaration } = declarationFor(loaded, slug);
      for (const group of [...(declaration?.flows ?? []), ...(declaration?.explorations ?? [])]) add(group.screens);
    }
  } catch {
    /* The other canvases could not be read: this canvas alone decides what is declared. */
  }
  add(screens);
  /* The list is read from web routes and dialogs, so it says nothing true about a phone app's screens. On a phone or tablet app
     whose driver reads the tree, the note says instead what that explorer cannot reach: the states only a gesture opens. */
  const platform = nativeApp(ROOT) ? (platformOf(ROOT, { settings })?.platform ?? null) : null;
  const driver = (() => {
    try {
      return platform ? driverNameOf({ platform, settings }) : null;
    } catch {
      return null;
    }
  })();
  const note = !platform
    ? coverageNote(coverageGaps({ root: ROOT, screens, declared }))
    : openProofOf({ platform, driver }) === "device"
      ? gestureNote(gestureGaps({ root: ROOT, platform }))
      : null;
  if (note) notes.push(note);
}
/* Real-code mode: each exploration's mode, an option's own data calls, and the parity of what today's screen did. */
let parityDetail = "no real-code exploration";
{
  const report = realCodeReport({ root: ROOT, canvasDir: CANVAS_DIR, slug: canvasSlug, decl });
  modes.push(...report.modes);
  for (const line of report.problems) (line.startsWith("options: ") ? problems.options : problems.parity).push(line.replace(/^(options|parity): /, ""));
  notes.push(...report.notes);
  if (report.lines.length > 0) parityDetail = report.lines.join("; ");
  else if (report.modes.some((line) => line.includes(": real-code mode"))) parityDetail = "nothing to compare with until the first capture records a base";
  ran.add("options");
  ran.add("parity");
}
const stepFrames = screens.filter((screen) => screen.steps?.length).length;
const networkFrames = screens.filter((screen) => screen.network?.length).length;

/* Comments: what the declaration would leave homeless, decided by the same planner the capture refuses with. */
const commentsFile = commentsFileFor(CANVAS_DIR, canvasSlug);
let commentCount = 0;
if (commentsFile) {
  try {
    const { commentPaths, integrityProblem, readCommentFile } = await import(pathToFileURL(coreFile("comment-file.mjs")).href);
    const file = await readCommentFile(commentPaths(CANVAS_DIR, canvasSlug));
    const changedOutside = integrityProblem(file, canvasSlug);
    if (changedOutside) problems.comments.push(changedOutside);
    commentCount = (file.comments ?? []).length;
    const frames = declaredFrames(screens);
    const plan = planPins({ comments: file.comments ?? [], declared: frames, successors: decl.successors, removed: removedQuestions(CANVAS_DIR, canvasSlug), handedOver: handedOverNotes(CANVAS_DIR, canvasSlug) });
    const said = refusalFailures(plan);
    const remedy = remedyLine(plan, { mapped: existsSync(mapFile(CANVAS_DIR, canvasSlug)) });
    problems.comments.push(...said.map((line, at) => (at === 0 && remedy ? `${line}\n      ${remedy.replace(/\n/g, "\n      ")}` : line)));
    const moving = planSummary(plan);
    if (moving) notes.push(`the capture will move comments: ${moving.replace(/\n/g, "; ")}`);
    const used = new Set((file.comments ?? []).map((one) => one.screenId));
    const idle = Object.keys(decl.successors ?? {}).filter((frame) => !used.has(frame));
    if (idle.length > 0) notes.push(`successors with no comment left to move (safe to delete): ${idle.join(", ")}`);
    const returned = Object.keys(decl.successors ?? {}).filter((frame) => frames.has(frame));
    if (returned.length > 0) notes.push(`successors naming frames that are declared again (the entry does nothing): ${returned.join(", ")}`);
  } catch (error) {
    problems.comments.push(`could not read ${path.relative(ROOT, commentsFile)}: ${String(error.message).split("\n")[0]}`);
  }
}
ran.add("comments");

/* Claims against the copy the app ships. */
let claimsSummary = "skipped (--no-claims)";
/** The shipped copy the claims were judged against, kept for the press targets below. */
let shipped = null;
/** Each project file's capture hash (`sourceStamp`), read once for the stale-claims check and the live pass's memory. */
const stamps = new Map();
const hashOf = (rel) => {
  if (!stamps.has(rel)) stamps.set(rel, sourceStamp(ROOT, rel));
  return stamps.get(rel);
};
/** The last capture's shots: what each frame's picture was made from, and the claims it proved. */
let manifestShots = [];
try {
  manifestShots = JSON.parse(readFileSync(path.join(CANVAS_DIR, "shots", canvasSlug, "manifest.json"), "utf8")).shots ?? [];
} catch {
  /* Nothing captured yet: no frame has a picture whose sources could have changed. */
}
/**
 * The frames whose sources changed since their picture, and their claims in none of their current strings (`staleClaims`).
 * Decided after the live pass when it opens those frames (the page has the last word: a claim may be data the app fetches), and
 * at once for the frames it does not open. The live pass opens these frames before any other and stops after them.
 */
let changedFrames = new Map();
let staleFound = [];
const scopeCache = new Map();
if (!has("no-claims")) {
  const named = (argOf("locale") ? argOf("locale").split(",") : []).map((one) => path.resolve(ROOT, one.trim())).filter(Boolean);
  const wanted = named.length > 0 ? named : settings.locales.length > 0 ? settings.locales : detectLocales(ROOT);
  const { present, missing } = checkLocaleFiles(wanted);
  for (const file of missing) problems.claims.push(`the locale file ${path.relative(ROOT, file)} does not exist`);
  const texts = loadProjectTexts(ROOT, present);
  shipped = texts;
  const claims = collectClaims(screens);
  /* A frame whose sources changed since its picture is judged against its own current strings, and its capture proves nothing
     about the page the new code draws (`staleClaims`). In seconds, before any browser. */
  const judged = staleClaims({ root: ROOT, screens, declaration: decl, shots: manifestShots, texts, memory: readMemory(CANVAS_DIR, canvasSlug), hashOf, cache: scopeCache });
  changedFrames = judged.changed;
  staleFound = judged.stale;
  /* Said at once when a live pass follows, which takes minutes; a run without one prints them with its problems. */
  if (staleFound.length > 0 && has("live")) {
    console.log(`stale claims: ${staleFound.length} claim(s) on ${new Set(staleFound.map((one) => one.screen)).size} frame(s) whose sources changed since their picture, in none of their current strings (the live pass opens these frames first):`);
    for (const one of staleFound) console.log(`  - ${staleClaimLine(one)}`);
  }
  /* What the last capture already proved on the page, frame by frame: the page said it, so no file needs to. Not for a frame
     whose sources changed since: that capture drew other code. */
  const proven = new Set();
  for (const shot of manifestShots) if (!changedFrames.has(shot.screenId)) for (const one of shot.claims ?? []) if (one.met) proven.add(`${shot.screenId}\u0000${one.claim}`);
  const found = claimFindings({ claims: claims.filter((one) => !changedFrames.has(one.screen)), locale: texts.locale, source: texts.source, proven });
  const changedClaims = claims.filter((one) => changedFrames.has(one.screen)).length;
  found.found += changedClaims - staleFound.length;
  if (found.drift.length > 0) {
    const shown = found.drift.slice(0, 8).map((one) => `${one.screen}: claims "${one.claim}", the app ships "${one.shipped}"`);
    notes.push(
      `${found.drift.length} claim(s) differ from a shipped string only in case or punctuation, so the capture will miss them unless the page renders the text transformed (CSS text-transform): ` +
        shown.join("; ") +
        (found.drift.length > shown.length ? `; and ${found.drift.length - shown.length} more` : "") +
        `. \`--live --only ${[...new Set(found.drift.map((one) => one.screen))].slice(0, 6).join(",")}\` reads the page and decides`,
    );
  }
  if (found.unknown.length > 0) {
    const shown = found.unknown.slice(0, 10).map((one) => `${one.screen}: "${one.claim}"`);
    notes.push(
      `${found.unknown.length} claim(s) appear nowhere in the locale files or the source (data the app fetches, or copy that moved): ` +
        shown.join("; ") +
        (found.unknown.length > shown.length ? `; and ${found.unknown.length - shown.length} more` : ""),
    );
  }
  claimsSummary =
    `${claims.length} claim(s): ${found.found} found in ${present.length} locale file(s), ${texts.sourceFiles} source file(s) or the last capture${found.drift.length > 0 ? `, ${found.drift.length} differ in case` : ""}` +
    (changedFrames.size > 0 ? `; ${changedFrames.size} frame(s) whose sources changed judged against their own current strings` : "");
  if (present.length === 0) notes.push(`no locale file was found, so claims are judged against source text only: name them once in design-canvas/settings.json ("locales": ["messages/en.json"])`);
}
ran.add("claims");

/* Before a reshoot: the press targets (steps and edge origins) of the frames about to be captured that no locale or source file
   has, looked up as the claims are. A note, never a problem (`target-check.mjs`). A static lookup, so it runs whenever the frames
   are named (`--only`, as a round names them) as well as with `--live`. */
if (has("live") || only.length > 0) {
  if (!shipped) shipped = loadProjectTexts(ROOT, checkLocaleFiles(settings.locales.length > 0 ? settings.locales : detectLocales(ROOT)).present);
  const note = targetNote({ screens, only, locale: shipped.locale, source: shipped.source });
  if (note) notes.push(note);
}

/* ------------------------------------------------------------------ 3. the served app, opt-in */

let liveDetail = "";
/** The frames the live pass opened, and how many it left unopened after stopping on a batch with problems. */
const opened = new Set();
let notOpened = 0;
/** For a frame whose sources changed, the string its code has now that is nearest a claim the page did not show. */
const closestFor = (screen, claim) => {
  if (!changedFrames.has(screen.id) || !shipped) return "";
  const known = staleFound.find((one) => one.screen === screen.id && one.claim === claim);
  const closest = known ? known.closest : claimScope({ root: ROOT, screen, declaration: decl, texts: shipped, cache: scopeCache }).closest(claim);
  return closest ? ` (closest current string: "${closest}")` : "";
};
if (has("live")) {
  if (!base) die("preflight", `--live needs the app's address: pass --url, or write "appUrl" in design-canvas/settings.json (this tool does not guess a port)`);
  requireStorageState("preflight", storageState, base);
  const { chromium } = await import("playwright");
  const named = screens.filter((screen) => screen.url && !screen.explain && !screen.frozen && (only.length === 0 || only.includes(screen.id)) && (!screen.app || settings.apps?.[screen.app]));
  if (only.length > 0) for (const id of only) if (!screens.some((screen) => screen.id === id)) problems.live.push(`--only names "${id}", which is no screen on this canvas`);
  const dismissals = loadDismissals(CANVAS_DIR, canvasSlug, "preflight");

  /* What a frame's visit depends on (`live-pass.mjs`, the preflight's memory): a frame proved clean before, with all of it
     unchanged, is not opened again. */
  const memory = readMemory(CANVAS_DIR, canvasSlug);
  const toolPrint = codeHash(LIVE_TOOL_FILES, (name) => sourceStamp(TOOL_DIR, name));
  const { file: _settingsFile, ...settingsNow } = settings;
  const context = {
    address: base,
    viewport: decl.viewport ?? null,
    network: decl.network ?? null,
    settings: settingsNow,
    run: { storageState: storageState ?? null, browserChannel: browserChannel ?? null, loginRoute: loginRoute ?? null, camera: proofKind(settings.cameraFeed) },
    dismissals: { seeds: dismissals.seeds, clicks: dismissals.clicks },
    tool: toolPrint,
  };
  const inputsOf = new Map(named.map((screen) => [screen.id, liveInputs(screen, context)]));
  const remembered = has("live-all") ? [] : named.filter((screen) => stillProven(memory, screen.id, inputsOf.get(screen.id), hashOf));
  const targets = named.filter((screen) => !remembered.includes(screen));
  memory.lastRemembered = remembered.map((screen) => screen.id);
  saveMemory(CANVAS_DIR, canvasSlug, memory, new Set(screens.map((screen) => screen.id)));
  if (remembered.length > 0)
    console.log(`live: ${remembered.length} frame(s) proved here before with nothing they depend on changed, not opened again (--live-all opens them)`);

  /* What each frame to open is made of, read before its page opens: the files its capture stamp reaches (`stampOf` in
     capture.mjs), with the global inputs no import reaches; none for a frame from another app. A walk is shared by every frame
     with the same sources. */
  const GLOBAL_INPUTS = globalInputs(ROOT);
  const walks = new Map();
  const walk = (entries) => {
    const key = JSON.stringify(entries);
    if (!walks.has(key)) walks.set(key, filesReachedFrom(entries, ROOT, { stopAt: [PINS_FILE, OPTION_REGISTRY] }).filter((rel) => !rel.startsWith("design-canvas/core/")));
    return walks.get(key);
  };
  const codeOf = (screen) => {
    if (fromOtherApp(screen)) return { files: [], code: codeHash([], hashOf) };
    const files = new Set(walk([...(screen.source ?? []), ...GLOBAL_INPUTS]));
    const pin = pinnedState(screen.url);
    if (pin) {
      files.add(pinKey(pin));
      const pinned = pinImports(ROOT, pin).map((spec) => resolveSpecifier(spec, path.join(ROOT, PINS_FILE), ROOT)).filter(Boolean);
      for (const rel of walk(pinned.map((file) => path.relative(ROOT, file)))) files.add(rel);
    }
    const list = [...files].sort();
    return { files: list, code: codeHash(list, hashOf) };
  };
  const codeAtStart = new Map(targets.map((screen) => [screen.id, codeOf(screen)]));
  const declaredIds = new Set(screens.map((screen) => screen.id));
  const settle = (screen, clean) => {
    if (clean) rememberProof(memory, screen.id, { inputs: inputsOf.get(screen.id), ...codeAtStart.get(screen.id), claims: screen.expect ?? [] });
    else forgetProof(memory, screen.id);
    saveMemory(CANVAS_DIR, canvasSlug, memory, declaredIds);
  };

  const browser = targets.length === 0 ? null : await launchBrowser(chromium, { who: "preflight", channel: browserChannel, storageState, cameraFeed: settings.cameraFeed });
  /* A browser this run opens is closed however it ends: a `finally`, and behind it the lifecycle's exit hook, signal
     handlers and watchdog (`browser-lifecycle.mjs`). */
  try {
    /* A service worker answers from the worker and never reaches the route a frame's network rules are on: blocked when any asks. */
    const blockWorkers = hasNetwork(decl.network, undefined) || targets.some((screen) => hasNetwork(undefined, screen.network));
    /* What the project gives the canvas runtime, and whether a frame's pages need it: the capture's `runtimeFor`, read the same way
       (runtime-bundle.mjs), bundled once and only when a frame to open needs it. */
    const adapter = await adapterFor(ROOT).catch(() => null);
    const parts = runtimeParts({ root: ROOT, canvasDir: CANVAS_DIR, slug: canvasSlug, adapter });
    const runtimeFor = (screen, storage) => {
      const asked = optionOf(`http://canvas.invalid${String(screen.url ?? "")}`);
      return (
        Boolean(parts.hostBridge) ||
        Object.keys(storage?.session ?? {}).length > 0 ||
        Boolean(parts.states && pinnedState(screen.url)) ||
        Boolean(asked && parts.options.some((one) => one.name === asked.name))
      );
    };
    const runtime = targets.some((screen) => runtimeFor(screen, frameStorage(screen, settings, ROOT))) ? await bundleRuntime(parts) : null;
    /* A context per frame, opened as the capture opens each frame (`frameContext` in capture.mjs): the saved session, the frame's
       own localStorage, its clock (settings `clock`), a phone or tablet taken by touch (`devices.<d>.touch`), a browser that
       reads as a person's, the dismissal seeds and the runtime, and nothing a frame loading beside it or before it stored. */
    const frameContext = async (screen) => {
      const storage = frameStorage(screen, settings, ROOT);
      const touch = touchOf(screen, settings);
      const plant = storage && Object.keys(storage.local).length > 0 ? { origin: frameBase(screen, { base, settings }), local: storage.local } : null;
      const made = await openContext(
        browser,
        { viewport: { width: decl.viewport.w, height: decl.viewport.h }, deviceScaleFactor: 1, ...(touch ? touchContext(touch) : {}), ...(blockWorkers ? { serviceWorkers: "block" } : {}) },
        { who: "preflight", storageState, origin: [base, ...Object.values(settings.apps ?? {})], plant },
      );
      /* The capture's own mark, so a photograph-only shortcut in app code applies to the page this reads as it does to the shot. */
      await made.addInitScript(() => {
        window.__designCanvasCapture = true;
      });
      /* As in the capture: an app that lets automated browsers past a gate (a phone-only notice) shows it here as to a visitor. */
      await made.addInitScript(() => {
        Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false, configurable: true });
      });
      const clock = frameClock(screen, settings);
      if (clock !== null) await made.clock.install({ time: parseClock(clock) });
      await seedDismissals(made, dismissals.seeds);
      if (runtime && runtimeFor(screen, storage)) await made.addInitScript({ content: runtimeScript(runtime.code, { storage: { session: storage?.session ?? {} } }) });
      return made;
    };
    /* A frame taken from another app (`app`, settings `apps`) is opened on that app. */
    const addressOf = (screen) => `${frameBase(screen, { base, settings })}${screen.url}`;

    /* The first page of each app, alone: a redirect to sign-in stops the run in seconds, as it does in the capture and the oracle. */
    const firsts = [
      { first: targets.find((screen) => !screen.app), at: base, app: null },
      ...appsUsed(targets, settings).map((app) => ({ first: targets.find((screen) => screen.app === app.name), at: app.url, app: app.name })),
    ];
    for (const { first: screen, at, app } of firsts) {
      if (!screen) continue;
      const own = await frameContext(screen);
      const probe = await own.newPage();
      const first = addressOf(screen);
      const reached = await probe.goto(first, { waitUntil: "domcontentloaded", timeout: 30_000 }).then(() => true, () => false);
      if (!reached && app) die("preflight", `the ${app} app at ${at} did not answer ${screen.url}: start it, then run this again`);
      if (reached) await checkLoginRedirect(probe, first, { who: "preflight", storageState, appUrl: at, app, loginRoute });
      await own.close();
    }

    const visit = async (screen) => {
      const own = await frameContext(screen);
      const page = await own.newPage();
      const opened = Date.now();
      let control = null;
      try {
        const want = screen.viewport?.w && screen.viewport?.h ? screen.viewport : screen.deviceViewport?.w ? screen.deviceViewport : decl.viewport;
        await page.setViewportSize({ width: want.w, height: want.h });
        /* The frame's data, as the capture holds, fails or answers it (`network.mjs`): a loading or an empty frame's claims are
           read from a page that is loading or empty, or every one of them would fail on the real data. */
        control = await applyNetwork(page, mergeNetwork(decl.network, screen.network));
        if (screen.fleeting) await page.addInitScript(TIMER_ERAS);
        const url = addressOf(screen);
        /* The capture's load budgets (60 s to the page, 45 s to its load): a dev server compiling for four lanes is slow, not broken. */
        await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 });
        await page.waitForLoadState("load", { timeout: 45_000 }).catch(() => undefined);
        if (dismissals.clicks.length > 0) {
          await page.waitForTimeout(400);
          await clickDismissals(page, dismissals.clicks);
        }
        /* A dead seed: the declared address carries a parameter and the app dropped it, so the frame is the list and not the
           record it names. */
        const asked = new URL(url, "http://x").searchParams;
        const landed = new URL(page.url()).searchParams;
        const lost = [...asked.keys()].filter((key) => key !== "canvas" && !landed.has(key));
        if (lost.length > 0) return [`${screen.id}: dead seed: ${screen.url} lost ${lost.map((key) => `?${key}`).join(", ")} on the way (it landed on ${new URL(page.url()).pathname}${new URL(page.url()).search}), so the frame shows a page that is not the one it names`];
        if (screen.steps?.length) {
          try {
            await runSteps(page, screen.steps, { dismissals });
          } catch (error) {
            return [`${screen.id}: its steps do not run on the served app: ${error.message}`];
          }
          /* A fleeting state is held the moment its claims show, as the capture holds it (`catchMoment`). */
          if (screen.fleeting) await catchMoment(page, screen);
        }
        /* No hover left where the steps pressed, unless the frame asks for one: the pointer leaves as the capture's does. */
        if (!keepsPointer(screen.steps)) await pointerAway(page);
        /* The page's own data is in before its claims are read, as the capture waits for it (the quiet wait, capped, and free on a quiet page). */
        await control.tracker.quiet();
        const wanted = screen.expect ?? [];
        /* Then the claims as the capture and the check wait for them (`waitForClaims`): seen on top, the selector too, every
           rule of the frame's own asked for (a loading line in the page's HTML shows before its read goes out), on the capture's
           budget, so a slow but healthy page is not failed first. */
        const read = await waitForClaims(page, {
          claims: wanted,
          selector: screen.expectSelector ?? null,
          screen,
          unasked: async () => control.unmet(),
          holding: async () => control.holding(),
        });
        const text = read.text;
        const after = screen.steps?.length ? " after its steps" : "";
        const out = [];
        for (const claim of wanted)
          if (unseenWhy(read, claim)) out.push(`${screen.id}: the served page has "${claim}" ${unseenWhy(read, claim)}${after}, so it is not what the picture shows`);
          else if (!read.seen.has(claim)) out.push(`${screen.id}: the served page does not show "${claim}"${after}${closestFor(screen, claim)}`);
        if (read.selector === false) out.push(`${screen.id}: the served page does not show "${screen.expectSelector}"${after}, or only under another surface${read.selectorCover ? ` (${read.selectorCover})` : ""}`);
        /* The same proof the capture makes: a rule of the frame's own that the page never asked for is a stale rule. */
        for (const rule of control.unmet()) out.push(`${screen.id}: the served page never asked for ${rule.op}${screen.steps?.length ? " (not even after its steps)" : ""}, so its rule "${rule.kind} ${rule.op}" matches nothing`);
        for (const nope of screen.expectMissing ?? []) if (text.includes(nope)) out.push(`${screen.id}: the served page shows "${nope}", which this frame says it does not`);
        if (out.length === 0) console.log(`  ok    ${screen.id.padEnd(28)} ${((Date.now() - opened) / 1000).toFixed(1)}s`);
        return out;
      } catch (error) {
        return [`${screen.id}: did not load: ${String(error.message).split("\n")[0]}`];
      } finally {
        /* A held request is aborted before its page closes, or the browser lets it through (see `dispose` in network.mjs). */
        await control?.dispose();
        await page.close().catch(() => undefined);
        await own.close().catch(() => undefined);
      }
    };
    /* One batch: four at a time, then each failed frame once more alone. */
    const runBatch = async (batch) => {
      const queue = [...batch];
      const failed = [];
      await Promise.all(
        Array.from({ length: Math.min(4, queue.length) }, async () => {
          for (let next = queue.shift(); next; next = queue.shift()) {
            const found = await visit(next);
            if (found.length > 0) failed.push(next);
            else settle(next, true);
          }
        }),
      );
      /* A frame that failed is opened once more, alone, after a calm: four pages at once on a dev server that is recompiling after an
         edit fail frames that pass alone (the capture's second pass, for the same reason). Only the second answer counts. */
      if (failed.length > 0) {
        console.log(`live: ${failed.length} frame(s) failed among four at a time, opened again alone: ${failed.map((one) => one.id).join(", ")}`);
        await new Promise((done) => setTimeout(done, 3_000));
        for (const screen of batch.filter((one) => failed.includes(one))) {
          const found = await visit(screen);
          for (const line of found) console.log(`  FAIL  ${line}`);
          problems.live.push(...found);
          settle(screen, found.length === 0);
        }
      }
    };
    /* The frames with a stale claim first, then the other frames whose sources changed, then the rest (`liveTiers`), stopping
       after the first batch with a problem: the agent fixes every claim of those frames in one go, minutes before the rest of the
       canvas would have been opened. With nothing changed this is one batch, as it always was. */
    const tiers = liveTiers(targets, { suspects: new Set(staleFound.map((one) => one.screen)), changed: changedFrames });
    const tierName = (tier) =>
      tier.some((one) => staleFound.some((stale) => stale.screen === one.id))
        ? "with a claim in none of their current strings"
        : tier.some((one) => changedFrames.has(one.id))
          ? "whose sources changed since their picture"
          : "";
    for (const [at, tier] of tiers.entries()) {
      const which = tiers.length > 1 && tierName(tier) ? ` (the ${tier.length} ${tierName(tier)})` : "";
      console.log(`live: opening ${tier.length} frame(s) on ${base}, four at a time${which}`);
      await runBatch(tier);
      for (const screen of tier) opened.add(screen.id);
      if (problems.live.length > 0) {
        notOpened = tiers.slice(at + 1).flat().length;
        if (notOpened > 0)
          console.log(`live: stopped after the frame(s) ${tierName(tier) || "of this batch"}, with problems; ${notOpened} other frame(s) not opened: fix every problem below, then run again`);
        break;
      }
    }
  } finally {
    if (browser) await closeBrowser(browser);
  }
  liveDetail = `${opened.size} frame(s) opened${remembered.length > 0 ? `, ${remembered.length} proved before and left alone` : ""}${notOpened > 0 ? `, ${notOpened} not opened after the first problems` : ""}`;
  ran.add("live");
}

/* The stale claims of frames the live pass did not open are decided here: a problem for a frame this run covers (every frame, or
   the ones `--only` names), a note for any other. A stale claim of a frame it opened was decided by the page: a failure is in the
   live problems, and a claim the page did show is data or copy from a file the frame's imports do not reach. */
{
  const shownAnyway = [];
  const undecided = [];
  const cased = [];
  /* Frames this run does not touch: a run's notes name only its own frames, so they are counted in one line. */
  const outside = new Set();
  for (const one of staleFound) {
    if (opened.has(one.screen)) {
      if (!problems.live.some((line) => line.startsWith(`${one.screen}: `) && line.includes(`"${one.claim}"`))) shownAnyway.push(one);
    } else if (only.length > 0 && !only.includes(one.screen)) outside.add(one.screen);
    /* No trace in the project (copy that is gone, or data the app fetches): only a page tells which, so a run that opens none
       says so rather than failing on what may be data. */
    else if (traceless(one)) undecided.push(one);
    /* The frame's own words in another case: the page shows whether the stylesheet transforms them. */
    else if (one.caseOnly) cased.push(one);
    else problems.claims.push(staleClaimLine(one));
  }
  if (outside.size > 0)
    notes.push(`${outside.size} frame(s) outside --only hold words whose sources changed since their pictures: a run of the whole canvas checks them`);
  if (undecided.length > 0)
    notes.push(
      `${undecided.length} claim(s) of frames whose sources changed are in no file the app ships, so they are copy that is gone or data the app fetches: ` +
        `${undecided.map((one) => `${one.screen}: "${one.claim}"`).join("; ")}. \`--live --only ${[...new Set(undecided.map((one) => one.screen))].slice(0, 8).join(",")}\` reads the pages and decides`,
    );
  if (cased.length > 0)
    notes.push(
      `${cased.length} claim(s) of frames whose sources changed are their current strings in another case, which the page shows only if the stylesheet transforms them (CSS text-transform): ` +
        `${cased.map((one) => `${one.screen}: "${one.claim}" ("${one.closest}")`).join("; ")}. \`--live --only ${[...new Set(cased.map((one) => one.screen))].slice(0, 8).join(",")}\` reads the pages and decides`,
    );
  if (shownAnyway.length > 0)
    notes.push(
      `${shownAnyway.length} claim(s) in none of their frame's current strings are on the served page all the same (data the app fetches, or copy from a file the frame's imports do not reach): ` +
        shownAnyway.map((one) => `${one.screen}: "${one.claim}"`).join("; "),
    );
}

/* ------------------------------------------------------------------ 4. the report */

const dots = (name) => `${name} ${".".repeat(Math.max(2, 14 - name.length))}`;
console.log(`\npreflight ${canvasSlug}: ${screens.length} frame(s), ${decl.groups?.length ?? 0} flow(s), ${decl.explorations?.length ?? 0} exploration(s), ${seconds()}`);
for (const line of modes) console.log(`mode: ${line}`);
const detail = {
  declaration: "pictures, ids, under, sections, arrows, switches to the original, explanations, press origins",
  steps: `${stepFrames} frame(s) press steps`,
  network: `${networkFrames} frame(s) hold, fail or answer data${(decl.network ?? []).some((rule) => "writes" in rule) ? ", every save aborted" : ""}`,
  comments: commentsFile ? `${commentCount} comment(s) on file` : "no comments file",
  options: modes.some((line) => line.includes(": real-code mode")) ? "every option draws over the original's data" : "no real-code exploration",
  parity: parityDetail,
  claims: claimsSummary,
  live: liveDetail,
};
for (const kind of KINDS) {
  if (!ran.has(kind)) continue;
  const list = problems[kind];
  console.log(`  ${dots(kind)} ${list.length === 0 ? `ok (${detail[kind]})` : `${list.length} problem(s)`}`);
  for (const line of list) console.log(`      - ${line}`);
}
if (notes.length > 0) {
  console.log("\nnotes:");
  for (const note of notes) console.log(`  - ${note}`);
}
console.log(`\n${finalLine()}`);
process.exit(KINDS.some((kind) => problems[kind].length > 0) ? 1 : 0);
