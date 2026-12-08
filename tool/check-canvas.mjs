#!/usr/bin/env node
/**
 * design-canvas — the oracle: the results a canvas must never show, checked before it is handed over.
 *
 *   node <skill>/tool/check-canvas.mjs [--project <root>] --canvas <slug> [--only <ids>] [--live-all] [--live-later] [--url <address>]
 *     [--within <ids>: check only these frames, as an exploration round does] [--device <udid | AVD name>]
 *                                    [--canvas-url <address>] [--lanes <n>]
 *
 * It runs by itself at the end of every round (round.mjs, explore-round.mjs) and of every snap (snap.mjs), and on its own with the
 * line above. The app's address, the saved session, the browser and the login route come from design-canvas/settings.json; the
 * declaration, the comments and the pictures from the canvas's own server (`canvas-address.mjs`, started or reused).
 *
 * What it checks, each kind named on the verdict line:
 *   built          every frame is a screen of the app: an app route (never a static HTML file, another host or a canvas page;
 *                  on a plain web app, whose pages are HTML files, an `.html` route is a screen when that file is tracked outside
 *                  design-canvas/), and an exploration option is drawn inside today's screen through its slot, or on an option
 *                  page only when the question has no screen today (`today: null`) or was given a page of its own (`standalone`),
 *                  or on a platform with no slot (`capabilities.slot`); option ids follow the stack's option files
 *   explorer       a canvas snap made keeps every frame the explorer reached (hand-written frames only add to them), and its last
 *                  snap run ended READY FOR REVIEW (`explorerProblems`)
 *   comments       no comment is lost, hidden or closed before it is answered: the comments can be read, the comments file was
 *                  not changed behind the canvas, no comment sits on a frame that is no longer drawn, and a comment whose frame
 *                  was photographed again is marked consumed
 *   failed frame   no frame whose capture failed or proved nothing: the last capture's failed frames, unmet claims, an unstable
 *                  page, unloaded images, a missing file, a picture of another address, variants that came out as one picture;
 *                  and the canvas page itself loads and draws every frame declared for the view it opens on. On the Design System
 *                  canvas (`--canvas design-system`): every card the page draws shows its pictures, and each of them loads
 *                  (`systemPartProblems`); a part or cell that did not render alone is left off the page, which is no failure
 *   look-alike     no two options of one panel are one design: the same picture in most states, or the same layout
 *   missing state  every state is on record: every declared frame has a picture, every question of this canvas's map has
 *                  options, every state and context screen it names has a frame, no two frames of a journey show one picture (a
 *                  step that did nothing), and no two states of one option are one picture
 *   open           every Open button lands on its frame's screen: no Open link is written by hand, and each frame captured since
 *                  its last clean visit, or last proved on another app address, is opened on the app and its claims are proved
 *                  there (`live-pass.mjs`: `--only`, `--live-all`); a frame this run's explorer opened on that address with
 *                  the same steps, whose picture the capture adopted, counts as proved by it, and so does a frame this run's capture
 *                  photographed itself there as declared now (`exploredProofs`). On a phone or tablet app whose driver reads the app's tree,
 *                  each one is opened on the device instead, and its state and picture are compared with its capture's
 *                  (`deviceOpenPass`), except a frame the device capture just photographed on this device as declared now, which
 *                  its capture's visit proves (`deviceCapturedProofs`, a sample or two still opened); the check keeps each proved frame's Open stamp so a changed Open is visited again
 *                  (`deviceOpenOwed`); `--live-later` only where the driver reads none (today's React Native canvases). The
 *                  live visits run only on a run with nothing else failing (`openPassWaits`), unless `--only` or `--live-all`
 *                  asks for them: a failing run says the visits wait for a clean capture, and a passing run has made them
 * The canvas's own look is not checked here: the skill's design-reference test holds it, not each canvas.
 *
 * The last line is the verdict: `PASS`, or `FAIL (<count>): <kind> <n>, ...`. Exit codes: 0
 * pass, 1 failures, 2 the run could not start (no session, no app, the login redirect).
 */
import { oversizedSections } from "./section-cap.mjs";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { foldNext, otherFold } from "./capture-device.mjs";
import { oldPictureLine } from "./capture-gates.mjs";
import { keptImageFault } from "./network.mjs";
import { cutAddresses, keyOf, outsideStore, runId, storedRuns } from "./outside-reads.mjs";
import { asking, carried, heldBackCount, heldBackLine } from "../core/note-state.mjs";
import { declaredFrames, planPins, refusalFailures, remedyLine } from "./comment-integrity.mjs";
import { handedOverNotes, mapFile, mustBeInScreen, optionFiles, readMap, removedQuestions } from "./explore-map.mjs";
import { emptyCanvasLines, explorerRemovals } from "./explorer-removals.mjs";
import { dataStateDiversion, dropDataStates, droppedLine, explorerScreens, generatedDataStates, readDropped, sameLookDrops, stampReader } from "./data-states.mjs";
import { bareOpens, handWrittenOpens, sameLookProblems, unsaidOriginalProblems, variantPictureProblems } from "./preflight-rules.mjs";
import { CAMERA_FEED_REMEDY, cameraFeedFile, cameraFeedProblem } from "./server/proxy.mjs";
import { sectionMixNotes } from "./section-mix.mjs";
import { heldInShot, loadingState, nearlyEmpty, pageOf } from "./shoot.mjs";
import { MARKER_REMEDY, markerClaim, markersIn } from "./steps.mjs";
import { optionLookAlikes, PIXEL_TOLERANCE, sameLookGroups } from "./visual-delta.mjs";
import { MACHINE_HEADER } from "./canvas-cover.mjs";
import { LIVE_HEADER } from "./passed-state.mjs";
import { routeStaticFiles } from "./static-files.mjs";
import { steadyExpect } from "./moment-words.mjs";
import { claimedBy } from "./dismiss-notices.mjs";

/* ------------------------------------------------------------------ the rules, without a browser */

/**
 * The question, option and state an exploration frame draws, read from its route: an option page
 * (`/design-canvas/explore/<slug>/<question>/<option>?state=<state>`) or today's screen with the option in its slot
 * (`?explore=<slug>/<question>/<option>&state=<state>`). Null for any other route.
 */
export function optionOf(route) {
  if (typeof route !== "string") return null;
  const [where, query = ""] = route.split("#")[0].split("?");
  const params = new URLSearchParams(query);
  const state = params.getAll("state").at(-1) ?? null;
  const page = /\/design-canvas\/explore\/([^/]+)\/([^/]+)\/([^/]+)\/?$/.exec(where);
  if (page) return { slug: page[1], question: page[2], option: page[3], state, slotted: false };
  const named = /^([^/]+)\/([^/]+)\/([^/]+)$/.exec(params.get("explore") ?? "");
  if (named) return { slug: named[1], question: named[2], option: named[3], state, slotted: true };
  return null;
}

/**
 * Result 1, a design built in the app's code: every frame's route is an address of the app, and an option is drawn where the map
 * says it lives. `maps` holds each question map by its slug; `slot` is whether the platform draws an option inside the real screen
 * (its adapter's `capabilities.slot`): where it cannot, options always render on an option screen of their own. Left out, it is
 * read from `native`, a platform with no slot as today's React Native. An option page taken from another app the settings list (`app`,
 * `apps`) was built and checked by the question map of the project that serves it, so it is not looked up here. `htmlRoute`
 * says whether an `.html` route is a page of the app (`trackedHtmlRoutes`, a plain web app only); without it every one is a
 * static file.
 */
export function builtProblems({ screens, maps, native = false, slot = !native, apps = {}, htmlRoute = null }) {
  const problems = [];
  for (const screen of screens) {
    if (screen.explain || !screen.route) continue;
    const route = screen.route;
    if (screen.app && Object.hasOwn(apps ?? {}, screen.app) && /\/design-canvas\/explore\//.test(route.split(/[?#]/)[0])) continue;
    const where = route.split(/[?#]/)[0];
    if (!route.startsWith("/") || route.startsWith("//")) {
      problems.push(`${screen.id}: its route ${route} is not an address of the app (an app route starts with one /)`);
      continue;
    }
    if (/\.html?$/i.test(where) && !htmlRoute?.(route)) {
      problems.push(`${screen.id}: its route ${route} loads a static HTML file, not a screen of the app`);
      continue;
    }
    const option = optionOf(route);
    if (option && screen.context) {
      problems.push(`${screen.id}: it stands for a real screen around the options, and its route ${route} draws an option`);
      continue;
    }
    if (!option) {
      if (/(?:^|\/)design-canvas(?:\/|$)/.test(where)) problems.push(`${screen.id}: its route ${route} is a page of the canvas, not a screen of the app`);
      continue;
    }
    const question = maps.get(option.slug)?.questions?.find((one) => one.id === option.question);
    if (!question) problems.push(`${screen.id}: it draws ${option.slug}/${option.question}/${option.option}, a question no question map names`);
    else if (slot && mustBeInScreen(question) && !option.slotted)
      problems.push(
        `${screen.id}: ${question.id} redesigns a screen the original app has (${question.today.route}), so its options are drawn inside that screen ` +
          `through the map's slot, not on an option page of their own`,
      );
  }
  return problems;
}

/**
 * Which `.html` routes are pages of a plain web app: the HTML files git tracks outside design-canvas/ (and node_modules/), read
 * once. A route names one when the file is at that path from the root or from any folder it is served from (`public/`, `src/`,
 * ...), so `/settings.html` is `public/settings.html`. An untracked file, or one in the canvas's own folder, is a prototype
 * beside the app, never a screen of it.
 */
export function trackedHtmlRoutes(root) {
  const listed = spawnSync("git", ["ls-files", "-z", "--", "*.html", "*.htm"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const files = listed.status === 0 ? listed.stdout.split("\0").filter((rel) => rel && !/(?:^|\/)(?:design-canvas|node_modules)\//.test(rel)) : [];
  return (route) => {
    let where = String(route ?? "").split(/[?#]/)[0];
    try {
      where = decodeURIComponent(where);
    } catch {
      /* Kept as written. */
    }
    const rel = where.replace(/^\/+/, "");
    if (!rel || /(?:^|\/)design-canvas(?:\/|$)/.test(rel)) return false;
    return files.some((file) => file === rel || file.endsWith(`/${rel}`));
  };
}

/**
 * A question's option ids, by the stack's option files (`adapter.option`: `pattern` names a file, `idOf` reads its id), in the
 * order of their numbers. With today's option (`<n>-<name>.tsx`) these are exactly the ids `optionFiles` (explore-map.mjs) gives.
 */
export function optionIdsOf(canvasDir, slug, questionId, option) {
  const dir = path.join(canvasDir, "project", "explore", slug, questionId);
  if (!existsSync(dir)) return [];
  const number = (name) => Number(/^\d+/.exec(name)?.[0] ?? Number.NaN);
  return readdirSync(dir)
    .filter((name) => option.pattern.test(name))
    .sort((a, b) => number(a) - number(b) || (a < b ? -1 : 1))
    .map((name) => option.idOf(path.join(dir, name)));
}

/**
 * Whether this canvas's Open replays a frame's steps and network rules: on a phone or tablet whose driver reads the tree, the
 * driver presses the steps after opening; on the web, when the canvas is served from its own server, not the app's address.
 */
export function opensReplay({ openProof, canvasBase, base }) {
  if (openProof === "device") return true;
  return Boolean(base) && new URL(canvasBase).origin !== new URL(base).origin;
}

/** The addresses of a picture's images that never loaded, as its capture recorded them (`images.sources`), for the lines. */
const holesNamed = (shot) => {
  const sources = shot.images?.sources ?? [];
  return sources.length > 0 ? ` (${sources.join(", ")}${(shot.images?.empty ?? 0) > sources.length ? ", ..." : ""})` : "";
};

/** Whether a declared `brokenImages` covers an image address: `true` covers every image, a list covers the addresses holding one of its parts. */
const declaredCovers = (declared, source) => declared === true || (Array.isArray(declared) && declared.some((part) => typeof part === "string" && part !== "" && source.includes(part)));

/**
 * What the run's store of answers from other hosts (outside-reads.mjs, this run's first, then the runs kept beside it) says of an
 * image address: `imageFault` on its kept answer, a cut fault when the read guard stopped waiting for it, or null with no record.
 */
export function storedImageFault(url) {
  for (const run of [...new Set([runId(), ...storedRuns()].filter(Boolean))]) {
    const answer = outsideStore({ run, readOnly: true }).peek(keyOf("GET", url));
    if (answer) return keptImageFault(answer);
    if (cutAddresses(undefined, run).includes(url)) return keptImageFault({ failed: "timedout" });
  }
  return null;
}

/** The faults that mean the app itself shows an image broken: its host answered, with nothing drawable. */
const SHOWN_BROKEN = new Set(["empty", "not-image"]);

/**
 * The images of a picture the app really shows broken (`faultOf(url)`, `storedImageFault` by default): every address its capture
 * recorded whose host answered with an empty body or with something that is not a picture, as `[{ source, fault }]`. An image the
 * read guard cut, one that failed with no answer, and one with no answer on record are never among them.
 */
export function appBrokenImages(shot, faultOf = storedImageFault) {
  return (shot?.images?.sources ?? []).map((source) => ({ source, fault: faultOf(source) })).filter((one) => SHOWN_BROKEN.has(one.fault?.how));
}

/**
 * What to do about a picture's images that never loaded, from what the store kept for them: one the read guard cut loads once its
 * host is in `allowReads`; one that failed with no answer is shown broken by the app; with no answer on record, both are named.
 */
function holeAdvice(sources, faultOf = storedImageFault) {
  const faults = sources.map(faultOf);
  if (faults.length > 0 && faults.every((one) => one && one.how !== "cut"))
    return `its host answered it with ${faults[0].how === "failed" ? `no picture (${faults[0].detail})` : faults[0].detail}, so the app really shows it broken and "allowReads" would not change that: declare brokenImages naming its address`;
  if (faults.some((one) => one?.how === "cut")) return "the read guard stopped waiting for its host: let the image load (its host in allowReads in design-canvas/settings.json) and capture again, or, when the app really shows it broken, declare brokenImages naming its address";
  return "let the image load (its host in allowReads in design-canvas/settings.json) and capture again, or, when the app really shows it broken, declare brokenImages naming its address";
}

/**
 * A picture with an image that never loaded is never a ready frame by silence: with no `brokenImages` it fails, naming the
 * images; with a list, every broken image must be one the list names. What a declaration covers is said in the check's
 * verdict instead (`declaredBrokenFrames`), so a ready canvas never hides a broken image in a note. An image whose host answered
 * with nothing drawable (`appBrokenImages`) is what the app shows: it fails nothing, needs no declaration and is said once per
 * host (`appBrokenNotes`), as long as every image that never loaded is named by its address.
 */
export function brokenImageProblems(screen, shot, { faultOf = storedImageFault } = {}) {
  if (!(shot?.images?.empty > 0)) return [];
  const sources = shot.images?.sources ?? [];
  const shown = new Set(appBrokenImages(shot, faultOf).map((one) => one.source));
  const declared = screen.brokenImages;
  if (!declared || (Array.isArray(declared) && declared.length === 0)) {
    if (sources.length >= shot.images.empty && sources.every((source) => shown.has(source))) return [];
    return [`${screen.id}: ${shot.images.empty} image(s) on screen never loaded${holesNamed(shot)}, so the picture has holes in it: ${holeAdvice(sources.filter((source) => !shown.has(source)), faultOf)}`];
  }
  const uncovered = sources.filter((source) => !declaredCovers(declared, source) && !shown.has(source));
  return uncovered.length > 0 ? [`${screen.id}: image(s) never loaded that its brokenImages does not name: ${uncovered.join(", ")}`] : [];
}

/**
 * The notes for the images the app itself shows broken (`appBrokenImages`) on frames whose declaration does not name them: one
 * line per host, with how it answered, its addresses and the frames that show them.
 */
export function appBrokenNotes({ screens, shots, faultOf = storedImageFault }) {
  const shotOf = new Map((shots ?? []).map((shot) => [shot.screenId, shot]));
  const hosts = new Map();
  for (const screen of screens ?? []) {
    const shot = shotOf.get(screen.id);
    if (screen.explain || screen.brokenImages === true || !(shot?.images?.empty > 0)) continue;
    for (const { source, fault } of appBrokenImages(shot, faultOf)) {
      if (Array.isArray(screen.brokenImages) && declaredCovers(screen.brokenImages, source)) continue;
      let host;
      try {
        host = new URL(source).host;
      } catch {
        continue;
      }
      if (!hosts.has(host)) hosts.set(host, { detail: fault.detail, urls: new Set(), frames: new Set() });
      hosts.get(host).urls.add(source);
      hosts.get(host).frames.add(screen.id);
    }
  }
  const listed = (set, cap) => `${[...set].sort().slice(0, cap).join(", ")}${set.size > cap ? `, and ${set.size - cap} more` : ""}`;
  return [...hosts].map(
    ([host, one]) =>
      `the app shows ${one.urls.size} image(s) from ${host} broken (${listed(one.urls, 3)}): its host answered with ${one.detail}, so ${one.frames.size} frame(s) show them as the app does, and nothing fails for it (${listed(one.frames, 5)})`,
  );
}

/** The frames that show broken images as their declaration says, for the verdict: `[{ id, sources }]`. */
export function declaredBrokenFrames({ screens, shots }) {
  const shotOf = new Map(shots.map((shot) => [shot.screenId, shot]));
  return screens
    .filter((screen) => !screen.explain && screen.brokenImages && (shotOf.get(screen.id)?.images?.empty ?? 0) > 0)
    .map((screen) => ({ id: screen.id, sources: shotOf.get(screen.id).images?.sources ?? [] }));
}

/** The verdict's words for frames shown broken as declared: empty when there are none. */
export function declaredBrokenWords(frames) {
  if (frames.length === 0) return "";
  const sources = [...new Set(frames.flatMap((one) => one.sources))];
  return `; ${frames.length} frame(s) show images broken as declared (brokenImages)${sources.length > 0 ? `: ${sources.slice(0, 3).join(", ")}${sources.length > 3 ? ", ..." : ""}` : ""}`;
}

/**
 * The frames proved by another visit (the explorer's or the capture's), recorded only once every sample's own visit passed: a
 * broken Open path leaves them all owed. A check that visited nothing has no samples, and its frames proved that way are recorded
 * as they are. Returns `[{ kind: "explored" | "captured", ids }]`, the lists with any frame.
 */
export function provenByProxy({ samples = [], clean = [], explored = [], captured = [] }) {
  if (!(samples ?? []).every((id) => clean.includes(id))) return [];
  return [
    { kind: "explored", ids: explored ?? [] },
    { kind: "captured", ids: captured ?? [] },
  ].filter((one) => one.ids.length > 0);
}

/**
 * Result 3, no broken or failed frame shown: a frame whose last capture failed still has the picture from before it, so it is
 * fixed and captured again before the hand-over. `failed` and `why` are the last capture's record
 * of frames that failed and have not passed since, with their reasons (`capture-gates.mjs`), said in one line with the command
 * that retakes exactly them (`oldPictureLine`); `exists(file)` says whether a picture file is on disk.
 */
export function failedFrameProblems({ screens, shots, failed = [], why = {}, slug = "<slug>", exists }) {
  const shotOf = new Map(shots.map((shot) => [shot.screenId, shot]));
  const owed = new Set(failed);
  const problems = [];
  const old = oldPictureLine({ run: { failed, why }, declared: new Set(screens.filter((screen) => !screen.explain).map((screen) => screen.id)), slug });
  if (old) problems.push(old);
  for (const screen of screens) {
    if (screen.explain || owed.has(screen.id)) continue;
    const shot = shotOf.get(screen.id);
    if (!shot) continue;
    /* The address the capture takes the frame at: its route with its pin, presses or not (`url` in dump-screens.mjs). */
    const taken = screen.openUrl ?? screen.url;
    if (shot.url !== taken) problems.push(`${screen.id}: its picture is of ${shot.url}, and the declaration now says ${taken}`);
    for (const claim of (shot.claims ?? []).filter((one) => !one.met)) problems.push(`${screen.id}: the captured page does not contain "${claim.claim}"`);
    /* A picture taken before the capture refused it: the canvas's markup among the lines the page printed. */
    const markers = markersIn((shot.words ?? []).join("\n"), screen.expect);
    if (markers.length > 0 && !(shot.claims ?? []).some((one) => !one.met && one.claim === markerClaim(markers)))
      problems.push(`${screen.id}: the picture shows the canvas's own markup as text (${markers.map((one) => `"${one}"`).join(", ")}): ${MARKER_REMEDY}, then capture again`);
    if (!shot.stable && !screen.animated) problems.push(`${screen.id}: two captures came out different, so the page was still moving`);
    problems.push(...brokenImageProblems(screen, shot));
    if (!exists(shot.file)) problems.push(`${screen.id}: the manifest names ${shot.file} and there is no such file`);
  }
  return [...problems, ...variantPictureProblems(screens, shots)];
}

/**
 * The questions a canvas declares an exploration of, as `<slug>/<question>`: of its own map, each exploration it draws (by id) and
 * each question a round took (`plans`, the round's plan record by question); of any map, each question an option frame draws.
 */
export function exploredQuestions({ canvas, explorations = [], screens = [], plans = {} }) {
  return new Set([
    ...explorations.map((one) => `${canvas}/${one.id}`),
    ...Object.keys(plans ?? {}).map((id) => `${canvas}/${id}`),
    ...screens.map((screen) => optionOf(screen.route)).filter(Boolean).map((one) => `${one.slug}/${one.question}`),
  ]);
}

/** Whether a round of a canvas's exploration got as far as its capture: its generated panels or its plan record are written. */
export function explorationRoundRan(canvasDir, slug) {
  return existsSync(path.join(canvasDir, "generated", `explore-${slug}.json`)) || existsSync(path.join(canvasDir, "rounds", `explore-${slug}.plans.json`));
}

/**
 * Result 6, every state on record: each declared frame has a picture, and each state a question map names for an option (its main
 * state, or every state once the panel is refined to one option or asks for all, and every state a named case points at) and each
 * real screen around its options (`context`) has a frame. `optionsOf(slug, question)` lists a question's option ids; a question with none fails, because the round ends without
 * a result the map asked for. With `canvas` named, every question of that canvas's own map is held to this, and of any other map
 * only the questions this canvas draws frames of. A map in `skip` (an abandoned one, `abandonedMaps`) is left out. With `explored`
 * (the `<slug>/<question>` the canvas declares an exploration of), a question is held only once its exploration is on the canvas:
 * before the round that draws it, one line per map goes to `notes` naming the round's command (`command(tool)`), never a failure.
 */
export function missingStateProblems({ screens, shots, maps, optionsOf, canvas = null, skip = new Set(), explored = null, notes = null, command = (tool) => tool }) {
  const pictured = new Set(shots.map((shot) => shot.screenId));
  const declared = new Set(screens.map((screen) => screen.id));
  const problems = [];
  /* A foldable's frame with no picture yet is owed to the run on the phone folded its way: one line per fold, as the capture says it. */
  const owed = new Map();
  for (const screen of screens)
    if (!screen.explain && !pictured.has(screen.id)) {
      if (screen.fold === "folded" || screen.fold === "unfolded") owed.set(screen.fold, [...(owed.get(screen.fold) ?? []), screen]);
      else problems.push(`${screen.id}: declared and never captured, so the state it stands for has no picture`);
    }
  for (const [fold, later] of owed) problems.push(foldNext({ fold: otherFold(fold), later }));
  const drawn = new Set();
  const asked = new Set();
  for (const screen of screens) {
    const option = optionOf(screen.route);
    if (option) {
      drawn.add(`${option.slug}/${option.question}/${option.option}:${option.state}`);
      asked.add(`${option.slug}/${option.question}`);
    }
  }
  for (const [slug, map] of maps) {
    if (skip.has(slug)) continue;
    const waiting = [];
    for (const question of map.questions ?? []) {
      if (canvas !== null && slug !== canvas && !asked.has(`${slug}/${question.id}`)) continue;
      if (explored && !explored.has(`${slug}/${question.id}`)) {
        waiting.push(question.id);
        continue;
      }
      const options = optionsOf(slug, question.id);
      if (options.length === 0) {
        problems.push(`${question.id}: the map asks this question and it has no options yet, so nothing of it is on the canvas`);
        continue;
      }
      const every = question.options === 1 || question.allStates === true;
      /* The case that names each state, so a state no round would draw by itself is still held to its frame. */
      const caseOf = new Map();
      for (const one of Array.isArray(question.cases) ? question.cases : []) for (const id of one?.states ?? []) if (!caseOf.has(id)) caseOf.set(id, one.case);
      const states = (question.states ?? []).filter((state, at) => every || at === 0 || caseOf.has(state.id));
      for (const option of options)
        for (const state of states)
          if (!drawn.has(`${slug}/${question.id}/${option}:${state.id}`))
            problems.push(
              `${question.id}: option ${option} has no frame for the state "${state.label ?? state.id}" ${every || state === question.states[0] ? "the map names" : `the case "${caseOf.get(state.id)}" points at`}`,
            );
      for (const one of question.context ?? [])
        if (!declared.has(`${question.id}-${one.id}`))
          problems.push(`${question.id}: the real screen "${one.label ?? one.id}" the map shows around its options has no frame`);
    }
    if (waiting.length && notes)
      notes.push(`question map ${slug}: ${waiting.join(", ")} ${waiting.length === 1 ? "is" : "are"} not on the canvas yet, so ${waiting.length === 1 ? "its states are" : "their states are"} not checked; the round draws them: ${command("snap.mjs")} --explore ${slug}`);
  }
  return problems;
}

/** Whether Metro answers on a port as a running packager. */
const metroAnswers = (port) =>
  fetch(`http://127.0.0.1:${port}/status`, { signal: AbortSignal.timeout(2000) })
    .then(async (answer) => answer.ok && (await answer.text()).includes("packager-status:running"))
    .catch(() => false);

/**
 * Whether a phone app's original build can be reached for a redesign's originals, decided as snap decides it (`phoneOriginal` in
 * snap.mjs): design-canvas/settings.json "apps" names another phone app with a `simulator` block (`phoneApps`), whose folder exists
 * when it names one and whose Metro answers when it names a port (`answers`). `{ reachable, why }`, `why` the plain reason.
 */
export async function phoneOriginal(settings, { answers = metroAnswers } = {}) {
  const apps = Object.entries(settings?.phoneApps ?? {}).filter(([, one]) => one?.simulator);
  if (apps.length === 0) return { reachable: false, why: 'no original build of this phone app is reachable (design-canvas/settings.json "apps" names none)' };
  for (const [name, one] of apps) {
    if (one.worktree && !existsSync(one.worktree)) continue;
    if (one.simulator.metroPort && !(await answers(one.simulator.metroPort))) continue;
    return { reachable: true, why: null, name };
  }
  const names = apps.map(([name]) => `"${name}"`).join(", ");
  return { reachable: false, why: `no original build of this phone app is reachable (${names} in design-canvas/settings.json "apps": its folder is missing or its Metro does not answer)` };
}

/**
 * The original switch rule for this run: a phone canvas declared a redesign whose original build cannot be reached is held to no
 * original (its frames keep Add Original) and says so in one note; any other canvas is held as it declares. `{ redesign, note }`.
 */
export async function originalSwitchFor({ redesign, native, settings, answers }) {
  if (redesign !== true || !native) return { redesign, note: null };
  const original = await phoneOriginal(settings, answers ? { answers } : {});
  if (original.reachable) return { redesign, note: null };
  return { redesign: false, note: `original switch: this redesign names no original yet: ${original.why}, so each frame keeps Add Original and none is asked for` };
}

/**
 * This canvas's own question map, when an earlier exploration left it behind: none of its questions has an option written, or no
 * frame of the canvas (`screens`, the whole canvas) draws one of its options. Nothing of it is on the canvas, so it is a note
 * naming the command that retires it, never a missing state. Returns `{ slugs, notes }`; `command(tool)` is the tool's command line.
 */
export function abandonedMaps({ screens, maps, optionsOf, canvas, command, explored = true }) {
  const map = canvas ? maps.get(canvas) : null;
  const questions = (map?.questions ?? []).filter((one) => typeof one?.id === "string");
  if (questions.length === 0) return { slugs: new Set(), notes: [] };
  const written = questions.filter((question) => optionsOf(canvas, question.id).length > 0);
  const drawn = screens.some((screen) => optionOf(screen.route)?.slug === canvas);
  if (written.length > 0 && drawn) return { slugs: new Set(), notes: [] };
  /* Options written and no round run yet: a new exploration, whose round draws it. */
  if (written.length > 0 && !explored)
    return {
      slugs: new Set([canvas]),
      notes: [`question map ${canvas}: options are written for ${written.map((one) => one.id).join(", ")}, and no round has drawn them on the canvas yet, so its states are not checked; the round draws them: ${command("snap.mjs")} --explore ${canvas}`],
    };
  const why =
    written.length === 0
      ? `none of its ${questions.length} question(s) has an option written (${questions.map((one) => one.id).join(", ")})`
      : `options are written for ${written.map((one) => one.id).join(", ")}, and no frame of the canvas draws one of them`;
  return {
    slugs: new Set([canvas]),
    notes: [`question map ${canvas} is left from an earlier exploration: ${why}, so nothing of it is on the canvas and it is not checked; retire it with ${command("explore-map.mjs")} --canvas ${canvas} --retire`],
  };
}

/**
 * On a phone or tablet the capture keeps no Open stamp (`openStamp` in live-pass.mjs), so the check keeps it: of the frames
 * proved on `address` (`provenOn`), `owed` are those whose Open changed since the stamp recorded at their proof (`openOf`), visited
 * again as a web frame whose Open changed is; `unstamped` are those proved before any stamp was kept, which take today's stamp
 * without a visit. `opens(screen)` says whether a frame has an Open destination; `stampOf(screen)` is its Open stamp now.
 */
export function deviceOpenOwed({ screens, provenOn, openOf, address, stampOf, opens = () => true }) {
  const owed = [];
  const unstamped = [];
  for (const screen of screens) {
    if (!opens(screen) || provenOn.get(screen.id) !== address) continue;
    const was = openOf.get(screen.id);
    if (was === undefined) unstamped.push(screen.id);
    else if (was !== stampOf(screen)) owed.push(screen.id);
  }
  return { owed, unstamped };
}

/**
 * Keeps the Open stamp of each frame proved on a device (`deviceOpenOwed`): the frames this pass proved (`clean`, marked proved by
 * the caller right after) and those proved before stamps were kept and not visited now (`adopted`), which keep their proof and the
 * way it was made. `live` is live-pass.mjs; `network` the canvas-wide rules the stamp includes.
 */
export function stampDeviceProofs({ live, canvasDir, slug, screens, clean, adopted, network, address }) {
  const stamped = screens.filter((one) => clean.includes(one.id) || adopted.includes(one.id));
  if (stamped.length === 0) return;
  const howBefore = live.readProvenHow(canvasDir, slug);
  /* Stamping marks a frame owed; the proofs are written again right after it. */
  live.markRetaken(canvasDir, slug, stamped, { network });
  for (const how of new Set(adopted.map((id) => howBefore.get(id) ?? null)))
    live.markProven(canvasDir, slug, adopted.filter((id) => (howBefore.get(id) ?? null) === how), { address, how });
}

/**
 * Whether the live Open pass waits: it runs only on a run with nothing else failing, so a capture that already fails is not
 * also opened frame by frame (minutes on a device). `failures` are this run's failure lines so far; a line about a data state the
 * run drops (`dropping`, ids) does not count, since dropping removes it. An explicit `--only` or `--live-all` (`mode`) always
 * runs. A run that passes never waits, so the pass always runs before a hand-over.
 */
export function openPassWaits({ failures, dropping = [], visit, mode }) {
  if (mode === "only" || mode === "all" || visit === 0) return false;
  return failures.some((line) => !dropping.some((id) => line.startsWith(`${id}:`)));
}

/** The note a run whose Open pass waits prints in place of the pass's own line. */
export function openWaitsLine({ visit }) {
  return (
    `open: the live Open pass waits for a clean capture: this run already fails on the lines below, so the ${visit} frame(s) it owes a visit ` +
    `were not opened; they stay owed, and the first run with nothing else failing opens them before READY FOR REVIEW (--only <ids> or --live-all opens them now)`
  );
}

/**
 * The panels result 5 compares: the option frames of each question, by the state they draw, with the hash and the option's own box
 * the capture recorded.
 */
export function optionPanels({ screens, shots, maps }) {
  const shotOf = new Map(shots.map((shot) => [shot.screenId, shot]));
  const empty = emptyPictures({ screens, shots, maps });
  const panels = new Map();
  for (const screen of screens) {
    const option = optionOf(screen.route);
    const shot = shotOf.get(screen.id);
    if (!option || !shot?.file) continue;
    const key = `${option.slug}/${option.question}`;
    if (!panels.has(key)) {
      const question = maps.get(option.slug)?.questions?.find((one) => one.id === option.question);
      panels.set(key, { id: option.question, ...(question?.variationsOf ? { variationsOf: question.variationsOf } : {}), states: (question?.states ?? []).map((one) => ({ id: one.id, label: one.label, ...(one.nothing === true ? { nothing: true } : {}) })), frames: [] });
    }
    panels.get(key).frames.push({
      id: screen.id,
      option: option.option,
      state: option.state,
      hash: shot.hash,
      file: shot.file,
      box: shot.option ?? null,
      ...(shot.scale > 1 ? { scale: shot.scale } : {}),
      /* A picture that never held still (failed for it, or declared `animated`), where it moves on its own when the capture recorded
         it, and whether a simulator took it: the states of one option are compared apart from that motion (`optionStateLookAlikes`). */
      ...(shot.stable === false ? { moved: true } : {}),
      ...(Array.isArray(shot.moves) ? { moves: shot.moves } : {}),
      ...(shot.backend ? { device: true } : {}),
      /* A loading mark drawn in the picture when it was taken (`loading` on the shot, `VISIBLE_LOADING` in shoot.mjs), unless the frame
         is a loading state on purpose. The picture decides: the frame's words can hold a loading line the picture does not show
         (hidden, covered, an accessible label, or read before the page finished), so the words alone never flag a frame, and a
         shot recorded before the capture read its picture this way is not flagged. */
      ...(!loadingState(screen) && !heldInShot(shot) && typeof shot.loading === "string" && shot.loading ? { loading: shot.loading } : {}),
      /* A picture that came out nearly one flat color while it should not have (`emptyPictures`): named by `emptyFrames`, and
         compared as nothing. */
      ...(empty.has(screen.id) ? { empty: true } : {}),
    });
  }
  /* A hand-written route can name a state the map does not: it is compared in the order it was found. */
  for (const panel of panels.values())
    for (const frame of panel.frames) if (!panel.states.some((one) => one.id === frame.state)) panel.states.push({ id: frame.state, label: frame.state });
  return [...panels.values()];
}

/**
 * The frames whose picture came out nearly one flat color while their words, or another frame of the same page, say there is
 * more (`nearlyEmpty` in shoot.mjs): a loading screen whose words were not recognized as one. A frame declared `loading` or
 * `sparse`, a state the map says draws nothing, one already marked loading, and a picture recorded without a flatness measure are
 * not judged. The capture refuses such a picture since it measures this; the check names the ones taken before. Returns a map of the
 * frame's id to why.
 */
export function emptyPictures({ screens, shots, maps = new Map() }) {
  /* A state the question map says draws nothing (`nothing: true`) is blank on purpose. */
  const nothing = (screen) => {
    const option = optionOf(screen.route);
    const question = option ? maps.get(option.slug)?.questions?.find((one) => one.id === option.question) : null;
    return Boolean(question?.states?.find((one) => one.id === option.state)?.nothing === true);
  };
  const shotOf = new Map(shots.map((shot) => [shot.screenId, shot]));
  const byPage = new Map();
  for (const screen of screens) {
    const shot = shotOf.get(screen.id);
    if (!screen.route || typeof shot?.flat !== "number") continue;
    const page = pageOf(screen.route);
    if (!byPage.has(page)) byPage.set(page, []);
    byPage.get(page).push({ id: screen.id, flat: shot.flat, w: shot.w, h: shot.h });
  }
  const out = new Map();
  for (const screen of screens) {
    const shot = shotOf.get(screen.id);
    if (loadingState(screen) || screen.sparse || !shot || heldInShot(shot) || shot.loading || typeof shot.flat !== "number" || nothing(screen)) continue;
    const why = nearlyEmpty({ flat: shot.flat, w: shot.w, h: shot.h, words: shot.words, siblings: (byPage.get(pageOf(screen.route)) ?? []).filter((one) => one.id !== screen.id) });
    if (why) out.set(screen.id, why);
  }
  return out;
}

/**
 * One notice over the content of more than half the canvas's frames (three at least), as the capture recorded it on each entry
 * (`notices`, dismiss-notices.mjs): an app-wide notice (an update banner, a cookie bar) covering every picture, never a design.
 * A notice whose words a frame claims (`expect`) is shown on purpose and passes.
 */
export function repeatedNoticeProblems({ screens, shots }) {
  const ids = new Set(screens.map((screen) => screen.id));
  const mine = shots.filter((shot) => ids.has(shot.screenId));
  const claims = screens.flatMap((screen) => [screen.expect ?? []].flat());
  const byKey = new Map();
  for (const shot of mine)
    for (const notice of shot.notices ?? []) {
      if (!notice?.key) continue;
      const was = byKey.get(notice.key) ?? { text: notice.text, frames: new Set() };
      was.frames.add(shot.screenId);
      byKey.set(notice.key, was);
    }
  const out = [];
  for (const { text, frames } of byKey.values()) {
    if (frames.size < 3 || frames.size * 2 <= mine.length || claimedBy(text, claims)) continue;
    const named = [...frames].slice(0, 3).join(", ");
    out.push(
      `the same notice covers the content of ${frames.size} of ${mine.length} frames ("${text.length > 70 ? `${text.slice(0, 69).trimEnd()}…` : text}", on ${named}${frames.size > 3 ? " and more" : ""}): ` +
        `it is the app's, not the design's, so declare its dismissal in design-canvas/dismiss.json (a click on its close control, or the app's stored setting for it) and capture again; ` +
        `if the canvas shows it on purpose, claim its words on a frame`,
    );
  }
  return out;
}

/** One line per frame `emptyPictures` finds, naming it and how to retake it or declare it near-blank on purpose. */
export function emptyFrames({ screens, shots, maps, canvas, command = (name) => `node <skill>/tool/${name}` }) {
  return [...emptyPictures({ screens, shots, maps })].map(
    ([id, why]) =>
      `${id}: its picture came out nearly empty (almost one flat color) while ${why}, so it says nothing about the design yet: ` +
      `retake it (${command("capture.mjs")} --canvas ${canvas} --only ${id}) once the page shows what it loads, or declare the frame sparse: true if the screen really is this empty`,
  );
}

/**
 * A line of a frame's words that only says the page is loading ("Loading video…", "Fetching products...", "Please wait…"), read
 * as the explorer reads a page that has not loaded yet (`STILL_LOADING` in explore.mjs), or null.
 */
export function stillLoadingLine(words) {
  const lines = (Array.isArray(words) ? words : []).flatMap((one) => String(one).split("\n")).map((one) => one.replace(/\s+/g, " ").trim());
  return lines.find((one) => /^(loading|fetching|please wait)\b[^.!?]{0,40}(\.{2,3}|…)$|^loading$/i.test(one)) ?? null;
}

/**
 * Frames photographed while their page still said it was loading are no evidence of a design: a sameness or same-picture line
 * about them would read as a design problem. Returns `{ lines, panels }`: one line per panel naming those frames and how to
 * retake them, and the panels with those frames left out, for the design checks.
 */
export function loadingFrames(panels, { canvas, command = (name) => `node <skill>/tool/${name}` }) {
  const lines = [];
  const rest = [];
  for (const panel of panels) {
    const loading = panel.frames.filter((one) => one.loading);
    if (loading.length) {
      const words = [...new Set(loading.map((one) => `"${one.loading}"`))].join(", ");
      lines.push(
        `${panel.id}: ${loading.map((one) => one.id).join(", ")} ${loading.length === 1 ? "was" : "were"} captured while the page was still loading (${words}), ` +
          `so ${loading.length === 1 ? "it says" : "they say"} nothing about the design yet: retake these frames ` +
          `(${command("capture.mjs")} --canvas ${canvas} --only ${loading.map((one) => one.id).join(",")}), once the page shows what it loads`,
      );
    }
    rest.push({ ...panel, frames: panel.frames.filter((one) => !one.loading && !one.empty) });
  }
  return { lines, panels: rest };
}

/**
 * Results 5 and 6 inside one option: two different states of one option photographed as one picture are one state shown twice,
 * so a state the map asked for is not on the canvas. A state that draws nothing on purpose (`nothing: true` in the map) is left
 * out, since its picture is today's screen whatever the option is.
 */
export function optionStateRepeats(panels) {
  const problems = [];
  for (const panel of panels) {
    const empty = new Set(panel.states.filter((one) => one.nothing).map((one) => one.id));
    const byPicture = new Map();
    for (const frame of panel.frames) {
      if (!frame.hash || empty.has(frame.state)) continue;
      const key = `${frame.option}\n${frame.hash}`;
      byPicture.set(key, [...(byPicture.get(key) ?? []), frame]);
    }
    for (const frames of byPicture.values()) {
      const line = onePictureLine(panel, frames);
      if (line) problems.push(line);
    }
  }
  return problems;
}

/** The line for frames of one option that draw one picture, or null when they are all one state. */
function onePictureLine(panel, frames) {
  const labelOf = (id) => panel.states.find((one) => one.id === id)?.label ?? id;
  const states = [...new Set(frames.map((one) => one.state))];
  if (states.length < 2) return null;
  return (
    `${panel.id}: option ${frames[0].option} draws one picture in the states ${states.map((one) => `"${labelOf(one)}"`).join(" and ")} ` +
    `(${frames.map((one) => one.id).join(", ")}), so the state the map names is not shown: make each state draw what it stands for`
  );
}

/**
 * What two state pictures of one option may still differ by and be one picture, outside where both move on their own: specks a
 * lossy picture of a moving page leaves beside what moves (a pixel or two of an edge), never a mark. `group` is the most touching
 * pixels past the tolerance in one speck, `total` the most such pixels in all. Measured on a page whose media turned on its own:
 * its states' pictures, the same picture apart from the turning media, differed elsewhere by specks of 1 to 3 pixels, 6 in all.
 * The smallest real change of a state (a dot that moves on, a counter's digit) is a mark of tens of pixels.
 */
export const STATE_SPECKS = { group: 4, total: 48 };

/**
 * The boxes two pictures both move in, left out when they are compared: every box one moves in that overlaps a box the other moves
 * in, joined with it. A box only one of them moves in stays compared, so a state that stops what the other draws moving (a still
 * slide where another turns) still counts as different.
 */
export function sharedMotion(one = [], two = []) {
  const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const joined = (a, b) => {
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
  };
  const out = [];
  for (const a of one ?? []) for (const b of two ?? []) if (overlaps(a, b)) out.push(joined(a, b));
  return out;
}

/**
 * Whether two pictures (RGBA bytes of one size) are one picture outside `boxes`: no pixel past `tolerance` there, but specks within
 * `limits` (`STATE_SPECKS`). Self-contained: it runs in the check's browser as source text, and the tests run it in Node.
 */
export function sameOutside(a, b, w, h, boxes, tolerance, limits) {
  const left = new Uint8Array(w * h);
  for (const box of boxes) {
    const x0 = Math.max(0, Math.floor(box.x));
    const y0 = Math.max(0, Math.floor(box.y));
    const x1 = Math.min(w, Math.ceil(box.x + box.w));
    const y1 = Math.min(h, Math.ceil(box.y + box.h));
    for (let y = y0; y < y1; y += 1) left.fill(1, y * w + x0, y * w + x1);
  }
  const past = new Uint8Array(w * h);
  let total = 0;
  for (let at = 0, i = 0; at < w * h; at += 1, i += 4) {
    if (left[at]) continue;
    const diff = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) + Math.abs(a[i + 3] - b[i + 3]);
    if (diff <= tolerance) continue;
    past[at] = 1;
    total += 1;
    if (total > limits.total) return false;
  }
  if (total === 0) return true;
  const seen = new Uint8Array(w * h);
  const stack = [];
  for (let start = 0; start < w * h; start += 1) {
    if (!past[start] || seen[start]) continue;
    let size = 0;
    stack.push(start);
    seen[start] = 1;
    while (stack.length > 0) {
      const at = stack.pop();
      size += 1;
      if (size > limits.group) return false;
      const x = at % w;
      const y = (at - x) / w;
      for (let dy = -1; dy <= 1; dy += 1)
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const next = ny * w + nx;
          if (past[next] && !seen[next]) {
            seen[next] = 1;
            stack.push(next);
          }
        }
    }
  }
  return true;
}

/**
 * Results 5 and 6 inside one option, by what the pictures show: two states of one option whose pictures are one picture, but for
 * where both move on their own (`moves` on their shots, `sharedMotion`) and specks (`STATE_SPECKS`), are one state shown twice,
 * whatever bytes the motion gave each. Byte-identical pictures are one picture without decoding (`optionStateRepeats`). A picture
 * that moved while it was taken (failed for it, or declared `animated`) is compared like any other: moving never makes it a
 * different state. One that moved with no record of where (taken before the capture recorded it) cannot be told from its
 * siblings, so it is named to be taken again. `picture` reads a frame's bytes; `context` is a browser context to decode them in.
 * Returns `{ problems, retake }`, the one-picture lines and the lines naming frames to take again.
 */
export async function optionStateLookAlikes({ context, panels, picture, canvas, command = (name) => `node <skill>/tool/${name}`, tolerance = PIXEL_TOLERANCE, limits = STATE_SPECKS }) {
  const problems = [];
  const retake = [];
  for (const panel of panels) {
    const empty = new Set(panel.states.filter((one) => one.nothing).map((one) => one.id));
    const byOption = new Map();
    for (const frame of panel.frames) {
      if (empty.has(frame.state)) continue;
      byOption.set(frame.option, [...(byOption.get(frame.option) ?? []), frame]);
    }
    for (const frames of byOption.values()) {
      if (new Set(frames.map((one) => one.state)).size < 2) continue;
      const root = frames.map((_, at) => at);
      const find = (at) => (root[at] === at ? at : (root[at] = find(root[at])));
      const join = (a, b) => (root[find(b)] = find(a));
      const pairs = [];
      for (let a = 0; a < frames.length; a += 1)
        for (let b = a + 1; b < frames.length; b += 1) {
          if (frames[a].state === frames[b].state) continue;
          if (frames[a].hash && frames[a].hash === frames[b].hash) join(a, b);
          else pairs.push([a, b]);
        }
      const bytes = frames.map((one) => (picture ? picture(one) : null));
      const decodable = pairs.filter(([a, b]) => bytes[a] && bytes[b] && find(a) !== find(b));
      if (context && decodable.length > 0) {
        const used = [...new Set(decodable.flat())];
        const page = await context.newPage();
        try {
          await page.goto("about:blank");
          await page.addScriptTag({ content: `${sameOutside.toString()}\nwindow.__sameOutside = sameOutside;` });
          const alike = await page.evaluate(
            async ({ shown, scales, asked, boxes, tolerance: limit, limits: specks }) => {
              const decoded = new Map();
              for (const [at, b64] of Object.entries(shown)) {
                const bitmap = await createImageBitmap(await (await fetch(`data:image/webp;base64,${b64}`)).blob());
                const w = Math.round(bitmap.width / scales[at]);
                const h = Math.round(bitmap.height / scales[at]);
                const canvas = new OffscreenCanvas(w, h);
                const drawn = canvas.getContext("2d", { willReadFrequently: true });
                drawn.drawImage(bitmap, 0, 0, w, h);
                decoded.set(Number(at), { w, h, data: drawn.getImageData(0, 0, w, h).data });
              }
              return asked
                .filter(({ a, b }) => {
                  const [one, two] = [decoded.get(a), decoded.get(b)];
                  return one.w === two.w && one.h === two.h && window.__sameOutside(one.data, two.data, one.w, one.h, boxes[`${a},${b}`], limit, specks);
                })
                .map(({ a, b }) => [a, b]);
            },
            {
              shown: Object.fromEntries(used.map((at) => [at, bytes[at].toString("base64")])),
              scales: Object.fromEntries(used.map((at) => [at, frames[at].scale ?? 1])),
              asked: decodable.map(([a, b]) => ({ a, b })),
              boxes: Object.fromEntries(decodable.map(([a, b]) => [`${a},${b}`, sharedMotion(frames[a].moves, frames[b].moves)])),
              tolerance,
              limits,
            },
          );
          for (const [a, b] of alike) join(a, b);
        } finally {
          await page.close().catch(() => undefined);
        }
      }
      const groups = new Map();
      frames.forEach((frame, at) => groups.set(find(at), [...(groups.get(find(at)) ?? []), frame]));
      const grouped = new Set();
      for (const group of groups.values()) {
        const line = onePictureLine(panel, group);
        if (!line) continue;
        problems.push(line);
        for (const one of group) grouped.add(one.id);
      }
      /* Frames that moved with no record of where, still apart from a sibling of another state: they prove no difference. */
      const unknown = frames.filter((one) => one.moved && !one.moves && !one.device && !grouped.has(one.id));
      if (unknown.length > 0) {
        const ids = unknown.map((one) => one.id);
        retake.push(
          `${panel.id}: in option ${frames[0].option}, ${ids.join(", ")} moved while ${ids.length === 1 ? "it was" : "they were"} photographed and no record says where, ` +
            `so the check cannot tell whether its states differ or only what moves in them: take ${ids.length === 1 ? "it" : "them"} again by name ` +
            `(${command("capture.mjs")} --canvas ${canvas} --only ${ids.join(",")}), which records where ${ids.length === 1 ? "it moves" : "they move"}`,
        );
      }
    }
  }
  return { problems, retake };
}

/** The Design System canvas's slug: `DESIGN_SYSTEM_SLUG` in core/types.ts, which a tool cannot import. */
export const DESIGN_SYSTEM_SLUG = "design-system";

/** Where snap records how its last run ended for a canvas, beside the explorer's output for it (`recordSnapRun` in snap.mjs). */
export const snapRunFile = (canvasDir, slug) => path.join(canvasDir, "generated", `${slug}.snap.json`);

/**
 * The explorer's output stays on its canvas. A canvas snap made is ready only from a snap run that ended READY FOR REVIEW: its
 * record (`snapRunFile`) says NOT READY, or names a run that never finished, and the canvas fails; the check that run started
 * itself (`parent`, this process's parent, is the run's pid) judges the canvas on its frames. And every frame the explorer
 * reached for the canvas (`generated/<slug>.json`) is declared, or claimed by a hand-written frame of the same state
 * (`explored` on the screen): hand-written frames add to them, never replace them. A frame removed on the reviewer's word
 * is out of that output (explorer-removals.mjs), and a claim of it is no longer checked. A canvas
 * with neither file (an exploration's own canvas, the Design System) is held to neither rule.
 */
export function explorerProblems({ canvasDir, slug, screens, parent = null }) {
  const readJson = (file) => {
    try {
      return JSON.parse(readFileSync(file, "utf8"));
    } catch {
      return null;
    }
  };
  const problems = [];
  const run = readJson(snapRunFile(canvasDir, slug));
  const explored = readJson(path.join(canvasDir, "generated", `${slug}.json`));
  const routes = run?.route ?? (Array.isArray(explored?.pages) && explored.pages.length > 0 ? explored.pages.join(",") : null);
  const again = `snap.mjs --canvas ${slug}${routes ? ` --routes ${routes}` : ""}${run?.together ? " --together" : ""}`;
  if (run && run.ready !== true) {
    if (run.ready === null && run.pid != null && run.pid === parent) {
      /* The run deciding this canvas's verdict now. */
    } else if (run.ready === null)
      problems.push(`the last snap run of ${slug}${run.at ? ` (started ${run.at})` : ""} never finished, so the explorer's work on it was never proved: run ${again} again until it ends READY FOR REVIEW`);
    else
      problems.push(
        `the last snap run of ${slug}${run.at ? ` (${run.at})` : ""} ended NOT READY (${run.line ?? "no reason recorded"}), and a canvas is ready only from a run that ends READY FOR REVIEW: ` +
          `fix what blocked the explorer (a first-visit popup, welcome dialog or promo covering the page goes into design-canvas/dismiss.json; the run's own lines name the rest), then run ${again} again`,
      );
  }
  const reachedScreens = new Map(
    (explored?.flows ?? []).flatMap((flow) => (flow?.screens ?? []).filter((one) => typeof one?.id === "string").map((one) => [one.id, one])),
  );
  const reached = [...reachedScreens.keys()];
  const declared = new Set((screens ?? []).map((one) => one.id));
  /* A frame removed on the reviewer's word (explorer-removals.mjs) is out of the explorer's output; a hand-written frame that
     stood for it still shows its page and claims nothing that is missing. */
  const removed = new Set(explorerRemovals(canvasDir, slug).map((one) => one.id));
  /* A hand-written frame may stand for an explored frame of the same state (`explored` on the screen): the same address and
     the same number of presses. Anything else is another state and claims nothing. */
  const pathOf = (route) => String(route ?? "").split(/[?#]/)[0];
  const pressesOf = (one) => (Array.isArray(one?.steps) ? one.steps.length : 0);
  for (const screen of screens ?? []) {
    const claims = screen?.explored == null ? [] : [screen.explored].flat();
    for (const id of claims) {
      if (removed.has(id) && !reachedScreens.has(id)) continue;
      const target = reachedScreens.get(id);
      if (!target) {
        problems.push(`${screen.id} claims ${id}, a frame the explorer did not reach on ${slug}: take it out of \`explored\`, or name one of the frames in generated/${slug}.json`);
        continue;
      }
      const why =
        pathOf(screen.route) !== pathOf(target.route)
          ? `${id} is ${pathOf(target.route)} and ${screen.id} is ${pathOf(screen.route)}`
          : pressesOf(screen) !== pressesOf(target)
            ? `${id} is reached after ${pressesOf(target)} press(es) and ${screen.id} after ${pressesOf(screen)}`
            : null;
      if (why) problems.push(`${screen.id} claims ${id}, but they are different states (${why}): a frame claims only the explored frame of its own state`);
      else declared.add(id);
    }
  }
  const missing = reached.filter((id) => !declared.has(id));
  if (missing.length > 0)
    problems.push(
      `${missing.length} of the ${reached.length} frame(s) the explorer reached are not declared on ${slug} (${missing.slice(0, 5).join(", ")}${missing.length > 5 ? `, and ${missing.length - 5} more` : ""}): ` +
        `its canvas file keeps \`...explored.flows\` and hand-written frames go after it, never instead of it; a hand-written frame of the same state may stand for one by naming it in \`explored\`. ` +
        `If the explorer reached too little, fix what blocked it (a first-visit popup goes into design-canvas/dismiss.json) and run ${again} again; a state to leave out is the explorer's --skip, and a frame a reviewer's note asked to remove leaves with drain.mjs --ids <that note> --removed`,
    );
  return problems;
}

/** The pictures a Design System set has on record: every cell of a row and column of its block (`pictured` in core/system.ts). */
const systemPictures = (set) =>
  (set.blocks ?? []).reduce((sum, block) => sum + (block.rows ?? []).reduce((n, row) => n + (block.columns ?? []).filter((column) => block.cells?.[`${block.id}/${row.id}/${column.id}`]).length, 0), 0);

/**
 * Whether the canvas draws a set's card (`systemSetShown` in core/system.ts): it has a picture, or a note holds it on the tab on
 * the note's saved picture. A set none of whose cells rendered is left off, and a cell that did not render is left out of its card.
 */
export const systemSetShown = (set) => systemPictures(set) > 0 || Boolean(set.held && set.note) || drawnFromValues(set);

/** The Foundations groups whose token sheets the page draws from their values (`FOUNDATION_KINDS` in core/system.ts). */
const FOUNDATION_GROUPS = new Set(["Colors", "Type", "Text styles", "Spacing", "Corner radius", "Sizes", "Motion"]);

/** A token sheet of a Foundations group is drawn from its values, so it needs no picture (`systemSetShown` in core/system.ts). */
export const drawnFromValues = (set) =>
  set?.kind === "tokens" && FOUNDATION_GROUPS.has(set.group) && (set.blocks ?? []).some((block) => (block.rows ?? []).some((row) => row.value || row.note));

/**
 * Result 3 on the Design System canvas: no card reaches the reviewer without its pictures. `manifest` is the system manifest the
 * canvas page reads (`?system=1`); `drawn` is what that page draws, a Map from set id to `{ cells, broken }` (its pictures, and
 * those that did not load). A drawn card with no picture, or with one that does not load, fails. The cells the manifest records
 * as failed are not drawn, so they are no failure here.
 */
export function systemPartProblems({ manifest, drawn = null }) {
  const nameOf = new Map((manifest?.sets ?? []).map((set) => [set.id, set.name ?? set.id]));
  const fromValues = new Set((manifest?.sets ?? []).filter(drawnFromValues).map((set) => set.id));
  const problems = [];
  for (const [id, card] of drawn ?? []) {
    if (card.cells === 0 && fromValues.has(id)) continue;
    if (card.cells === 0) problems.push(`${id}: the Design System draws the card of "${nameOf.get(id) ?? id}" with no picture on it`);
    else if (card.broken > 0) problems.push(`${id}: ${card.broken} of the ${card.cells} picture(s) on the card of "${nameOf.get(id) ?? id}" do not load on the canvas page`);
  }
  return problems;
}

/**
 * The line that says what a check covered: a canvas's frames, or, on the Design System canvas, which has no frames of its own,
 * the parts its page drew and their pictures (`cards`, each `{ cells }`), every one of which was checked to load.
 */
export function checkedLine({ slug, system = false, frames = 0, cards = [], seconds = 0 }) {
  const time = `in ${seconds.toFixed(1)}s`;
  if (!system) return `${frames} frame(s) checked on ${slug} ${time}`;
  const pictures = cards.reduce((sum, one) => sum + (one.cells ?? 0), 0);
  return `${cards.length} part(s) and ${pictures} picture(s) checked on ${slug} ${time}`;
}

/** Design System parts shown without some of their cells: the cells that did not render alone are left out of the card. A note. */
export const systemPartialParts = (manifest) => (manifest?.sets ?? []).filter((set) => (set.failed ?? []).length > 0 && systemPictures(set) > 0).map((set) => set.id);

/** The tabs of the canvas page that draw a frame, by the view the served declaration gives it (`TABS_OF` in core/canvas-view.tsx). */
const TABS_OF = { flow: ["kinds", "flows"], flowOnly: ["flows"], kinds: ["kinds"], exploration: ["explore"], explain: [], reference: [] };

/**
 * The frames the canvas page draws on the tab and device it opens on: every declared frame of that tab and device but the ones it
 * hides because their capture failed (`withoutFailed` in core/frame-status.ts), and the steps under them. Explanation frames are
 * panels, not pictures, and are not counted.
 */
export function framesOnOpen({ screens, shots, view, device }) {
  const shotOf = new Map(shots.map((shot) => [shot.screenId, shot]));
  const failed = (screen) => {
    const shot = shotOf.get(screen.id);
    return (shot?.claims ?? []).some((claim) => !claim.met) || (shot?.stable === false && !screen.animated);
  };
  const hidden = new Set(screens.filter(failed).map((screen) => screen.id));
  for (const screen of screens) if (screen.under && hidden.has(screen.under)) hidden.add(screen.id);
  return screens
    .filter((screen) => !screen.explain && (TABS_OF[screen.view] ?? []).includes(view) && (screen.device ?? "desktop") === device && !hidden.has(screen.id))
    .map((screen) => screen.id);
}

/**
 * The switches the canvas page draws, against the declaration: every drawn frame whose `redesigns` names a declared frame of the
 * flows (the original) carries one that flips to it; every other drawn frame carries the one that shows there is no
 * original; a real screen around an exploration's options (`context`) carries none. `drawn` is the frame ids the page drew,
 * `switches` `[frame id, original id]` pairs read from the page, the original id empty for a switch linked to none.
 */
export function todaySwitchDrawnProblems({ screens, drawn, switches }) {
  const byId = new Map((screens ?? []).map((screen) => [screen.id, screen]));
  const flowsHave = (id) => byId.has(id) && byId.get(id).view !== "exploration";
  const has = new Map((switches ?? []).map(([frame, today]) => [frame, today]));
  const problems = [];
  for (const id of drawn ?? []) {
    const screen = byId.get(id);
    const shows = has.has(id) ? has.get(id) : null;
    if (screen?.context) {
      if (shows !== null) problems.push(`${id}: a real screen around the options, and the canvas page draws a switch under it`);
      continue;
    }
    const wants = typeof screen?.redesigns === "string" && flowsHave(screen.redesigns) ? screen.redesigns : "";
    if (wants && shows !== wants)
      problems.push(`${id}: redesigns "${wants}", and the canvas page draws ${shows ? `a switch to "${shows}"` : "no switch"} under it`);
    else if (!wants && shows) problems.push(`${id}: names no original frame, and the canvas page draws a switch to "${shows}" under it`);
    else if (!wants && shows === null)
      problems.push(`${id}: names no original frame, and the canvas page draws no switch under it, where the switch shows that there is no original version`);
  }
  return problems;
}

/**
 * The device the canvas page opens on (`openingDevice` in core/types.ts): the one of desktop, tablet, phone that holds most of the
 * screens (a phone-only app's desktop holds only the page a desktop visitor meets, so it opens on the phone); on a tie, the first
 * in that order. Explanation frames are not counted.
 */
export const openingDevice = (screens) => {
  const order = ["desktop", "tablet", "phone"];
  const count = (one) => screens.filter((screen) => screen.view !== "explain" && (screen.device ?? "desktop") === one).length;
  return order.reduce((best, one) => (count(one) > (best ? count(best) : 0) ? one : best), null) ?? "desktop";
};

/* The frames of a journey, where two with one picture show one state twice. Exploration options are judged by result 5 instead,
   and today's frames behind an option's switch repeat a screen on purpose. */
/**
 * Closing notes for a frame whose picture is another frame's of the same route and device with fewer steps: its own extra steps
 * changed nothing on the screen (a scroll to something already in view, a press that opened nothing), whatever its label says.
 */
export function fewerStepTwins(groups, screens) {
  const byId = new Map((screens ?? []).map((screen) => [screen.id, screen]));
  const out = [];
  for (const ids of groups ?? []) {
    const frames = ids.map((id) => byId.get(id)).filter(Boolean);
    for (const frame of frames) {
      const steps = (frame.steps ?? []).length;
      const fewer = frames.find(
        (other) => other !== frame && other.route === frame.route && (other.device ?? null) === (frame.device ?? null) && (other.steps ?? []).length < steps && frame.repeats !== other.id,
      );
      if (fewer)
        out.push(
          `${frame.id} shows the same picture as ${fewer.id}, the same page with fewer steps: ${frame.id}'s own steps changed nothing on the screen. Point them at what makes its state (a scroll at something below the first screen, a press that opens what its label names)`,
        );
    }
  }
  return out;
}

const journeyFrame = (screen) => !screen.explain && !screen.context && screen.view !== "reference" && !optionOf(screen.route);

/* ------------------------------------------------------------------ the wait of an Open visit */

/* The wait for claims is one rule with the preflight's live pass: it lives in steps.mjs (`waitForClaims`). */
export { CLAIM_BUDGET_MS, claimDeadline as openDeadline, holdAsked, unaskedRules } from "./steps.mjs";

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
  /* Before the skill's packages load: a skill folder that is new after an update has none until the catch-up installs them. */
  await (await import("../scripts/catch-up.mjs")).startOfRun({ who: "check-canvas", root: (await import("./project-root.mjs")).projectFrom().root });
  const [
    { chromium },
    guards,
    { appsUsed, drawnFromOtherApp, frameBase, loadSettings, phoneAppContext, requireAppUrl, runSettings, unknownApps },
    { requireAppAnswers },
    { undrainedByCause },
    live,
    { applyNetwork, hasNetwork, mergeNetwork },
    { catchMoment, holdAsked, keepsPointer, pointerAway, runSteps, TIMER_ERAS, unaskedRules, unseenWhy, waitForClaims },
    { canvasAddress },
    { coreFile, nativeApp, projectFrom, toolCommand },
    { readRun },
    { adapterFor },
    { driverNameOf, openDriver },
    { deviceFor, deviceKindOf },
  ] = await Promise.all([
    import("playwright"),
    import("./browser-guards.mjs"),
    import("./project-settings.mjs"),
    import("./app-reachable.mjs"),
    import("./reminders.mjs"),
    import("./live-pass.mjs"),
    import("./network.mjs"),
    import("./steps.mjs"),
    import("./canvas-address.mjs"),
    import("./project-root.mjs"),
    import("./capture-gates.mjs"),
    import("./platforms/index.mjs"),
    import("./drivers/index.mjs"),
    import("./device/index.mjs"),
  ]);
  const { checkFetchedLogin, clickDismissals, closeBrowser, die, forbidRemedy, guardCrashes, launchBrowser, loadDismissals, openContext, requireStorageState, seedDismissals, setClosing } = guards;
  const { chooseLive, describeLive, deviceAddress, deviceOpenPass, deviceProofKind, liveLaterRefusal, markProven, openProofOf, pictureChange, proofKind, readProvenHow, readProvenOn, readUnproven, replayedAddress: openThrough } = live;

  const started = Date.now();
  const { root: ROOT, canvasDir: CANVAS_DIR } = projectFrom();
  const argOf = (name) => {
    const index = process.argv.indexOf(`--${name}`);
    return index >= 0 ? process.argv[index + 1] : undefined;
  };
  const has = (name) => process.argv.includes(`--${name}`);

  const failures = [];
  const failureKinds = [];
  const notes = [];
  /* The explorer's data states of this canvas (data-states.mjs), once the served list is read: a line saying one of them does not
     show its words drops it, with a note, instead of failing the check. A frame written by hand keeps every failure. */
  let dataStates = new Map();
  const dataDrops = new Map();
  const fail = (kind, lines) => {
    for (const line of lines) {
      const diverted = dataStateDiversion(kind, line, dataStates);
      if (diverted) {
        if (!dataDrops.has(diverted.id)) dataDrops.set(diverted.id, diverted);
        continue;
      }
      failures.push(line);
      failureKinds.push(kind);
    }
  };
  /* The frames whose device Open waits for (another device off or without the app, the other fold of a foldable). */
  const openWaiting = new Set();
  /* Frames shown broken as declared: said in the verdict itself (`declaredBrokenWords`), never only in a note. */
  let brokenShown = "";
  const finalLine = (reason) => {
    const counts = new Map();
    for (const kind of failureKinds) counts.set(kind, (counts.get(kind) ?? 0) + 1);
    const by = [...counts].map(([kind, n]) => `${kind} ${n}`).join(", ");
    if (reason) return `FAIL: ${reason}${failures.length > 0 ? ` (${failures.length} failure(s) before it: ${by})` : ""}`;
    /* Frames whose Open waits for their device are not proved: a pass says so, so it never reads as every frame proved. */
    if (failures.length === 0) return `${openWaiting.size > 0 ? `PASS, but the Open of ${openWaiting.size} frame(s) is not proved yet: they wait for their device (see the notes)` : "PASS"}${brokenShown}`;
    return `FAIL (${failures.length}): ${by}`;
  };

  setClosing((reason, print = console.log) => print(`FAIL: ${reason}`));
  const settings = loadSettings(CANVAS_DIR, "check-canvas");
  const { appUrl, storageState, browserChannel, loginRoute } = runSettings(process.argv, settings);
  /* The project's platform and stack, and its adapter (`tool/platforms/`): with none, today's behavior. */
  const adapter = await adapterFor(ROOT, { settings }).catch(() => null);
  const platform = adapter?.platform ?? null;
  const native = platform !== null && platform !== "web";
  const driverName = native ? (() => {
    try {
      return driverNameOf({ platform, settings });
    } catch {
      return null;
    }
  })() : null;
  /* Where Open is proved: in this check's browser (web), on the phone or tablet through a driver that reads the app's tree
     (device), or later, where the driver reads none and the screens open by deep link only. */
  const openProof = openProofOf({ platform, driver: driverName });
  const deviceProof = openProof === "device";
  const backend = native ? (deviceKindOf(settings, platform) === "android" ? "android-emulator" : "ios-simulator") : null;
  const where = backend === "android-emulator" ? "Android emulator" : "iOS Simulator";
  /* With the Open pass left for later, nothing here needs the app; nor on the Design System canvas, whose cards have no Open, nor
     on a device, whose Open is proved there. A web app's Open lands in a browser this check has, so it is never left. */
  const later = has("live-later");
  if (later) {
    const refusal = liveLaterRefusal({ openProof, driver: driverName, where });
    if (refusal) die("check-canvas", refusal);
  }
  const canvasSlug = argOf("canvas") ?? "main";
  if (!/^[a-z0-9][a-z0-9-]*$/.test(canvasSlug) || canvasSlug.includes("--"))
    die("check-canvas", `refusing --canvas "${canvasSlug}": a canvas slug is lowercase letters, digits and single dashes only`);
  const systemCanvas = canvasSlug === DESIGN_SYSTEM_SLUG;
  const base = systemCanvas || deviceProof ? null : (appUrl ?? (later ? null : requireAppUrl(settings, "check-canvas")));
  /* The device and app a device proof is recorded against. */
  const deviceConf = backend === "android-emulator" ? (settings.emulator ?? {}) : (settings.simulator ?? {});
  const proofAddress = deviceProof ? deviceAddress({ backend, app: deviceConf.app ?? deviceConf.bundleId ?? deviceConf.appId ?? null }) : base;
  guardCrashes({ who: "check-canvas", storageState, tail: (reason, print = console.log) => print(finalLine(reason)) });
  if (base) {
    requireStorageState("check-canvas", storageState, base);
    await requireAppAnswers("check-canvas", base);
  }
  const canvas = canvasAddress({ root: ROOT });
  if (canvas.error) die("check-canvas", canvas.error);
  const canvasBase = canvas.base;
  const shotsApi = `${canvasBase}/api/design-canvas/shots?canvas=${encodeURIComponent(canvasSlug)}`;
  const commentsApi = `${canvasBase}/api/design-canvas/comments?canvas=${encodeURIComponent(canvasSlug)}`;

  /* The declaration as the canvas serves it, so this checks exactly the frames the canvas draws. */
  const response = await fetch(`${shotsApi}&screens=1`);
  checkFetchedLogin("check-canvas", `${shotsApi}&screens=1`, response, { storageState, appUrl: base, loginRoute });
  let served = await response.json();
  /* A data state the capture dropped a moment ago (data-states.mjs) can still be in the list the server read before the explorer's
     output was written without it: the server reloads within a second or two, and whatever it still serves then is left out. */
  const droppedIds = new Set(readDropped(CANVAS_DIR, canvasSlug).map((one) => one.id));
  for (const until = Date.now() + 5_000; (served.screens ?? []).some((one) => droppedIds.has(one.id)) && Date.now() < until; ) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    served = await fetch(`${shotsApi}&screens=1`).then((answer) => answer.json()).catch(() => served);
  }
  if ((served.screens ?? []).some((one) => droppedIds.has(one.id))) served = { ...served, screens: served.screens.filter((one) => !droppedIds.has(one.id)) };
  const explorerOwn = explorerScreens(CANVAS_DIR, canvasSlug);
  /* The claims the capture held each frame to: the explorer's readings of the moment left out (`steadyExpect`). */
  for (const screen of served.screens ?? []) {
    const { expect, dropped } = steadyExpect(screen, explorerOwn.get(screen.id));
    if (dropped.length > 0) screen.expect = expect;
  }
  dataStates = generatedDataStates(served.screens ?? [], explorerOwn);
  /* `--within <ids>`: a run that photographed only these frames (an exploration round's own) checks only them. The canvas's other
     screens are left to a check of their own; comments, Open proofs and declared frames still read the whole canvas. */
  const allScreens = served.screens ?? [];
  const within = argOf("within") ? new Set(String(argOf("within")).split(",").map((one) => one.trim()).filter(Boolean)) : null;
  const screens = within ? allScreens.filter((screen) => within.has(screen.id)) : allScreens;
  if (within && allScreens.length > screens.length)
    notes.push(`only the ${screens.length} frame(s) --within names were checked; the canvas's ${allScreens.length - screens.length} other frame(s) were not (${toolCommand("check-canvas.mjs")} --canvas ${canvasSlug} checks them)`);
  /* Where the canvas found two frames of another device that fit a frame's shortcut equally, which one it links (`twinPlan` in
     core/types.ts, read from the prebuilt bundle because a tool cannot import the core's TypeScript). */
  const twinBundle = fileURLToPath(new URL("./app/dist/handoff.mjs", import.meta.url));
  if (existsSync(twinBundle)) {
    const { twinPlan } = await import(pathToFileURL(twinBundle).href);
    if (twinPlan) notes.push(...twinPlan(allScreens.map((one) => ({ screen: one, view: one.view, app: one.app, groupId: one.flowId }))).notes);
  }
  /* The other apps frames are taken from (`app`, settings `apps`): each must answer, and the canvas server's door to each is
     where a replayed Open of such a frame goes (`apps` in the page's data, tool/server/app.mjs). */
  fail("open", unknownApps(screens, settings));
  fail("built", drawnFromOtherApp(screens));
  /* A section of Grouped Screens over a dozen screens splits by state family where it can (tool/section-cap.mjs). */
  fail("built", oversizedSections(screens));
  /* A redesign's canvas hands over with every frame's original said: the same line as the preflight. */
  const originals = await originalSwitchFor({ redesign: served.redesign, native, settings });
  if (originals.note) notes.push(originals.note);
  fail("original switch", unsaidOriginalProblems({ redesign: originals.redesign, explorations: served.explorations, screens }));
  const otherApps = base ? appsUsed(screens, settings) : [];
  for (const app of otherApps) await requireAppAnswers("check-canvas", app.url);
  const doors = await (async () => {
    if (otherApps.length === 0) return {};
    /* A door the server opens on this first ask (settings named the app after it started) is listening a moment later. */
    let apps = {};
    for (let tries = 0; tries < 10; tries += 1) {
      try {
        const answer = await fetch(`${canvasBase}/api/design-canvas/declaration`, { cache: "no-store" });
        apps = answer.ok ? ((await answer.json()).apps ?? {}) : {};
      } catch {
        apps = {};
      }
      if (otherApps.every((app) => apps[app.name]?.door)) break;
      await new Promise((done) => setTimeout(done, 300));
    }
    return apps;
  })();
  const successors = served.successors ?? {};
  const forbid = served.forbid ?? [];
  const canvasNetwork = served.network ?? [];

  const shotsDir = path.join(CANVAS_DIR, "shots", canvasSlug);
  const manifestPath = path.join(shotsDir, "manifest.json");
  /* The Design System canvas has no frames of its own: its parts are the system manifest, read as the canvas page reads it. */
  let systemManifest = null;
  if (systemCanvas) {
    const systemApi = `${canvasBase}/api/design-canvas/shots?canvas=${encodeURIComponent(canvasSlug)}&system=1`;
    try {
      const answer = await fetch(systemApi);
      const read = answer.ok ? await answer.json() : null;
      if (!read) fail("failed frame", [`the Design System could not be read: the canvas server answered ${answer.status} for ${systemApi}`]);
      else if (read.missing) fail("missing state", [`the Design System has not been photographed yet: run ${toolCommand("system-capture.mjs")}`]);
      else systemManifest = read;
    } catch (error) {
      fail("failed frame", [`the Design System could not be read from ${systemApi}: ${String(error?.message ?? error).split("\n")[0]}`]);
    }
    const partial = systemPartialParts(systemManifest);
    if (partial.length > 0) notes.push(`${partial.length} Design System part(s) are shown without the cells that did not render alone: ${partial.join(", ")}`);
  } else if (!existsSync(manifestPath)) {
    console.log(`Nothing captured yet. Run: ${toolCommand("round.mjs")} --canvas ${canvasSlug}`);
    fail("missing state", ["nothing captured yet"]);
    console.log(finalLine());
    process.exit(1);
  }
  const shots = systemCanvas ? [] : (JSON.parse(readFileSync(manifestPath, "utf8")).shots ?? []);

  /* The question maps the frames are drawn from: this canvas's own, and any other an option route names (held only to the
     questions this canvas draws, `missingStateProblems`). */
  const maps = new Map();
  for (const slug of new Set([canvasSlug, ...screens.map((screen) => optionOf(screen.route)?.slug).filter(Boolean)])) {
    const read = readMap(CANVAS_DIR, slug);
    if (read.map) maps.set(slug, read.map);
  }
  const optionsOf = adapter
    ? (slug, question) => optionIdsOf(CANVAS_DIR, slug, question, adapter.option)
    : (slug, question) => optionFiles(CANVAS_DIR, slug, question).map((file) => path.basename(file, ".tsx"));

  /* Result 1: every frame is built in the app's code. */
  fail(
    "built",
    builtProblems({
      screens,
      maps,
      slot: adapter ? adapter.capabilities.slot !== false : !nativeApp(ROOT),
      apps: settings.apps ?? {},
      htmlRoute: adapter?.stack?.kind === "plain" ? trackedHtmlRoutes(ROOT) : null,
    }),
  );

  /* The explorer's output is on the canvas, from a snap run that ended ready. */
  /* The explorer's record is about the canvas's own screens: a run checking only some frames leaves it to their check. */
  if (!systemCanvas && !within) fail("explorer", explorerProblems({ canvasDir: CANVAS_DIR, slug: canvasSlug, screens, parent: process.ppid }));
  /* A canvas whose every explorer frame was removed on the reviewer's word: nothing is wrong, and nothing is drawn. Said so. */
  if (!systemCanvas) notes.push(...emptyCanvasLines({ canvasDir: CANVAS_DIR, slug: canvasSlug, screens: allScreens }));
  /* A section of frames written by hand that mixes different things (section-mix.mjs). A note: one dialog reached through two
     doors, or a section that compares on purpose, reads the same from what the frames declare, so it cannot fail the canvas. */
  if (!systemCanvas) notes.push(...sectionMixNotes({ canvasDir: CANVAS_DIR, slug: canvasSlug, screens: allScreens }));

  /* Result 2: no comment is lost, hidden or closed before it is answered. */
  /* Comments that cannot be read are comments nothing here can prove kept. */
  let comments = null;
  try {
    const answer = await fetch(commentsApi);
    if (answer.ok) comments = await answer.json();
    else fail("comments", [`the comments could not be read: the canvas server answered ${answer.status} for ${commentsApi}`]);
  } catch (error) {
    fail("comments", [`the comments could not be read from ${commentsApi}: ${String(error?.message ?? error).split("\n")[0]}`]);
  }
  if (comments) {
    const { integrityProblem } = await import(pathToFileURL(coreFile("comment-file.mjs")).href);
    const changedOutside = integrityProblem(comments, canvasSlug);
    if (changedOutside) fail("comments", [changedOutside]);
    const plan = planPins({ comments: comments.comments ?? [], declared: declaredFrames(allScreens), successors, removed: removedQuestions(CANVAS_DIR, canvasSlug), handedOver: handedOverNotes(CANVAS_DIR, canvasSlug) });
    const remedy = remedyLine(plan, { nothingMoved: false, mapped: existsSync(mapFile(CANVAS_DIR, canvasSlug)) });
    fail("comments", refusalFailures(plan).map((line, at) => (at === 0 && remedy ? `${line}\n  ${remedy}` : line)));
    if (plan.moves.length > 0)
      fail("comments", [
        `${plan.moves.length} comment(s) still sit on frames that are gone and have a successor named (${plan.moves.map((move) => `${move.id} ${move.from} → ${move.to}`).join(", ")}): run the capture, which moves them`,
      ]);
    /* A worked comment left unconsumed reads as unanswered and keeps the review bar away. */
    /* Only what a Hand Off carried can fail a round: a note the reviewer is still writing is theirs, and a note whose box holds
       the agent's question waits on their answer. */
    const forAgent = carried(comments.comments ?? []).filter((one) => !asking(one));
    const undrained = undrainedByCause(forAgent, shots);
    /* With --within, only the comments on the frames this run checks. */
    const onChecked = (ids) => (within ? ids.filter((id) => within.has((comments.comments ?? []).find((one) => one.id === id)?.screenId)) : ids);
    const [recaptured, inherited] = [onChecked(undrained.recaptured), onChecked(undrained.inherited)];
    const idsArg = (ids) => ids.filter((id) => /^c\d+$/.test(id)).join(",") || "<their ids>";
    /* Drained inside the round, after its capture and before this check, each with the frames that show its fix. */
    const shownArg = (ids) => ids.filter((id) => /^c\d+$/.test(id)).map((id) => `${id}:<frame>`).join(",") || "<id>:<frame>";
    /* `only`: the frames the round photographs again, for notes whose picture predates them (drain refuses an older picture). */
    const inRound = (ids, only = "") =>
      maps.has(canvasSlug)
        ? `${toolCommand("snap.mjs")} --explore ${canvasSlug} --drain ${idsArg(ids)} --shown-on ${shownArg(ids)}`
        : `${toolCommand("round.mjs")} --canvas ${canvasSlug}${only ? ` --only ${only}` : ""} --drain ${idsArg(ids)} --shown-on ${shownArg(ids)}`;
    const framesOf = (ids) =>
      [...new Set((comments.comments ?? []).filter((one) => ids.includes(one.id)).map((one) => one.screenId))]
        .filter((id) => /^[A-Za-z0-9_-]+$/.test(id))
        .join(",") || "<their frames>";
    if (recaptured.length > 0)
      fail("comments", [
        `${recaptured.length} comment(s) sit on a screen photographed again since they were written and were never marked consumed (${recaptured.join(", ")}). ` +
          `Mark the ones you acted on inside the round: ${inRound(recaptured)}; work any you did not first`,
      ]);
    if (inherited.length > 0)
      notes.push(
        `${inherited.length} comment(s) carry an out-of-date mark from before this work (${inherited.join(", ")}): work them, then ` +
          `drain them inside the round that photographs their frames: ${inRound(inherited, framesOf(inherited))}`,
      );
    /* The whole open set, so it can be compared with what was worked; spent verdicts on frames that are gone are not work. */
    const declaredIds = new Set(allScreens.map((screen) => screen.id));
    const outstanding = forAgent.filter((one) => !one.consumedAt && !(one.kind && one.kind !== "note" && !declaredIds.has(one.screenId)));
    if (outstanding.length > 0) notes.push(`${outstanding.length} comment(s) are still unconsumed (${outstanding.map((one) => one.id).join(", ")})`);
    const askedNow = (comments.comments ?? []).filter(asking).length;
    if (askedNow > 0) notes.push(`${askedNow} note(s) wait on the reviewer's answer to your question in their box`);
    const heldBack = heldBackLine(heldBackCount(comments.comments));
    if (heldBack) notes.push(heldBack);
  }

  /* Result 3: no failed frame is handed over. */
  const run = readRun(CANVAS_DIR, canvasSlug);
  /* A data state on that record for its words (a run before data states were dropped) is dropped now, as the capture drops one. */
  for (const id of run.failed) {
    const diverted = dataStateDiversion("failed frame", `${id}: ${run.why?.[id] ?? ""}`, dataStates);
    if (diverted && !dataDrops.has(id)) dataDrops.set(id, diverted);
  }
  fail("failed frame", failedFrameProblems({ screens, shots, failed: run.failed.filter((id) => !dataDrops.has(id)), why: run.why, slug: canvasSlug, exists: (file) => existsSync(path.join(shotsDir, file)) }));
  brokenShown = declaredBrokenWords(declaredBrokenFrames({ screens, shots }));
  notes.push(...appBrokenNotes({ screens, shots }));

  /* Result 6: every state is on record. A question map an earlier exploration left with nothing on the canvas is a note. */
  const abandoned = systemCanvas ? { slugs: new Set(), notes: [] } : abandonedMaps({ screens: allScreens, maps, optionsOf, canvas: canvasSlug, command: toolCommand, explored: explorationRoundRan(CANVAS_DIR, canvasSlug) });
  notes.push(...abandoned.notes);
  /* A question the canvas has no exploration of yet is a note until the round that draws it (`exploredQuestions`). */
  let plans = {};
  try {
    plans = JSON.parse(readFileSync(path.join(CANVAS_DIR, "rounds", `explore-${canvasSlug}.plans.json`), "utf8")) ?? {};
  } catch {
    plans = {};
  }
  const explored = systemCanvas ? null : exploredQuestions({ canvas: canvasSlug, explorations: served.explorations ?? [], screens: allScreens, plans });
  fail("missing state", missingStateProblems({ screens, shots, maps, optionsOf, canvas: canvasSlug, skip: abandoned.slugs, explored, notes, command: toolCommand }));

  /* Open lands on the frame's screen: never a link written by hand, and a pressed or answered state needs the canvas server to
     replay it. */
  fail("open", handWrittenOpens(screens));
  if (base || deviceProof) fail("open", bareOpens(screens, { replays: opensReplay({ openProof, canvasBase, base }) }));

  const shotOf = new Map(shots.map((shot) => [shot.screenId, shot]));
  const picture = (frame) => {
    const file = frame?.file ? path.join(shotsDir, frame.file) : null;
    return file && existsSync(file) ? readFileSync(file) : null;
  };
  /* Frames shot while the page still said it was loading are named as that, never compared as designs (`loadingFrames`). */
  const settled = loadingFrames(optionPanels({ screens, shots, maps }), { canvas: canvasSlug, command: toolCommand });
  fail("failed frame", settled.lines);
  /* Frames whose picture came out nearly one flat color where it should show more (`emptyFrames`), on any frame. */
  fail("failed frame", emptyFrames({ screens, shots, maps, canvas: canvasSlug, command: toolCommand }));
  /* A notice the app shows over most of the pictures (`repeatedNoticeProblems`). */
  fail("failed frame", repeatedNoticeProblems({ screens, shots }));
  const panels = settled.panels;
  const journey = screens
    .filter(journeyFrame)
    .map((screen) => ({ id: screen.id, bytes: picture(shotOf.get(screen.id)), scale: shotOf.get(screen.id)?.scale ?? 1 }))
    .filter((one) => one.bytes);
  /* The project's pages film when its settings name a camera clip the canvas server can serve (tool/server/proxy.mjs). A proof is
     kept with how it was made (`proofKind`): one from an older check, or with another clip or none, is visited again. */
  const feedFile = cameraFeedFile(CANVAS_DIR, { cameraFeed: settings.cameraFeed });
  const films = Boolean(feedFile);
  const proofHow = proofKind(feedFile);
  const feedProblem = cameraFeedProblem(CANVAS_DIR, { cameraFeed: settings.cameraFeed });
  if (feedProblem && !systemCanvas) fail("open", [`design-canvas/settings.json: ${feedProblem}, so a page that films opens with no camera: ${CAMERA_FEED_REMEDY}`]);
  const howNow = deviceProof ? deviceProofKind(driverName) : proofHow;
  /* On a device, a frame whose Open changed since its proof is owed a visit, as the capture's record makes it owed on the web. */
  const openStampOf = (screen) => live.openStamp(screen, { network: canvasNetwork });
  const onDevice = deviceProof && !systemCanvas
    ? deviceOpenOwed({ screens, provenOn: readProvenOn(CANVAS_DIR, canvasSlug), openOf: live.readOpenOf(CANVAS_DIR, canvasSlug), address: live.addressOf(proofAddress), stampOf: openStampOf, opens: live.hasOpenDestination })
    : { owed: [], unstamped: [] };
  const choice = chooseLive({
    screens,
    only: (argOf("only") ?? "").split(",").map((one) => one.trim()).filter(Boolean),
    all: has("live-all"),
    later: later || systemCanvas || (!base && !deviceProof),
    unproven: new Set([...readUnproven(CANVAS_DIR, canvasSlug), ...onDevice.owed]),
    address: systemCanvas ? null : proofAddress,
    provenOn: readProvenOn(CANVAS_DIR, canvasSlug),
    how: systemCanvas ? null : howNow,
    provenHow: readProvenHow(CANVAS_DIR, canvasSlug),
  });
  fail("open", choice.unknown.map((id) => `--only names "${id}", which is no screen on this canvas`));
  for (const id of choice.unopenable) notes.push(`--only names "${id}", which has no Open destination to visit (an explanation or preserved history)`);
  /* A frame the explorer opened on this very address with the same steps, whose picture the capture adopted, is proved by that
     visit; so is a frame the capture photographed itself there, as declared now, by the capture's visit (`exploredProofs`). Only
     frames owed for a change, never under --only or --live-all; on a device, by the device capture's visit alone. */
  let exploredIds = [];
  let capturedIds = [];
  if (choice.mode === "changed" && !systemCanvas && !deviceProof && base && choice.visit.length > 0) {
    const { readHandOver } = await import("./shoot.mjs");
    const { declStamp } = await import("./recapture.mjs");
    const handOver = readHandOver(CANVAS_DIR);
    let explored = null;
    try {
      explored = JSON.parse(readFileSync(path.join(CANVAS_DIR, "generated", `${canvasSlug}.json`), "utf8"));
    } catch {
      explored = null;
    }
    const exploredFrames = new Map((explored?.flows ?? []).flatMap((flow) => (flow?.screens ?? []).filter((one) => typeof one?.id === "string").map((one) => [one.id, one])));
    const openOf = live.readOpenOf(CANVAS_DIR, canvasSlug);
    const capturedOn = live.readCapturedOn(CANVAS_DIR, canvasSlug);
    const shotById = new Map(shots.map((shot) => [shot.screenId, shot]));
    /* The frame's declaration with only the arrows the explorer recorded on its picture, as the capture compares it when it adopts
       the picture of a screen shown again (`sameStamp` in live-pass.mjs). */
    const ownArrowsDecl = (screen, hand) => (hand?.entry ? declStamp({ ...screen, origins: (hand.entry.origins ?? []).map(({ to, origin }) => ({ to, origin })) }, served, settings) : null);
    /* The declarations a picture the capture took of this frame may carry (`capturedMiss`): the frame's now, and, when its picture
       records every arrow the frame declares, the same with the picture's arrows. */
    const arrowKey = (arrow) => `${arrow.to}|${arrow.origin}`;
    const capturedDecls = (screen) => {
      const now = declStamp(screen, served, settings);
      const pictured = (shotById.get(screen.id)?.origins ?? []).map(({ to, origin }) => ({ to, origin }));
      const keys = new Set(pictured.map(arrowKey));
      const holdsOwn = pictured.length > 0 && (screen.origins ?? []).every((arrow) => keys.has(arrowKey(arrow)));
      return holdsOwn ? [now, declStamp({ ...screen, origins: pictured }, served, settings)] : [now];
    };
    const split = live.exploredProofs(choice.visit, {
      of: (screen) => {
        const hand = handOver.get(screen.id) ?? (screen.repeats ? handOver.get(screen.repeats) : undefined);
        return {
          shot: shotById.get(screen.id),
          hand,
          exploredFrame: exploredFrames.get(screen.id),
          exploredAppUrl: explored?.appUrl ?? null,
          appUrl: settings.appUrl ?? null,
          base,
          openOf: openOf.get(screen.id),
          network: canvasNetwork,
          forbid,
          films,
          ownArrowsDecl: ownArrowsDecl(screen, hand),
          /* What the capture's own visit needs to prove it (`capturedMiss`), asked only when the exploration does not. */
          capture: { capturedOn: capturedOn.get(screen.id), decls: capturedDecls(screen) },
        };
      },
    });
    exploredIds = split.proven;
    capturedIds = split.captured;
    choice.visit = split.visit;
    choice.explored = split.proven.length;
    choice.captured = split.captured.length;
    choice.samples = split.proven.length + split.captured.length > 0 ? split.samples : [];
  } else if (choice.mode === "changed" && !systemCanvas && deviceProof && choice.visit.length > 0) {
    /* On a phone or tablet, a frame the device capture just photographed on this device, as declared now, is proved by that visit
       (`deviceCapturedProofs`): the capture opened it by the same launch, pressed its steps and read its claims and state. The
       samples are still opened, for the Open's own press. */
    const { declStamp } = await import("./recapture.mjs");
    const openOf = live.readOpenOf(CANVAS_DIR, canvasSlug);
    const capturedOn = live.readCapturedOn(CANVAS_DIR, canvasSlug);
    const shotById = new Map(shots.map((shot) => [shot.screenId, shot]));
    const split = live.deviceCapturedProofs(choice.visit, {
      of: (screen) => ({
        shot: shotById.get(screen.id),
        capturedOn: capturedOn.get(screen.id),
        decls: [declStamp(screen, served, settings)],
        address: proofAddress,
        openOf: openOf.get(screen.id),
        network: canvasNetwork,
      }),
    });
    capturedIds = split.captured;
    choice.visit = split.visit;
    choice.captured = split.captured.length;
    choice.samples = split.captured.length > 0 ? split.samples : [];
  }

  const dismissed = new Map();
  const forbidHits = new Set();
  /* Whether the live Open pass waits for a run with nothing else failing (`openPassWaits`). */
  let openHeld = false;
  /* The Design System canvas's cards as its page drew them, for the line that says what was checked. */
  let systemCards = [];
  {
    /* A browser as a real viewer's may be: no fake camera and no granted permission (`camera: false`), so an Open that needs a camera
       fails here exactly where it would fail for them. A page that films gets its camera from the canvas server's replay. */
    const browser = await launchBrowser(await (await import("./page-engine.mjs")).pageBrowser(ROOT, settings), { who: "check-canvas", channel: browserChannel, storageState, camera: false });
    try {
      const contextOptions = {
        viewport: { width: 1600, height: 1000 },
        /* A service worker would answer requests a frame's network rules are on. */
        ...(hasNetwork(canvasNetwork, undefined) || screens.some((one) => hasNetwork(undefined, one.network)) ? { serviceWorkers: "block" } : {}),
      };
      const context = await openContext(browser, contextOptions, { who: "check-canvas", storageState, camera: false, origin: base ? [base, ...otherApps.map((app) => app.url)] : undefined });

      /* Result 3: the canvas page itself loads and draws the frames declared for the tab and device it opens on. One load. */
      {
        const address = `${canvasBase}/design-canvas/${encodeURIComponent(canvasSlug)}`;
        const page = await context.newPage();
        /* The canvas as it is now, the frames this round photographed included: a person's page is served the last passed round. */
        await page.setExtraHTTPHeaders({ [LIVE_HEADER]: "live", [MACHINE_HEADER]: "check" });
        try {
          await page.goto(address, { waitUntil: "domcontentloaded", timeout: 20_000 });
          await page.waitForFunction(() => Boolean(window.__devCanvas), null, { timeout: 15_000 });
          const view = await page.evaluate(() => window.__devCanvas.view());
          if (systemCanvas) {
            /* Every card the page draws, with its pictures (a held card's note picture is its picture), once they have stopped
               arriving and loading. */
            const readCards = () =>
              page.evaluate(() =>
                [...document.querySelectorAll("[data-canvas-system-set]")].map((set) => {
                  const pictures = [...set.querySelectorAll("img[data-canvas-system-cell], img[data-canvas-system-note]")];
                  return {
                    id: set.getAttribute("data-canvas-system-set"),
                    cells: pictures.length,
                    loading: pictures.filter((img) => !img.complete).length,
                    broken: pictures.filter((img) => img.complete && img.naturalWidth === 0).length,
                  };
                }),
              );
            const expectCards = (systemManifest?.sets ?? []).some(systemSetShown);
            let cards = await readCards();
            let before = "";
            for (const until = Date.now() + 20_000; Date.now() < until; cards = await readCards()) {
              const now = JSON.stringify(cards);
              if ((cards.length > 0 || !expectCards) && now === before && cards.every((one) => one.loading === 0)) break;
              before = now;
              await page.waitForTimeout(500);
            }
            if (view !== "system") fail("failed frame", [`the Design System canvas opens on its ${view} tab, not on its parts`]);
            else if (expectCards && cards.length === 0) fail("failed frame", ["the Design System canvas page draws none of its parts"]);
            if (systemManifest) fail("failed frame", systemPartProblems({ manifest: systemManifest, drawn: new Map(cards.map((one) => [one.id, one])) }));
            systemCards = cards;
          } else if (Object.values(TABS_OF).some((tabs) => tabs.includes(view))) {
            /* The page draws the whole canvas; with --within, only the frames named are held to being drawn. */
            const wanted = framesOnOpen({ screens: allScreens, shots, view, device: openingDevice(allScreens) }).filter((id) => !within || within.has(id));
            const drawnIds = () => page.evaluate(() => [...new Set([...document.querySelectorAll("[data-canvas-screen]")].map((one) => one.getAttribute("data-canvas-screen")))]);
            let drawn = await drawnIds();
            const same = () => (within || drawn.length === wanted.length) && wanted.every((id) => drawn.includes(id));
            for (const until = Date.now() + 8_000; !same() && Date.now() < until; drawn = await drawnIds()) await page.waitForTimeout(250);
            if (!same()) {
              const missing = wanted.filter((id) => !drawn.includes(id));
              fail("failed frame", [
                `the canvas page draws ${drawn.length} frame(s) on its ${view} tab where ${wanted.length} are declared for it` +
                  (missing.length > 0 ? `; not drawn: ${missing.join(", ")}` : `; drawn and not declared: ${drawn.filter((id) => !wanted.includes(id)).join(", ")}`),
              ]);
            }
            /* The switch to the original: pressable under every frame of the tab linked to one (`redesigns`), linked to none under the rest. */
            const switches = await page.evaluate(() =>
              [...document.querySelectorAll("[data-canvas-screen]")]
                .filter((frame) => frame.querySelector("[data-canvas-today], [data-canvas-today-missing]"))
                .map((frame) => [frame.getAttribute("data-canvas-screen"), frame.querySelector("[data-canvas-today]")?.getAttribute("data-canvas-today") ?? ""]),
            );
            fail("original switch", todaySwitchDrawnProblems({ screens, drawn: wanted.filter((id) => drawn.includes(id)), switches }));
          }
        } catch (error) {
          fail("failed frame", [`the canvas page ${address} did not render: ${String(error?.message ?? error).split("\n")[0]}`]);
        } finally {
          await page.close();
        }
      }

      /* Result 6: two frames of a journey with one picture are one state shown twice. */
      if (journey.length > 1) {
        const found = await sameLookGroups({ context, pictures: journey });
        /* A data state whose picture is its page's, or another data state's, is that state: dropped, never a missing state. */
        const { drops, groups } = sameLookDrops(found, dataStates, { order: screens.map((one) => one.id), screens });
        for (const one of drops) if (!dataDrops.has(one.id)) dataDrops.set(one.id, one);
        fail("missing state", sameLookProblems(groups, screens));
        notes.push(...fewerStepTwins(groups, screens));
      }
      /* Results 5 and 6 inside one option: two of its states drawn as one picture, whatever moved between their pictures. */
      const repeats = await optionStateLookAlikes({ context, panels, picture, canvas: canvasSlug, command: toolCommand });
      fail("missing state", repeats.problems);
      fail("failed frame", repeats.retake);
      /* Result 5: options of one panel are different designs. */
      fail("look-alike", await optionLookAlikes({ context, panels, picture }));

      /* Open: each frame's Open destination shows what its picture claims, on the served app. Only on a run with nothing else
         failing (`openPassWaits`): the frames it owes stay owed until then. */
      openHeld = openPassWaits({ failures, dropping: [...dataDrops.keys()], visit: choice.visit.length, mode: choice.mode });
      const dismissals = loadDismissals(CANVAS_DIR, canvasSlug, "check-canvas");
      /* Every visited frame gets its own context, holding the saved session and the dismissal seeds only: frames visited side by
         side in lanes, or one after another, never see what another frame's steps stored. An Open the canvas server replays gets
         no clipboard permission, as a viewer's browser may give none: the replay has to land without it. */
      /* A frame replayed through the canvas server's door runs on the door's address: that address is the page's own too, so a dev
         server's reload socket there (a Next or Vite dev client waits on it before it draws) is not closed by the write guard. */
      const frameContext = async ({ replayed }) => {
        const door = replayed ? new URL(replayed).origin : null;
        const origins = base ? [base, ...otherApps.map((app) => app.url), ...(door ? [door] : [])] : undefined;
        const made = await openContext(browser, contextOptions, { who: "check-canvas", storageState, camera: false, clipboard: !replayed, origin: origins });
        /* The app's static files from memory: a routed context keeps no HTTP cache (static-files.mjs). */
        await routeStaticFiles(made, { base, stack: adapter?.stack ?? null });
        await seedDismissals(made, dismissals.seeds);
        return made;
      };
      /* Frames whose page asked for a camera this project gives none, and which did not land: one remedy names them all. */
      const cameraless = new Set();
      const dismissNow = async (page) => {
        if (dismissals.clicks.length === 0) return;
        for (const name of await clickDismissals(page, dismissals.clicks)) dismissed.set(name, (dismissed.get(name) ?? 0) + 1);
      };
      const visit = async (screen) => {
        /* A frame of another app (`app`) opens on that app, and replays through the canvas server's door to it. */
        const at = frameBase(screen, { base, settings });
        const door = screen.app ? doors[screen.app]?.door : canvasBase;
        const replays = !screen.opens && screen.route && (films || Boolean(screen.steps?.length) || (!screen.state && Boolean(screen.network?.length)));
        if (screen.app && replays && !door)
          return [`${screen.id}: its Open replays the frame on the ${screen.app} app, and the canvas server has no door to that app: restart the canvas server (serve.mjs) so it opens one`];
        /* A frame opens through the canvas server (or its door to the frame's app), as the viewer's Open links it
           (`replayedAddress` in live-pass.mjs): that link is the one visited. Without a door it opens that app directly. */
        const replayed = door ? openThrough(screen, { slug: canvasSlug, canvasBase: door, base: at }) : null;
        const own = await frameContext({ replayed });
        const page = await own.newPage();
        let control = null;
        try {
          /* At the size its picture was taken, as the capture lays it out (`deviceViewport`, served for every frame): a page laid
             out wider or narrower can name or place its controls differently. */
          const size = screen.viewport?.w ? screen.viewport : screen.deviceViewport;
          if (size?.w && size?.h) await page.setViewportSize({ width: size.w, height: size.h });
          /* A pinned frame opens on its pin, then its presses run, as the capture took it and as Open replays it. */
          const pinned = Boolean(screen.state && screen.openUrl);
          control = await applyNetwork(page, mergeNetwork(canvasNetwork, replayed ? [] : screen.network));
          /* A fleeting state is held the moment its claims show: by the replay through the canvas server, else here. */
          if (screen.fleeting && !replayed) await page.addInitScript(TIMER_ERAS);
          await page.goto(replayed ?? at + (pinned ? screen.openUrl : screen.url), { waitUntil: "domcontentloaded", timeout: 45_000 });
          const wanted = screen.expect ?? [];
          if (dismissals.clicks.length > 0) {
            await page.waitForTimeout(400);
            await dismissNow(page);
          }
          /* The same steps the capture pressed, through the same module: the claims are about the page after them. */
          if (screen.steps?.length && !replayed) {
            try {
              await runSteps(page, screen.steps, { dismissals });
            } catch (error) {
              return [`${screen.id}: its steps do not run on the served app: ${error.message}`];
            }
            if (screen.fleeting) await catchMoment(page, screen);
            else await page.waitForTimeout(400);
            await dismissNow(page);
            /* No hover left where the steps pressed, unless the frame asks for one: the pointer leaves as the capture's does. */
            if (!keepsPointer(screen.steps)) await pointerAway(page);
          }
          /* Claims read the open surface as the capture reads it (`readClaims`); forbidden text reads the whole document. */
          const readText = async (reader) => {
            let text = "";
            for (const frame of page.frames()) text += await frame.evaluate(reader).catch(() => "");
            return text;
          };
          await control.tracker.quiet();
          const replay = () => (replayed ? page.evaluate(() => window.__designCanvasReplay ?? null).catch(() => null) : null);
          /* The rules the replay answers in the page, which the browser's own network never sees: the frame's own must each be
             asked for, and a hold that was is a loading frame, whose placeholders are its picture. */
          const ownRules = mergeNetwork([], screen.network).rules;
          const allRules = mergeNetwork(canvasNetwork, screen.network).rules;
          /* The capture's wait and claim reading, shared with the preflight's live pass (`waitForClaims` in steps.mjs): the
             replay's presses first, then claims seen on top and every rule asked for, on the capture's budget. */
          let report = await replay();
          const read = await waitForClaims(page, {
            claims: wanted,
            selector: screen.expectSelector ?? null,
            screen,
            pressing: async () => {
              report = await replay();
              return Boolean(replayed && report && !report.done && !report.problem);
            },
            unasked: async () => (replayed ? unaskedRules(report, ownRules) : control.unmet()),
            holding: async () => (replayed ? holdAsked(report, allRules) : control.holding()),
            tick: () => dismissNow(page),
          });
          const text = read.text;
          await dismissNow(page);
          const whole = await readText(() => document.body?.innerText ?? "");
          const problems = [];
          /* What the page showed instead, and what the replay answered, so a miss names its own cause. */
          const seen = () => {
            const shown = text.replace(/\s+/g, " ").trim();
            const answered = Object.entries(report?.hits ?? {}).map(([op, n]) => `${op} x${n}`).join(", ");
            return ` (it showed "${shown.length > 160 ? `${shown.slice(0, 160)}…` : shown}"${replayed && allRules.length > 0 ? `; the replay answered ${answered || "no request"}` : ""})`;
          };
          for (const claim of wanted)
            if (unseenWhy(read, claim)) problems.push(`${screen.id}: its Open destination has "${claim}" ${unseenWhy(read, claim)} on the served app, so it is not what the viewer sees`);
            else if (!read.seen.has(claim)) problems.push(`${screen.id}: its Open destination does not show "${claim}" on the served app, so the button does not land on the picture${seen()}`);
          if (read.selector === false)
            problems.push(`${screen.id}: its Open destination does not show "${screen.expectSelector}" on the served app, or only under another surface${read.selectorCover ? ` (${read.selectorCover})` : ""}`);
          for (const rule of control.unmet())
            problems.push(`${screen.id}: its Open destination never asked for ${rule.op} on the served app, so its rule "${rule.kind} ${rule.op}" matches nothing`);
          if (replayed) {
            const report = await replay();
            if (!report) problems.push(`${screen.id}: its Open destination (${replayed}) did not replay the frame: the canvas server did not put the replay in the page`);
            else {
              if (report.problem) problems.push(`${screen.id}: its Open destination did not replay the frame's steps: ${report.problem}`);
              else if (!report.done && report.steps)
                problems.push(
                  `${screen.id}: its Open destination was still on step ${report.step} of ${report.steps} (${JSON.stringify(screen.steps?.[report.step - 1] ?? null)}) when its claims were read, so that step never completed in the page`,
                );
              if (report.cameraAsked && !films && (report.problem || !report.done)) cameraless.add(screen.id);
              for (const rule of unaskedRules(report, ownRules))
                problems.push(`${screen.id}: its Open destination never asked for ${rule.op} on the served app, so its rule "${rule.kind} ${rule.op}" matches nothing`);
            }
          }
          for (const nope of screen.expectMissing ?? []) if (text.includes(nope)) problems.push(`${screen.id}: its Open destination shows "${nope}" on the served app`);
          const printed = markersIn(whole, screen.expect);
          if (printed.length > 0) problems.push(`${screen.id}: its Open destination shows the canvas's own markup as text (${printed.map((one) => `"${one}"`).join(", ")}) on the served app: ${MARKER_REMEDY}`);
          for (const nope of forbid)
            if (whole.includes(nope)) {
              forbidHits.add(screen.id);
              problems.push(`${screen.id}: its Open destination shows "${nope}" on the served app`);
            }
          return problems;
        } catch (error) {
          return [`${screen.id}: its Open destination did not load: ${error.message}`];
        } finally {
          /* A held request is aborted before its page closes, or the browser lets it through (`dispose` in network.mjs). */
          await control?.dispose();
          await page.close();
          await own.close().catch(() => undefined);
        }
      };
      const clean = [];
      if (openHeld) {
        /* Nothing opened, nothing recorded: the frames owed a visit keep waiting for it. */
      } else if (deviceProof) {
        /* On the phone or tablet: one device, so one frame at a time, through the driver; pictures compared in this browser. The
           picture is taken the capture's way (the frame's settle, two equal shots, the status bar at 9:41), and the visits too: a
           fresh navigation stack, the app reloaded for the pass's first visit and for a frame's second (check-device-open.mjs). */
        const { quickVisits, settledDevice } = await import("./check-device-open.mjs");
        /* Each frame is proved on the device its picture was taken on (the manifest's `device`), the devices one at a time;
           `--device` names the one this run proves (open-devices.mjs). */
        const { openOnDevices } = await import("./device/open-devices.mjs");
        const deviceKey = backend === "android-emulator" ? "emulator" : "simulator";
        const onPhone = (id) => (id ? { ...settings, [deviceKey]: { ...deviceConf, device: id } } : settings);
        const scratch = path.join(CANVAS_DIR, "rounds", canvasSlug, "open-pass");
        /* The live picture encoded as the capture wrote the frame's (lossy WebP), so the two compare like with like. */
        const { webpLikeCapture } = await import("./capture-device.mjs");
        const encodePage = await context.newPage();
        const encode = (file, size) => webpLikeCapture(file, size, { page: encodePage });
        const { outsideCheck } = await import("./check-device-open.mjs");
        const onOutside = (id, why) => notes.push(`open: ${id}: a surface outside the app covered its Open destination (${why}); the app was stopped so the next frame starts fresh`);
        /* One device's pass, combined as one: `{ clean, byId, failed }`. */
        const proveOn = async (id, frames) => {
          const onDevice = onPhone(id);
          const phoneLayer = deviceFor(onDevice, backend);
          /* A system surface a frame's steps left over the app (a share sheet) is cleared before the next frame, and named. */
          const clearing = (await outsideCheck({ device: phoneLayer, settings: onDevice, root: ROOT, platform })) ?? {};
          const device = settledDevice(phoneLayer, { settleMs: Number(deviceConf.settle ?? 2500), keep: path.join(scratch, "kept"), encode, ...clearing, onOutside });
          const quieted = typeof phoneLayer.quietStatusBar === "function" ? await phoneLayer.quietStatusBar() : { ok: false };
          const combined = { clean: [], byId: new Map(), failed: null };
          try {
            /* On a foldable, a frame of the other fold is opened by the check of the run on the phone folded that way, so it waits. */
            let visits = frames;
            if (visits.some((screen) => screen.fold) && typeof phoneLayer.foldState === "function") {
              const now = await phoneLayer.foldState();
              const later = now?.ok && now.fold ? visits.filter((screen) => screen.fold && screen.fold !== now.fold) : [];
              if (later.length > 0) notes.push(`open: ${later.length} frame(s) of the ${otherFold(now.fold)} phone wait for the check on it (${later.map((screen) => screen.id).join(", ")})`);
              for (const screen of later) openWaiting.add(screen.id);
              visits = visits.filter((screen) => !later.includes(screen));
            }
            /* A frame of another phone app (the original behind a redesign's switch) is proved on that app, with its own driver, the
               app brought to the front first: one pass per app, the project's own first. */
            for (const app of [...new Set(visits.map((screen) => screen.app ?? null))].sort((a, b) => (a === null ? -1 : b === null ? 1 : 0))) {
              const other = app ? phoneAppContext(settings, app, ROOT) : null;
              const appFrames = visits.filter((screen) => (screen.app ?? null) === app);
              if (app && !other) {
                fail("open", appFrames.map((screen) => `${screen.id}: is taken from the app "${app}", which design-canvas/settings.json does not say how to reach on the phone`));
                continue;
              }
              const appId = other?.settings.simulator?.bundleId;
              if (app && appId && typeof device.launch === "function") await device.launch(appId);
              const otherSettings = other ? (id ? { ...other.settings, [deviceKey]: { ...(other.settings[deviceKey] ?? {}), device: id } } : other.settings) : onDevice;
              const pass = await deviceOpenPass({
                screens: appFrames,
                shotOf,
                shotsDir,
                scratch,
                device,
                makeDriver: async () => quickVisits(await openDriver({ platform, root: other?.root ?? ROOT, settings: otherSettings, device: phoneLayer })),
                where,
                comparePicture: (before, after) => pictureChange({ context, before, after }),
                canvasNetwork,
                forbid,
                dismissals,
              });
              if (pass.failed) {
                combined.failed = combined.failed ?? pass.failed;
                continue;
              }
              const moving = appFrames.filter((screen) => screen.animated && pass.byId.has(screen.id)).map((screen) => screen.id);
              if (moving.length > 0)
                notes.push(`open: ${moving.length} animated frame(s) were proved by their claims and state, their pictures left out of the comparison because they never settle (${moving.join(", ")})`);
              for (const [one, problems] of pass.byId) combined.byId.set(one, problems);
              combined.clean.push(...pass.clean);
            }
          } finally {
            if (quieted.ok) await phoneLayer.restoreStatusBar();
          }
          return combined;
        };
        try {
          const settingsLayer = deviceFor(settings, backend);
          const combined = await openOnDevices({
            screens: choice.visit,
            shotOf,
            layer: settingsLayer,
            wanted: deviceConf.device ?? null,
            only: argOf("device") ?? null,
            prove: proveOn,
            release: async (id) => (await outsideCheck({ device: deviceFor(onPhone(id), backend), settings: onPhone(id), root: ROOT, platform }))?.stop?.(),
            command: (id) => `${toolCommand("check-canvas.mjs")} --canvas ${canvasSlug} --device ${id}`,
          });
          if (combined.failed) fail("open", [combined.failed]);
          notes.push(...combined.notes, ...combined.waiting);
          for (const id of combined.waitingIds) openWaiting.add(id);
          for (const screen of choice.visit) fail("open", combined.byId.get(screen.id) ?? []);
          clean.push(...combined.clean);
        } finally {
          await encodePage.close().catch(() => undefined);
        }
      } else {
        /* In lanes, with one retry: the first visit of a route on a dev server compiles it and can lose the race. */
        const lanes = Math.max(1, Math.min(16, Number(argOf("lanes")) || 2));
        const queue = [...choice.visit];
        const byId = new Map();
        await Promise.all(
          Array.from({ length: lanes }, async () => {
            for (let screen = queue.shift(); screen; screen = queue.shift()) {
              let problems = await visit(screen);
              if (problems.length > 0) problems = await visit(screen);
              byId.set(screen.id, problems);
            }
          }),
        );
        for (const screen of choice.visit) {
          const problems = byId.get(screen.id) ?? [];
          fail("open", problems);
          if (problems.length === 0) clean.push(screen.id);
        }
        if (cameraless.size > 0 && !feedProblem)
          fail("open", [`${[...cameraless].join(", ")}: the page asks for a camera and this project names no camera clip, so Open stops where a browser has none: ${CAMERA_FEED_REMEDY}`]);
      }
      /* The Design System canvas has no Open to prove, and keeps no list of frames waiting for one. */
      if (!systemCanvas && !openHeld) {
        try {
          if (deviceProof) {
            const visiting = new Set(choice.visit.map((one) => one.id));
            stampDeviceProofs({ live, canvasDir: CANVAS_DIR, slug: canvasSlug, screens, clean, adopted: onDevice.unstamped.filter((id) => !visiting.has(id)), network: canvasNetwork, address: proofAddress });
          }
          markProven(CANVAS_DIR, canvasSlug, clean, { declared: new Set(allScreens.map((one) => one.id)), address: proofAddress, how: howNow });
          for (const one of provenByProxy({ samples: choice.samples, clean, explored: exploredIds, captured: capturedIds }))
            markProven(CANVAS_DIR, canvasSlug, one.ids, { address: proofAddress, how: one.kind === "explored" ? live.exploredKind(howNow) : live.capturedKind(howNow) });
        } catch (error) {
          notes.push(`could not record which frames passed their live visit (${String(error?.message ?? error).split("\n")[0]}): the next run may open them again`);
        }
      }
    } finally {
      await closeBrowser(browser);
    }
  }
  if (!systemCanvas) notes.push(openHeld ? openWaitsLine({ visit: choice.visit.length }) : `open: ${describeLive(choice, { waiting: openWaiting.size })}`);
  if (dismissed.size > 0) notes.push(`dismissed from design-canvas/dismiss.json: ${[...dismissed].map(([name, count]) => `"${name}" x${count}`).join(", ")}`);

  /* The data states this check found showing nothing of their own leave the canvas (data-states.mjs), each said once, with every
     other line about them: the explorer's output is written without them, and the explorer does not make them again while their
     page's files stay as they are. */
  if (dataDrops.size > 0) {
    const pageStampOf = stampReader(ROOT, adapter);
    const dropped = dropDataStates({ canvasDir: CANVAS_DIR, slug: canvasSlug, drops: [...dataDrops.values()], explored: explorerOwn, stampOf: pageStampOf });
    for (let at = failures.length - 1; at >= 0; at -= 1)
      if (dropped.some((one) => failures[at].startsWith(`${one.id}:`))) {
        failures.splice(at, 1);
        failureKinds.splice(at, 1);
      }
    notes.push(...dropped.map(droppedLine));
  }
  console.log(checkedLine({ slug: canvasSlug, system: systemCanvas, frames: screens.length, cards: systemCards, seconds: (Date.now() - started) / 1000 }));
  if (notes.length > 0) {
    console.log("\nnotes:");
    for (const note of notes) console.log(`  - ${note}`);
  }
  if (failures.length > 0) {
    console.log(`\n${failures.length} FAILURE(S):`);
    for (const failure of failures) console.log(`  - ${failure}`);
    if (forbidHits.size > 0) console.log(`\n${forbidRemedy({ appUrl: base, storageState, hits: forbidHits.size })}`);
    console.log(`\n${finalLine()}`);
    process.exit(1);
  }
  console.log(`\n${finalLine()}`);
  /* A pass on the files on disk after a round that failed: the reviewer's page still shows the last passed round. */
  if (!systemCanvas) {
    const behind = (await import("./passed-state.mjs")).roundBehind(CANVAS_DIR, canvasSlug);
    if (behind) console.log(`but ${behind}`);
  }
}
