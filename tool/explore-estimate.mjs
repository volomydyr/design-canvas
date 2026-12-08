#!/usr/bin/env node
/**
 * design-canvas — how long an exploration takes until the reviewer's first result, from measured steps, and the offer that keeps
 * every first result within the limit.
 *
 *   node <skill>/tool/explore-estimate.mjs --pages <confirmed pages> --directions <n>
 *   (explore-map.mjs --estimate prints the same text)
 *
 * The steps, in minutes (`STEP_MINUTES`), measured on a whole run of a one-page phone app, 3 directions over 4 pages built in
 * parts (2026-11-30: planning every page 7 min, the main page's builders 5.5, side by side under 1, its round 1.3, each later
 * page's part 7 to 8):
 *   plan       the one early question answered to the go: references, inventory, plans of every confirmed page. 8 to 10 min
 *              for 4 pages, 14 for 6: `planBase` + `planPerPage` per page planned before the first go (built in parts, the main page only:
 *              measured 2026-12-01, the first part 12.6 min from the request with 3 directions;
 *              later pages are planned while the builders build).
 *   build      the builders, side by side, to their last LOOK PASS: 13 to 16 min for 4 pages each when no outside file was slow.
 *              `buildFirstPage` + `buildPerPage` per further page, + `buildPerDirection` per direction past the first (they share one
 *              build lock and one machine).
 *   fixes      all directions side by side and the fixes that follows: about 5 min.
 *   round      the round to ROUND READY FOR REVIEW, with its sheets and seen.json: `roundBase` + `roundPerFrame` per frame (one per
 *              page per direction, plus today's screen per page). 20 frames took about 10 min.
 * At once: plan + build(all pages) + fixes + round(all pages). In parts: the first part is plan + build(1 page) + fixes + round(1
 * page); each later part of k pages is build(k) + fixes + round(k), with no planning.
 *
 * The offer (`roundsChoice`): when building everything at once lands within `ROUND_LIMIT_MINUTES`, nothing is asked. Past it,
 * the one early question asks: in parts (the main page first, then as many pages per part as keep each part within the limit,
 * `pagesPerRound`, at least one) or everything at once, each with its time. When even the first
 * part is past the limit, the line says so with its honest time and which steps take it.
 *
 * What the canvas shows of each page (`pagesShown`, printed by `explore-map.mjs --estimate`): the opening question proposes pages
 * and a main page, and each page is described from what its picture shows, never from its name. Per canvas, its frame at rest (the
 * explorer's frame with nothing pressed, no network rule and no data state; a canvas without explorer output, its first frame) is
 * weighed: the picture's bytes per pixel, against the median of the app's own empty data-state frames (`dataStateOf`, "empty").
 * A compressed picture of a page that shows only an empty state weighs about what those frames weigh; a page full of the product's
 * real content weighs several times more. `EMPTY_RATIO`: at or under it, the page shows as little as an empty state (a sparse form
 * weighs as little too, so the mark sends the session to the picture rather than deciding alone).
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { dataStateOf } from "./data-states.mjs";

export const STEP_MINUTES = Object.freeze({
  planBase: 3,
  planPerPage: 2,
  buildFirstPage: 5,
  buildPerPage: 4.5,
  buildPerDirection: 0.25,
  fixes: 1,
  roundBase: 0.5,
  roundPerFrame: 0.2,
});
export const ROUND_LIMIT_MINUTES = 20;
/** Whether the first part's time comes from a measured run of the current planning order; until then the offer says "estimated". */
export const FIRST_PART_MEASURED = true;
export const ROUNDS = ["all", "parts"];

const steps = STEP_MINUTES;
const atLeastOne = (n) => Math.max(1, Math.floor(Number(n) || 1));

export const planMinutes = (pages) => steps.planBase + steps.planPerPage * atLeastOne(pages);
export const buildMinutes = (pages, directions) =>
  steps.buildFirstPage + steps.buildPerPage * (atLeastOne(pages) - 1) + steps.buildPerDirection * (atLeastOne(directions) - 1);
export const roundMinutes = (pages, directions) => steps.roundBase + steps.roundPerFrame * atLeastOne(pages) * (atLeastOne(directions) + 1);

/** Minutes until the hand-over of `pages` pages in `directions` directions, built at once. */
export const estimateMinutes = ({ pages, directions }) =>
  Math.round(planMinutes(pages) + buildMinutes(pages, directions) + steps.fixes + roundMinutes(pages, directions));

/** Minutes until the first part's hand-over: the main page planned, built and photographed; later pages are planned while it builds. */
export const firstPartMinutes = ({ pages, directions }) => Math.round(planMinutes(1) + buildMinutes(1, directions) + steps.fixes + roundMinutes(1, directions));

/** Minutes for a later part of `pages` pages, its plans already written. */
export const laterPartMinutes = ({ pages, directions }) => Math.round(buildMinutes(pages, directions) + steps.fixes + roundMinutes(pages, directions));

/** The most pages a later part can hold within the limit, at least one, at most the pages left after the main page. */
export function pagesPerPart({ pages, directions, limit = ROUND_LIMIT_MINUTES, measuredOnly = true }) {
  /* Only one page per later part has been measured; a bigger part is offered only once its time is measured too. */
  if (measuredOnly) return 1;
  const left = Math.max(1, atLeastOne(pages) - 1);
  let fit = 1;
  for (let k = 2; k <= left; k += 1) if (laterPartMinutes({ pages: k, directions }) <= limit) fit = k;
  return fit;
}

/** Kept for the callers that print the first part's time alone: the main page's part for a one-page plan. */
export const FIRST_PAGE_MINUTES = firstPartMinutes({ pages: 1, directions: 3 });

/**
 * `{ minutes, fits, rounds, first, perPart, later, pagesPerRound, answers, line }`: the at-once time and whether it fits; past the
 * limit, the parts (the first part's time, the pages and time of each later part) and the one line for the opening message.
 * `answers`: past the limit, the question's two answers word for word (the parts and everything at once), asked once.
 */
export function roundsChoice({ pages, directions }) {
  const minutes = estimateMinutes({ pages, directions });
  const fits = atLeastOne(pages) < 2 || minutes <= ROUND_LIMIT_MINUTES;
  if (fits) return { minutes, fits, rounds: "all", answers: null, line: null };
  const first = firstPartMinutes({ pages, directions });
  const perPart = pagesPerPart({ pages, directions });
  const later = laterPartMinutes({ pages: perPart, directions });
  const count = 1 + Math.ceil((atLeastOne(pages) - 1) / perPart);
  const line = `In parts: the main page first (about ${first} min${FIRST_PART_MEASURED ? "" : ", estimated"}), then ${perPart === 1 ? "one page" : `${perPart} pages`} at a time (about ${later} min each), ${count} parts in all`;
  return { minutes, fits, rounds: "parts", first, perPart, later, pagesPerRound: perPart, answers: [`Everything at once (about ${minutes} min, estimated, not measured yet)`, line], line };
}

/** The whole text `--estimate` prints. */
export function estimateText({ pages, directions }) {
  const choice = roundsChoice({ pages, directions });
  const at = `about ${choice.minutes} min for ${pages} page(s) in ${directions} direction(s) at once`;
  const parts = [
    `plan ${Math.round(planMinutes(pages))}`,
    `builders side by side ${Math.round(buildMinutes(pages, directions))}`,
    `side by side and fixes ${steps.fixes}`,
    `round ${Math.round(roundMinutes(pages, directions))}`,
  ].join(", ");
  if (choice.fits && choice.minutes > ROUND_LIMIT_MINUTES)
    return `${at} (${parts}): one page cannot be split, so ask nothing about it and build it at once ("rounds": "all" in the map). It is past the ${ROUND_LIMIT_MINUTES}-minute limit: planning (${Math.round(planMinutes(pages))} min) and the side by side look (${steps.fixes} min) come before and after the builders.`;
  if (choice.fits)
    return `${at} (${parts}), within the ${ROUND_LIMIT_MINUTES}-minute limit: ask nothing about it; every confirmed page is built at once before one hand-over ("rounds": "all" in the map).`;
  const lines = [
    `${at} (${parts}), past the ${ROUND_LIMIT_MINUTES}-minute limit. Add one question to the one early question, with these two answers word for word, the parts first and recommended:`,
    `  ${choice.answers[1]}`,
    `  ${choice.answers[0]}`,
    `Write the pick into the map: "rounds": "parts" with "pagesPerRound": ${choice.pagesPerRound}, or "rounds": "all".`,
  ];
  if (choice.first > ROUND_LIMIT_MINUTES)
    lines.push(
      `The first part is past the limit too, about ${choice.first} min: planning every page (${Math.round(planMinutes(pages))} min) and the side by side look (${steps.fixes} min) come before any page is built.`,
    );
  if (choice.later > ROUND_LIMIT_MINUTES) lines.push(`One page per later part is past the limit too, about ${choice.later} min.`);
  return lines.join("\n");
}

/** A page's at-rest picture weighing at most this many times the app's empty data states shows as little as an empty state. */
export const EMPTY_RATIO = 1.15;

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};
const weightOf = (shot) => (Number(shot?.bytes) > 0 && Number(shot?.w) > 0 && Number(shot?.h) > 0 ? (shot.bytes / (shot.w * shot.h)) * 1e6 : null);
const median = (list) => {
  const sorted = [...list].sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

/**
 * Each canvas's page at rest, the most content first: `{ pages: [{ canvas, frame, route, picture, ratio, empty }], emptyWeight }`.
 * `picture` is the frame's file under design-canvas/shots; `ratio` its weight against the app's empty data states (null when the
 * app has none photographed, and then no page is marked `empty`).
 */
export function pagesShown({ canvasDir }) {
  const shotsDir = path.join(canvasDir, "shots");
  let slugs = [];
  try {
    slugs = readdirSync(shotsDir, { withFileTypes: true }).filter((one) => one.isDirectory() && !one.name.startsWith("_")).map((one) => one.name);
  } catch {
    return { pages: [], emptyWeight: null };
  }
  const empties = [];
  const atRest = [];
  for (const slug of slugs.sort()) {
    const shots = readJson(path.join(shotsDir, slug, "manifest.json"))?.shots;
    if (!Array.isArray(shots) || !shots.length) continue;
    const explored = readJson(path.join(canvasDir, "generated", `${slug}.json`));
    const screens = new Map((explored?.flows ?? []).flatMap((flow) => (flow?.screens ?? []).filter((one) => typeof one?.id === "string").map((one) => [one.id, one])));
    for (const shot of shots) {
      const mark = dataStateOf(screens.get(shot.screenId));
      const weight = weightOf(shot);
      if (mark?.word === "empty" && weight !== null) empties.push(weight);
    }
    let rest = null;
    if (screens.size)
      rest = shots.find((shot) => {
        const screen = screens.get(shot.screenId);
        return screen && !(screen.steps ?? []).length && !(screen.network ?? []).length && !screen.dataState;
      });
    /* A canvas written by hand: its first frame, unless it is only an exploration's canvas of options. */
    else if (!existsSync(path.join(canvasDir, "project", "explore", slug))) rest = shots[0];
    const weight = weightOf(rest);
    if (rest && weight !== null) atRest.push({ canvas: slug, frame: rest.screenId, route: rest.url ?? null, picture: path.join(shotsDir, slug, rest.file), weight });
  }
  const emptyWeight = median(empties);
  const pages = atRest
    .sort((a, b) => b.weight - a.weight)
    .map(({ weight, ...one }) => {
      const ratio = emptyWeight ? Math.round((weight / emptyWeight) * 10) / 10 : null;
      return { ...one, ratio, empty: ratio !== null && weight <= emptyWeight * EMPTY_RATIO };
    });
  return { pages, emptyWeight };
}

/** The lines `--estimate` prints about what the canvas shows of each page, for the opening question's page list. */
export function pagesShownText({ canvasDir, root }) {
  const { pages, emptyWeight } = pagesShown({ canvasDir });
  if (!pages.length) return null;
  const where = (file) => (root ? path.relative(root, file) : file);
  const lines = [
    `What the canvas shows of each page in today's data, the most content first (its picture at rest, weighed against ${emptyWeight ? "the app's empty states" : "the other pages: no empty state of this app is photographed, so none is marked"}):`,
    ...pages.map(
      (one) =>
        `  ${one.canvas}${one.route ? ` ${one.route}` : ""}: ${one.empty ? "as little as an empty state" : one.ratio !== null ? `${one.ratio} times an empty state` : "shown"}, ${where(one.picture)}`,
    ),
    `Describe each page you propose from its picture (open it with the Read tool), never from its name. The main page you propose is the one with the most of the product's real content; a page whose picture shows only an empty state (nothing in it yet, an invitation to add the first item) is never the main page: list it later, said plainly as empty now. Pages marked "as little as an empty state" are the ones to check first.`,
  ];
  return lines.join("\n");
}

const isMain = (() => {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isMain) {
  const argv = process.argv.slice(2);
  const argOf = (name) => {
    const at = argv.indexOf(`--${name}`);
    return at === -1 ? null : argv[at + 1];
  };
  const pages = Number(argOf("pages"));
  const directions = Number(argOf("directions") ?? 3);
  if (!Number.isInteger(pages) || pages < 1 || !Number.isInteger(directions) || directions < 1) {
    console.error("explore-estimate: --pages <the confirmed page count> --directions <how many directions>");
    process.exit(2);
  }
  console.log(estimateText({ pages, directions }));
}
